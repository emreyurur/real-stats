"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { SmartMoneySkeleton } from "@/components/NetworkSkeletons";
import type {
  AccountRole,
  CapitalFlowsResponse,
  CohortCapitalDataset,
} from "@/app/api/capital-flows/route";

type TimeRange = "7d" | "30d" | "all";
type CohortMode = "all" | "organic";
type WhaleTab = "depositors" | "withdrawers" | "transfers";

function formatUSD(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return "$0.00";
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000_000) return `$${(val / 1_000_000_000_000).toFixed(2)}T`;
  if (abs >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatCompactUSD(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatSignedUSD(val: number, decimals = 2): string {
  const eps = 0.5 / Math.pow(10, decimals);
  if (Math.abs(val) < eps) return `$${(0).toFixed(decimals)}`;
  const abs = Math.abs(val);
  let body: string;
  if (abs >= 1_000_000) body = `$${(abs / 1_000_000).toFixed(2)}M`;
  else if (abs >= 100_000) body = `$${(abs / 1_000).toFixed(1)}K`;
  else {
    body = `$${abs.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
  return `${val > 0 ? "+" : "-"}${body}`;
}

function shortAddr(addr: string, start = 6, end = 4): string {
  if (!addr) return "N/A";
  if (addr.length <= start + end + 3) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function timeAgo(ms: number): string {
  if (!ms) return "N/A";
  const diff = Math.max(0, Date.now() - ms);
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function roleBadge(role: AccountRole) {
  if (role === "Market Maker") {
    return (
      <span className="px-1.5 py-0.5 rounded bg-[#356BF8]/15 text-[#80A4FF] border border-[#356BF8]/30 text-[9.5px] font-bold uppercase">
        MM
      </span>
    );
  }
  if (role === "Liquidator") {
    return (
      <span className="px-1.5 py-0.5 rounded bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/30 text-[9.5px] font-bold uppercase">
        Liquidator
      </span>
    );
  }
  if (role === "Insurance Vault") {
    return (
      <span className="px-1.5 py-0.5 rounded bg-[#25E58D]/12 text-[#25E58D] border border-[#25E58D]/30 text-[9.5px] font-bold uppercase">
        Insurance
      </span>
    );
  }
  return null;
}

export default function CapitalFlowsView({
  network = "mainnet",
  onSelectWallet,
  isFollowed,
  onToggleFollow,
}: {
  network?: RealNetwork;
  onSelectWallet?: (wallet: string) => void;
  isFollowed?: (accountId: string) => boolean;
  onToggleFollow?: (trader: {
    accountId: string;
    address: string;
    label?: string;
  }) => void;
}) {
  const netCfg = getNetworkConfig(network);
  const [data, setData] = useState<CapitalFlowsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cohort, setCohort] = useState<CohortMode>("all");
  const [range, setRange] = useState<TimeRange>("30d");
  const [activeTab, setActiveTab] = useState<WhaleTab>("depositors");

  const flowChartElRef = useRef<HTMLDivElement | null>(null);
  const flowChartInstRef = useRef<echarts.ECharts | null>(null);
  const userChartElRef = useRef<HTMLDivElement | null>(null);
  const userChartInstRef = useRef<echarts.ECharts | null>(null);

  const loadData = useCallback(
    async (force = false) => {
      try {
        if (force) setRefreshing(true);
        else setLoading((prev) => prev || !data);
        setError(null);
        const res = await fetch(
          `/api/capital-flows?net=${network}${force ? "&refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: CapitalFlowsResponse = await res.json();
        setData(json);
      } catch (err: any) {
        setError(err?.message || "Failed to load capital flows telemetry");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [network]
  );

  useEffect(() => {
    setData(null);
    setLoading(true);
    loadData(false);

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadData(false);
    }, 60_000);

    const onVisible = () => {
      if (!document.hidden) loadData(false);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadData]);

  const dataset: CohortCapitalDataset | null = useMemo(() => {
    if (!data) return null;
    return cohort === "organic" ? data.organic : data.all;
  }, [data, cohort]);

  const slicedFlows = useMemo(() => {
    if (!dataset) return [];
    const list = dataset.dailyFlows;
    if (range === "7d") return list.slice(-7);
    if (range === "30d") return list.slice(-30);
    return list;
  }, [dataset, range]);

  const slicedUsers = useMemo(() => {
    if (!dataset) return [];
    const list = dataset.dailyUsers;
    if (range === "7d") return list.slice(-7);
    if (range === "30d") return list.slice(-30);
    return list;
  }, [dataset, range]);

  const activePeriodStats = useMemo(() => {
    if (!dataset) return null;
    if (range === "7d") return dataset.periods.d7;
    if (range === "30d") return dataset.periods.d30;
    return dataset.periods.all;
  }, [dataset, range]);

  // ECharts #1: Daily Inflow vs Outflow + Cumulative Net Flow
  useEffect(() => {
    const el = flowChartElRef.current;
    if (!el || slicedFlows.length === 0) return;

    const existing = echarts.getInstanceByDom(el);
    if (flowChartInstRef.current && flowChartInstRef.current !== existing) {
      flowChartInstRef.current.dispose();
      flowChartInstRef.current = null;
    }
    const chart = existing || echarts.init(el);
    flowChartInstRef.current = chart;

    const labels = slicedFlows.map((d) => formatShortDate(d.date));
    const inflows = slicedFlows.map((d) => Number(d.inflow.toFixed(2)));
    const outflows = slicedFlows.map((d) => Number((-d.outflow).toFixed(2)));
    const cumNet = slicedFlows.map((d) => Number(d.cumulativeNetFlow.toFixed(2)));

    chart.setOption(
      {
        backgroundColor: "transparent",
        animationDuration: 350,
        grid: { top: 34, left: 56, right: 56, bottom: 28 },
        legend: {
          top: 0,
          right: 0,
          itemWidth: 10,
          itemHeight: 8,
          textStyle: { color: "#8B8D9C", fontSize: 11 },
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#0C0E18",
          borderColor: "#282D44",
          textStyle: { color: "#F4F4F7", fontSize: 12 },
          axisPointer: { type: "shadow" },
          formatter: (params: any) => {
            if (!Array.isArray(params) || params.length === 0) return "";
            const idx = params[0].dataIndex;
            const pt = slicedFlows[idx];
            if (!pt) return "";
            return `
              <div style="font-family:monospace;min-width:190px">
                <div style="font-weight:700;margin-bottom:6px;color:#fff">${pt.date} (UTC)</div>
                <div style="display:flex;justify-content:space-between;gap:12px">
                  <span style="color:#8B8D9C">Deposits (${pt.depositCount})</span>
                  <span style="color:#25E58D;font-weight:700">+${formatUSD(pt.inflow)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:12px">
                  <span style="color:#8B8D9C">Withdrawals (${pt.withdrawalCount})</span>
                  <span style="color:#FF5B79;font-weight:700">-${formatUSD(pt.outflow)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:12px;margin-top:4px;padding-top:4px;border-top:1px solid #222638">
                  <span style="color:#8B8D9C">Daily Net</span>
                  <span style="color:${pt.netFlow >= 0 ? "#25E58D" : "#FF5B79"};font-weight:700">${formatSignedUSD(pt.netFlow)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:12px">
                  <span style="color:#8B8D9C">Cumulative Net</span>
                  <span style="color:#80A4FF;font-weight:700">${formatUSD(pt.cumulativeNetFlow)}</span>
                </div>
              </div>
            `;
          },
        },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: "#222638" } },
          axisLabel: { color: "#6E7286", fontSize: 10 },
          axisTick: { show: false },
        },
        yAxis: [
          {
            type: "value",
            splitLine: { lineStyle: { color: "#171A29" } },
            axisLabel: {
              color: "#6E7286",
              fontSize: 10,
              formatter: (v: number) => formatCompactUSD(v),
            },
          },
          {
            type: "value",
            splitLine: { show: false },
            axisLabel: {
              color: "#80A4FF",
              fontSize: 10,
              formatter: (v: number) => formatCompactUSD(v),
            },
          },
        ],
        series: [
          {
            name: "Inflow",
            type: "bar",
            stack: "flows",
            barMaxWidth: 16,
            itemStyle: { color: "#25E58D", borderRadius: [3, 3, 0, 0] },
            data: inflows,
          },
          {
            name: "Outflow",
            type: "bar",
            stack: "flows",
            barMaxWidth: 16,
            itemStyle: { color: "#FF5B79", borderRadius: [0, 0, 3, 3] },
            data: outflows,
          },
          {
            name: "Cumulative Net",
            type: "line",
            yAxisIndex: 1,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 2.2, color: "#5887FF" },
            itemStyle: { color: "#5887FF" },
            data: cumNet,
          },
        ],
      },
      true
    );

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
    };
  }, [slicedFlows]);

  // ECharts #2: Daily New Wallets & Cumulative User Growth
  useEffect(() => {
    const el = userChartElRef.current;
    if (!el || slicedUsers.length === 0) return;

    const existing = echarts.getInstanceByDom(el);
    if (userChartInstRef.current && userChartInstRef.current !== existing) {
      userChartInstRef.current.dispose();
      userChartInstRef.current = null;
    }
    const chart = existing || echarts.init(el);
    userChartInstRef.current = chart;

    const labels = slicedUsers.map((u) => formatShortDate(u.date));
    const daily = slicedUsers.map((u) => u.newUsers);
    const cumulative = slicedUsers.map((u) => u.cumulativeUsers);

    chart.setOption(
      {
        backgroundColor: "transparent",
        animationDuration: 350,
        grid: { top: 34, left: 46, right: 48, bottom: 28 },
        legend: {
          top: 0,
          right: 0,
          itemWidth: 10,
          itemHeight: 8,
          textStyle: { color: "#8B8D9C", fontSize: 11 },
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#0C0E18",
          borderColor: "#282D44",
          textStyle: { color: "#F4F4F7", fontSize: 12 },
          formatter: (params: any) => {
            if (!Array.isArray(params) || params.length === 0) return "";
            const idx = params[0].dataIndex;
            const pt = slicedUsers[idx];
            if (!pt) return "";
            return `
              <div style="font-family:monospace;min-width:170px">
                <div style="font-weight:700;margin-bottom:6px;color:#fff">${pt.date} (UTC)</div>
                <div style="display:flex;justify-content:space-between;gap:12px">
                  <span style="color:#8B8D9C">New Wallets</span>
                  <span style="color:#80A4FF;font-weight:700">+${pt.newUsers.toLocaleString("en-US")}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:12px">
                  <span style="color:#8B8D9C">Cumulative Users</span>
                  <span style="color:#25E58D;font-weight:700">${pt.cumulativeUsers.toLocaleString("en-US")}</span>
                </div>
              </div>
            `;
          },
        },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: "#222638" } },
          axisLabel: { color: "#6E7286", fontSize: 10 },
          axisTick: { show: false },
        },
        yAxis: [
          {
            type: "value",
            minInterval: 1,
            splitLine: { lineStyle: { color: "#171A29" } },
            axisLabel: { color: "#6E7286", fontSize: 10 },
          },
          {
            type: "value",
            minInterval: 1,
            splitLine: { show: false },
            axisLabel: { color: "#25E58D", fontSize: 10 },
          },
        ],
        series: [
          {
            name: "New Wallets",
            type: "bar",
            barMaxWidth: 16,
            itemStyle: { color: "#356BF8", borderRadius: [3, 3, 0, 0] },
            data: daily,
          },
          {
            name: "Cumulative Users",
            type: "line",
            yAxisIndex: 1,
            smooth: true,
            showSymbol: false,
            lineStyle: { width: 2.2, color: "#25E58D" },
            itemStyle: { color: "#25E58D" },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(37, 229, 141, 0.22)" },
                { offset: 1, color: "rgba(37, 229, 141, 0.01)" },
              ]),
            },
            data: cumulative,
          },
        ],
      },
      true
    );

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
    };
  }, [slicedUsers]);

  // Dispose charts cleanly on unmount
  useEffect(() => {
    return () => {
      flowChartInstRef.current?.dispose();
      flowChartInstRef.current = null;
      userChartInstRef.current?.dispose();
      userChartInstRef.current = null;
    };
  }, []);

  if (loading && !data) {
    return <SmartMoneySkeleton />;
  }

  if (error && !data) {
    return (
      <div className="bg-[#0C0D16] border border-[#FF2B54]/30 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-semibold text-[#FF5B79]">
          Failed to load Capital Flows &amp; Growth telemetry
        </div>
        <p className="text-xs text-[#8B8D9C]">{error}</p>
        <button
          type="button"
          onClick={() => loadData(true)}
          className="px-4 py-2 rounded-lg bg-[#191C2B] hover:bg-[#23273D] border border-[#2C314A] text-xs font-semibold text-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data || !dataset || !activePeriodStats) return null;

  const rangeLabel = range === "7d" ? "7D" : range === "30d" ? "30D" : "All-Time";
  const fundedPct =
    dataset.totalUsers > 0 ? (dataset.fundedUsers / dataset.totalUsers) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* Top Macro Header & Controls */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 sm:p-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[#F4F4F7] tracking-tight">
                Capital Flows, TVL &amp; User Growth
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#141726] border border-[#252A40] text-[#DFE0E7] mono">
                {data.assetSymbol}
              </span>
              {cohort === "organic" && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#25E58D]/12 text-[#25E58D] border border-[#25E58D]/30">
                  Organic Traders Only
                </span>
              )}
            </div>
            <p className="text-xs text-[#8B8D9C]">
              Daily {data.assetSymbol} deposits vs. completed withdrawals, net TVL inflows, new wallet adoption curve and top capital whales on {netCfg.label}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Cohort Filter */}
            <div className="inline-flex bg-[#090A12] p-0.5 rounded-lg border border-[#202334]">
              <button
                type="button"
                onClick={() => setCohort("all")}
                className={`px-2 sm:px-2.5 py-1.5 rounded-md text-[10.5px] sm:text-[11px] font-semibold transition cursor-pointer ${
                  cohort === "all"
                    ? "bg-[#191D30] text-white"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                All Capital
              </button>
              <button
                type="button"
                onClick={() => setCohort("organic")}
                className={`px-2 sm:px-2.5 py-1.5 rounded-md text-[10.5px] sm:text-[11px] font-semibold transition cursor-pointer ${
                  cohort === "organic"
                    ? "bg-[#191D30] text-white"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                Organic Only
              </button>
            </div>

            {/* Timeframe Selector */}
            <div className="inline-flex bg-[#090A12] p-0.5 rounded-lg border border-[#202334]">
              {(
                [
                  { id: "7d", label: "7D" },
                  { id: "30d", label: "30D" },
                  { id: "all", label: "All" },
                ] as { id: TimeRange; label: string }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setRange(t.id)}
                  className={`px-2 sm:px-2.5 py-1.5 rounded-md text-[10.5px] sm:text-[11px] font-bold mono transition cursor-pointer ${
                    range === t.id
                      ? "bg-[#F4F4F7] text-[#05060C]"
                      : "text-[#6E7286] hover:text-[#DFE0E7]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Inline Refresh Icon Button */}
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              title="Refresh capital flows"
              aria-label="Refresh capital flows"
              className="w-8 h-8 rounded-lg bg-[#141726] hover:bg-[#1E2236] border border-[#282D44] flex items-center justify-center text-[#DFE0E7] hover:text-white transition cursor-pointer disabled:opacity-50 shrink-0"
            >
              <svg
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </button>
          </div>
        </div>
      </section>

      {/* 4 Macro Growth KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* Protocol TVL */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              Protocol TVL
            </span>
            <span className="text-[10.5px] mono text-[#80A4FF] font-semibold">
              {data.tvlUtilizationPct.toFixed(1)}% of Cap
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#F4F4F7] mono tracking-tight">
            {formatUSD(data.tvl)}
          </div>
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-full bg-[#181B2A] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#356BF8]"
                style={{
                  width: `${Math.max(2, Math.min(100, data.tvlUtilizationPct))}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[10.5px] mono text-[#6E7286]">
              <span className="truncate">Cap: {formatUSD(data.maxTvl, 0)}</span>
              <span className="shrink-0">
                Net: {formatSignedUSD(dataset.periods.all.netFlow, 0)}
              </span>
            </div>
          </div>
        </div>

        {/* Selected Window Net Inflow */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              {rangeLabel} Net Capital Flow
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#141726] border border-[#242940] text-[10px] mono text-[#8B8D9C]">
              {activePeriodStats.depositCount + activePeriodStats.withdrawalCount} txs
            </span>
          </div>
          <div
            className={`text-xl sm:text-2xl font-bold mono tracking-tight ${
              activePeriodStats.netFlow >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(activePeriodStats.netFlow)}
          </div>
          <div className="flex items-center justify-between text-[11px] mono">
            <span className="text-[#25E58D]">
              In: {formatUSD(activePeriodStats.inflow, 0)}
            </span>
            <span className="text-[#FF5B79]">
              Out: {formatUSD(activePeriodStats.outflow, 0)}
            </span>
          </div>
        </div>

        {/* Total Unique Wallets & Growth */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              {cohort === "organic" ? "Organic Wallets" : "Total Wallets"}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#25E58D]/10 text-[#25E58D] border border-[#25E58D]/25 text-[10px] font-bold mono">
              +{activePeriodStats.newUsers.toLocaleString("en-US")} ({rangeLabel})
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#F4F4F7] mono tracking-tight">
            {dataset.totalUsers.toLocaleString("en-US")}
          </div>
          <div className="flex items-center justify-between text-[11px] mono text-[#6E7286]">
            <span>Funded: {dataset.fundedUsers.toLocaleString("en-US")}</span>
            <span>{fundedPct.toFixed(1)}% funded rate</span>
          </div>
        </div>

        {/* 24h Flow Pulse */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              24h Flow Pulse
            </span>
            <span className="text-[10.5px] mono text-[#8B8D9C]">
              +{dataset.periods.d1.newUsers} new users
            </span>
          </div>
          <div
            className={`text-xl sm:text-2xl font-bold mono tracking-tight ${
              dataset.periods.d1.netFlow >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(dataset.periods.d1.netFlow)}
          </div>
          <div className="flex items-center justify-between text-[11px] mono text-[#6E7286]">
            <span>
              {dataset.periods.d1.depositCount} dep / {dataset.periods.d1.withdrawalCount} wd
            </span>
            <span>{dataset.periods.d1.uniqueDepositors} depositors</span>
          </div>
        </div>
      </section>

      {/* Dual Macro ECharts Row */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Chart 1: Daily Inflow vs Outflow + Cumulative Net */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#F4F4F7]">
                Daily {data.assetSymbol} Inflow vs. Outflow ({rangeLabel})
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Green bars show daily deposits, red bars show completed withdrawals and the line tracks cumulative net flow.
              </p>
            </div>
          </div>
          <div
            ref={flowChartElRef}
            className="w-full h-[290px] sm:h-[310px]"
          />
        </div>

        {/* Chart 2: Daily New Wallets & Cumulative Adoption */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#F4F4F7]">
                New Wallets &amp; Cumulative Adoption ({rangeLabel})
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Daily newly registered trading accounts on {netCfg.label} overlaid against cumulative user count.
              </p>
            </div>
          </div>
          <div
            ref={userChartElRef}
            className="w-full h-[290px] sm:h-[310px]"
          />
        </div>
      </section>

      {/* Top Capital Whales & Recent Transfers Table */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#1A1D2C] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex bg-[#090A12] p-0.5 rounded-lg border border-[#202334] self-start">
            {(
              [
                {
                  id: "depositors",
                  label: `Top Net Depositors (${dataset.topDepositors.length})`,
                },
                {
                  id: "withdrawers",
                  label: `Top Withdrawers (${dataset.topWithdrawers.length})`,
                },
                {
                  id: "transfers",
                  label: `Recent Transfers (${dataset.recentTransfers.length})`,
                },
              ] as { id: WhaleTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                  activeTab === tab.id
                    ? "bg-[#191D30] text-white"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span className="text-[11px] mono text-[#6E7286]">
            Click any wallet to inspect full Portfolio &amp; PnL Journal
          </span>
        </div>

        {/* Tab 1 & 2: Top Net Depositors / Top Withdrawers */}
        {(activeTab === "depositors" || activeTab === "withdrawers") && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1A1D2C] bg-[#090A12] text-[10px] uppercase tracking-wider text-[#676A7C]">
                  <th className="py-2.5 pl-4 pr-2 font-semibold">#</th>
                  <th className="py-2.5 px-3 font-semibold">Wallet / Account</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total Deposited</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total Withdrawn</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Net Capital Flow</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Current Equity</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Last Transfer</th>
                  {onToggleFollow && (
                    <th className="py-2.5 pl-2 pr-4 font-semibold text-right">Track</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151826] mono">
                {(activeTab === "depositors"
                  ? dataset.topDepositors
                  : dataset.topWithdrawers
                ).map((w, idx) => {
                  const followed = isFollowed ? isFollowed(w.accountId) : false;
                  return (
                    <tr
                      key={w.accountId}
                      className="hover:bg-[#111322]/70 transition"
                    >
                      <td className="py-2.5 pl-4 pr-2 text-[#6E7286] font-bold">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          {onSelectWallet ? (
                            <button
                              type="button"
                              onClick={() => onSelectWallet(w.address || w.accountId)}
                              className="text-[#80A4FF] hover:text-white font-semibold cursor-pointer"
                            >
                              {shortAddr(w.address || w.accountId, 8, 5)}
                            </button>
                          ) : (
                            <span className="text-[#F4F4F7]">
                              {shortAddr(w.address || w.accountId, 8, 5)}
                            </span>
                          )}
                          {roleBadge(w.role)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#25E58D] font-semibold">
                        {formatUSD(w.totalDeposited)}
                        <span className="text-[10px] text-[#6E7286] ml-1">
                          ({w.depositCount})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#FF5B79]">
                        {w.totalWithdrawn > 0 ? formatUSD(w.totalWithdrawn) : "$0.00"}
                        {w.withdrawalCount > 0 && (
                          <span className="text-[10px] text-[#6E7286] ml-1">
                            ({w.withdrawalCount})
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-bold ${
                          w.netFlow >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                        }`}
                      >
                        {formatSignedUSD(w.netFlow)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#DFE0E7]">
                        {formatUSD(w.currentEquity)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#8B8D9C]">
                        {timeAgo(w.lastActivityMs)}
                      </td>
                      {onToggleFollow && (
                        <td className="py-2.5 pl-2 pr-4 text-right font-sans">
                          <button
                            type="button"
                            onClick={() =>
                              onToggleFollow({
                                accountId: w.accountId,
                                address: w.address || w.accountId,
                                label:
                                  w.role !== "Trader"
                                    ? `${w.role} ${shortAddr(w.accountId, 5, 4)}`
                                    : `Whale #${idx + 1}`,
                              })
                            }
                            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold transition cursor-pointer ${
                              followed
                                ? "bg-[#25E58D]/15 text-[#25E58D] border border-[#25E58D]/30"
                                : "bg-[#141726] hover:bg-[#1E2236] text-[#DFE0E7] border border-[#282D44]"
                            }`}
                          >
                            {followed ? "Following" : "+ Follow"}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Recent Capital Transfers */}
        {activeTab === "transfers" && (
          <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1A1D2C] text-[10px] uppercase tracking-wider text-[#676A7C]">
                  <th className="py-2.5 pl-4 pr-3 font-semibold">Direction</th>
                  <th className="py-2.5 px-3 font-semibold">Wallet / Account</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                  <th className="py-2.5 px-3 font-semibold">Settlement Tx</th>
                  <th className="py-2.5 pl-3 pr-4 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151826] mono">
                {dataset.recentTransfers.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#111322]/70 transition">
                    <td className="py-2.5 pl-4 pr-3 font-sans">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          tx.type === "deposit"
                            ? "bg-[#25E58D]/12 text-[#25E58D] border border-[#25E58D]/30"
                            : "bg-[#FF2B54]/12 text-[#FF5B79] border border-[#FF2B54]/30"
                        }`}
                      >
                        {tx.type === "deposit" ? "Deposit" : "Withdrawal"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        {onSelectWallet ? (
                          <button
                            type="button"
                            onClick={() => onSelectWallet(tx.address || tx.accountId)}
                            className="text-[#80A4FF] hover:text-white font-semibold cursor-pointer"
                          >
                            {shortAddr(tx.address || tx.accountId, 8, 5)}
                          </button>
                        ) : (
                          <span className="text-[#DFE0E7]">
                            {shortAddr(tx.address || tx.accountId, 8, 5)}
                          </span>
                        )}
                        {roleBadge(tx.role)}
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-bold ${
                        tx.type === "deposit" ? "text-[#25E58D]" : "text-[#FF5B79]"
                      }`}
                    >
                      {tx.type === "deposit" ? "+" : "-"}
                      {formatUSD(tx.amount)}
                    </td>
                    <td className="py-2.5 px-3">
                      {tx.txHash ? (
                        <a
                          href={`${netCfg.explorerUrl}/tx/${tx.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#8B8D9C] hover:text-white transition"
                        >
                          {shortAddr(tx.txHash, 8, 6)}
                        </a>
                      ) : (
                        <span className="text-[#4D5166]">N/A</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right text-[#8B8D9C]">
                      {timeAgo(tx.timestampMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
