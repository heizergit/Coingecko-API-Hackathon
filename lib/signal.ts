import "server-only";
import track from "@/data/track-record.json";
import { STOCKS, VOLUME_HIGH_USD, VOLUME_LOW_USD } from "./config";
import { getHourlyCandles, getPools, getXStocks, type Candle, type Pool } from "./coingecko";
import { marketState, type MarketState } from "./market";
import { getReference } from "./reference";

export type Confidence = "high" | "medium" | "low";

export interface TrackStats {
  n: number;
  directionHitPct: number | null;
  errorReductionPct: number;
  maeBaselineBp: number;
  maeModelBp: number;
}

export interface BoardRow {
  ticker: string;
  name: string;
  symbol?: string;
  mint?: string;
  error?: string;
  pool?: Pick<Pool, "address" | "name" | "dex" | "reserveUsd">;
  poolsUsed: number;
  /** current price of the xStock on Solana (largest pool) */
  tokenPrice?: number;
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
  volumeSinceCloseUsd?: number;
  tradesInLast24h?: number;
  lastTradeMinutesAgo?: number;
  /** largest price gap between this stock's Solana pools */
  dispersionPct?: number;
  confidence?: Confidence;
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

const HOUR = 3600;

/** Close of the last hourly candle that ended at or before `t` (seconds), if not older than `maxAge`. */
function closeAt(candles: Candle[], t: number, maxAge = 3 * HOUR): number | undefined {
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

function downgrade(c: Confidence): Confidence {
  return c === "high" ? "medium" : "low";
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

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
    const top = pools[0];
    if (!top) return { ...row, error: "No Solana pool with enough liquidity" };

    const candles = await getHourlyCandles(top.address);
    const closeTs = market.lastClose / 1000;
    const nowTs = now / 1000;

    // pools that agree with the largest pool (within 5 %) count; others are flagged
    const peers = pools.slice(0, 5);
    const deviations = peers.map((p) => p.priceUsd / top.priceUsd - 1);
    const agreeing = peers.filter((_, i) => Math.abs(deviations[i]) <= 0.05);
    const dispersion = Math.max(...agreeing.map((p) => Math.abs(p.priceUsd / top.priceUsd - 1)));

    const tokenPrice = top.priceUsd;
    const tokenPriceAtClose = closeAt(candles, closeTs);
    const movePct = tokenPriceAtClose ? tokenPrice / tokenPriceAtClose - 1 : undefined;
    const volumeSinceClose = candles.filter((c) => c.ts >= closeTs).reduce((s, c) => s + c.volumeUsd, 0);
    const last = candles.at(-1);
    const lastTradeMinutesAgo = last ? Math.max(0, Math.round((nowTs - (last.ts + HOUR)) / 60)) : undefined;

    Object.assign(row, {
      pool: { address: top.address, name: top.name, dex: top.dex, reserveUsd: top.reserveUsd },
      poolsUsed: agreeing.length,
      tokenPrice,
      tokenPriceAtClose,
      movePct,
      volumeSinceCloseUsd: volumeSinceClose,
      tradesInLast24h: top.trades24h,
      lastTradeMinutesAgo,
      dispersionPct: dispersion,
    } satisfies Partial<BoardRow>);

    if (ref) {
      row.refClose = ref.close;
      if (movePct !== undefined) row.impliedOpen = ref.close * (1 + movePct);
      if (tokenPriceAtClose) row.premiumAtClosePct = tokenPriceAtClose / ref.close - 1;
      if (market.phase === "open" && ref.live) row.livePremiumPct = tokenPrice / ref.live - 1;
    }

    // ---- confidence: volume since the close first (backtest: < $10k is worse than no signal), then checks
    if (movePct === undefined) {
      row.confidence = "low";
      row.reasons.push("No trade near the official close, so there is no starting point");
    } else {
      let c = rate(volumeSinceClose);
      row.reasons.push(
        c === "low"
          ? `Only ${usd(volumeSinceClose)} traded since the close`
          : `${usd(volumeSinceClose)} traded since the close`,
      );
      if (top.reserveUsd < 100_000) {
        c = downgrade(c);
        row.reasons.push(`Thin pool: ${usd(top.reserveUsd)} liquidity`);
      }
      if (agreeing.length > 1 && dispersion > 0.01) {
        c = downgrade(c);
        row.reasons.push(`Solana pools disagree by ${(dispersion * 100).toFixed(1)} %`);
      }
      if (lastTradeMinutesAgo !== undefined && lastTradeMinutesAgo > 120) {
        c = downgrade(c);
        row.reasons.push(`Last trade ${Math.round(lastTradeMinutesAgo / 60)} h ago`);
      }
      if (row.premiumAtClosePct !== undefined && Math.abs(row.premiumAtClosePct) > 0.02) {
        c = downgrade(c);
        row.reasons.push(`Token traded ${(row.premiumAtClosePct * 100).toFixed(1)} % off the stock at the close`);
      }
      row.confidence = c;
    }
    if (peers.length > agreeing.length) {
      row.reasons.push(`${peers.length - agreeing.length} pool(s) ignored: price more than 5 % off`);
    }
    return row;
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
