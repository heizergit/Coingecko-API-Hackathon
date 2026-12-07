import { NextResponse, type NextRequest } from "next/server";
import { getXStocks } from "@/lib/coingecko";
import { multiplierAt } from "@/lib/forecast";
import { BASE58, getMintScale, getTokenBalance } from "@/lib/solana";

// Read-only helper for the trade panel. Only USDC and the tracked xStocks are allowed, so this is
// not an open RPC proxy.
//   GET /api/solana?mint=<mint>                       → { decimals, multiplier }
//   GET /api/solana?owner=<wallet>&mints=<a>,<b>      → { balances: { <mint>: "<raw amount>" } }

export const dynamic = "force-dynamic";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

async function allowed(mint: string) {
  if (mint === USDC) return true;
  return [...(await getXStocks()).values()].some((x) => x.mint === mint);
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  try {
    const mint = q.get("mint");
    if (mint) {
      if (!BASE58.test(mint) || !(await allowed(mint))) return NextResponse.json({ error: "Mint not allowed" }, { status: 400 });
      const s = await getMintScale(mint);
      return NextResponse.json(
        { decimals: s.decimals, multiplier: multiplierAt(s, Date.now() / 1000) },
        { headers: { "Cache-Control": "public, max-age=300" } },
      );
    }

    const owner = q.get("owner");
    const mints = (q.get("mints") ?? "").split(",").filter(Boolean).slice(0, 2);
    if (!owner || !BASE58.test(owner) || !mints.length) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    for (const m of mints) {
      if (!BASE58.test(m) || !(await allowed(m))) return NextResponse.json({ error: "Mint not allowed" }, { status: 400 });
    }
    const entries = await Promise.all(mints.map(async (m) => [m, await getTokenBalance(owner, m)] as const));
    return NextResponse.json({ balances: Object.fromEntries(entries) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "RPC failed" }, { status: 502 });
  }
}
