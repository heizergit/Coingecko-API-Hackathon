import "server-only";
import { REVALIDATE } from "./config";
import { etParts } from "./market";

// Official close of the real stock. Only used to turn the onchain move (%) into a dollar "implied open".
// The forecast itself comes from CoinGecko onchain data; if this source fails, the board still shows the move.

export interface Reference {
  /** official close of the given session */
  close: number;
  closeDate: string;
  /** last regular-session price, if the source provides it */
  live?: number;
  liveAt?: number;
  source: string;
}

interface ChartResponse {
  chart: {
    result?: {
      meta: { regularMarketPrice?: number; regularMarketTime?: number };
      timestamp?: number[];
      indicators: { quote: { close: (number | null)[] }[] };
    }[];
  };
}

export async function getReference(ticker: string, closeDate: string): Promise<Reference | null> {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1mo&interval=1d`,
      { headers: { "User-Agent": "Mozilla/5.0", accept: "application/json" }, next: { revalidate: REVALIDATE.reference } },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as ChartResponse;
    const r = j.chart.result?.[0];
    if (!r?.timestamp) return null;
    const closes = r.indicators.quote[0].close;
    // daily bars are stamped at the session open; match the bar of the requested session date (ET)
    const i = r.timestamp.findIndex((ts) => etParts(ts * 1000).date === closeDate);
    const close = i >= 0 ? closes[i] : null;
    if (close == null) return null;
    return {
      close,
      closeDate,
      live: r.meta.regularMarketPrice,
      liveAt: r.meta.regularMarketTime ? r.meta.regularMarketTime * 1000 : undefined,
      source: "Yahoo Finance (daily close)",
    };
  } catch {
    return null;
  }
}
