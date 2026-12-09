# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hanhk112023-jpg/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hanhk112023-jpg/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: protocols that record no token in the sealed DefiLlama
snapshot, ranked by implied launch value, each with a concrete farm plan
(capital, time, cadence, risks, exit).

## Model

`implied = TVL × category multiple × capture × growth × maturity × breadth`

- **Category multiple** — median mcap/TVL of same-category protocols whose
  token already trades, shrunk toward the global median by n/(n+12).
- **Capture** — share of TVL economics a token could claim; curators and
  allocators route other protocols' deposits, so their TVL is haircut.
- **Growth** — 7-day TVL change through a tanh squash.
- **Maturity** — months tracked with no token recorded, log-scaled, capped.
- **Breadth** — chains run on, log-scaled.

The board holds 160 rows: the whole 40-protocol watchlist plus the best
pre-token protocols below the $50M floor. A no-token protocol at or above the
floor that the watchlist leaves out is treated as a product of a parent
protocol and excluded. Wrapped/staked/bridged products, bridges and CEXs are
excluded throughout. “Records no token” is the snapshot's record, not proof;
implied value is the model's claim if the record stayed as it is, never a
prediction that a token comes.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# then open out/dashboard/index.html (static, no network)
```

Node 22.18+ (TypeScript runs as-is), standard library only. Writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`
(via `vendor/makefun-board.ts`) into the output directory.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
