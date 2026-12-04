import Link from "next/link";
import { notFound } from "next/navigation";
import { Footer } from "@/components/Footer";
import { LineChart } from "@/components/LineChart";
import { AutoRefresh } from "@/components/LiveClient";
import { etTime, pct, price, sign, usdCompact } from "@/lib/format";
import { PHASE_LABEL } from "@/lib/market";
import { findStock, getStockDetail } from "@/lib/signal";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ ticker: string }> };

export async function generateMetadata({ params }: Params) {
  const { ticker } = await params;
  const s = findStock(ticker);
  return { title: s ? `${s.ticker} implied open · Implied Open` : "Implied Open" };
}

const CONF_LABEL: Record<string, string> = { high: "High", medium: "Medium", low: "Low" };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const BIG = 0.005;

function Hit({ hit }: { hit: boolean | null }) {
  if (hit === null) return <span className="flat">small gap</span>;
  return hit ? <span className="up">✓ right</span> : <span className="down">✗ wrong</span>;
}

export default async function StockPage({ params }: Params) {
  const { ticker } = await params;
  const d = await getStockDetail(ticker);
  if (!d) notFound();

  const f = d.forecast;
  const open = d.market.phase === "open";
  const t = d.track;

  const history = [
    ...d.live.map((l) => ({
      source: "Live" as const,
      closeDate: l.closeDate,
      openDate: l.openDate,
      kind: l.kind,
      early: l.early?.predicted ?? null,
      preOpen: l.preOpen?.predicted ?? null,
      actual: l.actualGap,
      hit: l.early?.directionHit ?? null,
    })),
    ...(t?.recent ?? []).map((r) => ({
      source: "Backtest" as const,
      closeDate: r.closeDate,
      openDate: r.openDate,
      kind: r.kind,
      early: r.early,
      preOpen: r.preOpen,
      actual: r.actual,
      hit: r.early == null || Math.abs(r.actual) < BIG ? null : Math.sign(r.early) === Math.sign(r.actual),
    })),
  ];

  const tokenSeries = d.candles.map((c) => ({ t: (c.ts + 3600) * 1000, v: c.close }));
  const closure = d.current && d.current.points.length >= 2 ? d.current : null;

  return (
    <main>
      <AutoRefresh seconds={120} />
      <p className="crumb">
        <Link href="/">← All stocks</Link>
      </p>

      <header className="hero">
        <p className="eyebrow">
          {d.xstock?.symbol ?? `${d.ticker}x`} on Solana · {PHASE_LABEL[d.market.phase]}
        </p>
        <h1>
          {d.ticker} <span className="light">{d.name}</span>
        </h1>
        {d.xstock && (
          <p className="lede small">
            Mint{" "}
            <a href={`https://solscan.io/token/${d.xstock.mint}`} target="_blank" rel="noreferrer" className="mono">
              {short(d.xstock.mint)}
            </a>
            {f && (
              <>
                {" "}
                · largest pool{" "}
                <a href={`https://www.geckoterminal.com/solana/pools/${f.pool.address}`} target="_blank" rel="noreferrer">
                  {f.pool.name} on {f.pool.dex}
                </a>
              </>
            )}{" "}
            ·{" "}
            <a href={`https://www.coingecko.com/en/coins/${d.xstock.coinId}`} target="_blank" rel="noreferrer">
              CoinGecko
            </a>
          </p>
        )}
      </header>

      {d.error && <p className="note">{d.error}</p>}

      {f && (
        <section className="cards" aria-label="Forecast">
          <div className="card">
            <span className="label">{open ? "Move today" : "Move since close"}</span>
            <span className={`big mono ${sign(f.movePct)}`}>{pct(f.movePct)}</span>
            <span className="sub">
              {price(f.tokenPriceAtClose)} at the close → {price(f.tokenPrice)} now
            </span>
          </div>
          <div className="card">
            <span className="label">{open ? "Token vs. stock now" : "Implied open"}</span>
            <span className="big mono">{open ? pct(f.livePremiumPct) : price(f.impliedOpen)}</span>
            <span className="sub">
              Official close {price(f.refClose)} · {etTime(d.market.lastClose)}
            </span>
          </div>
          <div className="card">
            <span className="label">Confidence</span>
            <span className={`conf conf-${f.confidence} conf-big`}>{f.movePct === undefined ? "–" : CONF_LABEL[f.confidence]}</span>
            <ul className="reasons">
              {f.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {tokenSeries.length > 1 && (
        <section>
          <h2 className="section-title">{d.xstock?.symbol ?? d.ticker} on Solana vs. the official close</h2>
          <p className="section-sub">
            Hourly price of the largest Solana pool. The shaded areas are US market hours; everything outside them is
            the onchain market trading while Wall Street is closed.
          </p>
          <LineChart
            ariaLabel={`Hourly price of ${d.ticker} xStock on Solana with official closing prices, last days`}
            format="usd"
            series={[
              { name: `${d.xstock?.symbol ?? d.ticker} on Solana`, color: "var(--series-1)", kind: "line", points: tokenSeries },
              { name: "Official close", color: "var(--series-2)", kind: "dots", points: d.closes.map((c) => ({ t: c.at, v: c.close })) },
            ]}
            bands={d.sessions.map((s) => ({ from: s.open, to: s.close }))}
            bandLabel="US market open"
          />
        </section>
      )}

      <section>
        <h2 className="section-title">This closure, hour by hour</h2>
        {closure ? (
          <>
            <p className="section-sub">
              Implied gap for the open on {closure.openDate}, as recorded every hour by the live recorder. The line at
              3:30 AM ET is the checkpoint we score, before any pre-market trading.
            </p>
            <LineChart
              ariaLabel={`Implied opening gap of ${d.ticker}, recorded hourly since the last close`}
              format="pct"
              zeroLine
              series={[{ name: "Implied gap", color: "var(--series-1)", kind: "line", points: closure.points.map((p) => ({ t: p.at, v: p.move })) }]}
              markers={[{ t: d.market.nextEarlyCheckpoint, label: "3:30 AM ET" }]}
            />
          </>
        ) : (
          <p className="note">
            {open
              ? "The market is open. Recording starts again at the 4 PM ET close."
              : "The recorder adds a point every hour while the market is closed. The line appears after the second hour."}
          </p>
        )}
      </section>

      {t && (
        <section>
          <h2 className="section-title">Track record for {d.ticker}</h2>
          <p className="section-sub">Backtest since {t.since}: the move at 3:30 AM ET against the real opening gap.</p>
          <div className="track">
            <div className="stat">
              <span className="big">{t.earlyWeekend?.directionHitPct ?? "–"} %</span>
              <span>weekend gaps over 0.5 % called right ({t.earlyWeekend?.n ?? 0} weekends)</span>
            </div>
            <div className="stat">
              <span className="big">{t.early?.directionHitPct ?? "–"} %</span>
              <span>all gaps over 0.5 % called right ({t.early?.n ?? 0} closures)</span>
            </div>
            <div className="stat">
              <span className="big">
                {t.early && t.early.errorReductionPct > 0 ? "−" : "+"}
                {Math.abs(t.early?.errorReductionPct ?? 0)} %
              </span>
              <span>average error vs. assuming the stock opens where it closed</span>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Closure</th>
                  <th scope="col">Source</th>
                  <th scope="col" className="num">Forecast 3:30 AM ET</th>
                  <th scope="col" className="num">Forecast before open</th>
                  <th scope="col" className="num">Actual gap</th>
                  <th scope="col">Direction at 3:30 AM</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={`${h.source}${h.openDate}`}>
                    <th scope="row">
                      {h.closeDate} → {h.openDate}
                      <span className="sub">{h.kind}</span>
                    </th>
                    <td>
                      <span className={`tag tag-${h.source.toLowerCase()}`}>{h.source}</span>
                    </td>
                    <td className={`num mono ${sign(h.early ?? undefined)}`}>{pct(h.early ?? undefined)}</td>
                    <td className={`num mono ${sign(h.preOpen ?? undefined)}`}>{pct(h.preOpen ?? undefined)}</td>
                    <td className={`num mono strong ${sign(h.actual)}`}>{pct(h.actual)}</td>
                    <td>
                      <Hit hit={h.hit} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {d.pools.length > 0 && (
        <section>
          <h2 className="section-title">Solana pools</h2>
          <p className="section-sub">Pools more than 5 % away from the largest pool are ignored for the forecast.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Pool</th>
                  <th scope="col" className="num">Price</th>
                  <th scope="col" className="num">vs. largest</th>
                  <th scope="col" className="num">Liquidity</th>
                  <th scope="col" className="num">Volume 24h</th>
                  <th scope="col" className="num">Trades 24h</th>
                </tr>
              </thead>
              <tbody>
                {d.pools.map((p) => (
                  <tr key={p.address} className={Math.abs(p.deviationPct) > 0.05 ? "muted" : undefined}>
                    <th scope="row">
                      <a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer">
                        {p.name}
                      </a>
                      <span className="sub">
                        {p.dex} · {short(p.address)}
                      </span>
                    </th>
                    <td className="num mono">{price(p.priceUsd)}</td>
                    <td className="num mono">{pct(p.deviationPct)}</td>
                    <td className="num mono">{usdCompact(p.reserveUsd)}</td>
                    <td className="num mono">{usdCompact(p.volume24hUsd)}</td>
                    <td className="num mono">{p.trades24h.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Footer updatedAt={d.generatedAt} />
    </main>
  );
}
