// Live recorder: proves the forecast in public, one market closure at a time.
//
//   node scripts/live.mjs            record a snapshot (if the market is closed) and score finished closures
//   node scripts/live.mjs --dry-run  print what would be written, write nothing
//
// While the US market is closed, every run appends a snapshot of all forecasts to
// data/live/<open date>.json. After the open, the closure is scored against the real opening
// gap, at the 03:30 ET checkpoint (before pre-market) and just before the open.
// Runs hourly in GitHub Actions; the git history timestamps every forecast before the open.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STOCKS } from "../lib/config.ts";
import {
  candlesPerShare,
  computeForecast,
  extraPools,
  parseCandles,
  parseDailyBars,
  parseMintScale,
  parsePools,
  parseXStocks,
  perShare,
} from "../lib/forecast.ts";
import { marketState } from "../lib/market.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = process.env.LIVE_DIR || join(ROOT, "data", "live"); // LIVE_DIR: for tests
const DRY = process.argv.includes("--dry-run");
const BIG_GAP = 0.005; // direction is only counted for gaps of at least 0.5 %

if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));
const KEY = process.env.COINGECKO_API_KEY?.trim();
if (!KEY) {
  console.error("COINGECKO_API_KEY is not set");
  process.exit(1);
}

async function getJson(url, headers = {}, init = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: { accept: "application/json", ...headers, ...init.headers } });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      if (attempt === 3) throw new Error(`${url.split("?")[0]}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw new Error(`${url.split("?")[0]}: failed after retries`);
}

// Scaled-UI multiplier of each xStock mint (CoinGecko prices raw units; we work per share)
const scales = {};
async function mintScale(ticker, mint) {
  try {
    const j = await getJson("https://api.mainnet-beta.solana.com", {}, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed" }] }),
    });
    scales[ticker] = parseMintScale(j.result);
  } catch {
    /* fall back to the recorded scale, if any */
  }
  return scales[ticker] ?? null;
}

const cg = (path) => getJson(`https://pro-api.coingecko.com/api/v3${path}`, { "x-cg-pro-api-key": KEY });

const barsCache = new Map();
const dailyBars = (ticker) => {
  if (!barsCache.has(ticker)) barsCache.set(ticker, fetchDailyBars(ticker));
  return barsCache.get(ticker);
};

async function fetchDailyBars(ticker) {
  for (const host of ["query1", "query2"]) {
    try {
      const j = await getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${ticker}?range=1mo&interval=1d`, {
        "User-Agent": "Mozilla/5.0",
      });
      const parsed = parseDailyBars(j);
      if (parsed.bars.length) return parsed;
    } catch {
      /* try the next host */
    }
  }
  return null;
}

const round = (x, d = 6) => (x === undefined || x === null ? null : +x.toFixed(d));
const fileFor = (openDate) => join(LIVE, `${openDate}.json`);
const load = (f) => JSON.parse(readFileSync(f, "utf8"));
function save(f, data) {
  if (DRY) return console.log(`[dry-run] would write ${f}`);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(data, null, 1) + "\n");
}

// ---------- 1. snapshot while the market is closed ----------

async function snapshot(now, market) {
  const xstocks = parseXStocks(await cg("/rwas/issuers/xstocks-ecosystem"));
  const rows = {};
  await Promise.all(
    STOCKS.map(async ({ ticker }) => {
      const x = xstocks.get(ticker);
      if (!x) return;
      try {
        const rawPools = parsePools(await cg(`/onchain/networks/solana/tokens/${x.mint}/pools?page=1`), x.mint);
        if (!rawPools[0]) return;
        const [candlesJson, ref, scale] = await Promise.all([
          cg(`/onchain/networks/solana/pools/${rawPools[0].address}/ohlcv/hour?aggregate=1&limit=120&token=base`),
          dailyBars(ticker),
          mintScale(ticker, x.mint),
        ]);
        const others = {};
        for (const p of extraPools(rawPools)) {
          try {
            others[p.address] = candlesPerShare(parseCandles(await cg(`/onchain/networks/solana/pools/${p.address}/ohlcv/hour?aggregate=1&limit=120&token=base`)), scale);
          } catch {
            /* the weighted price works with fewer pools */
          }
        }
        const { pools, candles } = perShare(rawPools, parseCandles(candlesJson), scale, now);
        const bar = ref?.bars.find((b) => b.date === market.lastCloseDate);
        const f = computeForecast(pools, candles, bar ? { close: bar.close } : null, market, now, others);
        rows[ticker] = {
          tokenPrice: round(f.tokenPrice),
          tokenPriceAtClose: round(f.tokenPriceAtClose),
          movePct: round(f.movePct),
          refClose: round(f.refClose, 4),
          impliedOpen: round(f.impliedOpen, 4),
          confidence: f.movePct === undefined ? null : f.confidence,
          volumeSinceCloseUsd: Math.round(f.volumeSinceCloseUsd),
          pool: f.pool.address,
          poolsUsed: f.poolsUsed,
        };
      } catch (e) {
        rows[ticker] = { error: e.message };
      }
    }),
  );

  const file = fileFor(market.nextOpenDate);
  const session = existsSync(file)
    ? load(file)
    : {
        openDate: market.nextOpenDate,
        closeDate: market.lastCloseDate,
        close: new Date(market.lastClose).toISOString(),
        open: new Date(market.nextOpen).toISOString(),
        earlyCheckpoint: new Date(market.nextEarlyCheckpoint).toISOString(),
        kind: market.nextOpen - market.lastClose > 30 * 3600_000 ? "weekend" : "overnight",
        snapshots: [],
        result: null,
      };
  session.snapshots.push({ at: new Date(now).toISOString(), phase: market.phase, rows });
  save(file, session);
  const ok = Object.values(rows).filter((r) => r.movePct != null).length;
  console.log(`snapshot ${market.nextOpenDate}: ${ok}/${STOCKS.length} forecasts, ${session.snapshots.length} snapshots so far`);
}

// ---------- 2. score closures whose open has passed ----------

function lastSnapshotBefore(snapshots, iso) {
  const t = Date.parse(iso);
  return snapshots.filter((s) => Date.parse(s.at) <= t).at(-1) ?? null;
}

function scoreOne(snap, ticker, actual) {
  const r = snap?.rows?.[ticker];
  if (!r || r.movePct == null) return null;
  return {
    at: snap.at,
    predicted: r.movePct,
    confidence: r.confidence,
    errorBp: round(Math.abs(actual - r.movePct) * 1e4, 1),
    baselineErrorBp: round(Math.abs(actual) * 1e4, 1),
    directionHit: Math.abs(actual) >= BIG_GAP ? Math.sign(r.movePct) === Math.sign(actual) : null,
  };
}

async function settle(now) {
  if (!existsSync(LIVE)) return;
  const open = readdirSync(LIVE).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));
  for (const name of open) {
    const file = join(LIVE, name);
    const s = load(file);
    // wait 15 minutes after the open so the daily bar has its opening price
    if (s.result || Date.parse(s.open) + 15 * 60_000 > now) continue;

    const tickers = {};
    let missing = 0;
    for (const { ticker } of STOCKS) {
      const ref = await dailyBars(ticker);
      const prev = ref?.bars.find((b) => b.date === s.closeDate);
      const cur = ref?.bars.find((b) => b.date === s.openDate);
      if (!prev || !cur) {
        missing++;
        continue;
      }
      const actual = cur.open / prev.close - 1;
      tickers[ticker] = {
        officialClose: round(prev.close, 4),
        officialOpen: round(cur.open, 4),
        actualGap: round(actual),
        early: scoreOne(lastSnapshotBefore(s.snapshots, s.earlyCheckpoint), ticker, actual),
        preOpen: scoreOne(lastSnapshotBefore(s.snapshots, s.open), ticker, actual),
      };
    }
    if (missing > STOCKS.length / 2) {
      console.log(`settle ${s.openDate}: opening prices not available yet (${missing} missing), retry next run`);
      continue;
    }
    s.result = { scoredAt: new Date(now).toISOString(), tickers, summary: summarize(Object.values(tickers)) };
    save(file, s);
    console.log(`settled ${s.openDate}:`, JSON.stringify(s.result.summary));
  }
  writeSummary();
}

function summarize(list) {
  const out = {};
  for (const key of ["early", "preOpen"]) {
    const scored = list.map((t) => t[key]).filter(Boolean);
    const dir = scored.filter((x) => x.directionHit !== null);
    const mean = (f) => (scored.length ? round(scored.reduce((a, x) => a + f(x), 0) / scored.length, 1) : null);
    out[key] = {
      n: scored.length,
      maeModelBp: mean((x) => x.errorBp),
      maeBaselineBp: mean((x) => x.baselineErrorBp),
      directionHits: dir.filter((x) => x.directionHit).length,
      directionCounted: dir.length,
    };
  }
  return out;
}

function writeSummary() {
  const sessions = readdirSync(LIVE)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => load(join(LIVE, f)))
    .filter((s) => s.result);
  const all = sessions.flatMap((s) => Object.values(s.result.tickers));
  const summary = {
    updatedAt: new Date().toISOString(),
    closures: sessions.map((s) => ({ openDate: s.openDate, kind: s.kind, ...s.result.summary })),
    overall: summarize(all),
  };
  save(join(LIVE, "summary.json"), summary);
}

// ---------- 3. official closes as a fallback for the app ----------
// Some hosts block Yahoo from cloud IPs. The app falls back to these closes (updated hourly with
// every bot commit). Only finished sessions are stored, so the file changes once a day.

async function writeReference(market) {
  const file = join(LIVE, "reference.json");
  const prev = existsSync(file) ? load(file) : { tickers: {} };
  if (!Object.keys(scales).length) {
    // market open: no snapshot ran, read the multipliers here
    const xstocks = parseXStocks(await cg("/rwas/issuers/xstocks-ecosystem"));
    for (const { ticker } of STOCKS) {
      const x = xstocks.get(ticker);
      if (x) await mintScale(ticker, x.mint);
    }
  }
  const tickers = {};
  for (const { ticker } of STOCKS) {
    const ref = await dailyBars(ticker);
    const bars = ref?.bars.filter((b) => b.date <= market.lastCloseDate).slice(-25);
    const fresh = bars?.length ? bars.map((b) => ({ date: b.date, open: round(b.open, 4), close: round(b.close, 4) })) : null;
    tickers[ticker] = fresh ?? prev.tickers[ticker] ?? [];
  }
  const allScales = { ...prev.scales, ...scales };
  if (JSON.stringify(tickers) === JSON.stringify(prev.tickers) && JSON.stringify(allScales) === JSON.stringify(prev.scales ?? {})) return;
  save(file, {
    source: "Yahoo Finance daily bars and Solana mint multipliers, recorded by scripts/live.mjs",
    updatedAt: new Date().toISOString(),
    tickers,
    scales: allScales,
  });
}

// ---------- main ----------

const now = Date.now();
const market = marketState(now);
console.log(`now ${new Date(now).toISOString()} · phase ${market.phase} · next open ${market.nextOpenDate}`);
if (market.phase !== "open") await snapshot(now, market);
await settle(now);
await writeReference(market);
