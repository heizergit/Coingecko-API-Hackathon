// Stocks on the board: xStocks with a liquid Solana pool (same set as the backtest).
export const STOCKS = [
  { ticker: "NVDA", name: "NVIDIA" },
  { ticker: "TSLA", name: "Tesla" },
  { ticker: "GOOGL", name: "Alphabet" },
  { ticker: "AAPL", name: "Apple" },
  { ticker: "AMZN", name: "Amazon" },
  { ticker: "META", name: "Meta" },
  { ticker: "MSFT", name: "Microsoft" },
  { ticker: "MSTR", name: "Strategy" },
  { ticker: "CRCL", name: "Circle" },
  { ticker: "COIN", name: "Coinbase" },
  { ticker: "HOOD", name: "Robinhood" },
  { ticker: "SPY", name: "S&P 500 ETF" },
  { ticker: "QQQ", name: "Nasdaq-100 ETF" },
] as const;

export type Ticker = (typeof STOCKS)[number]["ticker"];

/** Pools below this liquidity are ignored */
export const MIN_POOL_RESERVE_USD = 25_000;

/** Trading volume since the close: thresholds from the backtest (below 10k the signal is worse than no signal) */
export const VOLUME_LOW_USD = 10_000;
export const VOLUME_HIGH_USD = 100_000;

/** Cache times (seconds) — keeps API usage well inside the Analyst plan */
export const REVALIDATE = {
  issuer: 6 * 3600,
  pools: 120,
  candles: 120,
  reference: 300,
} as const;
