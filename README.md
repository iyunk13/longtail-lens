# LongTail Lens

**Solana long-tail survival & narrative radar — Analytics, Data & Media track, Long Tail hackathon (CoinGecko API × Superteam).**

Most crypto lives outside the top 100 by market cap. LongTail Lens makes the Solana long tail
readable: which new tokens survive, which narratives are rotating, and where the risk is.

## What it shows

1. **Survival Score (0–100)** — a transparent score per long-tail token: pool age (25) +
   liquidity retention vs FDV (25) + 24h volume health (25) + buys-vs-sells balance (25).
   The breakdown is shown for every token; pools with under $50 liquidity are capped at 10.
2. **Narrative rotation** — long-tail volume share, median 24h change, and risers/fallers per
   narrative (Meme, AI & Agents, DeFi, Gaming, RWA / Tokenized Stocks, Infra), plus an
   established-narrative table from real CoinGecko categories.
3. **Launchpad survival** — share of pools still actively trading, by pool-age bucket
   (0–1d, 1–7d, 7–30d, 30d+).
4. **Long-tail leaderboard** — top trending pools ranked by Survival Score, with 14-day
   sparklines, price, FDV, 24h change, and buy/sell counts.
5. **Daily recap** — a one-paragraph summary generated automatically from the live data
   (top narrative, biggest mover, strongest survivor, newborn-pool survival).

## How CoinGecko API is used

Every number on the page comes from a live API call or from the timestamped snapshot in
`data/snapshot.json` (used only when a live call fails — the panel says so). No mock or
fabricated data anywhere.

| Endpoint | Powers |
|---|---|
| GeckoTerminal `GET /networks/solana/trending_pools` | Survival leaderboard, narrative rotation |
| GeckoTerminal `GET /networks/solana/new_pools` | Launchpad survival buckets, daily recap |
| GeckoTerminal `GET /networks/solana/pools/{address}/ohlcv/day` | 14-day sparklines |
| CoinGecko API `GET /coins/markets?category=…` (meme-token, artificial-intelligence, decentralized-finance-defi, gaming, depin) | Established-narrative reference table |

Data provided by [CoinGecko API](https://www.coingecko.com/en/api) and
[GeckoTerminal](https://www.geckoterminal.com/). Attribution is shown wherever data is displayed.

## Run it

Static site — no build step, no dependencies.

```bash
# 1. Clone
git clone <repo-url> longtail-lens
cd longtail-lens

# 2. (Optional) Refresh the snapshot with live data.
#    Works without a key. A CoinGecko API key only raises rate limits.
node scripts/refresh.mjs

# 3. Serve and open http://localhost:8000
python3 -m http.server 8000
```

To use your own CoinGecko API key (e.g. the free Analyst key from the hackathon):

```bash
cp .env.example .env   # then put your key in .env — never commit it
COINGECKO_API_KEY=your_key_here node scripts/refresh.mjs
```

The page itself calls the public endpoints from the browser (no key embedded in the page).

## Repo layout

- `index.html` — page structure
- `styles.css` — dark theme
- `app.js` — live fetching, Survival Score, narrative classification, rendering
- `scripts/refresh.mjs` — snapshot refresher (Node, no dependencies, curl-based)
- `data/snapshot.json` — timestamped snapshot, fallback when live calls fail
- `.env.example` — placeholder only, no real values

## Notes

- Narrative tags on long-tail pools are heuristic keyword signals from token names/symbols,
  clearly labeled as such in the UI. Established-narrative medians use real CoinGecko categories.
- "Surviving" (launchpad panel) = 24h volume > $100 and liquidity > $100.
- License: MIT. Not financial advice.
