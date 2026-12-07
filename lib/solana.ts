import "server-only";
import { memo } from "./memo.ts";

// Read-only Solana RPC on the server. The public endpoint rejects browser origins, and a private
// RPC URL (SOLANA_RPC_URL, optional) may contain a key, so the browser asks /api/solana instead.

const RPC = process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
}

export interface MintInfo {
  decimals: number;
  /** Token-2022 scaled UI amount: UI amount = raw amount × multiplier (xStocks use it for dividends and splits) */
  multiplier: number;
}

interface ScaledConfig {
  multiplier?: string;
  newMultiplier?: string;
  newMultiplierEffectiveTimestamp?: number;
}

export function getMintInfo(mint: string): Promise<MintInfo> {
  return memo(`mint:${mint}`, 600, async () => {
    const r = await rpc<{ value: { data: { parsed: { info: { decimals: number; extensions?: { extension: string; state: ScaledConfig }[] } } } } | null }>(
      "getAccountInfo",
      [mint, { encoding: "jsonParsed" }],
    );
    const info = r.value?.data.parsed.info;
    if (!info) throw new Error("Unknown mint");
    const s = info.extensions?.find((e) => e.extension === "scaledUiAmountConfig")?.state;
    let multiplier = 1;
    if (s) {
      const switched = s.newMultiplierEffectiveTimestamp && Date.now() / 1000 >= s.newMultiplierEffectiveTimestamp;
      multiplier = Number(switched ? s.newMultiplier : s.multiplier) || 1;
    }
    return { decimals: info.decimals, multiplier };
  });
}

/** Raw balance of one token in a wallet ("0" if it has no account) */
export async function getTokenBalance(owner: string, mint: string): Promise<string> {
  const r = await rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
    "getTokenAccountsByOwner",
    [owner, { mint }, { encoding: "jsonParsed" }],
  );
  return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n).toString();
}
