# Pump Paper Sprint Bot

A deterministic paper-trading bot for the make.fun Pump.fun 6H Paper Sprint.
It trades paper money only on the house `pumpfun-replay` template, ranked by
net PnL. No real funds are traded.

![Competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a.svg)
![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/iAm-182/pump-paper-sprint-dec21/rank.svg)
![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/iAm-182/pump-paper-sprint-dec21/reward.svg)

Competition: https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a

## Strategy

Selective early-momentum scalping with holder-quality filters. The bot buys
only early coins (few trades, 1-10 SOL of real reserves) where a fresh large
buy lifts the price over the last five trades, buying is spread across several
distinct wallets with no single dominant buyer, and the creator has not sold.
Exits use a +20% take-profit, an -8% stop, a trailing stop armed at +12%, and
hard time stops. A pacing rule relaxes entry thresholds in tiers when the
round-trip coin count falls behind the pace the guardrails require. The bot is
fully deterministic: no clock, environment, or randomness is read.

## Layout

- `main.ts` — the bot entrypoint, run by the grader as `node main.ts`.
- `vendor/makefun-bot.ts` — the kit's `agent-fun/replay/v2` SDK shim, vendored
  byte for byte from the competition kit.
- `.makefun/owner.json` — the make.fun wallet claim file.

## License

MIT. See `LICENSE`.
