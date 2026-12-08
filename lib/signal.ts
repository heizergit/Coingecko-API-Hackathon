import "server-only";
import track from "@/data/track-record.json";
import { STOCKS } from "./config.ts";
import { getCoinImages, getHourlyCandles, getPools, getXStocks } from "./coingecko.ts";
import { candlesPerShare, extraPools, computeForecast, perShare, type Candle, type MintScale, type Confidence, type Forecast, type Pool, type XStock } from "./forecast.ts";
import { getLiveHistory, getLiveSession, getRecordedScale } from "./live.ts";
import { isTradingDay, marketState, sessionFor, type MarketState } from "./market.ts";
import { getDailyBars, getReference } from "./reference.ts";
import { getMintScale } from "./solana.ts";

export type { Confidence };

export interface TrackStats {
  n: number;
  directionHitPct: number | null;
  errorReductionPct: number;
  maeBaselineBp: number;
  maeModelBp: number;
}

export interface BoardRow extends Partial<Forecast> {
  ticker: string;
  name: string;
  symbol?: string;
  mint?: string;
  /** token logo from CoinGecko */
  image?: string;
  error?: string;
  poolsUsed: number;
  reasons: string[];
  track?: { since: string; early: TrackStats | null; earlyWeekend: TrackStats | null };
}

export interface Board {
  generatedAt: number;
  market: MarketState;
  rows: BoardRow[];
  track: typeof track.overall;
  trackGeneratedAt: string;
}

