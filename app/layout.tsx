import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { WalletProvider } from "@/components/WalletProvider";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Implied Open: where tokenized stocks say Wall Street will open",
  description:
    "Tokenized stocks trade on Solana while US markets are closed. Implied Open reads their price as a live forecast of the next open, with a backtested track record. Data by CoinGecko API.",
};

// Show the preloader once per browser session; skip it right away on later visits.
const PRELOAD_ONCE = `try{if(sessionStorage.getItem("io-seen"))document.documentElement.classList.add("seen");sessionStorage.setItem("io-seen","1")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: PRELOAD_ONCE }} />
        <div className="preloader" aria-hidden="true">
          <span className="preloader-mark">Implied Open</span>
          <span className="preloader-bar" />
        </div>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
