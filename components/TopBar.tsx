import Link from "next/link";
import { Countdown } from "@/components/LiveClient";
import { PHASE_LABEL, type MarketState } from "@/lib/market";

/** Wordmark and the US market status with a live countdown to the next open or close. */
export function TopBar({ market }: { market: MarketState }) {
  const open = market.phase === "open";
  return (
    <nav className="topbar" aria-label="Site">
      <Link href="/" className="wordmark">
        Implied Open
      </Link>
      <span className={`status-pill phase-${market.phase}`}>
        <span className="dot" aria-hidden="true" />
        {PHASE_LABEL[market.phase]} · {open ? "closes in" : "opens in"}{" "}
        <Countdown to={open && market.currentClose ? market.currentClose : market.nextOpen} />
      </span>
    </nav>
  );
}
