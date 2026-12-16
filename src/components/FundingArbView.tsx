"use client";

import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { SmartMoneySkeleton } from "@/components/NetworkSkeletons";
import { RealEmblemMark } from "@/components/RealSplashLoader";
import type {
  MarketFundingRow,
  VenueKey,
  VenueMeta,
  ArbOpportunity,
} from "@/app/api/funding-arb/route";

interface TopOpportunityItem extends ArbOpportunity {
  marketId: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  openInterestValue: number;
}

interface FundingArbResponse {
  network: RealNetwork;
  updatedAtMs: number;
  venuesMeta: VenueMeta[];
  summary: {
    marketsCount: number;
    onlineVenuesCount: number;
    bestOpportunity: TopOpportunityItem | null;
    cheaperLongVsHlCount: number;
    negativeFundingRealCount: number;
    avgRealApr: number;
  };
  markets: MarketFundingRow[];
  topOpportunities: TopOpportunityItem[];
}

type RateUnit = "apr" | "8h" | "1h";

function convertAprToUnit(aprPct: number, unit: RateUnit): number {
  if (unit === "apr") return aprPct;
  if (unit === "8h") return aprPct / (3 * 365);
  return aprPct / (24 * 365);
}

function formatRate(aprPct: number | null | undefined, unit: RateUnit): string {
  if (aprPct === null || aprPct === undefined || !Number.isFinite(aprPct)) {
    return "—";
  }
  const v = convertAprToUnit(aprPct, unit);
  const dec = unit === "apr" ? 1 : unit === "8h" ? 4 : 4;
  const eps = 0.5 / Math.pow(10, dec);
  if (Math.abs(v) < eps) return `0.${"0".repeat(dec)}%`;
  return `${v > 0 ? "+" : ""}${v.toFixed(dec)}%`;
}

