import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Implied Open: where tokenized stocks say Wall Street will open",
  description:
    "Tokenized stocks trade on Solana while US markets are closed. Implied Open reads their price as a live forecast of the next open, with a backtested track record. Data by CoinGecko API.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
