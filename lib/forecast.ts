// Pure forecast logic: no fetching, no Next.js. Used by the app (lib/signal.ts)
// and by the live recorder (scripts/live.mjs), so both compute exactly the same numbers.

import { MIN_POOL_RESERVE_USD, VOLUME_HIGH_USD, VOLUME_LOW_USD } from "./config.ts";
import { etParts, type MarketState } from "./market.ts";

export type Confidence = "high" | "medium" | "low";

export interface Pool {
  address: string;
  name: string;
  dex: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  trades24h: number;
}

export interface Candle {
  /** start of the hour, unix seconds */
  ts: number;
  close: number;
  volumeUsd: number;
}

export interface XStock {
  coinId: string;
  symbol: string;
  name: string;
  mint: string;
}

/**
 * Token-2022 "scaled UI amount" of an xStock: one share = raw amount × multiplier. The issuer raises
 * the multiplier for dividends and splits. CoinGecko onchain prices are per raw unit, so the price per
 * share is price ÷ multiplier. Wallets, Jupiter and the stock itself are per share.
 */
export interface MintScale {
  decimals: number;
  multiplier: number;
  /** next multiplier and when it takes effect (unix seconds), if one is scheduled or already passed */
  newMultiplier?: number;
  switchAt?: number;
}

/** `getAccountInfo` (jsonParsed) of a mint → its scale */
export function parseMintScale(result: { value: { data: { parsed: { info: MintParsedInfo } } } | null }): MintScale {
  const info = result.value?.data.parsed.info;
  if (!info) throw new Error("Unknown mint");
  const s = info.extensions?.find((e) => e.extension === "scaledUiAmountConfig")?.state;
  if (!s) return { decimals: info.decimals, multiplier: 1 };
  return {
    decimals: info.decimals,
    multiplier: Number(s.multiplier) || 1,
    newMultiplier: s.newMultiplier ? Number(s.newMultiplier) : undefined,
    switchAt: s.newMultiplierEffectiveTimestamp || undefined,
  };
}

interface MintParsedInfo {
  decimals: number;
  extensions?: { extension: string; state: { multiplier?: string; newMultiplier?: string; newMultiplierEffectiveTimestamp?: number } }[];
}

/** multiplier in force at `t` (unix seconds) */
export function multiplierAt(s: MintScale | null | undefined, t: number): number {
  if (!s) return 1;
  return s.newMultiplier && s.switchAt && t >= s.switchAt ? s.newMultiplier : s.multiplier;
}

/** Turn CoinGecko's per-raw-unit pool prices and candles into prices per share. Without a scale: unchanged. */
export function perShare(pools: Pool[], candles: Candle[], s: MintScale | null | undefined, now: number) {
  if (!s) return { pools, candles };
  const m = multiplierAt(s, now / 1000);
  return {
    pools: pools.map((p) => ({ ...p, priceUsd: p.priceUsd / m })),
    candles: candles.map((c) => ({ ...c, close: c.close / multiplierAt(s, c.ts + HOUR) })),
  };
}

export interface DailyBar {
  /** session date in New York */
  date: string;
  open: number;
  close: number;
}

export interface Forecast {
  pool: Pick<Pool, "address" | "name" | "dex" | "reserveUsd">;
  poolsUsed: number;
  /** current price of the xStock on Solana (largest pool) */
  tokenPrice: number;
  /** price of the xStock at the last official close */
  tokenPriceAtClose?: number;
  /** move of the xStock since the last official close = implied opening gap */
  movePct?: number;
  refClose?: number;
  /** official close × (1 + move) */
  impliedOpen?: number;
  /** xStock vs. stock at the last close */
  premiumAtClosePct?: number;
  /** xStock vs. live stock price, only while the market is open */
  livePremiumPct?: number;
  volumeSinceCloseUsd: number;
  tradesInLast24h: number;
  lastTradeMinutesAgo?: number;
  /** largest price gap between this stock's Solana pools */
  dispersionPct: number;
  confidence: Confidence;
  reasons: string[];
}

