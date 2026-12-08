"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WalletButton } from "@/components/WalletButton";
import { useWallet } from "@/components/WalletProvider";
import { pct, price } from "@/lib/format";
import {
  USDC,
  executeOrder,
  executeProblem,
  fromBase64,
  getMintInfo,
  getBalances,
  getOrder,
  orderProblem,
  toRaw,
  toUi,
  type JupOrder,
  type MintInfo,
} from "@/lib/jupiter";

const USDC_INFO: MintInfo = { decimals: USDC.decimals, multiplier: 1 };
const BUY_PICKS = [25, 100, 500, 1000];
const SELL_PICKS = [0.25, 0.5, 1];
const WARN_COST = 0.01;

export interface TradeProps {
  ticker: string;
  symbol: string;
  mint: string;
  /** what a fair price looks like right now: implied open (closed) or the stock price (open) */
  reference?: { label: string; price: number };
  confidence?: string;
}

type Step =
  | { kind: "idle" }
  | { kind: "busy"; text: string }
  | { kind: "done"; text: string; signature: string }
  | { kind: "error"; text: string };

export function TradePanel({ ticker, symbol, mint, reference, confidence }: TradeProps) {
  const { account, signTransaction } = useWallet();
  const owner = account?.address;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [input, setInput] = useState("100");
  const [token, setToken] = useState<MintInfo | null>(null);
  const [tokenError, setTokenError] = useState(false);
  const [balances, setBalances] = useState<{ usdc: bigint; token: bigint } | null>(null);
  const [quote, setQuote] = useState<{ order: JupOrder; at: number } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [tick, setTick] = useState(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    getMintInfo(mint).then(setToken, () => setTokenError(true));
  }, [mint]);

  const loadBalances = useCallback(() => {
    if (!owner) return setBalances(null);
    getBalances(owner, [USDC.mint, mint]).then(
      (b) => setBalances({ usdc: b[USDC.mint] ?? 0n, token: b[mint] ?? 0n }),
      () => setBalances(null),
    );
  }, [owner, mint]);
  useEffect(loadBalances, [loadBalances]);

  const inInfo = side === "buy" ? USDC_INFO : token;
  const outInfo = side === "buy" ? token : USDC_INFO;
  const amount = Number(input.replace(",", "."));
  const raw = inInfo ? toRaw(amount, inInfo) : 0n;

  // quote: debounced, refreshed every 20 s, with the wallet as taker so Jupiter can check balances
  useEffect(() => {
    if (!token || raw <= 0n) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    const t = setTimeout(async () => {
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setLoading(true);
      try {
        const order = await getOrder(
          side === "buy"
            ? { inputMint: USDC.mint, outputMint: mint, amount: raw, taker: owner }
            : { inputMint: mint, outputMint: USDC.mint, amount: raw, taker: owner },
          ctl.signal,
        );
        setQuote({ order, at: Date.now() });
        setQuoteError(null);
      } catch (e) {
        if (!ctl.signal.aborted) {
          setQuote(null);
          setQuoteError(e instanceof Error ? e.message : "No quote");
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [side, raw, mint, owner, token, tick]);

  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && setTick((x) => x + 1), 20_000);
    return () => clearInterval(id);
  }, []);

  // ---------- numbers for the cost preview ----------
  const o = quote?.order;
  const inUi = o && inInfo ? toUi(o.inAmount, inInfo) : undefined;
  const outUi = o && outInfo ? toUi(o.outAmount, outInfo) : undefined;
  const minUi = o && outInfo ? toUi(o.otherAmountThreshold, outInfo) : undefined;
  const shares = side === "buy" ? outUi : inUi;
  const usd = side === "buy" ? inUi : outUi;
  const perShare = shares && usd ? usd / shares : undefined;
  // positive = worse for the user
  const cost = (ref?: number) => (perShare && ref ? (side === "buy" ? perShare / ref - 1 : ref / perShare - 1) : undefined);
  const vsRef = cost(reference?.price);
  // JupiterZ (RFQ) quotes come with a transaction even when the wallet cannot pay, so check ourselves
  const have = balances ? (side === "buy" ? balances.usdc : balances.token) : undefined;
  const short = owner && have !== undefined && raw > have ? `Not enough ${side === "buy" ? "USDC" : symbol} in this wallet` : null;
  const problem = short ?? (o && owner ? orderProblem(o) : null);

  const pick = (v: number) => {
    if (side === "buy") return setInput(String(v));
    if (balances && token) setInput(String(+(toUi(balances.token, token) * v).toFixed(6)));
  };

  async function swap() {
    if (!owner || !token) return;
    try {
      setStep({ kind: "busy", text: "Getting a fresh quote…" });
      const order = await getOrder(
        side === "buy"
          ? { inputMint: USDC.mint, outputMint: mint, amount: raw, taker: owner }
          : { inputMint: mint, outputMint: USDC.mint, amount: raw, taker: owner },
      );
      const issue = orderProblem(order);
      if (issue || !order.transaction) throw new Error(issue ?? "Jupiter returned no transaction");
      setQuote({ order, at: Date.now() });

      setStep({ kind: "busy", text: "Approve the swap in your wallet…" });
      const signed = await signTransaction(fromBase64(order.transaction));

      setStep({ kind: "busy", text: "Sending to Solana…" });
      const res = await executeOrder(signed, order.requestId);
      if (res.status !== "Success" || !res.signature) throw new Error(executeProblem(res));

      const got = toUi(order.outAmount, side === "buy" ? token : USDC_INFO);
      setStep({
        kind: "done",
        signature: res.signature,
        text: side === "buy" ? `Bought about ${got.toFixed(4)} ${symbol}` : `Sold for about ${price(got)}`,
      });
      loadBalances();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setStep({ kind: "error", text: /reject|denied|cancel/i.test(msg) ? "You rejected the request in your wallet" : msg });
    }
  }

  const busy = step.kind === "busy";
  const balanceText =
    balances && token
      ? side === "buy"
        ? `${price(toUi(balances.usdc, USDC_INFO))} USDC available`
        : `${toUi(balances.token, token).toFixed(4)} ${symbol} available`
      : null;

  return (
    <div className="trade">
      <div className="trade-form">
        <div className="segmented" role="tablist" aria-label="Buy or sell">
          {(["buy", "sell"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={side === s}
              className={side === s ? "on" : undefined}
              onClick={() => {
                setSide(s);
                setInput(s === "buy" ? "100" : "");
                setStep({ kind: "idle" });
              }}
            >
              {s === "buy" ? `Buy ${symbol}` : `Sell ${symbol}`}
            </button>
          ))}
        </div>

        <label className="amount">
          <span className="amount-label">{side === "buy" ? "You pay" : "You sell"}</span>
          <span className="amount-row">
            <input
              inputMode="decimal"
              value={input}
              placeholder="0"
              onChange={(e) => {
                setInput(e.target.value.replace(/[^0-9.,]/g, ""));
                setStep({ kind: "idle" });
              }}
              aria-label={side === "buy" ? "Amount in USDC" : `Amount in ${symbol}`}
            />
            <span className="amount-unit">{side === "buy" ? "USDC" : symbol}</span>
          </span>
          {balanceText && <span className="amount-balance">{balanceText}</span>}
        </label>

        <div className="picks">
          {side === "buy"
            ? BUY_PICKS.map((v) => (
                <button key={v} type="button" className="chip" onClick={() => pick(v)}>
                  ${v.toLocaleString("en-US")}
                </button>
              ))
            : SELL_PICKS.map((v) => (
                <button key={v} type="button" className="chip" onClick={() => pick(v)} disabled={!balances}>
                  {v === 1 ? "Max" : `${v * 100} %`}
                </button>
              ))}
        </div>

        {owner ? (
          <button type="button" className="btn btn-primary btn-wide" disabled={busy || !o || !!problem} onClick={swap}>
            {busy ? step.text : problem ?? `${side === "buy" ? "Buy" : "Sell"} ${symbol}`}
            {!busy && !problem && (
              <span className="arrow" aria-hidden="true">
                →
              </span>
            )}
          </button>
        ) : (
          <WalletButton className="btn btn-primary btn-wide" />
        )}

        {step.kind === "done" && (
          <p className="trade-msg up" role="status">
            {step.text}.{" "}
            <a href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noreferrer">
              View on Solscan ↗
            </a>
          </p>
        )}
        {step.kind === "error" && (
          <p className="trade-msg down" role="alert">
            {step.text}
          </p>
        )}
      </div>

      <div className="trade-quote" aria-live="polite">
        <h3>What this order costs</h3>
        {tokenError ? (
          <p className="muted-text">Could not read the token from Solana. Try again in a moment.</p>
        ) : quoteError ? (
          <p className="muted-text">{quoteError}</p>
        ) : !o ? (
          <p className="muted-text">{loading ? "Fetching a quote from Jupiter…" : "Enter an amount to see the real cost."}</p>
        ) : (
          <dl className={loading ? "refreshing" : undefined}>
            <div>
              <dt>{side === "buy" ? "You receive" : "You get"}</dt>
              <dd className="mono">
                {side === "buy" ? `${outUi?.toFixed(4)} ${symbol}` : `${price(outUi)} USDC`}
              </dd>
            </div>
            <div>
              <dt>Price per share</dt>
              <dd className="mono">{price(perShare)}</dd>
            </div>
            <div>
              <dt>Jupiter fee</dt>
              <dd className="mono">{(o.feeBps / 100).toFixed(2)} %</dd>
            </div>
            {reference && (
              <div className="key">
                <dt>Cost vs. {reference.label}</dt>
                <dd className={`mono ${vsRef !== undefined && vsRef > WARN_COST ? "down" : ""}`}>{pct(vsRef)}</dd>
              </div>
            )}
            <div>
              <dt>Minimum after slippage</dt>
              <dd className="mono">
                {side === "buy" ? `${minUi?.toFixed(4)} ${symbol}` : `${price(minUi)}`}
                {o.slippageBps ? ` (${(o.slippageBps / 100).toFixed(2)} %)` : ""}
              </dd>
            </div>
            <div>
              <dt>Route</dt>
              <dd>{o.routePlan?.map((r) => r.swapInfo.label).join(" → ") || o.router}</dd>
            </div>
          </dl>
        )}
        {vsRef !== undefined && vsRef > WARN_COST && (
          <p className="trade-warn">
            You would pay {pct(vsRef, 1).replace("+", "")} more than {reference?.label}. A smaller order or waiting for
            the open may be cheaper.
          </p>
        )}
        {confidence === "low" && (
          <p className="trade-warn">Confidence in today&apos;s signal for {ticker} is low: little has traded since the close.</p>
        )}
        <p className="fine">
          Swaps run through Jupiter on Solana mainnet and are signed in your own wallet. xStocks are not available to US
          persons. Not financial advice.
        </p>
      </div>
    </div>
  );
}