async function buildRow(
  stock: (typeof STOCKS)[number],
  mint: string | undefined,
  symbol: string | undefined,
  market: MarketState,
  now: number,
): Promise<BoardRow> {
  const t = (track.perTicker as Record<string, BoardRow["track"]>)[stock.ticker];
  const row: BoardRow = { ticker: stock.ticker, name: stock.name, symbol, mint, poolsUsed: 0, reasons: [], track: t };
  if (!mint) return { ...row, error: "No xStock with a Solana mint" };

  try {
    const [rawPools, ref, scale] = await Promise.all([
      getPools(mint),
      getReference(stock.ticker, market.lastCloseDate),
      getMintScale(mint).catch(() => getRecordedScale(stock.ticker)),
    ]);
    if (!rawPools[0]) return { ...row, error: "No Solana pool with enough liquidity" };
    const [topCandles, others] = await Promise.all([getHourlyCandles(rawPools[0].address), extraCandles(rawPools, scale)]);
    const { pools, candles } = perShare(rawPools, topCandles, scale, now);
    return { ...row, ...computeForecast(pools, candles, ref, market, now, others) };
  } catch (e) {
    return { ...row, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Logos of the tracked stocks: one cached call shared by the board and every detail page */
function stockImages(xstocks: Map<string, XStock>) {
  const ids = STOCKS.flatMap((s) => xstocks.get(s.ticker)?.coinId ?? []);
  return getCoinImages(ids).catch(() => new Map<string, string>());
}

/** Hourly candles of the pools after the largest one, per share, keyed by pool address */
async function extraCandles(pools: Pool[], scale: MintScale | null) {
  const extra = extraPools(pools);
  const lists = await Promise.all(extra.map((p) => getHourlyCandles(p.address).catch(() => null)));
  return Object.fromEntries(extra.flatMap((p, i) => (lists[i] ? [[p.address, candlesPerShare(lists[i], scale)]] : [])));
}

export async function getBoard(now = Date.now()): Promise<Board> {
  const market = marketState(now);
  const xstocks = await getXStocks();
  const images = await stockImages(xstocks);
  const rows = await Promise.all(
    STOCKS.map(async (s) => {
      const x = xstocks.get(s.ticker);
      const row = await buildRow(s, x?.mint, x?.symbol, market, now);
      return { ...row, image: x ? images.get(x.coinId) : undefined };
    }),
  );
  return { generatedAt: now, market, rows, track: track.overall, trackGeneratedAt: track.generatedAt };
}

// ---------- detail page ----------

export interface StockDetail {
  generatedAt: number;
  market: MarketState;
  ticker: string;
  name: string;
  xstock?: XStock;
  image?: string;
  forecast?: Forecast;
  error?: string;
  /** Solana pools of the xStock (largest first) with their price gap to the largest pool */
  pools: (Pool & { deviationPct: number; weight: number })[];
  /** hourly candles of the largest pool, oldest first */
  candles: Candle[];
  /** official closes of the real stock inside the candle window */
  closes: { date: string; at: number; close: number }[];
  /** regular US sessions inside the candle window */
  sessions: { open: number; close: number }[];
  track?: (typeof track.perTicker)[keyof typeof track.perTicker];
  live: ReturnType<typeof getLiveHistory>;
  /** this closure as recorded hourly by the live recorder */
  current: { openDate: string; points: { at: number; move: number; confidence: string | null }[] } | null;
}

export function findStock(ticker: string) {
  return STOCKS.find((s) => s.ticker === ticker.toUpperCase());
}

export async function getStockDetail(ticker: string, now = Date.now()): Promise<StockDetail | null> {
  const stock = findStock(ticker);
  if (!stock) return null;
  const market = marketState(now);
  const detail: StockDetail = {
    generatedAt: now,
    market,
    ticker: stock.ticker,
    name: stock.name,
    pools: [],
    candles: [],
    closes: [],
    sessions: [],
    track: (track.perTicker as Record<string, StockDetail["track"]>)[stock.ticker],
    live: getLiveHistory(stock.ticker),
    current: null,
  };

  const session = getLiveSession(market.nextOpenDate);
  if (session) {
    detail.current = {
      openDate: session.openDate,
      points: session.snapshots.flatMap((s) => {
        const r = s.rows[stock.ticker];
        return r?.movePct != null ? [{ at: Date.parse(s.at), move: r.movePct, confidence: r.confidence ?? null }] : [];
      }),
    };
  }

  try {
    const xstocks = await getXStocks();
    detail.xstock = xstocks.get(stock.ticker);
    if (!detail.xstock) return { ...detail, error: "No xStock with a Solana mint" };
    detail.image = (await stockImages(xstocks)).get(detail.xstock.coinId);
    const [rawPools, daily, scale] = await Promise.all([
      getPools(detail.xstock.mint),
      getDailyBars(stock.ticker).catch(() => null),
      getMintScale(detail.xstock.mint).catch(() => getRecordedScale(stock.ticker)),
    ]);
    if (!rawPools[0]) return { ...detail, error: "No Solana pool with enough liquidity" };
    const [topCandles, others] = await Promise.all([getHourlyCandles(rawPools[0].address), extraCandles(rawPools, scale)]);
    const { pools, candles } = perShare(rawPools, topCandles, scale, now);
    detail.candles = candles;

    const ref = daily?.bars.find((b) => b.date === market.lastCloseDate);
    detail.forecast = computeForecast(pools, detail.candles, ref ? { close: ref.close, live: daily?.live } : null, market, now, others);
    const f = detail.forecast;
    detail.pools = pools.slice(0, 5).map((p) => ({
      ...p,
      deviationPct: p.priceUsd / f.tokenPrice - 1,
      weight: f.priceBasis.find((b) => b.address === p.address)?.share ?? 0,
    }));

    const from = (detail.candles[0]?.ts ?? now / 1000) * 1000;
    detail.closes = (daily?.bars ?? [])
      .map((b) => ({ date: b.date, at: sessionFor(b.date).close, close: b.close }))
      .filter((c) => c.at >= from && c.at <= now);
    for (let t = from; t <= now + 86400_000; t += 86400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (!isTradingDay(date)) continue;
      const s = sessionFor(date);
      if (s.close >= from && s.open <= now) detail.sessions.push({ open: Math.max(s.open, from), close: Math.min(s.close, now) });
    }
  } catch (e) {
    detail.error = e instanceof Error ? e.message : String(e);
  }
  return detail;
}
