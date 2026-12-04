import "server-only";
import track from "@/data/track-record.json";
import { STOCKS } from "./config.ts";
import { getHourlyCandles, getPools, getXStocks } from "./coingecko.ts";
import { computeForecast, type Confidence, type Forecast } from "./forecast.ts";
import { marketState, type MarketState } from "./market.ts";
import { getReference } from "./reference.ts";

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
    const [pools, ref] = await Promise.all([getPools(mint), getReference(stock.ticker, market.lastCloseDate)]);
    if (!pools[0]) return { ...row, error: "No Solana pool with enough liquidity" };
    const candles = await getHourlyCandles(pools[0].address);
    return { ...row, ...computeForecast(pools, candles, ref, market, now) };
  } catch (e) {
    return { ...row, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getBoard(now = Date.now()): Promise<Board> {
  const market = marketState(now);
  const xstocks = await getXStocks();
  const rows = await Promise.all(
    STOCKS.map((s) => {
      const x = xstocks.get(s.ticker);
      return buildRow(s, x?.mint, x?.symbol, market, now);
    }),
  );
  return { generatedAt: now, market, rows, track: track.overall, trackGeneratedAt: track.generatedAt };
}
