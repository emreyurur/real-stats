"use client";

import React, { useEffect } from "react";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { RealEmblemMark } from "@/components/RealSplashLoader";

export type MainView =
  | "exchange"
  | "funding-arb"
  | "orderbook-xray"
  | "portfolio"
  | "liquidations"
  | "execution"
  | "whales"
  | "smart-money"
  | "capital-flows"
  | "protocol-health";

export interface NavItemConfig {
  id: MainView;
  label: string;
  shortLabel: string;
  group: "markets" | "intelligence" | "protocol";
  subtitle: string;
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: "exchange",
    label: "Exchange Stats",
    shortLabel: "Stats",
    group: "markets",
    subtitle: "Global TVL, 24h volume, OI skew & markets",
  },
  {
    id: "funding-arb",
    label: "Funding & Arb",
    shortLabel: "Funding",
    group: "markets",
    subtitle: "8-venue funding rate matrix & carry arbitrage calculator",
  },
  {
    id: "orderbook-xray",
    label: "Orderbook X-Ray",
    shortLabel: "X-Ray",
    group: "markets",
    subtitle: "L3 whale limit walls & conditional TP/SL stop-hunt radar",
  },
  {
    id: "liquidations",
    label: "Liquidation Map",
    shortLabel: "Liq",
    group: "markets",
    subtitle: "Coinglass-style liquidation heatmap & radar",
  },
  {
    id: "execution",
    label: "Execution Monitor",
    shortLabel: "Exec",
    group: "markets",
    subtitle: "L2 slippage simulator, depth & oracle basis",
  },
  {
    id: "smart-money",
    label: "Smart Money & Rekt",
    shortLabel: "Smart",
    group: "intelligence",
    subtitle: "Top 20 organic consensus & Rekt Hall of Fame",
  },
  {
    id: "whales",
    label: "Whale Tape",
    shortLabel: "Whales",
    group: "intelligence",
    subtitle: "Real-time trades, deposits & liquidations",
  },
  {
    id: "portfolio",
    label: "Portfolio",
    shortLabel: "Wallet",
    group: "intelligence",
    subtitle: "Wallet rank, maker ratio, PnL & history",
  },
  {
    id: "capital-flows",
    label: "Capital Flows",
    shortLabel: "Flows",
    group: "protocol",
    subtitle: "Daily capital inflows, TVL growth & new wallet adoption",
  },
  {
    id: "protocol-health",
    label: "Protocol Health",
    shortLabel: "Health",
    group: "protocol",
    subtitle: "Sequencer telemetry, 3-layer insurance & contract upgrades",
  },
];

export function NavIcon({
  id,
  className = "w-4 h-4",
}: {
  id: MainView;
  className?: string;
}) {
  switch (id) {
    case "exchange":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 3v18h18" />
          <path d="M7 15v2" />
          <path d="M11 11v6" />
          <path d="M15 7v10" />
          <path d="M19 10v7" />
        </svg>
      );
    case "funding-arb":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 3l4 4-4 4" />
          <path d="M20 7H4" />
          <path d="M8 21l-4-4 4-4" />
          <path d="M4 17h16" />
        </svg>
      );
    case "orderbook-xray":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="4" />
          <line x1="12" y1="3" x2="12" y2="7" />
          <line x1="12" y1="17" x2="12" y2="21" />
          <line x1="3" y1="12" x2="7" y2="12" />
          <line x1="17" y1="12" x2="21" y2="12" />
        </svg>
      );
    case "liquidations":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 2c.5 3.5-2 5.5-2 8.5a4 4 0 0 0 8 0c0-2.5-1.5-4.5-2-6 1.5 1.5 4 4.2 4 8a8 8 0 1 1-16 0c0-4.2 3.2-7.5 8-10.5z" />
        </svg>
      );
    case "execution":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 14l4-4" />
          <path d="M3.34 19a10 10 0 1 1 17.32 0" />
          <circle cx="12" cy="14" r="2" />
        </svg>
      );
    case "smart-money":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      );
    case "whales":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      );
    case "portfolio":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
          <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
          <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
        </svg>
      );
    case "capital-flows":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M14 7h7v7" />
        </svg>
      );
    case "protocol-health":
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2" y="3" width="20" height="7" rx="2" />
          <rect x="2" y="14" width="20" height="7" rx="2" />
          <line x1="6" y1="6.5" x2="6.01" y2="6.5" />
          <line x1="6" y1="17.5" x2="6.01" y2="17.5" />
          <line x1="10" y1="6.5" x2="18" y2="6.5" />
          <line x1="10" y1="17.5" x2="18" y2="17.5" />
        </svg>
      );
  }
}

