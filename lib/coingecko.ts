import "server-only";
import { MIN_POOL_RESERVE_USD, REVALIDATE } from "./config";

// All CoinGecko calls run on the server. The API key never reaches the browser.
const BASE = "https://pro-api.coingecko.com/api/v3";

async function cg<T>(path: string, revalidate: number): Promise<T> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) throw new Error("COINGECKO_API_KEY is not set (see .env.example)");
  const res = await fetch(BASE + path, {
    headers: { "x-cg-pro-api-key": key, accept: "application/json" },
    next: { revalidate },
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path.split("?")[0]}`);
  return res.json() as Promise<T>;
}

// ---------- RWA: xStocks issuer → Solana mint per stock ----------

interface IssuerResponse {
  tokens: { id: string; symbol: string; name: string; platforms: Record<string, string> }[];
}

export interface XStock {
  coinId: string;
  symbol: string;
  name: string;
  mint: string;
}

/** `/rwas/issuers/xstocks-ecosystem`: every xStock with its Solana mint, keyed by the underlying ticker. */
export async function getXStocks(): Promise<Map<string, XStock>> {
  const j = await cg<IssuerResponse>("/rwas/issuers/xstocks-ecosystem", REVALIDATE.issuer);
  const map = new Map<string, XStock>();
  for (const t of j.tokens ?? []) {
    const mint = t.platforms?.solana;
    if (!mint || !t.symbol?.toLowerCase().endsWith("x")) continue;
    const ticker = t.symbol.slice(0, -1).toUpperCase();
    map.set(ticker, { coinId: t.id, symbol: t.symbol.toUpperCase().replace(/X$/, "x"), name: t.name, mint });
  }
  return map;
}

// ---------- Onchain: pools and candles on Solana ----------

interface PoolsResponse {
  data: {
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

export interface Pool {
  address: string;
  name: string;
  dex: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  trades24h: number;
}

/** `/onchain/networks/solana/tokens/{mint}/pools`: pools where the xStock is the base token, by liquidity. */
export async function getPools(mint: string): Promise<Pool[]> {
  const j = await cg<PoolsResponse>(`/onchain/networks/solana/tokens/${mint}/pools?page=1`, REVALIDATE.pools);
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
  data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } };
}

export interface Candle {
  /** start of the hour, unix seconds */
  ts: number;
  close: number;
  volumeUsd: number;
}

/** `/onchain/networks/solana/pools/{pool}/ohlcv/hour`: last ~5 days of hourly candles, oldest first. */
export async function getHourlyCandles(pool: string): Promise<Candle[]> {
  const j = await cg<OhlcvResponse>(
    `/onchain/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=120&token=base`,
    REVALIDATE.candles,
  );
  return (j.data?.attributes?.ohlcv_list ?? [])
    .map(([ts, , , , c, v]) => ({ ts, close: c, volumeUsd: v }))
    .sort((a, b) => a.ts - b.ts);
}
