# Implied Open

**The open, before it opens.** Wall Street closes at 4 PM ET and stays shut all weekend. Tokenized stocks
(xStocks) on Solana keep trading. Implied Open reads their move since the close as a live forecast of the next
US market open, says how much to trust it, measures how often it was right, and lets you trade on it from your
own wallet.

**Live:** [implied-open-rouge.vercel.app](https://implied-open-rouge.vercel.app) · Built for the CoinGecko API × Superteam "Long Tail" hackathon, Trading track ·
[Data by CoinGecko API](https://www.coingecko.com/en/api)

![Implied open per stock, with confidence](docs/screenshots/home.png)

## Why

Between Friday 8 PM and Sunday 8 PM ET there is no place to trade a single US stock such as NVDA or TSLA,
except as a token on a blockchain. When news breaks on a weekend, the xStock pools on Solana are the only
market that prices it before Monday. Implied Open turns that price into three answers:

- **Where will the stock open?** Implied open per stock, with a confidence rating.
- **Can I trust it?** A backtest since mid-2025 plus a live record that scores every closure after the open.
- **What does it cost to act now?** A real Jupiter quote for your order size, compared with the implied open.

## What it does

| | |
|---|---|
| **Board** | All 13 stocks with a liquid Solana pool: price on Solana, move since the official close, implied open, confidence, the stock's own weekend record and volume since the close. While the market is open it shows how closely each token tracks its stock instead. |
| **Confidence** | High, medium or low, from the volume traded since the close. Lowered for thin pools (reserve under $100k), pools that disagree by more than 1 %, no trade in the last two hours, or a token that was already more than 2 % off its stock at the close. Hovering a rating shows the reasons. |
| **Track record** | Backtest of 2,959 stock-closures since July 2025, and a live record: a bot snapshots every forecast hourly while the market is closed and scores it against the real open. Each snapshot is a git commit, so the history proves the forecast existed before the open. |
| **Stock page** | Price history, every pool with its weight in the price, the stock's own record, and a trade panel. |
| **Trade** | Connect a Solana wallet, get a live Jupiter quote, see the fee and the cost against the implied open before you sign, then swap USDC ⇄ xStock on mainnet. |

![The full board](docs/screenshots/board.png)

## Track record

Backtest from July 2025 to December 2026, 13 stocks. The main checkpoint is 3:30 AM ET, before
pre-market trading starts. Each forecast is compared with the actual opening gap. Baseline: the stock opens where it closed.
Direction is counted for gaps over 0.5 %.

| Forecast read | Closures | Direction right | Average error | Baseline error | Error reduction |
|---|---:|---:|---:|---:|---:|
| 3:30 AM ET, weekends | 646 | 79.5 % | 1.08 % | 1.46 % | −26 % |
| 3:30 AM ET, all overnight and weekend gaps | 2,959 | 76.2 % | 1.00 % | 1.26 % | −20.5 % |
| Last hourly price before the 9:30 AM ET open | 2,969 | 91.4 % | 0.65 % | 1.26 % | −48.7 % |

The live record runs since 4 December 2026 and is shown on the site with every scored closure. The first
weekend (7 December) was recorded from too few snapshots, because GitHub's own scheduler skipped most runs.
Since 8 December an external scheduler starts the bot every hour.

Live result after 7 closures (4–14 December 2026, two of them weekends), same scoring as the backtest:

| Forecast read | Stock-closures | Direction right | Average error | Baseline error | Error change |
|---|---:|---:|---:|---:|---:|
| 3:30 AM ET | 78 | 34 / 46 (73.9 %) | 1.38 % | 1.23 % | +12 % |
| Last hourly snapshot before the open (9:25 AM ET) | 91 | 49 / 59 (83.1 %) | 0.78 % | 1.29 % | −39 % |

Just before the open, the live forecast holds up. The early read at 3:30 AM ET does not beat "no gap" yet.
The weekend of 11–14 December shows both sides: Tesla's token priced the open at $357.39 (+2.35 %), and
it opened at $357.21 (+2.30 %). Most other gaps stayed under 0.5 %, while the tokens priced in more than
came, which made the average error at 3:30 AM ET larger than the baseline. Seven closures are too few to
confirm or reject the backtest; the bot keeps scoring every one.

The backtest uses the largest pool of each stock. The live forecast weights up to three pools (see below);
on recent closures that lowered the error slightly (1.70 % vs. 1.74 % at 3:30 AM ET).

![Track record section](docs/screenshots/record.png)

## How it works

1. **Read the move.** For each stock, take the price across its Solana pools now and at the last official
   close (4 PM ET). `move = price now / price at close − 1`.
2. **Price the open.** `implied open = official close × (1 + move)`. Using the token's own move, not its
   level, cancels any standing premium of the token over the stock.
3. **Weight the pools.** The largest pool plus the two busiest others. Each pool counts by the USD it traded in
   the last six hours, plus 1 % of its reserve. Pools more than 2 % away from the weighted median are left out,
   the rest are averaged. An idle or stale pool cannot move the price.
4. **Rate the confidence** as described above. Thresholds come from the backtest: below $10k traded since
   the close, the signal was worse than no signal.

The logic is one pure module, [`lib/forecast.ts`](lib/forecast.ts), shared by the website and the bot.

## How CoinGecko API is used

All market data comes from the CoinGecko Pro API (`x-cg-pro-api-key`), called only on the server.

| Endpoint | Used for |
|---|---|
| `/rwas/issuers/xstocks-ecosystem` | The list of xStocks with their Solana mint addresses, keyed by the underlying ticker. |
| `/onchain/networks/solana/tokens/{mint}/pools` | All Solana pools of each xStock with price, reserve and 24h volume. Picks the pools for the weighted price. |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Hourly candles of up to three pools per stock: the price at the official close, volume since the close, the last trade, the six-hour pool weights and the price chart. The backtest pulls the full history since July 2025. |
| `/coins/markets?ids=…` | Token logos for the board and the stock pages, one call for all 13. |

Responses are cached on the server (issuer list 6 h, pools and candles 2 min), which keeps a page view to a
handful of calls. The hourly bot makes about 55 calls per run.

Official closes and opens of the real stocks come from Yahoo Finance. The bot keeps the last 25 daily bars in
[`data/live/reference.json`](data/live/reference.json) as a fallback when Yahoo is not reachable.

## How Solana is used

- **xStocks are Solana tokens.** Every price on the site is a Solana DEX pool price, read through CoinGecko's
  onchain endpoints.
- **Token-2022 scaled UI amount.** xStocks use a mint extension whose multiplier adjusts balances for
  dividends and splits. CoinGecko prices the raw token unit, while wallets and Jupiter show shares. The app
  reads the multiplier (and any scheduled change) from each mint account over Solana RPC and converts every
  price to one share. Without this, the board showed premiums about 0.5 % too high.
- **Wallet.** Any wallet that supports the Wallet Standard (Phantom, Solflare, Backpack, …) connects directly,
  without extra libraries. Balances are read on the server through [`app/api/solana`](app/api/solana/route.ts),
  which only answers for USDC and the tracked xStocks.
- **Swap.** Quotes and transactions come from the Jupiter Swap API (`/swap/v2/order`). The wallet signs, and
  `/swap/v2/execute` sends the transaction. Before signing, the panel shows the shares you receive, the price
  per share, Jupiter's fee, the cost against the implied open and the minimum after slippage. It blocks orders
  the wallet cannot pay for. A $5 test buy of NVDAx on mainnet delivered at least the quoted amount; Jupiter
  paid the network fee. The fee depends on the order size: 1.98 % on that $5 buy, 0.10 % on a $100 quote.

![Trade panel with the cost preview for a $100 order](docs/screenshots/trade.png)

## Setup

You need Node.js 22.18 or newer (the scripts import the TypeScript modules directly) and a CoinGecko API key
with access to the Pro API.

```bash
git clone https://github.com/heizergit/Coingecko-API-Hackathon.git
cd Coingecko-API-Hackathon
npm ci
cp .env.example .env        # then put your key into .env
npm run dev                 # http://localhost:3000
```

| Variable | Required | |
|---|---|---|
| `COINGECKO_API_KEY` | yes | CoinGecko Pro API key. Server-side only, never sent to the browser. |
| `SOLANA_RPC_URL` | no | A private Solana RPC such as Helius. Default: the public mainnet RPC, which may refuse some cloud hosts. |

Other commands:

```bash
npm run build && npm start  # production build
npm run typecheck
npm run backtest            # rebuild data/track-record.json (API responses are cached in data/cache)
npm run live -- --dry-run   # one run of the live recorder without writing anything
```

### Deploy

The app deploys to Vercel as a standard Next.js project. Set `COINGECKO_API_KEY` (and optionally
`SOLANA_RPC_URL`) in the project's environment variables. The recorded data in `data/live` ships with every
deploy, so each bot commit updates the live record on the site.

### Live recorder

[`.github/workflows/live-forecast.yml`](.github/workflows/live-forecast.yml) runs `scripts/live.mjs` and
commits the results to `data/live`. It needs the repository secret `COINGECKO_API_KEY`. GitHub's own
schedule is often hours late, so an external scheduler (cron-job.org) starts the workflow through the GitHub
API every hour at :25 UTC and on weekdays at 14:15 UTC, just before the open. The workflow file documents the
call.

## Project structure

```
app/                  pages (board, stock/[ticker]) and API routes (board, solana)
components/           top bar, carousel, charts, live record, wallet, trade panel
lib/forecast.ts       pure forecast logic, shared by the app and the bot
lib/signal.ts         builds the board and stock pages from CoinGecko data
lib/coingecko.ts      CoinGecko API calls with caching
lib/jupiter.ts        Jupiter quotes and swaps (browser)
lib/solana.ts         Solana RPC reads (server)
scripts/backtest.mjs  backtest since July 2025
scripts/live.mjs      hourly live recorder
data/                 backtest results and the live record
```

## Limits

- On weekday nights, US stocks also trade on overnight venues and in pre-market. The weekend is where the
  token price is the only signal.
- The signal is only as good as the pool's liquidity. Low confidence means little has traded since the close.
- A token can trade away from its stock for reasons other than news (fees, minting delays, demand on one side).

## Disclaimer

Not financial advice. xStocks are not available to US persons. Swaps run on Solana mainnet with real funds and
are signed in your own wallet.

Data by [CoinGecko API](https://www.coingecko.com/en/api).