const HOUR = 3600;

// ---------- parsers for API responses ----------

interface IssuerResponse {
  tokens?: { id: string; symbol: string; name: string; platforms: Record<string, string> }[];
}

/** `/rwas/issuers/xstocks-ecosystem` → xStock with Solana mint, keyed by the underlying ticker */
export function parseXStocks(j: IssuerResponse): Map<string, XStock> {
  const map = new Map<string, XStock>();
  for (const t of j.tokens ?? []) {
    const mint = t.platforms?.solana;
    if (!mint || !t.symbol?.toLowerCase().endsWith("x")) continue;
    const ticker = t.symbol.slice(0, -1).toUpperCase();
    map.set(ticker, { coinId: t.id, symbol: t.symbol.slice(0, -1).toUpperCase() + "x", name: t.name, mint });
  }
  return map;
}

interface PoolsResponse {
  data?: {
    attributes: {
      address: string;
      name: string;
      base_token_price_usd: string;
      reserve_in_usd: string;
      volume_usd: { h24: string };
      transactions: { h24: { buys: number; sells: number } };
    };
    relationships: { base_token: { data: { id: string } }; dex: { data: { id: string } } };
  }[];
}

/** `/onchain/networks/solana/tokens/{mint}/pools` → pools where the xStock is the base token, by liquidity */
export function parsePools(j: PoolsResponse, mint: string): Pool[] {
  return (j.data ?? [])
    .filter((p) => p.relationships.base_token.data.id === `solana_${mint}`)
    .map((p) => ({
      address: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships.dex.data.id,
      priceUsd: Number(p.attributes.base_token_price_usd),
      reserveUsd: Number(p.attributes.reserve_in_usd),
      volume24hUsd: Number(p.attributes.volume_usd.h24),
      trades24h: p.attributes.transactions.h24.buys + p.attributes.transactions.h24.sells,
    }))
    .filter((p) => p.reserveUsd >= MIN_POOL_RESERVE_USD && p.priceUsd > 0)
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
}

interface OhlcvResponse {
  data?: { attributes?: { ohlcv_list?: [number, number, number, number, number, number][] } };
}

/** `/onchain/networks/solana/pools/{pool}/ohlcv/hour` → candles, oldest first */
export function parseCandles(j: OhlcvResponse): Candle[] {
  return (j.data?.attributes?.ohlcv_list ?? [])
    .map(([ts, , , , c, v]) => ({ ts, close: c, volumeUsd: v }))
    .sort((a, b) => a.ts - b.ts);
}

interface ChartResponse {
  chart: {
    result?: {
      meta: { regularMarketPrice?: number };
      timestamp?: number[];
      indicators: { quote: { open: (number | null)[]; close: (number | null)[] }[] };
    }[];
  };
}

/** Yahoo daily chart → one bar per session date (ET). Bars are stamped at the session open. */
export function parseDailyBars(j: ChartResponse): { bars: DailyBar[]; live?: number } {
  const r = j.chart.result?.[0];
  if (!r?.timestamp) return { bars: [] };
  const q = r.indicators.quote[0];
  const bars: DailyBar[] = [];
  r.timestamp.forEach((ts, i) => {
    const open = q.open[i], close = q.close[i];
    if (open != null && close != null) bars.push({ date: etParts(ts * 1000).date, open, close });
  });
  return { bars, live: r.meta.regularMarketPrice };
}

// ---------- forecast ----------

/** Close of the last hourly candle that ended at or before `t` (seconds), if not older than `maxAge`. */
export function closeAt(candles: Candle[], t: number, maxAge = 3 * HOUR): number | undefined {
  let found: Candle | undefined;
  for (const c of candles) {
    if (c.ts + HOUR <= t) found = c;
    else break;
  }
  return found && t - (found.ts + HOUR) <= maxAge ? found.close : undefined;
}

