"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export interface ChartSeries {
  name: string;
  /** CSS color (a custom property from globals.css) */
  color: string;
  kind: "line" | "dots";
  points: { t: number; v: number }[];
}

interface Props {
  series: ChartSeries[];
  format: "usd" | "pct";
  ariaLabel: string;
  /** shaded time ranges, e.g. US regular sessions */
  bands?: { from: number; to: number }[];
  bandLabel?: string;
  /** vertical reference lines */
  markers?: { t: number; label: string }[];
  zeroLine?: boolean;
  height?: number;
}

const PAD = { top: 12, right: 16, bottom: 28, left: 64 };

const etFmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...opts });
const dayParts = etFmt({ weekday: "short", day: "numeric" });
const dayLabel = { format: (t: number) => { const p = Object.fromEntries(dayParts.formatToParts(t).map((x) => [x.type, x.value])); return `${p.weekday} ${p.day}`; } };
const hourLabel = etFmt({ hour: "numeric" });
const fullLabel = etFmt({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function fmtValue(v: number, format: Props["format"]) {
  if (format === "pct") return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v * 100).toFixed(2)} %`;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function niceTicks(min: number, max: number, count = 4) {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

export function LineChart({ series, format, ariaLabel, bands = [], bandLabel, markers = [], zeroLine, height = 260 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = useMemo(() => series.flatMap((s) => s.points), [series]);
  const geo = useMemo(() => {
    const ts = all.map((p) => p.t);
    const vs = all.map((p) => p.v);
    if (zeroLine) vs.push(0);
    const x0 = Math.min(...ts), x1 = Math.max(...ts);
    let y0 = Math.min(...vs), y1 = Math.max(...vs);
    const pad = (y1 - y0) * 0.08 || Math.abs(y1) * 0.01 || 0.01;
    y0 -= pad;
    y1 += pad;
    const iw = width - PAD.left - PAD.right, ih = height - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + ((t - x0) / (x1 - x0 || 1)) * iw;
    const y = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0 || 1)) * ih;
    // x ticks: day boundaries for multi-day ranges, every 3 h for short ones
    const xticks: { t: number; label: string }[] = [];
    const short = x1 - x0 < 36 * 3600_000;
    const stepMs = short ? 3 * 3600_000 : 3600_000;
    for (let t = Math.ceil(x0 / 3600_000) * 3600_000; t <= x1; t += stepMs) {
      const h = Number(etFmt({ hour: "numeric", hourCycle: "h23" }).format(t));
      if (short ? h % 3 === 0 : h === 0) xticks.push({ t, label: short ? hourLabel.format(t) : dayLabel.format(t) });
    }
    return { x, y, x0, x1, iw, ih, yticks: niceTicks(y0, y1), y0, y1, xticks };
  }, [all, width, height, zeroLine]);

  // the crosshair snaps to the times of the first series
  const base = series[0]?.points ?? [];
  if (!base.length) return null;

  function nearest(points: { t: number; v: number }[], t: number, maxGap = Infinity) {
    let best: { t: number; v: number } | undefined;
    for (const p of points) if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    return best && Math.abs(best.t - t) <= maxGap ? best : undefined;
  }

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const t = geo.x0 + ((px - PAD.left) / geo.iw) * (geo.x1 - geo.x0);
    let i = 0;
    base.forEach((p, k) => {
      if (Math.abs(p.t - t) < Math.abs(base[i].t - t)) i = k;
    });
    setHover(i);
  }

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(base.length - 1, Math.max(0, (h ?? base.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  }

  const hp = hover !== null ? base[hover] : null;
  const readout = hp
    ? series
        .map((s) => ({ s, p: s.kind === "dots" ? nearest(s.points, hp.t, 90 * 60_000) : nearest(s.points, hp.t) }))
        .filter((r) => r.p)
    : [];
  const tipLeft = hp ? Math.min(Math.max(geo.x(hp.t) + 12, 0), width - 190) : 0;

  return (
    <figure className="chart">
      <div className="legend" aria-hidden="true">
        {series.map((s) => (
          <span key={s.name}>
            {s.kind === "line" ? <i className="key-line" style={{ background: s.color }} /> : <i className="key-dot" style={{ background: s.color }} />}
            {s.name}
          </span>
        ))}
        {bandLabel && bands.length > 0 && (
          <span>
            <i className="key-band" />
            {bandLabel}
          </span>
        )}
      </div>
      <div className="chart-box" ref={wrap}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: "100%", height: "auto" }}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(base.length - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        >
          {bands.map((b, i) => (
            <rect key={i} x={geo.x(b.from)} y={PAD.top} width={Math.max(1, geo.x(b.to) - geo.x(b.from))} height={geo.ih} className="band" />
          ))}
          {geo.yticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={geo.y(v)} y2={geo.y(v)} className={zeroLine && v === 0 ? "zero" : "grid"} />
              <text x={PAD.left - 8} y={geo.y(v)} className="tick" textAnchor="end" dominantBaseline="middle">
                {format === "pct" ? `${(v * 100).toFixed(Math.abs(geo.y1 - geo.y0) < 0.02 ? 1 : 0)}%` : `$${v.toLocaleString("en-US")}`}
              </text>
            </g>
          ))}
          {geo.xticks.map((t) => (
            <text key={t.t} x={geo.x(t.t)} y={height - 8} className="tick" textAnchor="middle">
              {t.label}
            </text>
          ))}
          {markers.filter((m) => m.t >= geo.x0 && m.t <= geo.x1).map((m) => (
            <g key={m.label}>
              <line x1={geo.x(m.t)} x2={geo.x(m.t)} y1={PAD.top} y2={PAD.top + geo.ih} className="marker" />
              <text x={geo.x(m.t) + 4} y={PAD.top + 10} className="tick">
                {m.label}
              </text>
            </g>
          ))}
          {series.map((s) =>
            s.kind === "line" ? (
              <path
                key={s.name}
                d={s.points.map((p, i) => `${i ? "L" : "M"}${geo.x(p.t).toFixed(1)},${geo.y(p.v).toFixed(1)}`).join("")}
                fill="none"
                style={{ stroke: s.color }}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : (
              s.points.map((p) => <circle key={`${s.name}${p.t}`} cx={geo.x(p.t)} cy={geo.y(p.v)} r={4.5} style={{ fill: s.color }} className="ring" />)
            ),
          )}
          {hp && (
            <g>
              <line x1={geo.x(hp.t)} x2={geo.x(hp.t)} y1={PAD.top} y2={PAD.top + geo.ih} className="crosshair" />
              {readout.map(({ s, p }) => (
                <circle key={s.name} cx={geo.x(p!.t)} cy={geo.y(p!.v)} r={4.5} style={{ fill: s.color }} className="ring" />
              ))}
            </g>
          )}
        </svg>
        {hp && (
          <div className="tooltip" style={{ left: tipLeft }} role="status">
            <div className="tip-time">{fullLabel.format(hp.t)} ET</div>
            {readout.map(({ s, p }) => (
              <div key={s.name} className="tip-row">
                <i className="key-line" style={{ background: s.color }} />
                <strong>{fmtValue(p!.v, format)}</strong>
                <span>{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <details className="table-view">
        <summary>View as table</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Time (ET)</th>
                {series.map((s) => (
                  <th scope="col" key={s.name} className="num">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...new Set(all.map((p) => p.t))]
                .sort((a, b) => b - a)
                .map((t) => (
                  <tr key={t}>
                    <td>{fullLabel.format(t)}</td>
                    {series.map((s) => {
                      const p = s.points.find((q) => q.t === t);
                      return (
                        <td key={s.name} className="num mono">
                          {p ? fmtValue(p.v, format) : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
