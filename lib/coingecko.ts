import "server-only";
import { REVALIDATE } from "./config.ts";
import { parseCandles, parsePools, parseXStocks, type Candle, type Pool, type XStock } from "./forecast.ts";
import { memo } from "./memo.ts";

// All CoinGecko calls run on the server. The API key never reaches the browser.
const BASE = "https://pro-api.coingecko.com/api/v3";

function cg<T>(path: string, ttlSeconds: number): Promise<T> {
  return memo(`cg:${path}`, ttlSeconds, async () => {
    const key = process.env.COINGECKO_API_KEY?.trim();
    if (!key) throw new Error("COINGECKO_API_KEY is not set (see .env.example)");
    const res = await fetch(BASE + path, {
      headers: { "x-cg-pro-api-key": key, accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path.split("?")[0]}`);
    return (await res.json()) as T;
  });
}

/** `/rwas/issuers/xstocks-ecosystem`: every xStock with its Solana mint, keyed by the underlying ticker. */
export async function getXStocks(): Promise<Map<string, XStock>> {
  return parseXStocks(await cg("/rwas/issuers/xstocks-ecosystem", REVALIDATE.issuer));
}

/** `/coins/markets`: token logos for the given coin ids (one call for all), keyed by coin id. */
export async function getCoinImages(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const list = await cg<{ id: string; image?: string }[]>(
    `/coins/markets?vs_currency=usd&ids=${[...ids].sort().join(",")}`,
    REVALIDATE.issuer,
  );
  return new Map(list.flatMap((c) => (c.image ? [[c.id, c.image] as const] : [])));
}

/** `/onchain/networks/solana/tokens/{mint}/pools`: pools where the xStock is the base token, by liquidity. */
export async function getPools(mint: string): Promise<Pool[]> {
  return parsePools(await cg(`/onchain/networks/solana/tokens/${mint}/pools?page=1`, REVALIDATE.pools), mint);
}

/** `/onchain/networks/solana/pools/{pool}/ohlcv/hour`: last ~5 days of hourly candles, oldest first. */
export async function getHourlyCandles(pool: string): Promise<Candle[]> {
  return parseCandles(
    await cg(`/onchain/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=120&token=base`, REVALIDATE.candles),
  );
}
