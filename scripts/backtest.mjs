// Rückrechnung: Sagt der Onchain-Preis tokenisierter Aktien (xStocks auf Solana)
// die Eröffnungslücke der echten Aktie voraus?
//
// Aufruf: node scripts/backtest.mjs [ausgabe.json]
//
// Datenquellen:
//   - xStocks-Liste und Onchain-Kerzen: CoinGecko Pro API (COINGECKO_API_KEY in .env).
//     Ohne Schlüssel: GeckoTerminal-API ohne Schlüssel, nur ca. 6 Monate Historie.
//   - Eröffnung/Schluss der echten Aktie: Yahoo-Tageskurse (nur für diese Prüfung)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));
const KEY = process.env.COINGECKO_API_KEY?.trim() || null;
const ONCHAIN = KEY ? "https://pro-api.coingecko.com/api/v3/onchain" : "https://api.geckoterminal.com/api/v2";
const CG_HEADERS = KEY ? { "x-cg-pro-api-key": KEY } : {};
const GAP_MS = KEY ? 150 : 2200; // Analyst: 500 Aufrufe/Minute; ohne Schlüssel: 30/Minute
const CACHE = join(ROOT, "data", "cache");
mkdirSync(CACHE, { recursive: true });

const TICKERS = ["NVDA", "TSLA", "GOOGL", "AAPL", "AMZN", "META", "MSFT", "MSTR", "CRCL", "COIN", "HOOD", "SPY", "QQQ"];
const START = Date.UTC(2025, 6, 1) / 1000; // 1. Juli 2025
const HOUR = 3600;
const ROBUST = process.env.ROBUST === "1"; // ROBUST=1: Median der letzten 3 Stunden (getestet: hinkt hinterher, schlechter)
// Verkürzte Handelstage (Schluss 13:00 ET)
const HALF_DAYS = new Set(["2025-07-03", "2025-11-28", "2025-12-24", "2026-11-27", "2026-12-24"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastGt = 0;

async function getJson(url, { cacheKey, gt = false, headers = {} } = {}) {
  const file = cacheKey ? join(CACHE, cacheKey.replace(/[^a-zA-Z0-9._-]/g, "_") + ".json") : null;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  for (let attempt = 0; attempt < 4; attempt++) {
    if (gt) {
      const wait = lastGt + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastGt = Date.now();
    }
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", ...headers } });
    if (res.status === 429) { await sleep(15000); continue; }
    if (!res.ok) throw new Error(`${res.status} ${url.split("?")[0]}`); // ohne Query: kein Schlüssel im Log
    const json = await res.json();
    if (file) writeFileSync(file, JSON.stringify(json));
    return json;
  }
  throw new Error(`Rate limit: ${url}`);
}

function mintFor(xstocks, ticker) {
  const sym = ticker.toLowerCase() + "x";
  const tok = (xstocks.tokens || []).find((t) => t.symbol?.toLowerCase() === sym && t.platforms?.solana);
  return tok?.platforms.solana ?? null;
}

async function topPool(mint) {
  const j = await getJson(`${ONCHAIN}/networks/solana/tokens/${mint}/pools?page=1`, { cacheKey: `pools_${mint}`, gt: true, headers: CG_HEADERS });
  const pools = (j.data || [])
    .filter((p) => p.relationships?.base_token?.data?.id === `solana_${mint}`)
    .map((p) => ({ address: p.attributes.address, name: p.attributes.name, dex: p.relationships?.dex?.data?.id, reserve: +p.attributes.reserve_in_usd, vol24: +p.attributes.volume_usd?.h24 }))
    .sort((a, b) => b.reserve - a.reserve);
  return pools[0] ?? null;
}

async function hourlyCandles(pool) {
  const out = new Map();
  let before = Math.floor(Date.now() / 1000);
  for (let page = 0; page < 15; page++) {
    const url = `${ONCHAIN}/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=1000&token=base&before_timestamp=${before}`;
    let j;
    try {
      j = await getJson(url, { cacheKey: `ohlcv_${pool}_${before - (before % 86400)}`, gt: true, headers: CG_HEADERS });
    } catch (e) {
      // Ohne Schlüssel endet die Historie nach ca. 6 Monaten mit 401. Mit Analyst-Schlüssel reicht sie bis 2021.
      if (String(e.message).startsWith("401")) break;
      throw e;
    }
    const list = j.data?.attributes?.ohlcv_list ?? [];
    if (!list.length) break;
    for (const [ts, o, h, l, c, v] of list) out.set(ts, { ts, c, v });
    const oldest = Math.min(...list.map((r) => r[0]));
    if (oldest <= START || oldest >= before) break;
    before = oldest;
  }
  return [...out.values()].sort((a, b) => a.ts - b.ts);
}

async function dailyBars(ticker) {
  const now = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?period1=${START - 7 * 86400}&period2=${now}&interval=1d`;
  const j = await getJson(url, { cacheKey: `yahoo_${ticker}_${now - (now % 86400)}` });
  const r = j.chart.result[0];
  const q = r.indicators.quote[0];
  const bars = r.timestamp.map((ts, i) => ({ ts, open: q.open[i], close: q.close[i] }))
    .filter((b) => b.open != null && b.close != null);
  // Heutiger Balken ist evtl. unvollständig: Schluss nur verwenden, wenn die Sitzung vorbei ist.
  return bars.filter((b) => b.ts >= START);
}

// Schlusskurs der letzten Stundenkerze, die spätestens zu `t` endet, aber nicht älter als `maxAge` ist.
function priceAt(candles, t, maxAge) {
  let lo = 0, hi = candles.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].ts + HOUR <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (idx < 0) return null;
  const c = candles[idx];
  if (t - (c.ts + HOUR) > maxAge) return null;
  if (!ROBUST) return c.c;
  // Median der Schlusskurse der letzten 3 Stunden: eine einzelne Ausreißer-Kerze verschiebt das Signal nicht.
  const win = [];
  for (let k = idx; k >= 0 && candles[k].ts + HOUR > t - 3 * HOUR; k--) win.push(candles[k].c);
  win.sort((x, y) => x - y);
  return win[win.length >> 1];
}

function volumeBetween(candles, a, b) {
  return candles.filter((c) => c.ts >= a && c.ts + HOUR <= b).reduce((s, c) => s + c.v, 0);
}

const day = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);

function evaluate(ticker, bars, candles) {
  const rows = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1], cur = bars[i];
    const closeTs = prev.ts + (HALF_DAYS.has(day(prev.ts)) ? 3.5 : 6.5) * HOUR;
    const openTs = cur.ts;
    if (closeTs * 1000 > Date.now() || openTs * 1000 > Date.now()) continue;
    const pClose = priceAt(candles, closeTs, 3 * HOUR);
    const pPre = priceAt(candles, openTs, 6 * HOUR);        // direkt vor Eröffnung
    const pEarly = priceAt(candles, openTs - 6 * HOUR, 6 * HOUR); // 3:30 ET, vor dem vorbörslichen Handel
    if (pClose == null) continue;
    const actual = cur.open / prev.close - 1;
    rows.push({
      ticker,
      from: day(prev.ts),
      to: day(cur.ts),
      kind: (openTs - closeTs) / HOUR > 30 ? "weekend" : "overnight",
      closedVolumeUsd: Math.round(volumeBetween(candles, closeTs, openTs)),
      premiumAtClose: pClose / prev.close - 1,
      actual,
      predPre: pPre == null ? null : pPre / pClose - 1,
      predEarly: pEarly == null ? null : pEarly / pClose - 1,
    });
  }
  return rows;
}

function stats(rows, key) {
  const r = rows.filter((x) => x[key] != null);
  if (!r.length) return null;
  const n = r.length;
  const mean = (f) => r.reduce((s, x) => s + f(x), 0) / n;
  const maeBase = mean((x) => Math.abs(x.actual));
  const maeModel = mean((x) => Math.abs(x.actual - x[key]));
  const big = r.filter((x) => Math.abs(x.actual) >= 0.005);
  const hits = big.filter((x) => Math.sign(x[key]) === Math.sign(x.actual)).length;
  const mx = mean((x) => x[key]), my = mean((x) => x.actual);
  let sxy = 0, sxx = 0, syy = 0;
  for (const x of r) { const dx = x[key] - mx, dy = x.actual - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return {
    n,
    maeBaselineBp: +(maeBase * 1e4).toFixed(1),
    maeModelBp: +(maeModel * 1e4).toFixed(1),
    errorReductionPct: +((1 - maeModel / maeBase) * 100).toFixed(1),
    directionHitPct: big.length ? +((hits / big.length) * 100).toFixed(1) : null,
    gapsOver50bp: big.length,
    corr: sxx && syy ? +(sxy / Math.sqrt(sxx * syy)).toFixed(3) : null,
    slope: sxx ? +(sxy / sxx).toFixed(3) : null,
  };
}

function summarize(rows) {
  const out = {};
  for (const key of ["predPre", "predEarly"]) {
    out[key] = {
      all: stats(rows, key),
      weekend: stats(rows.filter((x) => x.kind === "weekend"), key),
      overnight: stats(rows.filter((x) => x.kind === "overnight"), key),
      closedVolUnder10k: stats(rows.filter((x) => x.closedVolumeUsd < 10_000), key),
      closedVol10kTo100k: stats(rows.filter((x) => x.closedVolumeUsd >= 10_000 && x.closedVolumeUsd < 100_000), key),
      closedVolOver100k: stats(rows.filter((x) => x.closedVolumeUsd >= 100_000), key),
    };
  }
  return out;
}

async function main() {
  const [outPath = join(ROOT, "data", "backtest.json")] = process.argv.slice(2);
  console.log(KEY ? "CoinGecko Pro API (mit Schlüssel)" : "Ohne Schlüssel: GeckoTerminal, Historie begrenzt");
  const xstocks = KEY
    ? await getJson("https://pro-api.coingecko.com/api/v3/rwas/issuers/xstocks-ecosystem", { cacheKey: `xstocks_${day(Date.now() / 1000)}`, headers: CG_HEADERS })
    : await getJson("https://api.coingecko.com/api/v3/rwas/issuers/xstocks-ecosystem", { cacheKey: `xstocks_${day(Date.now() / 1000)}` });

  const all = [], perTicker = {};
  for (const t of TICKERS) {
    try {
      const mint = mintFor(xstocks, t);
      if (!mint) { console.log(`${t}: keine Solana-Adresse`); continue; }
      const pool = await topPool(mint);
      if (!pool) { console.log(`${t}: kein Pool`); continue; }
      const [candles, bars] = [await hourlyCandles(pool.address), await dailyBars(t)];
      const rows = evaluate(t, bars, candles);
      all.push(...rows);
      perTicker[t] = { mint, pool, candles: candles.length, firstCandle: candles[0] && day(candles[0].ts), ...summarize(rows) };
      const s = perTicker[t].predPre.all;
      console.log(`${t}: Pool ${pool.name} (${pool.dex}, $${Math.round(pool.reserve).toLocaleString("en")}), ${candles.length} Kerzen ab ${perTicker[t].firstCandle}, ${rows.length} Pausen` +
        (s ? ` | Fehler ${s.maeBaselineBp} -> ${s.maeModelBp} bp (${s.errorReductionPct}%), Richtung ${s.directionHitPct}%` : ""));
    } catch (e) {
      console.log(`${t}: Fehler ${e.message}`);
    }
  }
  const result = { generatedAt: new Date().toISOString(), overall: summarize(all), perTicker, rows: all };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(result, null, 2));

  // Kompakte Trefferbilanz je Aktie, die die App anzeigt
  const pick = (s) => s && { n: s.n, directionHitPct: s.directionHitPct, errorReductionPct: s.errorReductionPct, maeBaselineBp: s.maeBaselineBp, maeModelBp: s.maeModelBp };
  const track = {
    generatedAt: result.generatedAt,
    method: "Onchain move of the largest Solana pool from the official close to 03:30 ET (before pre-market) vs. the actual opening gap. Baseline: open = last close.",
    overall: { early: pick(result.overall.predEarly.all), earlyWeekend: pick(result.overall.predEarly.weekend), preOpen: pick(result.overall.predPre.all) },
    perTicker: Object.fromEntries(Object.entries(perTicker).map(([t, v]) => [t, {
      since: v.firstCandle, early: pick(v.predEarly.all), earlyWeekend: pick(v.predEarly.weekend), preOpen: pick(v.predPre.all),
      // last 12 closures, so every number on the detail page can be checked case by case
      recent: all.filter((r) => r.ticker === t).slice(-12).reverse().map((r) => ({
        closeDate: r.from, openDate: r.to, kind: r.kind, early: r.predEarly, preOpen: r.predPre, actual: r.actual, closedVolumeUsd: r.closedVolumeUsd,
      })),
    }])),
  };
  writeFileSync(join(ROOT, "data", "track-record.json"), JSON.stringify(track, null, 2));
  console.log("\nGESAMT", JSON.stringify(result.overall, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
