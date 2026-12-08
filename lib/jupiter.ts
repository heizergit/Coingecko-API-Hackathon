// Browser-side helpers for trading an xStock against USDC: Jupiter Swap API V2 (keyless, CORS-enabled)
// and read-only chain data from our own /api/solana route. Nothing here holds keys; the wallet signs.

export const USDC = { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, symbol: "USDC" };

const JUP = "https://api.jup.ag/swap/v2";

export interface JupOrder {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  /** minimum out after slippage */
  otherAmountThreshold: string;
  slippageBps: number;
  feeBps: number;
  /** percentage points, e.g. -0.66 means -0.66 % */
  priceImpact?: number;
  inUsdValue?: number;
  outUsdValue?: number;
  routePlan?: { swapInfo: { label: string }; percent: number }[];
  router?: string;
  /** base64 transaction; null without taker, "" if it could not be built */
  transaction: string | null;
  requestId: string;
  errorCode?: number;
  errorMessage?: string;
  error?: string;
}

export interface JupExecute {
  status: "Success" | "Failed";
  signature?: string;
  code: number;
  error?: string;
}

export async function getOrder(p: { inputMint: string; outputMint: string; amount: bigint; taker?: string }, signal?: AbortSignal) {
  const q = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString() });
  if (p.taker) q.set("taker", p.taker);
  const res = await fetch(`${JUP}/order?${q}`, { signal });
  if (res.status === 429) throw new Error("Jupiter is rate limiting quotes, try again in a few seconds");
  const j = (await res.json()) as JupOrder;
  if (!res.ok || j.error) throw new Error(j.error || j.errorMessage || `Jupiter ${res.status}`);
  return j;
}

export async function executeOrder(signedTransaction: Uint8Array, requestId: string) {
  const res = await fetch(`${JUP}/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signedTransaction: toBase64(signedTransaction), requestId }),
  });
  return (await res.json()) as JupExecute;
}

/** Plain-language reason for an order Jupiter could not build */
export function orderProblem(o: JupOrder): string | null {
  if (o.transaction !== "") return null;
  if (o.router === "jupiterz") return o.errorMessage || "The quote could not be built";
  if (o.errorCode === 1) return "Not enough balance for this amount";
  if (o.errorCode === 2) return "Not enough SOL to pay the network fee";
  return o.errorMessage || "Jupiter could not build this swap";
}

/** Plain-language reason for a swap that did not land. Program errors arrive as bare numbers. */
export function executeProblem(r: JupExecute): string {
  const text = r.error ?? "";
  const n = Number(text.match(/\b(\d{4})\b/)?.[1] ?? NaN);
  // 3012 = account not initialized: the wallet has no account for the token it pays with
  if (n === 3012) return "The swap failed: this wallet holds none of the token it would pay with";
  if (n === 6001) return "The swap failed: the price moved past the slippage limit, try again";
  if (/insufficient/i.test(text)) return "The swap failed: not enough balance";
  return text ? `The swap failed: ${text}` : `The swap failed (code ${r.code})`;
}

// ---------- read-only chain data (through /api/solana, the public RPC rejects browsers) ----------

export interface MintInfo {
  decimals: number;
  /** Token-2022 scaled UI amount (xStocks use it for splits and dividends): UI amount = raw × multiplier */
  multiplier: number;
}

async function chain<T>(query: string): Promise<T> {
  const res = await fetch(`/api/solana?${query}`);
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j as T;
}

const mintCache = new Map<string, Promise<MintInfo>>();

export function getMintInfo(mint: string): Promise<MintInfo> {
  if (!mintCache.has(mint)) {
    const p = chain<MintInfo>(`mint=${mint}`);
    p.catch(() => mintCache.delete(mint));
    mintCache.set(mint, p);
  }
  return mintCache.get(mint)!;
}

/** Raw balances of up to two tokens in a wallet */
export async function getBalances(owner: string, mints: string[]): Promise<Record<string, bigint>> {
  const { balances } = await chain<{ balances: Record<string, string> }>(`owner=${owner}&mints=${mints.join(",")}`);
  return Object.fromEntries(Object.entries(balances).map(([m, v]) => [m, BigInt(v)]));
}

// ---------- amounts ----------

/** UI amount → raw integer units */
export function toRaw(ui: number, m: MintInfo): bigint {
  if (!Number.isFinite(ui) || ui <= 0) return 0n;
  return BigInt(Math.floor((ui / m.multiplier) * 10 ** m.decimals));
}

/** raw integer units → UI amount */
export function toUi(raw: bigint | string, m: MintInfo): number {
  return (Number(raw) / 10 ** m.decimals) * m.multiplier;
}

export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
