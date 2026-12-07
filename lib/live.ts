import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MintScale } from "./forecast.ts";

// Reads what the live recorder (scripts/live.mjs, GitHub Actions) commits to data/live/.
// Deployed copies update with every bot commit (each push redeploys).

const DIR = join(process.cwd(), "data", "live");

export interface LiveScore {
  at: string;
  predicted: number;
  confidence: string | null;
  errorBp: number;
  baselineErrorBp: number;
  directionHit: boolean | null;
}

export interface LiveTickerResult {
  officialClose: number;
  officialOpen: number;
  actualGap: number;
  early: LiveScore | null;
  preOpen: LiveScore | null;
}

export interface LiveSnapshotRow {
  tokenPrice?: number | null;
  movePct?: number | null;
  impliedOpen?: number | null;
  confidence?: string | null;
  volumeSinceCloseUsd?: number;
  error?: string;
}

export interface LiveSession {
  openDate: string;
  closeDate: string;
  close: string;
  open: string;
  earlyCheckpoint: string;
  kind: "weekend" | "overnight";
  snapshots: { at: string; phase: string; rows: Record<string, LiveSnapshotRow> }[];
  result: null | { scoredAt: string; tickers: Record<string, LiveTickerResult>; summary: LiveSummaryStats };
}

export interface LiveStats {
  n: number;
  maeModelBp: number | null;
  maeBaselineBp: number | null;
  directionHits: number;
  directionCounted: number;
}

export interface LiveSummaryStats {
  early: LiveStats;
  preOpen: LiveStats;
}

export interface LiveSummary {
  updatedAt: string;
  closures: ({ openDate: string; kind: string } & LiveSummaryStats)[];
  overall: LiveSummaryStats;
}

function read<T>(file: string): T | null {
  const path = join(DIR, file);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

export function getLiveSummary(): LiveSummary | null {
  return read<LiveSummary>("summary.json");
}

export function getLiveSession(openDate: string): LiveSession | null {
  return read<LiveSession>(`${openDate}.json`);
}

/** Scored closures for one stock, newest first */
export function getLiveHistory(ticker: string): (LiveTickerResult & { openDate: string; closeDate: string; kind: string })[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .reverse()
    .map((f) => read<LiveSession>(f))
    .flatMap((s) => {
      const r = s?.result?.tickers[ticker];
      return s && r ? [{ ...r, openDate: s.openDate, closeDate: s.closeDate, kind: s.kind }] : [];
    });
}

/** Official daily bars as last recorded by the bot (fallback when Yahoo is not reachable) */
export function getRecordedBars(ticker: string): { date: string; open: number; close: number }[] {
  return read<{ tickers: Record<string, { date: string; open: number; close: number }[]> }>("reference.json")?.tickers[ticker] ?? [];
}

/** Scaled-UI multiplier of a stock's mint as last recorded by the bot (fallback when the RPC is not reachable) */
export function getRecordedScale(ticker: string): MintScale | null {
  return read<{ scales?: Record<string, MintScale> }>("reference.json")?.scales?.[ticker] ?? null;
}

/** Date of the first recorded closure (the live record starts there) */
export function getLiveSince(): string | null {
  if (!existsSync(DIR)) return null;
  const files = readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  return files[0]?.slice(0, 10) ?? null;
}
