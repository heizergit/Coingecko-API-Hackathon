"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/WalletProvider";

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Connect button with a small wallet picker; shows the address once connected. */
export function WalletButton({ className = "btn btn-ghost btn-small" }: { className?: string }) {
  const { wallets, account, wallet, connect, disconnect, connecting, error } = useWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="wallet" ref={box}>
      <button type="button" className={className} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        {account ? (
          <>
            {wallet?.icon && <img src={wallet.icon} alt="" width={20} height={20} className="wallet-icon" />}
            <span className="mono">{shortAddress(account.address)}</span>
          </>
        ) : connecting ? (
          "Connecting…"
        ) : (
          "Connect wallet"
        )}
      </button>

      {open && (
        <div className="wallet-menu" role="menu">
          {account ? (
            <button
              type="button"
              role="menuitem"
              className="wallet-item"
              onClick={() => {
                disconnect();
                setOpen(false);
              }}
            >
              Disconnect
            </button>
          ) : wallets.length ? (
            wallets.map((w) => (
              <button
                key={w.name}
                type="button"
                role="menuitem"
                className="wallet-item"
                onClick={async () => {
                  await connect(w);
                  setOpen(false);
                }}
              >
                <img src={w.icon} alt="" width={28} height={28} className="wallet-icon" />
                {w.name}
              </button>
            ))
          ) : (
            <p className="wallet-empty">
              No Solana wallet found in this browser.{" "}
              <a href="https://phantom.com/download" target="_blank" rel="noreferrer">
                Get Phantom
              </a>
            </p>
          )}
          {error && <p className="wallet-empty down">{error}</p>}
        </div>
      )}
    </div>
  );
}
