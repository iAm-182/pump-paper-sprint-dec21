// Pump.fun 6H Paper Sprint bot (agent-fun/replay/v2).
//
// Strategy: selective early-momentum scalping with holder-quality filters.
//
// The dev replay shows most pump.fun coins decay after their first burst and that
// naive momentum chasing loses to fees, latency and give-back. The entries that
// kept a positive expectancy after the ~2.5% round-trip curve fees shared a
// holder-quality profile: the creator had not sold, buying was spread across
// several distinct wallets instead of one dominant buyer, and the coin was still
// early (few trades, small real reserves) when a fresh large buy pushed its
// price up over the last few trades. This bot buys only that profile, ranks
// simultaneous candidates by momentum strength, and exits with a fixed
// take-profit, a tight stop, a trailing stop once a trade is meaningfully in
// profit, and hard time stops so capital keeps rotating through the five
// position slots. A pacing rule relaxes the entry thresholds in tiers when the
// count of completed round-trip coins falls behind the pace the guardrails
// need, while the creator-sell filter is never relaxed.
//
// Everything is deterministic: no clock, no environment, no randomness; ties
// break on the mint string. Amounts are lamports (bigint) throughout.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = LAMPORTS_PER_SOL;

// ---- entry parameters (tier 0, the strict profile) ----
const SIZE_LAMPORTS = SOL / 10n; // 0.10 SOL target; the per-reply cap usually binds first
const MIN_BUY_LAMPORTS = SOL / 100n; // 0.01 SOL: also the guardrail round-trip floor
const MIN_TRADES = 6;
const MAX_TRADES = 80;
const MAX_AGE_SLOTS = 1500;
const MOM_WINDOW = 5; // price change over the last 5 trades
const RECENT_WINDOW = 10; // trades used for buyer-spread statistics
const RQ_MIN = SOL; // real SOL reserves between 1 and 10 SOL
const RQ_MAX = 10n * SOL;
const BUY_SLIPPAGE_BPS = 2500;
const SELL_SLIPPAGE_BPS = 2500;
const MAX_ENTRIES_PER_MINT = 2;

// ---- exit parameters ----
const TAKE_PROFIT = 0.25;
const STOP_LOSS = 0.08;
const TRAIL_ARM = 0.15;
const TRAIL_DROP = 0.08;
const MAX_HOLD_TRADES = 25;
const MAX_HOLD_SLOTS = 600;

// ---- pacing: the guardrails need 20 round-trip coins; aim for 24 by ~4.5h of slots ----
const PACE_TARGET_COINS = 24;
const PACE_FULL_SLOTS = 45000;

interface Tier {
  momMin: number;
  minLastBuySol: number;
  minRecentBuyers: number;
  minTotalBuyers: number;
  maxTopShare: number;
}

const TIERS: Tier[] = [
  { momMin: 0.15, minLastBuySol: 0.3, minRecentBuyers: 3, minTotalBuyers: 6, maxTopShare: 0.4 },
  { momMin: 0.08, minLastBuySol: 0.2, minRecentBuyers: 3, minTotalBuyers: 4, maxTopShare: 0.55 },
  { momMin: 0.03, minLastBuySol: 0.1, minRecentBuyers: 2, minTotalBuyers: 3, maxTopShare: 0.7 },
];

interface TradeRec {
  isBuy: boolean;
  user: string;
  quoteLamports: bigint;
  price: number; // virtual quote / virtual token after the trade
}

interface MintInfo {
  creator: string | null;
  createdSlot: number | null;
  trades: TradeRec[];
  creatorSold: boolean;
  totalBuyers: Set<string>;
}

interface HeldInfo {
  entryPrice: number; // cost per token unit, fees included
  peakPrice: number;
  entrySlot: number;
  entryTrades: number;
  sellPending: boolean;
}

const mints = new Map<string, MintInfo>();
const held = new Map<string, HeldInfo>();
const decisionPrice = new Map<string, number>(); // curve price when the buy was decided
const entriesDone = new Map<string, number>();
const roundTripCoins = new Set<string>();
let firstSlot: number | null = null;

