import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Solana Long-Tail Sentinel",
  description: "Deterministic, replay-verifiable risk checks for Solana long-tail tokens, powered by CoinGecko on-chain data.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