function rate(volume: number): Confidence {
  if (volume < VOLUME_LOW_USD) return "low";
  if (volume < VOLUME_HIGH_USD) return "medium";
  return "high";
}

const downgrade = (c: Confidence): Confidence => (c === "high" ? "medium" : "low");
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Forecast for one stock from its Solana pools (largest first), the largest pool's hourly candles
 * and, optionally, the stock's official close / live price.
 */
export function computeForecast(
  pools: Pool[],
  candles: Candle[],
  ref: { close: number; live?: number } | null,
  market: MarketState,
  now: number,
): Forecast {
  const top = pools[0];
  const closeTs = market.lastClose / 1000;
  const nowTs = now / 1000;

  // pools that agree with the largest pool (within 5 %) count; others are flagged
  const peers = pools.slice(0, 5);
  const agreeing = peers.filter((p) => Math.abs(p.priceUsd / top.priceUsd - 1) <= 0.05);
  const dispersion = Math.max(...agreeing.map((p) => Math.abs(p.priceUsd / top.priceUsd - 1)));

  const tokenPrice = top.priceUsd;
  const tokenPriceAtClose = closeAt(candles, closeTs);
  const movePct = tokenPriceAtClose ? tokenPrice / tokenPriceAtClose - 1 : undefined;
  const volumeSinceCloseUsd = candles.filter((c) => c.ts >= closeTs).reduce((s, c) => s + c.volumeUsd, 0);
  const last = candles.at(-1);
  const lastTradeMinutesAgo = last ? Math.max(0, Math.round((nowTs - (last.ts + HOUR)) / 60)) : undefined;

  const f: Forecast = {
    pool: { address: top.address, name: top.name, dex: top.dex, reserveUsd: top.reserveUsd },
    poolsUsed: agreeing.length,
    tokenPrice,
    tokenPriceAtClose,
    movePct,
    volumeSinceCloseUsd,
    tradesInLast24h: top.trades24h,
    lastTradeMinutesAgo,
    dispersionPct: dispersion,
    confidence: "low",
    reasons: [],
  };

  if (ref) {
    f.refClose = ref.close;
    if (movePct !== undefined) f.impliedOpen = ref.close * (1 + movePct);
    if (tokenPriceAtClose) f.premiumAtClosePct = tokenPriceAtClose / ref.close - 1;
    if (market.phase === "open" && ref.live) f.livePremiumPct = tokenPrice / ref.live - 1;
  }

  // confidence: volume since the close first (backtest: < $10k is worse than no signal), then checks
  if (movePct === undefined) {
    f.reasons.push("No trade near the official close, so there is no starting point");
  } else {
    let c = rate(volumeSinceCloseUsd);
    f.reasons.push(
      c === "low" ? `Only ${usd(volumeSinceCloseUsd)} traded since the close` : `${usd(volumeSinceCloseUsd)} traded since the close`,
    );
    if (top.reserveUsd < 100_000) {
      c = downgrade(c);
      f.reasons.push(`Thin pool: ${usd(top.reserveUsd)} liquidity`);
    }
    if (agreeing.length > 1 && dispersion > 0.01) {
      c = downgrade(c);
      f.reasons.push(`Solana pools disagree by ${(dispersion * 100).toFixed(1)} %`);
    }
    if (lastTradeMinutesAgo !== undefined && lastTradeMinutesAgo > 120) {
      c = downgrade(c);
      f.reasons.push(`Last trade ${Math.round(lastTradeMinutesAgo / 60)} h ago`);
    }
    if (f.premiumAtClosePct !== undefined && Math.abs(f.premiumAtClosePct) > 0.02) {
      c = downgrade(c);
      f.reasons.push(`Token traded ${(f.premiumAtClosePct * 100).toFixed(1)} % off the stock at the close`);
    }
    f.confidence = c;
  }
  if (peers.length > agreeing.length) {
    f.reasons.push(`${peers.length - agreeing.length} pool(s) ignored: price more than 5 % off`);
  }
  return f;
}
