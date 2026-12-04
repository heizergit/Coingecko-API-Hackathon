import type { LiveStats, LiveSummary } from "@/lib/live";

function hits(s: LiveStats) {
  return s.directionCounted ? `${s.directionHits}/${s.directionCounted}` : "–";
}

function reduction(s: LiveStats) {
  if (s.maeModelBp == null || !s.maeBaselineBp) return "–";
  return `−${Math.round((1 - s.maeModelBp / s.maeBaselineBp) * 100)} %`;
}

/** Live record: forecasts recorded hourly before the open and scored after it. */
export function LiveRecord({ summary, since }: { summary: LiveSummary | null; since: string | null }) {
  const closures = summary?.closures.length ?? 0;
  return (
    <section className="live" aria-label="Live record">
      <div className="live-head">
        <h2>
          <span className="dot" aria-hidden="true" /> Live record
        </h2>
        <p>
          Every forecast is recorded hourly while the market is closed and committed to git before the open, then
          scored against the real opening gap.{since ? ` Recording since ${since}.` : ""}
        </p>
      </div>
      {summary && closures > 0 ? (
        <div className="track">
          <div className="stat">
            <span className="big">{hits(summary.overall.early)}</span>
            <span>directions right at 3:30 AM ET, before pre-market ({closures} closures so far)</span>
          </div>
          <div className="stat">
            <span className="big">{hits(summary.overall.preOpen)}</span>
            <span>directions right just before the open</span>
          </div>
          <div className="stat">
            <span className="big">{reduction(summary.overall.early)}</span>
            <span>average error at 3:30 AM ET vs. assuming the stock opens where it closed</span>
          </div>
        </div>
      ) : (
        <p className="note">The first live result appears after the next open.</p>
      )}
    </section>
  );
}
