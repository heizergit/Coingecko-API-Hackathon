import Image from "next/image";
import Link from "next/link";
import { Carousel } from "@/components/Carousel";
import { Footer } from "@/components/Footer";
import { AutoRefresh } from "@/components/LiveClient";
import { LiveRecord } from "@/components/LiveRecord";
import { TopBar } from "@/components/TopBar";
import { pct, price, sign, usdCompact } from "@/lib/format";
import { getLiveSince, getLiveSummary } from "@/lib/live";
import { getBoard, type BoardRow, type Confidence } from "@/lib/signal";

export const dynamic = "force-dynamic";

const CONF_RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
const CONF_LABEL: Record<Confidence, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

function order(a: BoardRow, b: BoardRow) {
  if (!!a.error !== !!b.error) return a.error ? 1 : -1;
  const c = CONF_RANK[a.confidence ?? "low"] - CONF_RANK[b.confidence ?? "low"];
  if (c) return c;
  return Math.abs(b.movePct ?? 0) - Math.abs(a.movePct ?? 0);
}

function Logo({ src, size, className }: { src?: string; size: number; className?: string }) {
  if (!src) return <span className={`logo-fallback ${className ?? ""}`} style={{ width: size, height: size }} />;
  return <Image src={src} alt="" width={size} height={size} className={className} draggable={false} />;
}

export default async function Page() {
  const board = await getBoard();
  const { market } = board;
  const open = market.phase === "open";
  const rows = [...board.rows].sort(order);
  const early = board.track.early;
  const weekend = board.track.earlyWeekend;

  return (
    <>
      <AutoRefresh seconds={60} />
      <TopBar market={market} />

      <main>
        <header className="hero">
          <h1>The open, before it opens.</h1>
          <p className="lede">
            Wall Street closes at 4 PM. Tokenized stocks on Solana keep trading. Their move since the close is a live
            forecast of the next open, and we track how often it is right.
          </p>
          <div className="actions">
            <a className="btn btn-primary" href="#board">
              See the board <span className="arrow" aria-hidden="true">→</span>
            </a>
            <a className="btn btn-ghost" href="#how">
              How it works
            </a>
          </div>
        </header>
      </main>

      <Carousel label="Implied open per stock, drag to browse" title={open ? "Moving today" : "Where they open"}>
        {rows
          .filter((r) => !r.error)
          .map((r) => (
            <Link key={r.ticker} href={`/stock/${r.ticker}`} className="stock-card" draggable={false}>
              <Logo src={r.image} size={240} className="stock-card-logo" />
              <span className="stock-card-body">
                <span className="stock-card-ticker">{r.ticker}</span>
                <span className="stock-card-name">{r.name}</span>
                <span className={`stock-card-move ${sign(r.movePct)}`}>{pct(r.movePct)}</span>
                <span className="stock-card-line">
                  {open ? <>Token vs. stock {pct(r.livePremiumPct)}</> : <>Opens near {price(r.impliedOpen)}</>}
                </span>
                {r.confidence && <span className={`conf conf-${r.confidence}`}>{CONF_LABEL[r.confidence]}</span>}
              </span>
            </Link>
          ))}
      </Carousel>

      <main>
        <section className="section" id="record">
          <h2>
            Right on {weekend?.directionHitPct != null ? Math.round(weekend.directionHitPct) : "–"} % of weekend gaps.
          </h2>
          <p className="section-lede">
            Backtest of {early?.n.toLocaleString("en-US")} closures of 13 stocks since mid-2025, read at 3:30 AM ET,
            before any pre-market trading.
          </p>
          <div className="stats">
            <div className="stat">
              <span className="big">{weekend?.directionHitPct ?? "–"} %</span>
              <span>of weekend gaps over 0.5 % called in the right direction</span>
            </div>
            <div className="stat">
              <span className="big">{early?.directionHitPct ?? "–"} %</span>
              <span>of all overnight and weekend gaps over 0.5 %</span>
            </div>
            <div className="stat">
              <span className="big">−{early?.errorReductionPct ?? "–"} %</span>
              <span>average error vs. assuming the stock opens where it closed</span>
            </div>
          </div>
          <LiveRecord summary={getLiveSummary()} since={getLiveSince()} />
        </section>

        <section className="section" id="board">
          <h2>The full board</h2>
          <p className="section-lede">
            {open
              ? "The market is open. Tonight's forecast starts at the 4 PM close; until then the board shows how closely each token tracks its stock."
              : "Every stock, sorted by confidence. Hover a confidence rating to see why."}
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Stock</th>
                  <th scope="col" className="num">On Solana</th>
                  <th scope="col" className="num">{open ? "Move today" : "Move since close"}</th>
                  <th scope="col" className="num">{open ? "Last close" : "Implied open"}</th>
                  <th scope="col" className="num">{open ? "Token vs. stock" : "Last close"}</th>
                  <th scope="col">Confidence</th>
                  <th scope="col" className="num" title="Direction called right at 3:30 AM ET on weekends, gaps over 0.5 %">
                    Weekend record
                  </th>
                  <th scope="col" className="num">Traded since close</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ticker} className={r.error ? "muted" : undefined}>
                    <th scope="row">
                      <Link href={`/stock/${r.ticker}`} className="stock-cell">
                        <Logo src={r.image} size={32} className="row-logo" />
                        <span className="ticker">{r.ticker}</span>
                        <span className="name">{r.name}</span>
                      </Link>
                    </th>
                    {r.error ? (
                      <td colSpan={7} className="err">
                        {r.error}
                      </td>
                    ) : (
                      <>
                        <td className="num mono">{price(r.tokenPrice)}</td>
                        <td className={`num mono strong ${sign(r.movePct)}`}>{pct(r.movePct)}</td>
                        <td className="num mono strong">{open ? price(r.refClose) : price(r.impliedOpen)}</td>
                        <td className="num mono">
                          {open ? <span className={sign(r.livePremiumPct)}>{pct(r.livePremiumPct)}</span> : price(r.refClose)}
                        </td>
                        <td>
                          {r.confidence && (
                            <span className={`conf conf-${r.confidence}`} title={r.reasons.join("\n")}>
                              {CONF_LABEL[r.confidence].split(" ")[0]}
                            </span>
                          )}
                        </td>
                        <td className="num mono">
                          {r.track?.earlyWeekend?.directionHitPct != null ? `${r.track.earlyWeekend.directionHitPct} %` : "–"}
                        </td>
                        <td className="num mono">{usdCompact(r.volumeSinceCloseUsd)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="section" id="how">
          <h2>How it works</h2>
          <ol className="steps">
            <li>
              <span className="step-no mono">01</span>
              <h3>Read the move</h3>
              <p>
                We compare each xStock&apos;s price across its Solana pools with its price at the last official close.
                That move is the implied opening gap.
              </p>
            </li>
            <li>
              <span className="step-no mono">02</span>
              <h3>Price the open</h3>
              <p>
                Implied open is the official close times one plus the move. Each pool counts by what it traded in the
                last six hours, so an idle or stale pool cannot move the price.
              </p>
            </li>
            <li>
              <span className="step-no mono">03</span>
              <h3>Weigh the evidence</h3>
              <p>
                Confidence starts from volume since the close and drops for thin or disagreeing pools, stale trades, or a
                token that already traded off its stock.
              </p>
            </li>
          </ol>
        </section>

        <Footer updatedAt={board.generatedAt} />
      </main>
    </>
  );
}
