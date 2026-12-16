"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { SmartMoneySkeleton } from "@/components/NetworkSkeletons";
import type {
  MarketConsensus,
  SmartPosition,
  SmartTraderSummary,
  HallOfFameTrade,
  RektLiquidationEntry,
} from "@/app/api/smart-money/route";

interface CohortPayload {
  cohortCount: number;
  cohortTotalPnl: number;
  cohortTotalEquity: number;
  smartLongOi: number;
  smartShortOi: number;
  smartTotalOi: number;
  smartLongCount: number;
  smartShortCount: number;
  smartLongPct: number;
  netExposure: number;
  smartUnrealisedPnl: number;
  activePositionsCount: number;
  marketConsensus: MarketConsensus[];
  livePositions: SmartPosition[];
}

interface HallWindowPayload {
  biggestWins: HallOfFameTrade[];
  biggestBlowups: HallOfFameTrade[];
  biggestLiquidations: RektLiquidationEntry[];
  stats: {
    totalLiquidatedUsd: number;
    longLiquidatedUsd: number;
    shortLiquidatedUsd: number;
    liquidationCount: number;
    biggestSingleRektUsd: number;
    biggestSingleWinUsd: number;
    mostRektMarket: {
      symbol: string;
      underlying: string;
      totalUsd: number;
      count: number;
    } | null;
  };
}

interface SmartMoneyResponse {
  network: RealNetwork;
  updatedAtMs: number;
  organicSummary: {
    totalOrganicAccounts: number;
    profitableAccountsCount: number;
    totalOrganicLongOi: number;
    totalOrganicShortOi: number;
    organicLongPct: number;
  };
  cohorts: {
    top20: CohortPayload;
    allProfitable: CohortPayload;
  };
  top20Traders: SmartTraderSummary[];
  hallOfFame: {
    "7d": HallWindowPayload;
    all: HallWindowPayload;
  };
}

function formatUSD(val: number, decimals = 2): string {
  const abs = Math.abs(val);
  const str = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val < 0 ? "-" : ""}$${str}`;
}

function formatSignedUSD(val: number, decimals = 2): string {
  const abs = Math.abs(val);
  const str = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (val > 0) return `+$${str}`;
  if (val < 0) return `-$${str}`;
  return `$${str}`;
}

function formatCompactUSD(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatPrice(val: number): string {
  if (!val || val <= 0) return "-";
  if (val >= 1000) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (val >= 1) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 3 })}`;
  return `$${val.toLocaleString("en-US", { maximumFractionDigits: 5 })}`;
}

function shortHash(h: string): string {
  if (!h) return "-";
  if (h.length <= 14) return h;
  return `${h.slice(0, 6)}...${h.slice(-4)}`;
}

