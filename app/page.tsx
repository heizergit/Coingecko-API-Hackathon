import Link from "next/link";
import { Footer } from "@/components/Footer";
import { AutoRefresh, Countdown } from "@/components/LiveClient";
import { LiveRecord } from "@/components/LiveRecord";
import { etTime, pct, price, sign, usdCompact } from "@/lib/format";
import { getLiveSince, getLiveSummary } from "@/lib/live";
import { PHASE_LABEL } from "@/lib/market";
import { getBoard, type BoardRow, type Confidence } from "@/lib/signal";

export const dynamic = "force-dynamic";

const CONF_RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
const CONF_LABEL: Record<Confidence, string> = { high: "High", medium: "Medium", low: "Low" };

function order(a: BoardRow, b: BoardRow) {
  if (!!a.error !== !!b.error) return a.error ? 1 : -1;
  const c = CONF_RANK[a.confidence ?? "low"] - CONF_RANK[b.confidence ?? "low"];
  if (c) return c;
  return Math.abs(b.movePct ?? 0) - Math.abs(a.movePct ?? 0);
}

export default async function Page() {
  const board = await getBoard();
  const { market } = board;
  const open = market.phase === "open";
  const rows = [...board.rows].sort(order);
  const early = board.track.early;
  const weekend = board.track.earlyWeekend;

  return (
    <main>
      <AutoRefresh seconds={60} />

      <header className="hero">
        <p className="eyebrow">Tokenized stocks on Solana</p>
        <h1>Implied Open</h1>
        <p className="lede">
          Wall Street closes at 4 PM. xStocks on Solana keep trading. Their move since the close is a live forecast of
          where each stock will open, and we show how often that forecast has been right.
        </p>
      </header>

      <section className={`status phase-${market.phase}`} aria-label="Market status">
        <div>
          <span className="label">US market</span>
          <span className="pill">{PHASE_LABEL[market.phase]}</span>
        </div>
        <div>
          <span className="label">Last close</span>
          <span>{etTime(market.lastClose)}</span>
        </div>
        <div>
          <span className="label">{open ? "Closes in" : "Opens in"}</span>
          <span>
            <Countdown to={open && market.currentClose ? market.currentClose : market.nextOpen} />
          </span>
        </div>
        <div>
          <span className="label">Next open</span>
          <span>{etTime(market.nextOpen)}</span>
        </div>
      </section>

      {open && (
        <p className="note">
          The market is open, so tonight&apos;s forecast starts at the 4 PM close. Until then the board shows how
          closely each token tracks its stock.
        </p>
      )}

      <LiveRecord summary={getLiveSummary()} since={getLiveSince()} />

      <h2 className="section-title">Backtest: 13 stocks since mid-2025</h2>
      <section className="track" aria-label="Backtest">
        <div className="stat">
          <span className="big">{weekend?.directionHitPct ?? "–"} %</span>
          <span>
            of weekend gaps over 0.5 % called in the right direction at 3:30 AM ET, before pre-market opens
          </span>
        </div>
        <div className="stat">
          <span className="big">{early?.directionHitPct ?? "–"} %</span>
          <span>of all overnight and weekend gaps over 0.5 % called correctly ({early?.n.toLocaleString("en-US")} closures)</span>
        </div>
        <div className="stat">
          <span className="big">−{early?.errorReductionPct ?? "–"} %</span>
          <span>average error vs. assuming the stock opens where it closed</span>
        </div>
      </section>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Stock</th>
              <th scope="col" className="num">xStock on Solana</th>
              <th scope="col" className="num">{open ? "Move today" : "Move since close"}</th>
              <th scope="col" className="num">{open ? "Last close" : "Implied open"}</th>
              <th scope="col" className="num">{open ? "Token vs. stock" : "Last close"}</th>
              <th scope="col">Confidence</th>
              <th scope="col" className="num" title="Direction called correctly at 3:30 AM ET on weekends (gaps over 0.5 %)">
                Weekend record
              </th>
              <th scope="col" className="num">Traded since close</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ticker} className={r.error ? "muted" : undefined}>
                <th scope="row">
                  <Link href={`/stock/${r.ticker}`} className="ticker">
                    {r.ticker} <span aria-hidden="true">→</span>
                  </Link>
                  <span className="sub">{r.name}</span>
                </th>
                {r.error ? (
                  <td colSpan={7} className="err">{r.error}</td>
                ) : (
                  <>
                    <td className="num mono">
                      {price(r.tokenPrice)}
                      <span className="sub" title={r.pool?.address}>
                        {r.pool?.name} · {r.pool?.dex}
                      </span>
                    </td>
                    <td className={`num mono move ${sign(r.movePct)}`}>{pct(r.movePct)}</td>
                    <td className="num mono strong">{open ? price(r.refClose) : price(r.impliedOpen)}</td>
                    <td className="num mono">
                      {open ? (
                        <span className={sign(r.livePremiumPct)}>{pct(r.livePremiumPct)}</span>
                      ) : (
                        price(r.refClose)
                      )}
                    </td>
                    <td>
                      {r.confidence && (
                        <span className={`conf conf-${r.confidence}`} title={r.reasons.join("\n")}>
                          {CONF_LABEL[r.confidence]}
                        </span>
                      )}
                      <span className="sub reason">{r.reasons[r.reasons.length > 1 ? 1 : 0]}</span>
                    </td>
                    <td className="num mono">
                      {r.track?.earlyWeekend?.directionHitPct != null ? `${r.track.earlyWeekend.directionHitPct} %` : "–"}
                      <span className="sub">{r.track?.earlyWeekend ? `${r.track.earlyWeekend.n} weekends` : ""}</span>
                    </td>
                    <td className="num mono">
                      {usdCompact(r.volumeSinceCloseUsd)}
                      <span className="sub">pool {usdCompact(r.pool?.reserveUsd)}</span>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="method">
        <h2>How it works</h2>
        <ol>
          <li>
            For each stock we take its xStock&apos;s largest Solana pool and compare the current price with the price
            at the last official close. That move is the <em>implied opening gap</em>.
          </li>
          <li>
            Implied open = official close × (1 + move). Pools that disagree by more than 5 % are ignored.
          </li>
          <li>
            Confidence starts from how much traded since the close (below $10k the backtest shows the signal is worse
            than none), then drops for thin pools, disagreeing pools, stale trades or a token that already traded off
            the stock at the close.
          </li>
          <li>
            The record comes from {early?.n.toLocaleString("en-US")} closures of 13 stocks: the move at 3:30 AM ET,
            before any pre-market trading, against the real opening gap.
          </li>
        </ol>
      </section>

      <Footer updatedAt={board.generatedAt} />
    </main>
  );
}
