"use client";

// Solana wallets through the Wallet Standard (Phantom, Solflare, Backpack, ...): no wallet adapter
// library, no web3.js. The app only ever asks the wallet to sign a transaction built by Jupiter;
// keys and approval stay in the wallet.

import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from "@wallet-standard/features";
import { SolanaSignTransaction, type SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

const CHAIN = "solana:mainnet";
const REMEMBER = "io-wallet";

type SolanaWallet = Wallet & {
  features: StandardConnectFeature & SolanaSignTransactionFeature & Partial<StandardDisconnectFeature & StandardEventsFeature>;
};

function usable(w: Wallet): w is SolanaWallet {
  return StandardConnect in w.features && SolanaSignTransaction in w.features && w.chains.some((c) => c === CHAIN);
}

interface WalletState {
  wallets: SolanaWallet[];
  wallet: SolanaWallet | null;
  account: WalletAccount | null;
  connecting: boolean;
  error: string | null;
  connect: (w: SolanaWallet) => Promise<void>;
  disconnect: () => Promise<void>;
  /** sign a serialized transaction (raw bytes) with the connected account */
  signTransaction: (tx: Uint8Array) => Promise<Uint8Array>;
}

const Ctx = createContext<WalletState | null>(null);

export function useWallet() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet outside WalletProvider");
  return v;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<SolanaWallet[]>([]);
  const [wallet, setWallet] = useState<SolanaWallet | null>(null);
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // discover wallets, including ones that register late
  useEffect(() => {
    const api = getWallets();
    const refresh = () => setWallets(api.get().filter(usable));
    refresh();
    const offRegister = api.on("register", refresh);
    const offUnregister = api.on("unregister", refresh);
    return () => {
      offRegister();
      offUnregister();
    };
  }, []);

  const connect = useCallback(async (w: SolanaWallet, silent = false) => {
    setConnecting(true);
    setError(null);
    try {
      const { accounts } = await w.features[StandardConnect].connect(silent ? { silent: true } : undefined);
      const acc = accounts.find((a) => a.chains.includes(CHAIN)) ?? accounts[0] ?? null;
      if (!acc) throw new Error("The wallet returned no account");
      setWallet(w);
      setAccount(acc);
      localStorage.setItem(REMEMBER, w.name);
    } catch (e) {
      if (!silent) setError(e instanceof Error ? e.message : "Connection was rejected");
    } finally {
      setConnecting(false);
    }
  }, []);

  // reconnect silently to the wallet used last time
  useEffect(() => {
    if (wallet) return;
    const last = localStorage.getItem(REMEMBER);
    const w = last ? wallets.find((x) => x.name === last) : undefined;
    if (w) connect(w, true);
  }, [wallets, wallet, connect]);

  // follow account switches inside the wallet
  useEffect(() => {
    const events = wallet?.features[StandardEvents];
    if (!events) return;
    return events.on("change", ({ accounts }) => {
      if (!accounts) return;
      const acc = accounts.find((a) => a.chains.includes(CHAIN)) ?? accounts[0] ?? null;
      setAccount(acc);
      if (!acc) setWallet(null);
    });
  }, [wallet]);

  const disconnect = useCallback(async () => {
    localStorage.removeItem(REMEMBER);
    try {
      await wallet?.features[StandardDisconnect]?.disconnect();
    } finally {
      setWallet(null);
      setAccount(null);
    }
  }, [wallet]);

  const signTransaction = useCallback(
    async (tx: Uint8Array) => {
      if (!wallet || !account) throw new Error("Connect a wallet first");
      const [out] = await wallet.features[SolanaSignTransaction].signTransaction({ account, transaction: tx, chain: CHAIN });
      return out.signedTransaction;
    },
    [wallet, account],
  );

  const value = useMemo(
    () => ({ wallets, wallet, account, connecting, error, connect: (w: SolanaWallet) => connect(w), disconnect, signTransaction }),
    [wallets, wallet, account, connecting, error, connect, disconnect, signTransaction],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
