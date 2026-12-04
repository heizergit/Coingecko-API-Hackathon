export const pct = (x: number | undefined, digits = 2) =>
  x === undefined || !Number.isFinite(x) ? "–" : `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x * 100).toFixed(digits)} %`;

export const price = (x: number | undefined) =>
  x === undefined || !Number.isFinite(x) ? "–" : `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const usdCompact = (x: number | undefined) =>
  x === undefined || !Number.isFinite(x)
    ? "–"
    : `$${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(x)}`;

const et = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const etTime = (ms: number) => `${et.format(new Date(ms))} ET`;

export const sign = (x: number | undefined) => (x === undefined ? "flat" : x > 0.0005 ? "up" : x < -0.0005 ? "down" : "flat");