function formatSignedUSD(val: number, decimals = 2): string {
  const eps = 0.5 / Math.pow(10, decimals);
  if (Math.abs(val) < eps) return `$${(0).toFixed(decimals)}`;
  const str = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val > 0 ? "+" : "-"}$${str}`;
}

function rateCellTone(aprPct: number | null): string {
  if (aprPct === null) return "text-[#4D5166]";
  if (aprPct <= -15) return "text-[#25E58D] font-bold bg-[#25E58D]/12";
  if (aprPct < -0.5) return "text-[#5CF0AA] font-semibold bg-[#25E58D]/6";
  if (aprPct >= 25) return "text-[#FF5B79] font-bold bg-[#FF2B54]/12";
  if (aprPct >= 12) return "text-[#FFD268] font-semibold bg-[#F6B51E]/8";
  return "text-[#DFE0E7]";
}

const VENUE_LOGOS: Record<VenueKey, string> = {
  hyperliquid: "/tokens/hype.png",
  lighter: "/tokens/lit.png",
  okx: "/exchanges/okx.png",
  binance: "/tokens/bnb.png",
  bybit: "/exchanges/bybit.png",
  dydx: "/exchanges/dydx.png",
  aster: "/exchanges/aster.png",
};

function VenueIcon({
  venue,
  size = 15,
}: {
  venue: VenueKey | "real";
  size?: number;
}) {
  if (venue === "real") {
    return (
      <RealEmblemMark size={size} className="text-[#25E58D] shrink-0" />
    );
  }
  return (
    <img
      src={VENUE_LOGOS[venue]}
      alt={venue}
      width={size}
      height={size}
      className="rounded-full shrink-0 object-cover bg-[#131522] ring-1 ring-white/10"
      style={{ width: size, height: size }}
    />
  );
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

export default function FundingArbView({
  network = "mainnet",
}: {
  network?: RealNetwork;
}) {
  const netCfg = getNetworkConfig(network);
  const [data, setData] = useState<FundingArbResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [unit, setUnit] = useState<RateUnit>("apr");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
  const [venueFilter, setVenueFilter] = useState<"ALL" | "DEX" | "CEX">("ALL");

  // Carry & Arbitrage Calculator state
  const [calcMode, setCalcMode] = useState<"arb" | "single">("arb");
  const [calcVenue, setCalcVenue] = useState<VenueKey>("hyperliquid");
  const [calcSide, setCalcSide] = useState<"Long" | "Short">("Long");
  const [calcNotional, setCalcNotional] = useState<number>(25_000);
  const [calcDays, setCalcDays] = useState<number>(7);

  const chartRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);

  const loadData = useCallback(
    async (force = false) => {
      try {
        if (force) setRefreshing(true);
        else setLoading((prev) => prev || !data);
        setError(null);
        const res = await fetch(
          `/api/funding-arb?net=${network}${force ? "&refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as FundingArbResponse;
        setData(json);
      } catch (err: any) {
        setError(err?.message || "Failed to load Funding Rate Arbitrage data");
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
  }, [network, loadData]);

  // Visibility-aware 60s refresh (pauses while tab is hidden)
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

  const selectedMarket: MarketFundingRow | null = useMemo(() => {
    if (!data || data.markets.length === 0) return null;
    if (selectedSymbol) {
      const hit = data.markets.find((m) => m.symbol === selectedSymbol);
      if (hit) return hit;
    }
    return data.markets[0];
  }, [data, selectedSymbol]);

  // Keep calculator venue synced to best available venue when user switches market
  useEffect(() => {
    if (!selectedMarket) return;
    if (selectedMarket.bestArb) {
      setCalcVenue(selectedMarket.bestArb.venue);
    }
  }, [selectedMarket?.symbol]);

  const visibleVenues = useMemo(() => {
    if (!data) return [];
    return data.venuesMeta.filter((v) =>
      venueFilter === "ALL" ? true : v.kind === venueFilter
    );
  }, [data, venueFilter]);

  // ECharts REAL Historic Funding APR & Premium Curve
  useEffect(() => {
    const el = chartRef.current;
    if (!el || !selectedMarket) return;

    const existing = echarts.getInstanceByDom(el);
    if (chartInstanceRef.current && chartInstanceRef.current !== existing) {
      chartInstanceRef.current.dispose();
      chartInstanceRef.current = null;
    }
    const chart = existing || echarts.init(el);
    chartInstanceRef.current = chart;

    const hist = selectedMarket.history || [];
    if (hist.length === 0) {
      chart.clear();
      return;
    }

    const labels = hist.map((pt) =>
      new Date(pt.ts).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
      })
    );
    const aprVals = hist.map((pt) => ({
      value: Number(pt.aprPct.toFixed(2)),
      itemStyle: {
        color: pt.aprPct >= 0 ? "#F6B51E" : "#25E58D",
        borderRadius: pt.aprPct >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2],
      },
    }));
    const premVals = hist.map((pt) => Number(pt.premiumBps.toFixed(2)));

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          backgroundColor: "#0D0F1A",
          borderColor: "#262A40",
          textStyle: { color: "#F4F4F7", fontSize: 12 },
          formatter: (params: any) => {
            if (!Array.isArray(params) || params.length === 0) return "";
            const idx = params[0].dataIndex;
            const pt = hist[idx];
            if (!pt) return "";
            const dt = new Date(pt.ts).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            });
            return `
              <div style="font-family:var(--font-mono),monospace;min-width:195px">
                <div style="font-weight:700;color:#fff;margin-bottom:4px">${selectedMarket.symbol} • ${dt}</div>
                <div style="display:flex;justify-content:space-between;color:${pt.aprPct >= 0 ? "#FFD268" : "#25E58D"}">
                  <span>Funding APR:</span>
                  <strong>${pt.aprPct >= 0 ? "+" : ""}${pt.aprPct.toFixed(2)}%</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#DFE0E7;margin-top:2px">
                  <span>1h Settlement:</span>
                  <strong>${pt.rate1hPct >= 0 ? "+" : ""}${pt.rate1hPct.toFixed(4)}%</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#68CDFF;margin-top:2px">
                  <span>Avg Premium:</span>
                  <strong>${pt.premiumBps >= 0 ? "+" : ""}${pt.premiumBps.toFixed(2)} bps</strong>
                </div>
              </div>
            `;
          },
        },
        grid: { left: 52, right: 52, top: 26, bottom: 28 },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: "#222638" } },
          axisLabel: { color: "#7E8299", fontSize: 10 },
        },
        yAxis: [
          {
            type: "value",
            name: "APR %",
            nameTextStyle: { color: "#7E8299", fontSize: 10 },
            axisLabel: {
              color: "#7E8299",
              fontSize: 10,
              formatter: (v: number) => `${v}%`,
            },
            splitLine: { lineStyle: { color: "#191C2C", type: "dashed" } },
          },
          {
            type: "value",
            name: "Prem bps",
            nameTextStyle: { color: "#68CDFF", fontSize: 10 },
            axisLabel: {
              color: "#68CDFF",
              fontSize: 10,
              formatter: (v: number) => `${v}`,
            },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: "Funding APR (%)",
            type: "bar",
            barMaxWidth: 10,
            data: aprVals,
          },
          {
            name: "Avg Premium (bps)",
            type: "line",
            yAxisIndex: 1,
            smooth: 0.25,
            showSymbol: false,
            data: premVals,
            lineStyle: { color: "#68CDFF", width: 1.6, type: "dashed" },
          },
        ],
      },
      true
    );

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [selectedMarket]);

  useEffect(() => {
    return () => {
      chartInstanceRef.current?.dispose();
      chartInstanceRef.current = null;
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

  if (!data || !selectedMarket) return null;

  // Carry / Arb Calculator math
  const counterVenueApr = selectedMarket.venues[calcVenue];
  const calcResult = (() => {
    if (calcMode === "single") {
      // Long receives funding when rate < 0, pays when rate > 0
      const effectiveApr =
        calcSide === "Long" ? -selectedMarket.realApr : selectedMarket.realApr;
      const horizonUsd = (calcNotional * (effectiveApr / 100) * calcDays) / 365;
      const dailyUsd = (calcNotional * (effectiveApr / 100)) / 365;
      const hourlyUsd = dailyUsd / 24;
      return {
        available: true,
        effectiveApr,
        horizonUsd,
        dailyUsd,
        hourlyUsd,
        legLabel: `${calcSide} ${selectedMarket.symbol} on REAL`,
        secondaryLabel: `Current REAL rate: ${formatRate(selectedMarket.realApr, "apr")} APR`,
      };
    }

    if (counterVenueApr === null) {
      return {
        available: false,
        effectiveApr: 0,
        horizonUsd: 0,
        dailyUsd: 0,
        hourlyUsd: 0,
        legLabel: "Market not listed on selected venue",
        secondaryLabel: "Choose another counter-venue",
      };
    }

    const spread = selectedMarket.realApr - counterVenueApr;
    const realSide = spread >= 0 ? "Short" : "Long";
    const venueSide = spread >= 0 ? "Long" : "Short";
    const absApr = Math.abs(spread);
    // Delta-neutral requires notionals on both venues; yield shown per leg notional
    const horizonUsd = (calcNotional * (absApr / 100) * calcDays) / 365;
    const dailyUsd = (calcNotional * (absApr / 100)) / 365;
    const hourlyUsd = dailyUsd / 24;
    const venueName =
      data.venuesMeta.find((v) => v.key === calcVenue)?.label || calcVenue;
    return {
      available: true,
      effectiveApr: absApr,
      horizonUsd,
      dailyUsd,
      hourlyUsd,
      legLabel: `${realSide} REAL / ${venueSide} ${venueName}`,
      secondaryLabel: `REAL ${formatRate(selectedMarket.realApr, "apr")} vs ${venueName} ${formatRate(counterVenueApr, "apr")}`,
    };
  })();

  const filteredTopArbs = data.topOpportunities.filter((op) => {
    if (venueFilter === "ALL") return true;
    const vm = data.venuesMeta.find((v) => v.key === op.venue);
    return vm?.kind === venueFilter;
  });

  const bestOp = data.summary.bestOpportunity;

  return (
    <div className="space-y-5">
      {/* Top Control Header */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                Funding Rate &amp; Cross-Exchange Arbitrage
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[#161927] border border-[#262A40] text-[10px] font-semibold text-[#8B8D9C] mono">
                {netCfg.shortLabel} • {data.summary.onlineVenuesCount} Live Venues
              </span>
            </div>
            <p className="text-xs text-[#8B8D9C] mt-1">
              Live normalized funding comparison across REAL, Hyperliquid, Lighter, OKX, Binance, Bybit, dYdX v4 &amp; Aster to spot cheaper carry and delta-neutral yields.
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            {/* Venue Type Filter */}
            <div className="inline-flex items-center bg-[#070810] p-0.5 rounded-lg border border-[#222536] shrink-0">
              {(["ALL", "DEX", "CEX"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setVenueFilter(f)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    venueFilter === f
                      ? "bg-[#191E32] text-white"
                      : "text-[#676A7C] hover:text-white"
                  }`}
                >
                  {f === "ALL" ? "All Venues" : `${f} Only`}
                </button>
              ))}
            </div>

            {/* Unit Switcher */}
            <div className="inline-flex items-center bg-[#070810] p-0.5 rounded-lg border border-[#222536] shrink-0">
              {(
                [
                  { id: "apr", label: "APR %" },
                  { id: "8h", label: "8h %" },
                  { id: "1h", label: "1h %" },
                ] as const
              ).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setUnit(u.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold mono transition cursor-pointer whitespace-nowrap ${
                    unit === u.id
                      ? "bg-[#F4F4F7] text-[#05060C]"
                      : "text-[#676A7C] hover:text-white"
                  }`}
                >
                  {u.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              title="Refresh funding rates"
              aria-label="Refresh funding rates"
              className="w-8 h-8 rounded-lg bg-[#131624] hover:bg-[#1B1F33] border border-[#262A40] text-[#DFE0E7] hover:text-white flex items-center justify-center transition cursor-pointer disabled:opacity-50 shrink-0"
            >
              <svg
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </button>
          </div>
        </div>

        {/* Venue Live Status Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-[#1B1E2E] text-[10.5px] mono">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#25E58D]/12 border border-[#25E58D]/30 text-[#25E58D] font-bold">
            <VenueIcon venue="real" size={14} />
            <span>REAL ({data.markets.length})</span>
          </span>
          {data.venuesMeta.map((v) => (
            <span
              key={v.key}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border ${
                v.online
                  ? "bg-[#0E111E] border-[#242942] text-[#DFE0E7]"
                  : "bg-[#090A12] border-[#1A1D2B] text-[#55596D]"
              }`}
            >
              <VenueIcon venue={v.key} size={14} />
              <span>{v.label}</span>
              <span className="text-[#676A7C]">
                {v.online ? `(${v.marketsMatched})` : "(offline)"}
              </span>
            </span>
          ))}
        </div>
      </section>

      {/* 4 Summary KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-[#0C0D16] border border-[#25E58D]/25 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Top Delta-Neutral Arb</span>
            <span className="mono text-[10px] text-[#25E58D] font-bold">
              BEST SPREAD
            </span>
          </div>
          <div className="text-xl font-bold text-[#25E58D] mono">
            {bestOp ? `+${bestOp.absSpreadApr.toFixed(1)}% APR` : "—"}
          </div>
          <div className="mt-1.5 text-[11px] text-[#DFE0E7] mono truncate">
            {bestOp ? `${bestOp.symbol} • ${bestOp.strategy}` : "No spread active"}
          </div>
        </div>

        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Cheaper Longs vs. HL</span>
            <span className="mono text-[11px] text-[#68CDFF]">REAL Edge</span>
          </div>
          <div className="text-xl font-bold text-white mono">
            {data.summary.cheaperLongVsHlCount}{" "}
            <span className="text-xs font-normal text-[#8B8D9C]">
              / {data.summary.marketsCount} Markets
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#8B8D9C]">
            Lower hourly long carry cost on REAL
          </div>
        </div>

        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Paid-to-Long on REAL</span>
            <span className="mono text-[11px] text-[#25E58D]">Negative Rate</span>
          </div>
          <div className="text-xl font-bold text-white mono">
            {data.summary.negativeFundingRealCount}{" "}
            <span className="text-xs font-normal text-[#8B8D9C]">Pairs</span>
          </div>
          <div className="mt-1.5 text-[11px] text-[#8B8D9C]">
            Longs earn funding every 1h settlement
          </div>
        </div>

        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Average REAL Funding</span>
            <span className="mono text-[11px] text-[#DFE0E7]">1h Cycle</span>
          </div>
          <div
            className={`text-xl font-bold mono ${
              data.summary.avgRealApr <= 0 ? "text-[#25E58D]" : "text-[#FFD268]"
            }`}
          >
            {formatRate(data.summary.avgRealApr, unit)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#8B8D9C]">
            Mean across all {data.summary.marketsCount} active perps
          </div>
        </div>
      </section>

      {/* 8-Venue Cross-Exchange Funding Matrix */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1C1E2A] flex flex-wrap items-center justify-between gap-2 bg-[#090A12]">
          <div>
            <h3 className="text-sm font-bold text-white">
              Cross-Exchange Funding Matrix ({unit.toUpperCase()})
            </h3>
            <p className="text-[11px] text-[#8B8D9C]">
              Normalized to identical {unit === "apr" ? "annualized APR %" : unit === "8h" ? "8-hour %" : "1-hour %"} • Click any row to inspect history &amp; calculate carry
            </p>
          </div>
          <div className="flex items-center gap-3 text-[10px] mono">
            <span className="text-[#25E58D]">Green = Longs Earn</span>
            <span className="text-[#FFD268]">Amber/Red = Shorts Earn</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[940px]">
            <thead className="bg-[#090A12]">
              <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                <th className="py-3 px-3.5 font-medium sticky left-0 bg-[#090A12] z-10">
                  Market
                </th>
                <th className="py-3 px-3 font-bold text-white bg-[#12162A] border-x border-[#252C48]">
                  <div className="inline-flex items-center gap-1.5">
                    <VenueIcon venue="real" size={14} />
                    <span>REAL</span>
                  </div>
                </th>
                <th className="py-3 px-3 font-medium">REAL 24h</th>
                {visibleVenues.map((v) => (
                  <th key={v.key} className="py-3 px-2.5 font-medium text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <VenueIcon venue={v.key} size={14} />
                      <span>{v.shortLabel}</span>
                    </div>
                    <div className="text-[9px] text-[#5B5F75] font-normal">
                      {v.kind}
                    </div>
                  </th>
                ))}
                <th className="py-3 px-3.5 font-medium text-right">
                  Best Arb Spread
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#181A27]">
              {data.markets.map((row) => {
                const isSelected = row.symbol === selectedMarket.symbol;
                const filteredArb =
                  row.allArbs.find((a) =>
                    venueFilter === "ALL"
                      ? true
                      : data.venuesMeta.find((v) => v.key === a.venue)?.kind ===
                        venueFilter
                  ) || row.bestArb;

                return (
                  <tr
                    key={row.marketId}
                    onClick={() => setSelectedSymbol(row.symbol)}
                    className={`cursor-pointer transition ${
                      isSelected ? "bg-[#356BF8]/12" : "hover:bg-[#111421]"
                    }`}
                  >
                    <td
                      className={`py-2.5 px-3.5 sticky left-0 z-10 ${
                        isSelected ? "bg-[#121933]" : "bg-[#0C0D16]"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <TokenBadge symbol={row.underlying} size={18} />
                        <span className="font-bold text-white whitespace-nowrap">
                          {row.symbol}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-3 mono border-x border-[#222842] whitespace-nowrap ${rateCellTone(
                        row.realApr
                      )}`}
                    >
                      {formatRate(row.realApr, unit)}
                    </td>
                    <td className="py-2.5 px-3 mono text-[#8B8D9C] whitespace-nowrap">
                      {formatRate(row.real24hAvgApr, unit)}
                    </td>
                    {visibleVenues.map((v) => {
                      const val = row.venues[v.key];
                      return (
                        <td
                          key={v.key}
                          className={`py-2.5 px-2.5 mono text-right whitespace-nowrap ${rateCellTone(
                            val
                          )}`}
                        >
                          {formatRate(val, unit)}
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                      {filteredArb && filteredArb.absSpreadApr >= 0.5 ? (
                        <div className="inline-flex flex-col items-end">
                          <span
                            className={`mono font-bold text-xs ${
                              filteredArb.absSpreadApr >= 10
                                ? "text-[#25E58D]"
                                : filteredArb.absSpreadApr >= 4
                                ? "text-[#68CDFF]"
                                : "text-[#DFE0E7]"
                            }`}
                          >
                            +{filteredArb.absSpreadApr.toFixed(1)}% APR
                          </span>
                          <span className="text-[10px] text-[#8B8D9C]">
                            {filteredArb.strategy}
                          </span>
                        </div>
                      ) : (
                        <span className="mono text-[#565A6E]">~0.0%</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Lower Analytics Row: Historic REAL Funding Chart + Carry & Arb Calculator */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Historic Funding & Premium Chart */}
        <div className="xl:col-span-7 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <TokenBadge symbol={selectedMarket.underlying} size={22} />
              <div>
                <h3 className="text-sm font-bold text-white">
                  {selectedMarket.symbol} Funding &amp; Premium History
                </h3>
                <p className="text-[11px] text-[#8B8D9C] mono">
                  Last {selectedMarket.realWindowHours}h avg:{" "}
                  <strong className="text-white">
                    {formatRate(selectedMarket.realWindowAvgApr, "apr")} APR
                  </strong>{" "}
                  • 24h avg:{" "}
                  <strong className="text-white">
                    {formatRate(selectedMarket.real24hAvgApr, "apr")} APR
                  </strong>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-[10px] mono">
              <span className="flex items-center gap-1 text-[#25E58D]">
                <span className="w-2 h-2 rounded-xs bg-[#25E58D]" />
                Neg APR
              </span>
              <span className="flex items-center gap-1 text-[#FFD268]">
                <span className="w-2 h-2 rounded-xs bg-[#F6B51E]" />
                Pos APR
              </span>
              <span className="flex items-center gap-1 text-[#68CDFF]">
                <span className="w-3 h-0.5 bg-[#68CDFF]" />
                Prem bps
              </span>
            </div>
          </div>

          <div className="relative h-[280px] w-full">
            <div ref={chartRef} className="w-full h-full" />
            {selectedMarket.history.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-[#8B8D9C]">
                No settled funding intervals recorded yet for {selectedMarket.symbol}.
              </div>
            )}
          </div>
        </div>

        {/* Right: Carry & Delta-Neutral Yield Calculator */}
        <div className="xl:col-span-5 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">
                Carry &amp; Arbitrage Calculator
              </h3>
              <div className="inline-flex bg-[#070810] p-0.5 rounded-lg border border-[#222536]">
                <button
                  type="button"
                  onClick={() => setCalcMode("arb")}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    calcMode === "arb"
                      ? "bg-[#191E32] text-white"
                      : "text-[#676A7C] hover:text-white"
                  }`}
                >
                  Delta-Neutral Arb
                </button>
                <button
                  type="button"
                  onClick={() => setCalcMode("single")}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    calcMode === "single"
                      ? "bg-[#191E32] text-white"
                      : "text-[#676A7C] hover:text-white"
                  }`}
                >
                  REAL Hold Cost
                </button>
              </div>
            </div>

            {/* Market + Venue/Side Selectors */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] text-[#8B8D9C] uppercase tracking-wider block mb-1">
                  Market
                </label>
                <select
                  value={selectedMarket.symbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="w-full bg-[#080912] border border-[#24283D] rounded-lg px-2.5 py-2 text-xs text-white mono focus:outline-none focus:border-[#356BF8]"
                >
                  {data.markets.map((m) => (
                    <option key={m.marketId} value={m.symbol}>
                      {m.symbol}
                    </option>
                  ))}
                </select>
              </div>

              {calcMode === "arb" ? (
                <div>
                  <label className="text-[10px] text-[#8B8D9C] uppercase tracking-wider block mb-1">
                    Counter-Venue
                  </label>
                  <select
                    value={calcVenue}
                    onChange={(e) => setCalcVenue(e.target.value as VenueKey)}
                    className="w-full bg-[#080912] border border-[#24283D] rounded-lg px-2.5 py-2 text-xs text-white mono focus:outline-none focus:border-[#356BF8]"
                  >
                    {data.venuesMeta.map((v) => (
                      <option key={v.key} value={v.key}>
                        {v.label} ({formatRate(selectedMarket.venues[v.key], "apr")})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="text-[10px] text-[#8B8D9C] uppercase tracking-wider block mb-1">
                    Position Side
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-[#080912] p-0.5 rounded-lg border border-[#24283D]">
                    <button
                      type="button"
                      onClick={() => setCalcSide("Long")}
                      className={`py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                        calcSide === "Long"
                          ? "bg-[#25E58D]/20 text-[#25E58D]"
                          : "text-[#676A7C]"
                      }`}
                    >
                      Long
                    </button>
                    <button
                      type="button"
                      onClick={() => setCalcSide("Short")}
                      className={`py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                        calcSide === "Short"
                          ? "bg-[#FF2B54]/20 text-[#FF5B79]"
                          : "text-[#676A7C]"
                      }`}
                    >
                      Short
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Position Size & Holding Days */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px] text-[#8B8D9C] uppercase tracking-wider">
                <span>Position Notional (Per Leg)</span>
                <span className="mono text-white font-bold">
                  ${calcNotional.toLocaleString("en-US")}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[5_000, 10_000, 25_000, 50_000, 100_000].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setCalcNotional(sz)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold mono border transition cursor-pointer ${
                      calcNotional === sz
                        ? "bg-[#356BF8]/18 text-[#7CA4FF] border-[#356BF8]/45"
                        : "bg-[#080912] text-[#8B8D9C] border-[#1F2336] hover:text-white"
                    }`}
                  >
                    ${sz / 1000}K
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
                Hold Horizon
              </span>
              <div className="inline-flex bg-[#080912] p-0.5 rounded-lg border border-[#222536]">
                {[1, 7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCalcDays(d)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold mono cursor-pointer ${
                      calcDays === d
                        ? "bg-[#191E32] text-white"
                        : "text-[#676A7C] hover:text-white"
                    }`}
                  >
                    {d}D
                  </button>
                ))}
              </div>
            </div>

            {/* Output Card */}
            <div className="bg-[#080912] border border-[#242942] rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  {calcResult.legLabel}
                </span>
                <span
                  className={`text-xs font-bold mono ${
                    calcResult.effectiveApr >= 0
                      ? "text-[#25E58D]"
                      : "text-[#FF5B79]"
                  }`}
                >
                  {calcResult.available
                    ? `${calcResult.effectiveApr >= 0 ? "+" : ""}${calcResult.effectiveApr.toFixed(1)}% APR`
                    : "N/A"}
                </span>
              </div>
              <p className="text-[10.5px] text-[#8B8D9C] mono">
                {calcResult.secondaryLabel}
              </p>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#181C2C] text-[11px] mono">
                <div>
                  <span className="text-[#676A7C] block text-[10px]">
                    Per Hour
                  </span>
                  <span
                    className={
                      calcResult.hourlyUsd >= 0
                        ? "text-[#25E58D] font-semibold"
                        : "text-[#FF5B79] font-semibold"
                    }
                  >
                    {formatSignedUSD(calcResult.hourlyUsd, 2)}
                  </span>
                </div>
                <div>
                  <span className="text-[#676A7C] block text-[10px]">
                    Per Day
                  </span>
                  <span
                    className={
                      calcResult.dailyUsd >= 0
                        ? "text-[#25E58D] font-semibold"
                        : "text-[#FF5B79] font-semibold"
                    }
                  >
                    {formatSignedUSD(calcResult.dailyUsd, 2)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[#676A7C] block text-[10px]">
                    {calcDays}D Est. Net
                  </span>
                  <span
                    className={
                      calcResult.horizonUsd >= 0
                        ? "text-[#25E58D] font-bold"
                        : "text-[#FF5B79] font-bold"
                    }
                  >
                    {formatSignedUSD(calcResult.horizonUsd, 2)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <a
            href={`${netCfg.appUrl.replace(/\/perp\/.*$/, "")}/perp/${selectedMarket.symbol}`}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 rounded-xl bg-[#F4F4F7] hover:bg-white text-[#05060C] text-xs font-bold text-center transition"
          >
            Execute {selectedMarket.symbol} on REAL
          </a>
        </div>
      </section>

      {/* Top Cross-Exchange Arbitrage Leaderboard */}
      {filteredTopArbs.length > 0 && (
        <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1C1E2A] flex items-center justify-between bg-[#090A12]">
            <h3 className="text-sm font-bold text-white">
              Top Live Delta-Neutral Arbitrage Setups
            </h3>
            <span className="text-[11px] text-[#8B8D9C] mono">
              Ranked by Annualized Spread
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-4">
            {filteredTopArbs.slice(0, 9).map((op, i) => (
              <button
                key={`${op.symbol}-${op.venue}-${i}`}
                type="button"
                onClick={() => {
                  setSelectedSymbol(op.symbol);
                  setCalcMode("arb");
                  setCalcVenue(op.venue);
                }}
                className="text-left bg-[#080912] hover:bg-[#111424] border border-[#1E2235] hover:border-[#356BF8]/50 rounded-xl p-3.5 transition cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <TokenBadge symbol={op.underlying} size={20} />
                    <span className="text-xs font-bold text-white truncate">
                      {op.symbol}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[#25E58D]/15 text-[#25E58D] text-[11px] font-bold mono">
                    +{op.absSpreadApr.toFixed(1)}% APR
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#DFE0E7]">
                  {op.strategy}
                </div>
                <div className="flex items-center justify-between text-[10.5px] mono text-[#8B8D9C]">
                  <span className="inline-flex items-center gap-1">
                    <VenueIcon venue="real" size={13} />
                    <span>REAL: {formatRate(op.realApr, "apr")}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <VenueIcon venue={op.venue} size={13} />
                    <span>
                      {op.venueLabel}: {formatRate(op.venueApr, "apr")}
                    </span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