function timeAgo(ms: number): string {
  if (!ms) return "-";
  const diff = Math.max(0, Date.now() - ms);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function formatDuration(ms: number): string {
  if (!ms || ms < 1000) return "<1m";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

function TokenBadge({ symbol, size = 18 }: { symbol: string; size?: number }) {
  const meta = getTokenMeta(symbol);
  return (
    <img
      src={meta.logo}
      alt={meta.symbol}
      width={size}
      height={size}
      className="rounded-full shrink-0 object-cover bg-[#131522] ring-1 ring-white/10"
      style={{ width: size, height: size }}
    />
  );
}

function signalBadgeClass(signal: MarketConsensus["signal"]) {
  if (signal === "Strong Long")
    return "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35";
  if (signal === "Long")
    return "bg-[#25E58D]/10 text-[#6EF2B5] border-[#25E58D]/25";
  if (signal === "Strong Short")
    return "bg-[#FF2B54]/15 text-[#FF5B79] border-[#FF2B54]/35";
  if (signal === "Short")
    return "bg-[#FF2B54]/10 text-[#FF8298] border-[#FF2B54]/25";
  return "bg-[#1A1D2D] text-[#A2A5B8] border-[#2A2E44]";
}

export default function SmartMoneyView({
  onInspectAccount,
  network = "mainnet",
  isFollowing,
  onToggleFollow,
}: {
  onInspectAccount: (query: string) => void;
  network?: RealNetwork;
  isFollowing?: (accountId: string) => boolean;
  onToggleFollow?: (trader: { accountId: string; address: string; label?: string }) => void;
}) {
  const netCfg = getNetworkConfig(network);
  const [data, setData] = useState<SmartMoneyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Navigation & filter state
  const [section, setSection] = useState<"consensus" | "hall">("consensus");
  const [cohortMode, setCohortMode] = useState<"top20" | "allProfitable">("top20");
  const [hallWindow, setHallWindow] = useState<"7d" | "all">("7d");
  const [hallTab, setHallTab] = useState<"wins" | "liquidations" | "blowups">("liquidations");
  const [traderSubTab, setTraderSubTab] = useState<"positions" | "leaderboard">("positions");

  const chartRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);

  const loadData = useCallback(
    async (force = false) => {
      try {
        if (force) setRefreshing(true);
        else setLoading((prev) => prev || !data);
        setError(null);
        const res = await fetch(
          `/api/smart-money?net=${network}${force ? "&refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as SmartMoneyResponse;
        setData(json);
      } catch (err: any) {
        setError(err?.message || "Failed to load Smart Money & Rekt Hall data");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [network]
  );

  // Reload on network switch
  useEffect(() => {
    setData(null);
    setLoading(true);
    loadData(false);
  }, [network, loadData]);

  // Visibility-aware auto-refresh every 60s
  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadData(false);
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) loadData(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadData]);

  const activeCohort = useMemo(() => {
    if (!data) return null;
    return cohortMode === "top20" ? data.cohorts.top20 : data.cohorts.allProfitable;
  }, [data, cohortMode]);

  const activeHall = useMemo(() => {
    if (!data) return null;
    return data.hallOfFame[hallWindow];
  }, [data, hallWindow]);

  // Smart Money Per-Market Long vs Short ECharts Bar Chart (permanently mounted container when in consensus view)
  useEffect(() => {
    if (section !== "consensus") return;
    const el = chartRef.current;
    if (!el) return;

    const existing = echarts.getInstanceByDom(el);
    if (chartInstanceRef.current && chartInstanceRef.current !== existing) {
      chartInstanceRef.current.dispose();
      chartInstanceRef.current = null;
    }
    const chart = existing || echarts.init(el);
    chartInstanceRef.current = chart;

    const markets = (activeCohort?.marketConsensus || []).slice(0, 10);
    if (markets.length === 0) {
      chart.clear();
      return;
    }

    const categories = markets.map((m) => m.underlying);
    const longs = markets.map((m) => Number(m.smartLongOi.toFixed(2)));
    const shorts = markets.map((m) => Number((-m.smartShortOi).toFixed(2)));

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#0D0F1A",
          borderColor: "#262A40",
          textStyle: { color: "#F4F4F7", fontSize: 12 },
          formatter: (params: any) => {
            if (!Array.isArray(params) || params.length === 0) return "";
            const idx = params[0].dataIndex;
            const m = markets[idx];
            if (!m) return "";
            return `
              <div style="font-family:var(--font-mono),monospace;min-width:190px">
                <div style="font-weight:700;color:#fff;margin-bottom:6px">${m.symbol} <span style="color:#8B8D9C;font-weight:400">(${m.signal})</span></div>
                <div style="display:flex;justify-content:space-between;color:#25E58D">
                  <span>Smart Long (${m.smartLongCount}):</span>
                  <strong>${formatUSD(m.smartLongOi, 0)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#FF5B79;margin-top:2px">
                  <span>Smart Short (${m.smartShortCount}):</span>
                  <strong>${formatUSD(m.smartShortOi, 0)}</strong>
                </div>
                <div style="border-top:1px solid #222536;margin:6px 0;padding-top:4px;display:flex;justify-content:space-between;color:#DFE0E7">
                  <span>Smart vs Crowd:</span>
                  <strong>${m.smartLongPct.toFixed(0)}% vs ${m.crowdLongPct.toFixed(0)}% L</strong>
                </div>
              </div>
            `;
          },
        },
        grid: { left: 54, right: 20, top: 24, bottom: 28 },
        xAxis: {
          type: "value",
          axisLabel: {
            color: "#7E8299",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(Math.abs(v)),
          },
          splitLine: { lineStyle: { color: "#1A1D2D", type: "dashed" } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: categories,
          axisLine: { lineStyle: { color: "#26293C" } },
          axisTick: { show: false },
          axisLabel: {
            color: "#DFE0E7",
            fontSize: 11,
            fontWeight: 600,
          },
        },
        series: [
          {
            name: "Smart Long",
            type: "bar",
            stack: "oi",
            barMaxWidth: 16,
            data: longs,
            itemStyle: {
              color: "#25E58D",
              borderRadius: [0, 4, 4, 0],
            },
          },
          {
            name: "Smart Short",
            type: "bar",
            stack: "oi",
            barMaxWidth: 16,
            data: shorts,
            itemStyle: {
              color: "#FF2B54",
              borderRadius: [4, 0, 0, 4],
            },
          },
        ],
      },
      true
    );

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [activeCohort, section]);

  // Cleanup ECharts instance on unmount or when switching section
  useEffect(() => {
    if (section !== "consensus" && chartInstanceRef.current) {
      chartInstanceRef.current.dispose();
      chartInstanceRef.current = null;
    }
  }, [section]);

  useEffect(() => {
    return () => {
      if (chartInstanceRef.current) {
        chartInstanceRef.current.dispose();
        chartInstanceRef.current = null;
      }
    };
  }, []);

  if (loading && !data) {
    return <SmartMoneySkeleton />;
  }

  if (error && !data) {
    return (
      <div className="bg-[#0C0D16] border border-[#FF2B54]/30 rounded-xl p-6 text-center space-y-3">
        <p className="text-sm text-[#FF5B79] font-medium">{error}</p>
        <button
          type="button"
          onClick={() => loadData(true)}
          className="px-4 py-2 rounded-lg bg-[#1A1D2D] hover:bg-[#252A40] text-xs font-semibold text-white transition cursor-pointer"
        >
          Retry Sync
        </button>
      </div>
    );
  }

  if (!data || !activeCohort || !activeHall) return null;

  const avgTop20WinRate = (() => {
    const valid = data.top20Traders.filter((t) => t.winRatePct !== null);
    if (valid.length === 0) return null;
    return valid.reduce((s, t) => s + (t.winRatePct || 0), 0) / valid.length;
  })();

  const smartVsCrowdDiff =
    activeCohort.smartLongPct - data.organicSummary.organicLongPct;

  const topWinner = activeHall.biggestWins[0] || null;
  const topRekt = activeHall.biggestLiquidations[0] || null;

  const liqLongPct =
    activeHall.stats.totalLiquidatedUsd > 0
      ? (activeHall.stats.longLiquidatedUsd / activeHall.stats.totalLiquidatedUsd) *
        100
      : 50;

  return (
    <div className="space-y-5">
      {/* Top Control Header */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col gap-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                Smart Money Consensus & Rekt Hall of Fame
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[#161927] border border-[#262A40] text-[10px] font-semibold text-[#8B8D9C] mono">
                {netCfg.shortLabel} • Organic Only
              </span>
            </div>
            <p className="text-xs text-[#8B8D9C] mt-1">
              Live directional map of Top 20 profitable organic traders (MMs & liquidators excluded), plus biggest wins & brutal liquidations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Primary Section Switcher */}
            <div className="inline-flex items-center bg-[#070810] p-1 rounded-xl border border-[#222536]">
              <button
                type="button"
                onClick={() => setSection("consensus")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  section === "consensus"
                    ? "bg-[#F4F4F7] text-[#05060C]"
                    : "text-[#8B8D9C] hover:text-white"
                }`}
              >
                Smart Money Map
              </button>
              <button
                type="button"
                onClick={() => setSection("hall")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  section === "hall"
                    ? "bg-[#F4F4F7] text-[#05060C]"
                    : "text-[#8B8D9C] hover:text-white"
                }`}
              >
                Hall of Fame & Rekt
              </button>
            </div>

            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              className="px-3 py-2 rounded-xl bg-[#131624] hover:bg-[#1B1F33] border border-[#262A40] text-xs font-semibold text-[#DFE0E7] transition cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {refreshing ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </div>

        {/* Contextual Secondary Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1B1E2E] text-xs">
          {section === "consensus" ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#676A7C] font-medium">
                Cohort:
              </span>
              <button
                type="button"
                onClick={() => setCohortMode("top20")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                  cohortMode === "top20"
                    ? "bg-[#356BF8]/15 text-[#7CA4FF] border-[#356BF8]/40"
                    : "bg-[#090A12] text-[#8B8D9C] border-[#1F2233] hover:text-white"
                }`}
              >
                Top 20 Profitable ({data.cohorts.top20.activePositionsCount} live pos)
              </button>
              <button
                type="button"
                onClick={() => setCohortMode("allProfitable")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                  cohortMode === "allProfitable"
                    ? "bg-[#356BF8]/15 text-[#7CA4FF] border-[#356BF8]/40"
                    : "bg-[#090A12] text-[#8B8D9C] border-[#1F2233] hover:text-white"
                }`}
              >
                All Profitable Organic ({data.cohorts.allProfitable.cohortCount} wallets •{" "}
                {data.cohorts.allProfitable.activePositionsCount} pos)
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#676A7C] font-medium">
                Showcase Window:
              </span>
              <button
                type="button"
                onClick={() => setHallWindow("7d")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                  hallWindow === "7d"
                    ? "bg-[#356BF8]/15 text-[#7CA4FF] border-[#356BF8]/40"
                    : "bg-[#090A12] text-[#8B8D9C] border-[#1F2233] hover:text-white"
                }`}
              >
                7D Weekly Showcase
              </button>
              <button
                type="button"
                onClick={() => setHallWindow("all")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                  hallWindow === "all"
                    ? "bg-[#356BF8]/15 text-[#7CA4FF] border-[#356BF8]/40"
                    : "bg-[#090A12] text-[#8B8D9C] border-[#1F2233] hover:text-white"
                }`}
              >
                All-Time Hall of Fame
              </button>
            </div>
          )}

          <div className="text-[11px] text-[#676A7C] mono">
            Organic Pool: {data.organicSummary.totalOrganicAccounts} wallets (
            {data.organicSummary.profitableAccountsCount} profitable)
          </div>
        </div>
      </section>

      {/* ==================== SECTION 1: SMART MONEY CONSENSUS ==================== */}
      {section === "consensus" && (
        <div className="space-y-5">
          {/* 4 Smart Money KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {/* KPI 1: Smart Money Net Bias */}
            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Smart Money Bias</span>
                <span className="mono text-[11px] text-[#DFE0E7]">
                  {activeCohort.smartLongCount}L / {activeCohort.smartShortCount}S
                </span>
              </div>
              <div
                className={`text-xl font-bold mono ${
                  activeCohort.netExposure >= 0 ? "text-[#25E58D]" : "text-[#FF2B54]"
                }`}
              >
                {activeCohort.smartTotalOi > 0
                  ? `${activeCohort.smartLongPct.toFixed(1)}% Long`
                  : "Flat / No Open OI"}
              </div>
              <div className="mt-2.5">
                <div className="h-1.5 w-full rounded-full bg-[#FF2B54] overflow-hidden flex">
                  <div
                    className="h-full bg-[#25E58D] transition-all"
                    style={{ width: `${activeCohort.smartLongPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] mt-1 mono">
                  <span className="text-[#25E58D]">
                    L {formatCompactUSD(activeCohort.smartLongOi)}
                  </span>
                  <span className="text-[#FF5B79]">
                    S {formatCompactUSD(activeCohort.smartShortOi)}
                  </span>
                </div>
              </div>
            </div>

            {/* KPI 2: Smart Money vs Crowd Divergence */}
            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Smart vs. Market Skew</span>
                {Math.abs(smartVsCrowdDiff) >= 10 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F6B51E]/15 text-[#FFD268] text-[10px] font-bold">
                    Divergence
                  </span>
                )}
              </div>
              <div className="text-xl font-bold text-white mono">
                {smartVsCrowdDiff >= 0 ? "+" : ""}
                {smartVsCrowdDiff.toFixed(1)}%{" "}
                <span className="text-xs font-normal text-[#8B8D9C]">Long delta</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-[#8B8D9C] mono">
                <span className="whitespace-nowrap">
                  Smart: {activeCohort.smartLongPct.toFixed(1)}% L
                </span>
                <span className="whitespace-nowrap">
                  Organic: {data.organicSummary.organicLongPct.toFixed(1)}% L
                </span>
              </div>
            </div>

            {/* KPI 3: Cohort Combined PnL & Win Rate */}
            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>
                  {cohortMode === "top20" ? "Top 20 Combined PnL" : "Profitable Cohort PnL"}
                </span>
                <span className="mono text-[11px] text-[#68CDFF]">
                  {activeCohort.cohortCount} Wallets
                </span>
              </div>
              <div className="text-xl font-bold text-[#25E58D] mono">
                {formatSignedUSD(activeCohort.cohortTotalPnl, 0)}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                <span>Equity: {formatCompactUSD(activeCohort.cohortTotalEquity)}</span>
                <span>
                  Top 20 WR:{" "}
                  <strong className="text-white">
                    {avgTop20WinRate !== null ? `${avgTop20WinRate.toFixed(0)}%` : "-"}
                  </strong>
                </span>
              </div>
            </div>

            {/* KPI 4: Live Smart Exposure & Unrealised PnL */}
            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Active Smart OI</span>
                <span className="mono text-[11px] text-[#DFE0E7]">
                  {activeCohort.activePositionsCount} Open Pos
                </span>
              </div>
              <div className="text-xl font-bold text-white mono">
                {formatUSD(activeCohort.smartTotalOi, 0)}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] mono">
                <span className="text-[#8B8D9C]">Live uPnL</span>
                <span
                  className={
                    activeCohort.smartUnrealisedPnl >= 0
                      ? "text-[#25E58D] font-semibold"
                      : "text-[#FF2B54] font-semibold"
                  }
                >
                  {formatSignedUSD(activeCohort.smartUnrealisedPnl, 2)}
                </span>
              </div>
            </div>
          </section>

          {/* Chart + Per-Market Directional Consensus Cards */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left: ECharts Diverging Long/Short Exposure Chart */}
            <div className="xl:col-span-5 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Smart Money Exposure by Market
                  </h3>
                  <p className="text-[11px] text-[#8B8D9C]">
                    Short OI (left) vs. Long OI (right) in USD
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[10px] mono">
                  <span className="flex items-center gap-1 text-[#25E58D]">
                    <span className="w-2 h-2 rounded-sm bg-[#25E58D]" />
                    Long
                  </span>
                  <span className="flex items-center gap-1 text-[#FF5B79]">
                    <span className="w-2 h-2 rounded-sm bg-[#FF2B54]" />
                    Short
                  </span>
                </div>
              </div>

              <div className="relative flex-1 min-h-[270px]">
                <div ref={chartRef} className="w-full h-[270px]" />
                {activeCohort.marketConsensus.length === 0 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
                    <p className="text-xs font-semibold text-[#DFE0E7]">
                      No active positions open for this cohort right now
                    </p>
                    {cohortMode === "top20" &&
                      data.cohorts.allProfitable.activePositionsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setCohortMode("allProfitable")}
                          className="mt-2 px-3 py-1.5 rounded-lg bg-[#356BF8]/20 text-[#7CA4FF] border border-[#356BF8]/35 text-xs font-semibold cursor-pointer"
                        >
                          Switch to All Profitable (
                          {data.cohorts.allProfitable.activePositionsCount} pos)
                        </button>
                      )}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Market Directional Cards */}
            <div className="xl:col-span-7">
              {activeCohort.marketConsensus.length === 0 ? (
                <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-8 h-full flex flex-col items-center justify-center text-center">
                  <p className="text-sm font-semibold text-white">
                    Top 20 Traders Are Currently Flat
                  </p>
                  <p className="text-xs text-[#8B8D9C] mt-1 max-w-md">
                    None of the Top 20 organic wallets hold an open perpetual position at this moment. Inspect the Top 20 leaderboard below or switch cohort to All Profitable Organic.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeCohort.marketConsensus.slice(0, 8).map((m) => {
                    const isContrarian = Math.abs(m.divergencePct) >= 15;
                    return (
                      <div
                        key={m.marketId}
                        className="bg-[#0C0D16] border border-[#222536] hover:border-[#323752] rounded-xl p-3.5 transition space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <TokenBadge symbol={m.underlying} size={22} />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-white truncate">
                                {m.symbol}
                              </div>
                              <div className="text-[10px] text-[#8B8D9C] mono">
                                Mark {formatPrice(m.markPrice)}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border whitespace-nowrap ${signalBadgeClass(
                              m.signal
                            )}`}
                          >
                            {m.signal}
                          </span>
                        </div>

                        {/* Split Long / Short Consensus Bar */}
                        <div>
                          <div className="flex justify-between text-[10px] mono mb-1">
                            <span className="text-[#25E58D] font-semibold">
                              L {m.smartLongPct.toFixed(0)}% ({m.smartLongCount}) •{" "}
                              {formatCompactUSD(m.smartLongOi)}
                            </span>
                            <span className="text-[#FF5B79] font-semibold">
                              S {(100 - m.smartLongPct).toFixed(0)}% ({m.smartShortCount}) •{" "}
                              {formatCompactUSD(m.smartShortOi)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#FF2B54] overflow-hidden flex">
                            <div
                              className="h-full bg-[#25E58D]"
                              style={{ width: `${m.smartLongPct}%` }}
                            />
                          </div>
                        </div>

                        {/* Avg Entry + Crowd Divergence + uPnL */}
                        <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-[#181B29] text-[10px] mono">
                          <div>
                            <span className="text-[#676A7C] block">Avg Entry (L / S)</span>
                            <span className="text-[#DFE0E7]">
                              {m.weightedAvgLongEntry > 0
                                ? formatPrice(m.weightedAvgLongEntry)
                                : "—"}{" "}
                              /{" "}
                              {m.weightedAvgShortEntry > 0
                                ? formatPrice(m.weightedAvgShortEntry)
                                : "—"}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-[#676A7C] block">
                              Smart uPnL
                              {isContrarian && (
                                <span className="ml-1 text-[#FFD268]">• Contrarian</span>
                              )}
                            </span>
                            <span
                              className={
                                m.smartUnrealisedPnl >= 0
                                  ? "text-[#25E58D] font-semibold"
                                  : "text-[#FF5B79] font-semibold"
                              }
                            >
                              {formatSignedUSD(m.smartUnrealisedPnl, 2)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Bottom Table: Live Smart Money Positions & Top 20 Organic Traders */}
          <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
            <div className="px-4 border-b border-[#1C1E2A] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setTraderSubTab("positions")}
                  className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    traderSubTab === "positions"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Live Smart Positions ({activeCohort.livePositions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTraderSubTab("leaderboard")}
                  className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    traderSubTab === "leaderboard"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Top 20 Profitable Organic Traders ({data.top20Traders.length})
                </button>
              </div>
              <span className="hidden sm:inline text-[11px] text-[#676A7C]">
                Click any wallet to inspect full portfolio
              </span>
            </div>

            {traderSubTab === "positions" ? (
              <div className="overflow-x-auto max-h-[440px]">
                <table className="w-full text-left border-collapse text-xs min-w-[740px]">
                  <thead className="sticky top-0 bg-[#090A12] z-10">
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                      <th className="py-3 px-4 font-medium">PnL Rank</th>
                      <th className="py-3 px-4 font-medium">Wallet</th>
                      <th className="py-3 px-4 font-medium">Market</th>
                      <th className="py-3 px-4 font-medium">Side</th>
                      <th className="py-3 px-4 font-medium">Notional</th>
                      <th className="py-3 px-4 font-medium">Entry / Mark</th>
                      <th className="py-3 px-4 font-medium">Liq Price</th>
                      <th className="py-3 px-4 font-medium text-right">Unrealised PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181A27]">
                    {activeCohort.livePositions.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-xs text-[#8B8D9C]"
                        >
                          No live positions open for this cohort right now.
                        </td>
                      </tr>
                    ) : (
                      activeCohort.livePositions.map((p, i) => (
                        <tr
                          key={`${p.accountId}-${p.marketId}-${i}`}
                          className="hover:bg-[#12141F] transition"
                        >
                          <td className="py-2.5 px-4 mono font-bold text-[#DFE0E7]">
                            #{p.traderRank}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onInspectAccount(p.address || p.accountId)}
                                className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                                title={p.address || p.accountId}
                              >
                                {shortHash(p.address || p.accountId)}
                              </button>
                              {onToggleFollow && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onToggleFollow({
                                      accountId: p.accountId,
                                      address: p.address,
                                      label: `Smart #${p.traderRank}`,
                                    })
                                  }
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition cursor-pointer ${
                                    isFollowing?.(p.accountId)
                                      ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                                      : "bg-[#131624] text-[#8B8D9C] border-[#24283D] hover:text-white hover:border-[#356BF8]"
                                  }`}
                                >
                                  {isFollowing?.(p.accountId) ? "Following" : "Follow"}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <TokenBadge symbol={p.underlying} size={18} />
                              <span className="font-semibold text-white">{p.symbol}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                                p.direction === "Long"
                                  ? "bg-[#25E58D]/15 text-[#25E58D]"
                                  : "bg-[#FF2B54]/15 text-[#FF5B79]"
                              }`}
                            >
                              {p.direction.toUpperCase()}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 mono font-bold text-white">
                            {formatUSD(p.notionalValue, 0)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatPrice(p.entryPrice)}{" "}
                            <span className="text-[#676A7C]">→</span>{" "}
                            {formatPrice(p.markPrice)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#F6B51E]">
                            {formatPrice(p.liqPrice)}
                          </td>
                          <td
                            className={`py-2.5 px-4 mono font-semibold text-right ${
                              p.unrealisedPnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                            }`}
                          >
                            {formatSignedUSD(p.unrealisedPnl, 2)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[480px]">
                <table className="w-full text-left border-collapse text-xs min-w-[780px]">
                  <thead className="sticky top-0 bg-[#090A12] z-10">
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                      <th className="py-3 px-4 font-medium">Rank</th>
                      <th className="py-3 px-4 font-medium">Wallet</th>
                      <th className="py-3 px-4 font-medium">Total PnL</th>
                      <th className="py-3 px-4 font-medium">Realised / Unrealised</th>
                      <th className="py-3 px-4 font-medium">Equity</th>
                      <th className="py-3 px-4 font-medium">Win Rate</th>
                      <th className="py-3 px-4 font-medium">Live Bias</th>
                      <th className="py-3 px-4 font-medium text-right">Active Exposure</th>
                      <th className="py-3 px-4 font-medium text-right">Alerts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181A27]">
                    {data.top20Traders.map((t) => {
                      const followed = Boolean(isFollowing?.(t.accountId));
                      return (
                      <tr key={t.accountId} className="hover:bg-[#12141F] transition">
                        <td className="py-2.5 px-4 mono font-bold">
                          <span
                            className={
                              t.rank === 1
                                ? "text-[#F6E626]"
                                : t.rank <= 3
                                ? "text-[#25E58D]"
                                : "text-[#DFE0E7]"
                            }
                          >
                            #{t.rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onInspectAccount(t.address || t.accountId)}
                            className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            title={t.address || t.accountId}
                          >
                            {shortHash(t.address || t.accountId)}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 mono font-bold text-[#25E58D]">
                          {formatSignedUSD(t.totalPnl, 2)}
                        </td>
                        <td className="py-2.5 px-4 mono text-[11px]">
                          <span
                            className={
                              t.realisedPnl >= 0 ? "text-[#DFE0E7]" : "text-[#FF5B79]"
                            }
                          >
                            {formatSignedUSD(t.realisedPnl, 0)}
                          </span>
                          <span className="text-[#4F5368] mx-1">/</span>
                          <span
                            className={
                              t.unrealisedPnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                            }
                          >
                            {formatSignedUSD(t.unrealisedPnl, 0)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                          {formatUSD(t.equity, 0)}
                        </td>
                        <td className="py-2.5 px-4 mono">
                          {t.winRatePct !== null ? (
                            <span className="text-[#DFE0E7]">
                              {t.winRatePct.toFixed(0)}%{" "}
                              <span className="text-[#676A7C] text-[10px]">
                                ({t.winsCount}W/{t.lossesCount}L)
                              </span>
                            </span>
                          ) : (
                            <span className="text-[#676A7C]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                              t.dominantBias === "Long"
                                ? "bg-[#25E58D]/15 text-[#25E58D]"
                                : t.dominantBias === "Short"
                                ? "bg-[#FF2B54]/15 text-[#FF5B79]"
                                : t.dominantBias === "Hedged"
                                ? "bg-[#F6B51E]/15 text-[#FFD268]"
                                : "bg-[#191C2B] text-[#7E8299]"
                            }`}
                          >
                            {t.dominantBias.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 mono text-right">
                          {t.openNotional > 0 ? (
                            <span className="text-white font-semibold">
                              {formatCompactUSD(t.openNotional)}{" "}
                              <span className="text-[#676A7C] text-[10px]">
                                ({t.openPositionsCount} pos)
                              </span>
                            </span>
                          ) : (
                            <span className="text-[#676A7C]">Flat</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {onToggleFollow && (
                            <button
                              type="button"
                              onClick={() =>
                                onToggleFollow({
                                  accountId: t.accountId,
                                  address: t.address,
                                  label: `Smart #${t.rank}`,
                                })
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                                followed
                                  ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35 hover:bg-[#25E58D]/20"
                                  : "bg-[#141828] text-[#DFE0E7] border-[#282E4A] hover:border-[#356BF8] hover:text-white"
                              }`}
                            >
                              {followed ? "Following" : "+ Follow"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== SECTION 2: HALL OF FAME & REKT ==================== */}
      {section === "hall" && (
        <div className="space-y-5">
          {/* 4 Hall of Fame KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Total Liquidated ({hallWindow === "7d" ? "7D" : "All"})</span>
                <span className="mono text-[11px] text-[#FF5B79]">
                  {activeHall.stats.liquidationCount} events
                </span>
              </div>
              <div className="text-xl font-bold text-white mono">
                {formatUSD(activeHall.stats.totalLiquidatedUsd, 0)}
              </div>
              <div className="mt-2 text-[11px] text-[#8B8D9C] mono">
                Most Rekt:{" "}
                <strong className="text-white">
                  {activeHall.stats.mostRektMarket
                    ? `${activeHall.stats.mostRektMarket.symbol} (${formatCompactUSD(
                        activeHall.stats.mostRektMarket.totalUsd
                      )})`
                    : "—"}
                </strong>
              </div>
            </div>

            <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Long vs. Short Rekt</span>
                <span className="mono text-[11px] text-[#DFE0E7]">
                  {liqLongPct.toFixed(0)}% Longs
                </span>
              </div>
              <div className="mt-2.5">
                <div className="h-2 w-full rounded-full bg-[#25E58D] overflow-hidden flex">
                  <div
                    className="h-full bg-[#FF2B54]"
                    style={{ width: `${liqLongPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] mt-1.5 mono">
                  <span className="text-[#FF5B79]">
                    Longs Rekt {formatCompactUSD(activeHall.stats.longLiquidatedUsd)}
                  </span>
                  <span className="text-[#25E58D]">
                    Shorts Rekt {formatCompactUSD(activeHall.stats.shortLiquidatedUsd)}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-[#0C0D16] border border-[#FF2B54]/25 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Biggest Single Rekt</span>
                <span className="mono text-[10px] text-[#FF5B79] font-bold">
                  #1 REKT
                </span>
              </div>
              <div className="text-xl font-bold text-[#FF5B79] mono">
                {formatUSD(activeHall.stats.biggestSingleRektUsd, 0)}
              </div>
              <div className="mt-2 text-[11px] text-[#8B8D9C] mono truncate">
                {topRekt
                  ? `${topRekt.symbol} ${topRekt.direction} • ${timeAgo(
                      topRekt.createdAtMs
                    )}`
                  : "No liquidations in window"}
              </div>
            </div>

            <div className="bg-[#0C0D16] border border-[#25E58D]/25 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                <span>Biggest Single Win</span>
                <span className="mono text-[10px] text-[#25E58D] font-bold">
                  #1 LEGEND
                </span>
              </div>
              <div className="text-xl font-bold text-[#25E58D] mono">
                {formatSignedUSD(activeHall.stats.biggestSingleWinUsd, 0)}
              </div>
              <div className="mt-2 text-[11px] text-[#8B8D9C] mono truncate">
                {topWinner
                  ? `${topWinner.symbol} ${topWinner.direction} • ${topWinner.status}`
                  : "No winning trades in window"}
              </div>
            </div>
          </section>

          {/* Featured Spotlight Cards (Crown Winner vs Crown Rekt) */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* #1 Champion Trade */}
            <div className="bg-gradient-to-br from-[#0C1614] via-[#0C0D16] to-[#0C0D16] border border-[#25E58D]/30 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-[#25E58D]/15 text-[#25E58D] text-[11px] font-bold mono">
                  TOP PROFIT SHOWCASE • {hallWindow === "7d" ? "7D" : "ALL-TIME"}
                </span>
                {topWinner && (
                  <span className="text-[11px] text-[#8B8D9C] mono">
                    {topWinner.status} • {timeAgo(topWinner.timestampMs)}
                  </span>
                )}
              </div>

              {topWinner ? (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <TokenBadge symbol={topWinner.underlying} size={24} />
                        <span className="text-base font-bold text-white">
                          {topWinner.symbol}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                            topWinner.direction === "Long"
                              ? "bg-[#25E58D]/15 text-[#25E58D]"
                              : "bg-[#FF2B54]/15 text-[#FF5B79]"
                          }`}
                        >
                          {topWinner.direction.toUpperCase()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onInspectAccount(topWinner.address || topWinner.accountId)
                        }
                        className="text-xs mono text-[#68CDFF] hover:underline cursor-pointer"
                      >
                        Trader: {shortHash(topWinner.address || topWinner.accountId)} ↗
                      </button>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl sm:text-3xl font-extrabold text-[#25E58D] mono">
                        {formatSignedUSD(topWinner.pnl, 2)}
                      </div>
                      <div className="text-[11px] text-[#8B8D9C] mono">
                        Size {formatCompactUSD(topWinner.notional)} • Held{" "}
                        {formatDuration(topWinner.durationMs)}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#1D2B28] text-[11px] mono">
                    <div>
                      <span className="text-[#676A7C] block text-[10px]">Entry</span>
                      <span className="text-white">{formatPrice(topWinner.entryPrice)}</span>
                    </div>
                    <div>
                      <span className="text-[#676A7C] block text-[10px]">
                        {topWinner.status === "Live Open" ? "Mark" : "Exit"}
                      </span>
                      <span className="text-white">{formatPrice(topWinner.exitPrice)}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[#676A7C] block text-[10px]">Return / Size</span>
                      <span className="text-[#25E58D] font-bold">
                        +{topWinner.returnOnNotionalPct.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#8B8D9C] py-4">
                  No major profitable trades recorded in this window yet. Switch to All-Time to view historical legends.
                </p>
              )}
            </div>

            {/* #1 Brutal Liquidation */}
            <div className="bg-gradient-to-br from-[#190C12] via-[#0C0D16] to-[#0C0D16] border border-[#FF2B54]/30 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-[#FF2B54]/15 text-[#FF5B79] text-[11px] font-bold mono">
                  REKT HALL OF FAME • {hallWindow === "7d" ? "7D" : "ALL-TIME"}
                </span>
                {topRekt && (
                  <span className="text-[11px] text-[#8B8D9C] mono">
                    Liq #{topRekt.liquidationId} • {timeAgo(topRekt.createdAtMs)}
                  </span>
                )}
              </div>

              {topRekt ? (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <TokenBadge symbol={topRekt.underlying} size={24} />
                        <span className="text-base font-bold text-white">
                          {topRekt.symbol}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                            topRekt.direction === "Long"
                              ? "bg-[#FF2B54]/20 text-[#FF5B79]"
                              : "bg-[#25E58D]/15 text-[#25E58D]"
                          }`}
                        >
                          {topRekt.direction.toUpperCase()} REKT
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onInspectAccount(topRekt.address || topRekt.accountId)
                        }
                        className="text-xs mono text-[#68CDFF] hover:underline cursor-pointer"
                      >
                        Victim: {shortHash(topRekt.address || topRekt.accountId)} ↗
                      </button>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl sm:text-3xl font-extrabold text-[#FF5B79] mono">
                        {formatUSD(topRekt.liquidatedValue, 2)}
                      </div>
                      <div className="text-[11px] text-[#8B8D9C] mono">
                        {topRekt.marginGroup} • {topRekt.outcome}
                        {topRekt.reason ? ` (${topRekt.reason})` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#2E1A22] text-[11px] mono">
                    <div>
                      <span className="text-[#676A7C] block text-[10px]">Liq Mark</span>
                      <span className="text-white">{formatPrice(topRekt.markPrice)}</span>
                    </div>
                    <div>
                      <span className="text-[#676A7C] block text-[10px]">Size</span>
                      <span className="text-white">
                        {topRekt.size.toLocaleString("en-US", {
                          maximumFractionDigits: 4,
                        })}{" "}
                        {topRekt.underlying}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[#676A7C] block text-[10px]">Tx Proof</span>
                      {topRekt.txHash ? (
                        <a
                          href={`${netCfg.explorerUrl}/tx/${topRekt.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#68CDFF] hover:underline"
                        >
                          Realscan ↗
                        </a>
                      ) : (
                        <span className="text-[#676A7C]">On-chain</span>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#8B8D9C] py-4">
                  Zero liquidations in this timeframe. Switch to All-Time to inspect historical liquidations.
                </p>
              )}
            </div>
          </section>

          {/* Hall of Fame Tabbed Tables */}
          <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
            <div className="px-4 border-b border-[#1C1E2A] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setHallTab("liquidations")}
                  className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    hallTab === "liquidations"
                      ? "border-[#FF2B54] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Rekt Liquidations ({activeHall.biggestLiquidations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHallTab("wins")}
                  className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    hallTab === "wins"
                      ? "border-[#25E58D] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Biggest Winning Trades ({activeHall.biggestWins.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHallTab("blowups")}
                  className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    hallTab === "blowups"
                      ? "border-[#F6B51E] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Realized Blowups ({activeHall.biggestBlowups.length})
                </button>
              </div>
              <span className="hidden sm:inline text-[11px] text-[#676A7C]">
                Ranked by USD impact
              </span>
            </div>

            {hallTab === "liquidations" && (
              <div className="overflow-x-auto max-h-[480px]">
                <table className="w-full text-left border-collapse text-xs min-w-[740px]">
                  <thead className="sticky top-0 bg-[#090A12] z-10">
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                      <th className="py-3 px-4 font-medium">Rank</th>
                      <th className="py-3 px-4 font-medium">Victim Wallet</th>
                      <th className="py-3 px-4 font-medium">Market</th>
                      <th className="py-3 px-4 font-medium">Side</th>
                      <th className="py-3 px-4 font-medium">Liquidated Value</th>
                      <th className="py-3 px-4 font-medium">Liq Mark</th>
                      <th className="py-3 px-4 font-medium">Mode / Engine</th>
                      <th className="py-3 px-4 font-medium text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181A27]">
                    {activeHall.biggestLiquidations.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-xs text-[#8B8D9C]"
                        >
                          No liquidations recorded in this timeframe. Try switching to All-Time.
                        </td>
                      </tr>
                    ) : (
                      activeHall.biggestLiquidations.map((l, idx) => (
                        <tr key={l.id} className="hover:bg-[#12141F] transition">
                          <td className="py-2.5 px-4 mono font-bold">
                            <span
                              className={
                                idx === 0
                                  ? "text-[#FF5B79]"
                                  : idx < 3
                                  ? "text-[#FFD268]"
                                  : "text-[#8B8D9C]"
                              }
                            >
                              #{idx + 1}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => onInspectAccount(l.address || l.accountId)}
                              className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            >
                              {shortHash(l.address || l.accountId)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <TokenBadge symbol={l.underlying} size={18} />
                              <span className="font-semibold text-white">{l.symbol}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                                l.direction === "Long"
                                  ? "bg-[#FF2B54]/15 text-[#FF5B79]"
                                  : "bg-[#25E58D]/15 text-[#25E58D]"
                              }`}
                            >
                              {l.direction.toUpperCase()} REKT
                            </span>
                          </td>
                          <td className="py-2.5 px-4 mono font-bold text-[#FF5B79]">
                            {formatUSD(l.liquidatedValue, 2)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatPrice(l.markPrice)}
                          </td>
                          <td className="py-2.5 px-4 text-[11px] text-[#8B8D9C] mono">
                            {l.marginGroup} • {l.reason || l.outcome}
                          </td>
                          <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                            <div className="inline-flex items-center gap-2">
                              <span>{timeAgo(l.createdAtMs)}</span>
                              {l.txHash && (
                                <a
                                  href={`${netCfg.explorerUrl}/tx/${l.txHash}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#68CDFF] hover:underline"
                                  title="View on Realscan"
                                >
                                  ↗
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {hallTab === "wins" && (
              <div className="overflow-x-auto max-h-[480px]">
                <table className="w-full text-left border-collapse text-xs min-w-[740px]">
                  <thead className="sticky top-0 bg-[#090A12] z-10">
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                      <th className="py-3 px-4 font-medium">Rank</th>
                      <th className="py-3 px-4 font-medium">Trader</th>
                      <th className="py-3 px-4 font-medium">Market</th>
                      <th className="py-3 px-4 font-medium">Side</th>
                      <th className="py-3 px-4 font-medium">Profit (PnL)</th>
                      <th className="py-3 px-4 font-medium">Size</th>
                      <th className="py-3 px-4 font-medium">Entry → Exit</th>
                      <th className="py-3 px-4 font-medium text-right">Status / Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181A27]">
                    {activeHall.biggestWins.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-xs text-[#8B8D9C]"
                        >
                          No winning trades recorded in this timeframe. Try switching to All-Time.
                        </td>
                      </tr>
                    ) : (
                      activeHall.biggestWins.map((w, idx) => (
                        <tr key={w.id} className="hover:bg-[#12141F] transition">
                          <td className="py-2.5 px-4 mono font-bold">
                            <span
                              className={
                                idx === 0
                                  ? "text-[#F6E626]"
                                  : idx < 3
                                  ? "text-[#25E58D]"
                                  : "text-[#8B8D9C]"
                              }
                            >
                              #{idx + 1}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => onInspectAccount(w.address || w.accountId)}
                              className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            >
                              {shortHash(w.address || w.accountId)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <TokenBadge symbol={w.underlying} size={18} />
                              <span className="font-semibold text-white">{w.symbol}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                                w.direction === "Long"
                                  ? "bg-[#25E58D]/15 text-[#25E58D]"
                                  : "bg-[#FF2B54]/15 text-[#FF5B79]"
                              }`}
                            >
                              {w.direction.toUpperCase()}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 mono font-bold text-[#25E58D]">
                            {formatSignedUSD(w.pnl, 2)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatCompactUSD(w.notional)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatPrice(w.entryPrice)}{" "}
                            <span className="text-[#676A7C]">→</span>{" "}
                            {formatPrice(w.exitPrice)}
                          </td>
                          <td className="py-2.5 px-4 mono text-right">
                            <span
                              className={`mr-2 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                w.status === "Live Open"
                                  ? "bg-[#356BF8]/20 text-[#7CA4FF]"
                                  : "bg-[#191C2B] text-[#8B8D9C]"
                              }`}
                            >
                              {w.status}
                            </span>
                            <span className="text-[#8B8D9C]">
                              {timeAgo(w.timestampMs)}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {hallTab === "blowups" && (
              <div className="overflow-x-auto max-h-[480px]">
                <table className="w-full text-left border-collapse text-xs min-w-[740px]">
                  <thead className="sticky top-0 bg-[#090A12] z-10">
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                      <th className="py-3 px-4 font-medium">Rank</th>
                      <th className="py-3 px-4 font-medium">Trader</th>
                      <th className="py-3 px-4 font-medium">Market</th>
                      <th className="py-3 px-4 font-medium">Side</th>
                      <th className="py-3 px-4 font-medium">Realised Loss</th>
                      <th className="py-3 px-4 font-medium">Size</th>
                      <th className="py-3 px-4 font-medium">Entry → Close</th>
                      <th className="py-3 px-4 font-medium text-right">Exit Type / Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181A27]">
                    {activeHall.biggestBlowups.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-xs text-[#8B8D9C]"
                        >
                          No realized blowups recorded in this timeframe. Try switching to All-Time.
                        </td>
                      </tr>
                    ) : (
                      activeHall.biggestBlowups.map((b, idx) => (
                        <tr key={b.id} className="hover:bg-[#12141F] transition">
                          <td className="py-2.5 px-4 mono font-bold text-[#8B8D9C]">
                            #{idx + 1}
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => onInspectAccount(b.address || b.accountId)}
                              className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            >
                              {shortHash(b.address || b.accountId)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <TokenBadge symbol={b.underlying} size={18} />
                              <span className="font-semibold text-white">{b.symbol}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                                b.direction === "Long"
                                  ? "bg-[#25E58D]/15 text-[#25E58D]"
                                  : "bg-[#FF2B54]/15 text-[#FF5B79]"
                              }`}
                            >
                              {b.direction.toUpperCase()}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 mono font-bold text-[#FF5B79]">
                            {formatSignedUSD(b.pnl, 2)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatCompactUSD(b.notional)}
                          </td>
                          <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                            {formatPrice(b.entryPrice)}{" "}
                            <span className="text-[#676A7C]">→</span>{" "}
                            {formatPrice(b.exitPrice)}
                          </td>
                          <td className="py-2.5 px-4 mono text-right">
                            <span
                              className={`mr-2 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                b.wasLiquidated
                                  ? "bg-[#FF2B54]/15 text-[#FF5B79]"
                                  : "bg-[#191C2B] text-[#8B8D9C]"
                              }`}
                            >
                              {b.wasLiquidated ? "LIQUIDATED" : "CLOSED"}
                            </span>
                            <span className="text-[#8B8D9C]">
                              {timeAgo(b.timestampMs)}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
