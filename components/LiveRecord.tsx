import type { LiveStats, LiveSummary } from "@/lib/live";

function hits(s: LiveStats) {
  return s.directionCounted ? `${s.directionHits}/${s.directionCounted}` : "–";
}

function reduction(s: LiveStats) {
  if (s.maeModelBp == null || !s.maeBaselineBp) return "–";
  const r = Math.round((1 - s.maeModelBp / s.maeBaselineBp) * 100);
  return `${r >= 0 ? "−" : "+"}${Math.abs(r)} %`;
}

/** Live record: forecasts committed to git hourly before the open, scored after it. */
export function LiveRecord({ summary, since }: { summary: LiveSummary | null; since: string | null }) {
  const closures = summary?.closures.length ?? 0;
  return (
    <div className="live">
      <h3>
        <span className="dot" aria-hidden="true" /> Live since {since ?? "today"}
      </h3>
      <p>
        Every forecast is committed to git hourly before the open, then scored against the real opening gap.
        {closures === 0 && " The first result appears after the next open."}
      </p>
      {summary && closures > 0 && (
        <div className="stats">
          <div className="stat">
            <span className="big">{hits(summary.overall.early)}</span>
            <span>
              directions right at 3:30 AM ET, over {closures} {closures === 1 ? "closure" : "closures"}
            </span>
          </div>
          <div className="stat">
            <span className="big">{hits(summary.overall.preOpen)}</span>
            <span>directions right just before the open</span>
          </div>
          <div className="stat">
            <span className="big">{reduction(summary.overall.early)}</span>
            <span>average error at 3:30 AM ET vs. assuming no gap</span>
          </div>
        </div>
      )}
    </div>
  );
}
