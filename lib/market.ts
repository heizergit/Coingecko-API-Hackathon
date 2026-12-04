// US equity market calendar (NYSE/Nasdaq regular session), all times in America/New_York.

export type MarketPhase = "open" | "pre" | "post" | "overnight" | "weekend" | "holiday";

const TZ = "America/New_York";

// NYSE full-day holidays
const HOLIDAYS = new Set([
  "2025-12-25",
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
  "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

// Early close at 13:00 ET
const HALF_DAYS = new Set(["2025-12-24", "2026-11-27", "2026-12-24", "2027-11-26"]);

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
});

interface EtParts { date: string; y: number; m: number; d: number; hour: number; minute: number; weekday: string }

export function etParts(ms: number): EtParts {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const y = +p.year, m = +p.month, d = +p.day;
  return { date: `${p.year}-${p.month}-${p.day}`, y, m, d, hour: +p.hour, minute: +p.minute, weekday: p.weekday };
}

/** UTC milliseconds for a wall-clock time in New York (handles EST/EDT). */
export function etToUtc(date: string, hour: number, minute: number): number {
  const [y, m, d] = date.split("-").map(Number);
  for (const offset of [4, 5]) {
    const ms = Date.UTC(y, m - 1, d, hour + offset, minute);
    const p = etParts(ms);
    if (p.date === date && p.hour === hour && p.minute === minute) return ms;
  }
  return Date.UTC(y, m - 1, d, hour + 5, minute);
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function isWeekend(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 || wd === 6;
}

export function isTradingDay(date: string): boolean {
  return !isWeekend(date) && !HOLIDAYS.has(date);
}

export function sessionFor(date: string): { open: number; close: number } {
  return {
    open: etToUtc(date, 9, 30),
    close: HALF_DAYS.has(date) ? etToUtc(date, 13, 0) : etToUtc(date, 16, 0),
  };
}

export interface MarketState {
  phase: MarketPhase;
  /** Close of the most recent completed regular session (UTC ms) */
  lastClose: number;
  lastCloseDate: string;
  /** Next regular session open (UTC ms); while open, the next day's open */
  nextOpen: number;
  nextOpenDate: string;
  /** Close of the session in progress, if open */
  currentClose?: number;
  /** 03:30 ET before the next open: our "before pre-market" checkpoint */
  nextEarlyCheckpoint: number;
}

export function marketState(now = Date.now()): MarketState {
  const today = etParts(now).date;

  // most recent completed session
  let d = today;
  for (let i = 0; i < 15; i++) {
    if (isTradingDay(d) && sessionFor(d).close <= now) break;
    d = addDays(d, -1);
  }
  const lastCloseDate = d;
  const lastClose = sessionFor(d).close;

  // next session open strictly after now
  let n = today;
  for (let i = 0; i < 15; i++) {
    if (isTradingDay(n) && sessionFor(n).open > now) break;
    n = addDays(n, 1);
  }
  const nextOpenDate = n;
  const nextOpen = sessionFor(n).open;

  let phase: MarketPhase;
  let currentClose: number | undefined;
  if (isTradingDay(today)) {
    const s = sessionFor(today);
    const pre = etToUtc(today, 4, 0);
    const post = etToUtc(today, 20, 0);
    if (now >= s.open && now < s.close) { phase = "open"; currentClose = s.close; }
    else if (now >= pre && now < s.open) phase = "pre";
    else if (now >= s.close && now < post) phase = "post";
    else phase = "overnight";
  } else {
    phase = HOLIDAYS.has(today) ? "holiday" : "weekend";
  }
  // From Friday's close until Monday's pre-market, treat as weekend (multi-day gap)
  if ((phase === "post" || phase === "overnight") && nextOpen - lastClose > 30 * 3600_000) {
    phase = isWeekend(today) || etParts(now).weekday === "Fri" ? "weekend" : "holiday";
  }

  return {
    phase, lastClose, lastCloseDate, nextOpen, nextOpenDate, currentClose,
    nextEarlyCheckpoint: etToUtc(nextOpenDate, 3, 30),
  };
}

export const PHASE_LABEL: Record<MarketPhase, string> = {
  open: "Market open",
  pre: "Pre-market",
  post: "After hours",
  overnight: "Overnight",
  weekend: "Weekend",
  holiday: "Holiday",
};
