import "server-only";
import { REVALIDATE } from "./config.ts";
import { parseDailyBars, type DailyBar } from "./forecast.ts";
import { getRecordedBars } from "./live.ts";
import { memo } from "./memo.ts";

// Official close of the real stock. Only used to turn the onchain move (%) into a dollar "implied open".
// The forecast itself comes from CoinGecko onchain data; if this source fails, the board still shows the move.
// Primary source: Yahoo Finance. Fallback: the closes the live recorder commits to data/live/reference.json
// every hour, for hosts whose IPs Yahoo blocks.

export interface Reference {
  /** official close of the given session */
  close: number;
  closeDate: string;
  /** last regular-session price, if the source provides it */
  live?: number;
  source: string;
}

export interface DailyBars {
  bars: DailyBar[];
  live?: number;
  source: string;
}

const YAHOO = "Yahoo Finance (daily close)";
const RECORDED = "Yahoo Finance (recorded hourly)";

function fromYahoo(ticker: string) {
  return memo(`yahoo:${ticker}`, REVALIDATE.reference, async () => {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1mo&interval=1d`,
      { headers: { "User-Agent": "Mozilla/5.0", accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) throw new Error(`Yahoo ${res.status}`);
    return parseDailyBars(await res.json());
  });
}

/** Daily bars of the real stock (last month). Falls back to the recorded closes if Yahoo fails. */
export async function getDailyBars(ticker: string): Promise<DailyBars> {
  try {
    if (process.env.REFERENCE_FALLBACK_ONLY === "1") throw new Error("Yahoo disabled"); // to test the fallback
    const y = await fromYahoo(ticker);
    if (y.bars.length) return { ...y, source: YAHOO };
  } catch {
    /* fall through to the recorded closes */
  }
  return { bars: getRecordedBars(ticker), source: RECORDED };
}

export async function getReference(ticker: string, closeDate: string): Promise<Reference | null> {
  const { bars, live, source } = await getDailyBars(ticker);
  const bar = bars.find((b) => b.date === closeDate);
  if (bar) return { close: bar.close, closeDate, live, source };
  // Yahoo answered but does not have this session yet: try the recorded closes
  const rec = getRecordedBars(ticker).find((b) => b.date === closeDate);
  return rec ? { close: rec.close, closeDate, source: RECORDED } : null;
}
