import { etTime } from "@/lib/format";

export function Footer({ updatedAt }: { updatedAt: number }) {
  return (
    <footer>
      <p>
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
          Data by CoinGecko API
        </a>{" "}
        · RWA and Solana onchain endpoints · Official close: Yahoo Finance · Updated {etTime(updatedAt)}
      </p>
      <p>
        Not financial advice. Tokenized stocks can trade away from the underlying share. Past accuracy does not
        guarantee future results.
      </p>
    </footer>
  );
}
