# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/CCPR0/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/CCPR0/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks every genuine pre-token protocol in a DefiLlama snapshot by implied value, and hands each one a farm plan. The 40-protocol watchlist is the floor, never the ceiling: the board scores 198 protocols, the whole watchlist plus 158 genuine pre-token protocols below its $50M TVL floor, and leaves out wrapped, staked and bridged products of tokens that already trade, because those are not launches. The dashboard is a static page with a ranked board, a detail view for every protocol with the model's own arithmetic and its farm plan, a category/chain/search filter, and the calibration table the multiples were computed from.

## How implied value is computed

The multiple is calibrated from the snapshot itself, not a house constant. For each category it is the median market-cap-to-TVL ratio of that category's live-token protocols in the same snapshot (three or more peers); a category with too few live peers falls back to the global median, 0.21x over 128 live protocols. Multiples are clamped to 0.05x–3x. Then:

```
implied = round( tvl_usd x multiple x (1 + clamp(change_7d, -60, 120) / 100 x 0.5) x (0.6 + min(age_days, 1095) / 1095 x 0.4) )
```

Seven-day growth moves the value by half its weight, and age adds a maturity factor: a protocol that has run longer with no token is worth more than a fresh one of the same size, up to a 1.0x multiplier at three years. An unlisted age uses 365 days. Every row is scored by this one function of the snapshot figures; no protocol name is special-cased, and no row is hand-picked. The page recomputes each row from its own figures and checks the number board.json carries.

The strongest implied values in this snapshot are Steakhouse Financial (~$465M) and Sentora Curator (~$447M), each over $2.5B of TVL at a low category multiple, followed by Gauntlet (~$277M) and Veda (~$266M). The top of the board is not the top of the TVL table: a smaller protocol in a richly valued category can outrank a giant in a cheap one.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

`main.ts` (Node 22, standard library only) reads the sealed snapshot, writes the ranked board to `out/board.json`, writes the dashboard's data beside the page as `out/data.js`, copies `dashboard/` and `screenshots/` to `out/`, and writes `out/dossier.json`. Run it from the repository root; `--input` takes a snapshot file or the directory that holds one. The dashboard renders with no network: open `out/dashboard/index.html` in a browser.

---

<sub>Entered on [make.fun](https://make.fun/?ref=hj4k0k9v&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