interface TerminalSidebarProps {
  mainView: MainView;
  onSelectView: (view: MainView) => void;
  network: RealNetwork;
  onSwitchNetwork: (net: RealNetwork) => void;
  mobileOpen: boolean;
  onOpenMobile: () => void;
  onCloseMobile: () => void;
  marketsCount: number;
}

export default function TerminalSidebar({
  mainView,
  onSelectView,
  network,
  onSwitchNetwork,
  mobileOpen,
  onOpenMobile,
  onCloseMobile,
  marketsCount,
}: TerminalSidebarProps) {
  const netCfg = getNetworkConfig(network);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const marketItems = NAV_ITEMS.filter((i) => i.group === "markets");
  const intelItems = NAV_ITEMS.filter((i) => i.group === "intelligence");
  const protocolItems = NAV_ITEMS.filter((i) => i.group === "protocol");

  const renderSidebarContent = (isDrawer = false) => (
    <div className="flex flex-col h-full bg-[#070810] border-r border-[#1A1D2B] select-none">
      {/* Brand + Drawer Close */}
      <div className="h-14 px-3.5 border-b border-[#181B28] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectView("exchange");
            if (isDrawer) onCloseMobile();
          }}
          className="flex items-center gap-2.5 cursor-pointer min-w-0"
          title={`${netCfg.label} Analytics`}
        >
          <div className="flex items-center gap-2">
            <img
              src="/real-logo.svg"
              alt="REAL"
              className="h-[18px] w-auto select-none"
            />
            <span className="px-1.5 py-0.5 rounded bg-[#141726] border border-[#242940] text-[9px] font-bold tracking-wider uppercase text-[#8B8D9C]">
              Terminal
            </span>
          </div>
        </button>

        {isDrawer && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="w-8 h-8 rounded-lg bg-[#111320] hover:bg-[#191D30] border border-[#222536] flex items-center justify-center text-[#8B8D9C] hover:text-white transition cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {/* Mainnet / Testnet Switcher */}
      <div className="px-3 pt-3.5 pb-2">
        <div
          className="grid grid-cols-2 bg-[#0C0D16] p-1 rounded-xl border border-[#202334]"
          role="group"
          aria-label="Network selector"
        >
          <button
            type="button"
            onClick={() => onSwitchNetwork("mainnet")}
            className={`py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
              network === "mainnet"
                ? "bg-[#181C2E] text-white border border-[#2C3352] shadow-sm"
                : "text-[#676A7C] hover:text-[#DFE0E7] border border-transparent"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                network === "mainnet" ? "bg-[#25E58D]" : "bg-[#3A3E57]"
              }`}
            />
            Mainnet
          </button>
          <button
            type="button"
            onClick={() => onSwitchNetwork("testnet")}
            className={`py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
              network === "testnet"
                ? "bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/35 shadow-sm"
                : "text-[#676A7C] hover:text-[#DFE0E7] border border-transparent"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                network === "testnet" ? "bg-[#F6B51E]" : "bg-[#3A3E57]"
              }`}
            />
            Testnet
          </button>
        </div>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-5">
        {/* Group 1: Markets & Telemetry */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-wider uppercase text-[#565A6E]">
            Markets & Telemetry
          </div>
          <div className="space-y-1">
            {marketItems.map((item) => {
              const active = mainView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    if (isDrawer) onCloseMobile();
                  }}
                  className={`relative w-full flex items-center px-3 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer group ${
                    active
                      ? "bg-[#151828] text-white border border-[#2A304C]"
                      : "text-[#8B8D9C] hover:text-white hover:bg-[#0E101C] border border-transparent"
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#F4F4F7]" />
                  )}
                  <NavIcon
                    id={item.id}
                    className={`w-4 h-4 shrink-0 ${
                      active
                        ? "text-white"
                        : "text-[#676A7C] group-hover:text-[#DFE0E7]"
                    }`}
                  />
                  <span className="ml-2.5 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Group 2: Intelligence & Social */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-wider uppercase text-[#565A6E]">
            Intelligence
          </div>
          <div className="space-y-1">
            {intelItems.map((item) => {
              const active = mainView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    if (isDrawer) onCloseMobile();
                  }}
                  className={`relative w-full flex items-center px-3 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer group ${
                    active
                      ? "bg-[#151828] text-white border border-[#2A304C]"
                      : "text-[#8B8D9C] hover:text-white hover:bg-[#0E101C] border border-transparent"
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#F4F4F7]" />
                  )}
                  <NavIcon
                    id={item.id}
                    className={`w-4 h-4 shrink-0 ${
                      active
                        ? "text-white"
                        : "text-[#676A7C] group-hover:text-[#DFE0E7]"
                    }`}
                  />
                  <span className="ml-2.5 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Group 3: Protocol & Macro */}
        <div>
          <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-wider uppercase text-[#565A6E]">
            Protocol &amp; Macro
          </div>
          <div className="space-y-1">
            {protocolItems.map((item) => {
              const active = mainView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    if (isDrawer) onCloseMobile();
                  }}
                  className={`relative w-full flex items-center px-3 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer group ${
                    active
                      ? "bg-[#151828] text-white border border-[#2A304C]"
                      : "text-[#8B8D9C] hover:text-white hover:bg-[#0E101C] border border-transparent"
                  }`}
                >
                  {active && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#F4F4F7]" />
                  )}
                  <NavIcon
                    id={item.id}
                    className={`w-4 h-4 shrink-0 ${
                      active
                        ? "text-white"
                        : "text-[#676A7C] group-hover:text-[#DFE0E7]"
                    }`}
                  />
                  <span className="ml-2.5 truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Bottom Terminal CTA & Status */}
      <div className="p-3 border-t border-[#181B28] space-y-2.5 shrink-0">
        <div className="px-2.5 py-2 rounded-xl bg-[#0C0D16] border border-[#1C1F30] text-[10px] text-[#8B8D9C] flex items-center justify-between mono">
          <span>{netCfg.shortLabel} Feed</span>
          <span className="text-[#DFE0E7] font-semibold">
            {marketsCount > 0 ? `${marketsCount} Markets` : "Live"}
          </span>
        </div>
        <a
          href={netCfg.appUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={`Trade on ${netCfg.label}`}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-[#F4F4F7] hover:bg-white text-[#05060C] font-bold text-xs transition"
        >
          <RealEmblemMark size={15} className="text-[#05060C] shrink-0" />
          <span>Trade on REAL</span>
        </a>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Left Sidebar (lg+, always open) */}
      <aside className="hidden lg:block shrink-0 sticky top-0 h-screen z-40 w-[238px]">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile & Tablet Slide-Over Drawer (< lg) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative w-[264px] max-w-[82vw] h-full z-10 shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Mobile Compact Bottom Tab Bar (< md): 5 primary tabs + Menu drawer trigger */}
      <nav
        aria-label="Mobile quick navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#070810]/95 backdrop-blur-md border-t border-[#1D2030] px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-6 gap-0.5">
          {(
            [
              "exchange",
              "funding-arb",
              "orderbook-xray",
              "smart-money",
              "portfolio",
            ] as MainView[]
          ).map((id) => {
            const item = NAV_ITEMS.find((n) => n.id === id)!;
            const active = mainView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`flex flex-col items-center justify-center py-1 rounded-lg transition cursor-pointer ${
                  active
                    ? "text-white bg-[#151828]"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                <NavIcon id={item.id} className="w-4 h-4" />
                <span className="text-[9.5px] font-semibold mt-0.5 leading-tight truncate max-w-full px-0.5">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpenMobile}
            className={`flex flex-col items-center justify-center py-1 rounded-lg transition cursor-pointer ${
              mainView === "liquidations" ||
              mainView === "execution" ||
              mainView === "whales" ||
              mainView === "capital-flows" ||
              mainView === "protocol-health"
                ? "text-white bg-[#151828]"
                : "text-[#6E7286] hover:text-[#DFE0E7]"
            }`}
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
            >
              <line x1="4" y1="7" x2="20" y2="7" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17" x2="20" y2="17" />
            </svg>
            <span className="text-[9.5px] font-semibold mt-0.5 leading-tight">
              More
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
