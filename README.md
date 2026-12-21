# Pump Paper Sprint Bot

A deterministic paper-trading bot for the make.fun Pump.fun 6H Paper Sprint.
It trades paper money only on the house `pumpfun-replay` template, ranked by
net PnL. No real funds are traded.

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/iAm-182/pump-paper-sprint-dec21/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/iAm-182/pump-paper-sprint-dec21/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)

Competition: https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a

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