function mintInfo(mint: string): MintInfo {
  let info = mints.get(mint);
  if (info === undefined) {
    info = { creator: null, createdSlot: null, trades: [], creatorSold: false, totalBuyers: new Set() };
    mints.set(mint, info);
  }
  return info;
}

function curvePrice(state: { curves: Map<string, { virtual_quote_reserves: bigint; virtual_token_reserves: bigint }> }, mint: string): number {
  const c = state.curves.get(mint);
  if (c === undefined || c.virtual_token_reserves === 0n) return 0;
  return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
}

function pickTier(slot: number): Tier {
  if (firstSlot === null) return TIERS[0];
  const elapsed = Math.max(0, slot - firstSlot);
  const expected = (PACE_TARGET_COINS * Math.min(elapsed, PACE_FULL_SLOTS)) / PACE_FULL_SLOTS;
  const done = roundTripCoins.size;
  if (done >= expected * 0.7) return TIERS[0];
  if (done >= expected * 0.4 || elapsed < 20000) return TIERS[1];
  return TIERS[2];
}

await runBot({
  onBatch(state, batch) {
    if (firstSlot === null) firstSlot = batch.slot;
    const orders: OrderInput[] = [];

    // Fold this batch's events into per-mint history.
    const touched = new Set<string>();
    for (const e of batch.events) {
      touched.add(e.mint);
      const info = mintInfo(e.mint);
      if (e.event === 'CreateEvent') {
        info.creator = e.creator;
        info.createdSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        const vt = BigInt(e.virtual_token_reserves);
        const price = vt === 0n ? 0 : Number(BigInt(e.virtual_quote_reserves)) / Number(vt);
        info.trades.push({ isBuy: e.is_buy, user: e.user, quoteLamports: BigInt(e.quote_amount), price });
        if (e.is_buy) info.totalBuyers.add(e.user);
        if (!e.is_buy && info.creator !== null && e.user === info.creator) info.creatorSold = true;
      }
    }

    // Reconcile held state with fills: a filled buy starts a hold, a filled
    // sell that empties the position completes a round trip.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy') {
        const pos = state.positions.get(f.mint);
        if (pos !== undefined && !held.has(f.mint)) {
          // Exit thresholds are measured from the decision-time curve price, so
          // take-profit and stop are symmetric around the signal price rather
          // than the fee-inclusive fill cost.
          const entryPrice = decisionPrice.get(f.mint) ?? Number(pos.cost_lamports) / Number(pos.token_amount);
          const info = mintInfo(f.mint);
          held.set(f.mint, {
            entryPrice,
            peakPrice: Math.max(entryPrice, curvePrice(state, f.mint)),
            entrySlot: batch.slot,
            entryTrades: info.trades.length,
            sellPending: false,
          });
        }
      } else if (!state.positions.has(f.mint) && held.has(f.mint)) {
        held.delete(f.mint);
        entriesDone.set(f.mint, (entriesDone.get(f.mint) ?? 0) + 1);
        roundTripCoins.add(f.mint);
      }
    }
    // Clear sell-pending flags for sells that resolved without closing (rejected/failed).
    for (const [mint, h] of held) {
      if (h.sellPending && ![...state.pending.values()].some((p) => p.order.side === 'sell' && p.order.mint === mint)) {
        h.sellPending = false;
      }
      if (!state.positions.has(mint) && ![...state.pending.values()].some((p) => p.order.side === 'buy' && p.order.mint === mint)) {
        held.delete(mint);
      }
    }

    // ---- exits ----
    for (const [mint, pos] of state.positions) {
      const h = held.get(mint);
      if (h === undefined || h.sellPending) continue;
      const price = curvePrice(state, mint);
      if (price <= 0 || h.entryPrice <= 0) continue;
      if (price > h.peakPrice) h.peakPrice = price;
      const ret = price / h.entryPrice - 1;
      const fromPeak = price / h.peakPrice - 1;
      const info = mintInfo(mint);
      const heldTrades = info.trades.length - h.entryTrades;
      let sell = false;
      if (ret >= TAKE_PROFIT) sell = true;
      else if (ret <= -STOP_LOSS) sell = true;
      else if (h.peakPrice / h.entryPrice - 1 >= TRAIL_ARM && fromPeak <= -TRAIL_DROP) sell = true;
      else if (heldTrades >= MAX_HOLD_TRADES) sell = true;
      else if (batch.slot - h.entrySlot >= MAX_HOLD_SLOTS) sell = true;
      if (sell) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
        h.sellPending = true;
      }
    }

    // ---- entries ----
    const tier = pickTier(batch.slot);
    const committed = new Set<string>(state.positions.keys());
    for (const p of state.pending.values()) if (p.order.side === 'buy') committed.add(p.order.mint);
    let freeSlots = state.hello.caps.max_open_positions - committed.size;
    let freeCash = state.freeCashLamports();
    const tx = state.txFeeLamports();

    interface Cand {
      mint: string;
      score: number;
      cap: bigint;
    }
    const cands: Cand[] = [];
    for (const mint of touched) {
      if (committed.has(mint) || held.has(mint)) continue;
      if ((entriesDone.get(mint) ?? 0) >= MAX_ENTRIES_PER_MINT) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const info = mintInfo(mint);
      const nt = info.trades.length;
      if (nt < MIN_TRADES || nt > MAX_TRADES) continue;
      if (info.createdSlot !== null && batch.slot - info.createdSlot > MAX_AGE_SLOTS) continue;
      if (info.creatorSold) continue;
      const last = info.trades[nt - 1];
      if (!last.isBuy) continue;
      const lastBuySol = Number(last.quoteLamports) / 1e9;
      if (lastBuySol < tier.minLastBuySol) continue;
      const base = info.trades[nt - 1 - MOM_WINDOW];
      if (base === undefined || base.price <= 0) continue;
      const mom = last.price / base.price - 1;
      if (mom < tier.momMin || mom > 2.0) continue;
      const recent = info.trades.slice(-RECENT_WINDOW);
      const buyers = new Set<string>();
      let buyVol = 0n;
      const perBuyer = new Map<string, bigint>();
      for (const t of recent) {
        if (!t.isBuy) continue;
        buyers.add(t.user);
        buyVol += t.quoteLamports;
        perBuyer.set(t.user, (perBuyer.get(t.user) ?? 0n) + t.quoteLamports);
      }
      if (buyers.size < tier.minRecentBuyers) continue;
      if (info.totalBuyers.size < tier.minTotalBuyers) continue;
      if (buyVol > 0n) {
        let top = 0n;
        for (const v of perBuyer.values()) if (v > top) top = v;
        if (Number(top) / Number(buyVol) > tier.maxTopShare) continue;
      }
      const rq = curve.real_quote_reserves;
      if (rq < RQ_MIN || rq > RQ_MAX) continue;
      const cap = state.maxBuyLamports(mint);
      if (cap < MIN_BUY_LAMPORTS) continue;
      const score = mom + lastBuySol * 0.15 + buyers.size * 0.03;
      cands.push({ mint, score, cap });
    }
    cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

    for (const c of cands) {
      if (freeSlots <= 0) break;
      if (orders.length >= state.hello.caps.max_orders_per_batch) break;
      const size = c.cap < SIZE_LAMPORTS ? c.cap : SIZE_LAMPORTS;
      if (size < MIN_BUY_LAMPORTS) continue;
      if (freeCash < size + tx) continue;
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: size, max_slippage_bps: BUY_SLIPPAGE_BPS });
      decisionPrice.set(c.mint, curvePrice(state, c.mint));
      freeCash -= size + tx;
      freeSlots -= 1;
      committed.add(c.mint);
    }

    return orders;
  },
});
