import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "REAL Analytics | Perpetuals Intelligence & Portfolio",
  description:
    "Real-time REAL Mainnet & Testnet analytics: global TVL, volume leaderboard, wallet portfolio lookup, liquidation heatmap, safe execution slippage monitor, and live whale tape.",
  openGraph: {
    title: "REAL Analytics | Perpetuals Intelligence & Portfolio",
    description:
      "Real-time REAL Mainnet & Testnet analytics: global TVL, volume leaderboard, wallet portfolio lookup, liquidation heatmap, safe execution slippage monitor, and live whale tape.",
    type: "website",
    siteName: "REAL Analytics",
  },
  twitter: {
    card: "summary",
    title: "REAL Analytics | Perpetuals Intelligence & Portfolio",
    description:
      "Real-time REAL Mainnet & Testnet analytics: global TVL, volume leaderboard, wallet portfolio lookup, liquidation heatmap, safe execution slippage monitor, and live whale tape.",
  },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} dark h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#05060C] text-[#F4F4F7]">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
