import "server-only";
import { REVALIDATE } from "./config.ts";
import { parseDailyBars } from "./forecast.ts";
import { memo } from "./memo.ts";

// Official close of the real stock. Only used to turn the onchain move (%) into a dollar "implied open".
// The forecast itself comes from CoinGecko onchain data; if this source fails, the board still shows the move.

export interface Reference {
  /** official close of the given session */
  close: number;
  closeDate: string;
  /** last regular-session price, if the source provides it */
  live?: number;
  source: string;
}

/** Daily bars of the real stock (last month), parsed and cached */
export function getDailyBars(ticker: string) {
  return memo(`yahoo:${ticker}`, REVALIDATE.reference, async () => {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1mo&interval=1d`,
      { headers: { "User-Agent": "Mozilla/5.0", accept: "application/json" }, cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Yahoo ${res.status}`);
    return parseDailyBars(await res.json());
  });
}

export async function getReference(ticker: string, closeDate: string): Promise<Reference | null> {
  try {
    const { bars, live } = await getDailyBars(ticker);
    const bar = bars.find((b) => b.date === closeDate);
    if (!bar) return null;
    return { close: bar.close, closeDate, live, source: "Yahoo Finance (daily close)" };
  } catch {
    return null;
  }
}
