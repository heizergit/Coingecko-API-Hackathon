import Link from "next/link";
import { Countdown } from "@/components/LiveClient";
import { WalletButton } from "@/components/WalletButton";
import { PHASE_LABEL, type MarketState } from "@/lib/market";

/** Wordmark, the US market status with a live countdown, and the wallet. */
export function TopBar({ market }: { market: MarketState }) {
  const open = market.phase === "open";
  return (
    <nav className="topbar" aria-label="Site">
      <Link href="/" className="wordmark">
        Implied Open
      </Link>
      <span className="topbar-right">
        <span className={`status-pill phase-${market.phase}`}>
          <span className="dot" aria-hidden="true" />
          {PHASE_LABEL[market.phase]} · {open ? "closes in" : "opens in"}{" "}
          <Countdown to={open && market.currentClose ? market.currentClose : market.nextOpen} />
        </span>
        <WalletButton />
      </span>
    </nav>
  );
}
