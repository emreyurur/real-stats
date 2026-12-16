"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { SmartMoneySkeleton } from "@/components/NetworkSkeletons";
import type {
  L3LimitOrder,
  L3ConditionalOrder,
  MarketXRayData,
} from "@/app/api/orderbook-xray/route";

interface XRayResponse {
  network: RealNetwork;
  updatedAtMs: number;
  summary: {
    marketsCount: number;
    totalOrganicLimits: number;
    totalMmLimits: number;
    totalConditionals: number;
    totalSlCount: number;
    totalTpCount: number;
    totalOrganicBidUsd: number;
    totalOrganicAskUsd: number;
    totalSlUsd: number;
    totalTpUsd: number;
  };
  markets: MarketXRayData[];
  globalNearestTriggers: L3ConditionalOrder[];
  globalBiggestWalls: L3LimitOrder[];
}

function formatUSD(val: number, decimals = 2): string {
  const abs = Math.abs(val);
  const str = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val < 0 ? "-" : ""}$${str}`;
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
  if (val >= 1000)
    return `$${val.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (val >= 1)
    return `$${val.toLocaleString("en-US", { maximumFractionDigits: 3 })}`;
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

function triggerLabel(c: L3ConditionalOrder): {
  text: string;
  cls: string;
} {
  if (c.category === "SL") {
    return {
      text: `${c.positionTarget.toUpperCase()} SL`,
      cls: "bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/35",
    };
  }
  if (c.category === "TP") {
    return {
      text: `${c.positionTarget.toUpperCase()} TP`,
      cls: "bg-[#356BF8]/15 text-[#7CA4FF] border border-[#356BF8]/35",
    };
  }
  return {
    text: `${c.side.toUpperCase()} TRIGGER`,
    cls: "bg-[#1A1D2D] text-[#DFE0E7] border border-[#2C314A]",
  };
}

export default function OrderbookXRayView({
  onInspectAccount,
  network = "mainnet",
}: {
  onInspectAccount: (query: string) => void;
  network?: RealNetwork;
}) {
  const netCfg = getNetworkConfig(network);
  const [data, setData] = useState<XRayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedSymbol, setSelectedSymbol] = useState<string>("BTC-USDT");
  const [priceRangePct, setPriceRangePct] = useState<number>(25); // 5 | 15 | 25 | 100 (all)
  const [showMM, setShowMM] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<
    "triggers" | "walls" | "global-triggers" | "matrix"
  >("triggers");

  const chartRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);

  const loadData = useCallback(
    async (force = false) => {
      try {
        if (force) setRefreshing(true);
        else setLoading((prev) => prev || !data);
        setError(null);
        const res = await fetch(
          `/api/orderbook-xray?net=${network}${force ? "&refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as XRayResponse;
        setData(json);
      } catch (err: any) {
        setError(err?.message || "Failed to load L3 Orderbook X-Ray");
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

  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadData(false);
    }, 25_000);
    const onVisible = () => {
      if (!document.hidden) loadData(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadData]);

  const selectedMarket: MarketXRayData | null = useMemo(() => {
    if (!data || data.markets.length === 0) return null;
    const hit = data.markets.find((m) => m.symbol === selectedSymbol);
    if (hit) return hit;
    return (
      data.markets.find((m) => m.symbol === "BTC-USDT") ||
      data.markets[0]
    );
  }, [data, selectedSymbol]);

  // ECharts L3 Price Magnet Map (Permanently Mounted)
  useEffect(() => {
    const el = chartRef.current;
    if (!el || !selectedMarket || selectedMarket.markPrice <= 0) return;

    const existing = echarts.getInstanceByDom(el);
    if (chartInstanceRef.current && chartInstanceRef.current !== existing) {
      chartInstanceRef.current.dispose();
      chartInstanceRef.current = null;
    }
    const chart = existing || echarts.init(el);
    chartInstanceRef.current = chart;

    const mark = selectedMarket.markPrice;
    const withinRange = (distPct: number) =>
      priceRangePct >= 100 ? true : Math.abs(distPct) <= priceRangePct;

    const orgBids = selectedMarket.organicLimits.filter(
      (o) => o.side === "Buy" && withinRange(o.distancePct)
    );
    const orgAsks = selectedMarket.organicLimits.filter(
      (o) => o.side === "Sell" && withinRange(o.distancePct)
    );
    const slOrders = selectedMarket.conditionals.filter(
      (c) => c.category === "SL" && withinRange(c.distancePct)
    );
    const tpOrders = selectedMarket.conditionals.filter(
      (c) => (c.category === "TP" || c.category === "Trigger") && withinRange(c.distancePct)
    );
    const mmOrders = showMM
      ? selectedMarket.mmLimits.filter((o) => withinRange(o.distancePct))
      : [];

    // Aggregate into discrete price points for crisp bars
    type PointMeta = {
      price: number;
      val: number;
      count: number;
      distPct: number;
      label: string;
    };

    const bucketize = (
      items: { price: number; val: number; distPct: number }[],
      label: string
    ): PointMeta[] => {
      // Bucket by 0.25% increments of mark price (or 0.5% for wide range)
      const step = Math.max(mark * (priceRangePct <= 10 ? 0.0015 : 0.0035), 1e-6);
      const map = new Map<number, PointMeta>();
      for (const it of items) {
        const key = Math.round(it.price / step) * step;
        const existing = map.get(key);
        if (existing) {
          existing.val += it.val;
          existing.count += 1;
        } else {
          map.set(key, {
            price: key,
            val: it.val,
            count: 1,
            distPct: ((key - mark) / mark) * 100,
            label,
          });
        }
      }
      return Array.from(map.values()).sort((a, b) => a.price - b.price);
    };

    const bidPoints = bucketize(
      orgBids.map((o) => ({ price: o.price, val: o.orderValueUsd, distPct: o.distancePct })),
      "Organic Buy Wall"
    );
    const askPoints = bucketize(
      orgAsks.map((o) => ({ price: o.price, val: o.orderValueUsd, distPct: o.distancePct })),
      "Organic Sell Wall"
    );
    const slPoints = bucketize(
      slOrders.map((c) => ({
        price: c.triggerPrice,
        val: Math.max(c.estimatedUsd, 50), // ensure trigger marker is visible even if position closed/small
        distPct: c.distancePct,
      })),
      "Stop-Loss Cluster (SL)"
    );
    const tpPoints = bucketize(
      tpOrders.map((c) => ({
        price: c.triggerPrice,
        val: Math.max(c.estimatedUsd, 50),
        distPct: c.distancePct,
      })),
      "Take-Profit Cluster (TP)"
    );
    const mmPoints = showMM
      ? bucketize(
          mmOrders.map((o) => ({
            price: o.price,
            val: o.orderValueUsd,
            distPct: o.distancePct,
          })),
          "Market Maker Depth"
        )
      : [];

    const allPrices = [
      mark,
      ...bidPoints.map((p) => p.price),
      ...askPoints.map((p) => p.price),
      ...slPoints.map((p) => p.price),
      ...tpPoints.map((p) => p.price),
      ...mmPoints.map((p) => p.price),
    ];

    let minX = Math.min(...allPrices);
    let maxX = Math.max(...allPrices);
    if (minX === maxX) {
      minX = mark * 0.95;
      maxX = mark * 1.05;
    } else {
      const pad = (maxX - minX) * 0.08;
      minX = Math.max(0, minX - pad);
      maxX = maxX + pad;
    }

    const series: any[] = [];

    if (showMM && mmPoints.length > 0) {
      series.push({
        name: "MM Quotes",
        type: "bar",
        barMaxWidth: 8,
        data: mmPoints.map((p) => ({ value: [p.price, p.val], meta: p })),
        itemStyle: { color: "rgba(92, 102, 145, 0.35)", borderRadius: [2, 2, 0, 0] },
        z: 1,
      });
    }

    series.push(
      {
        name: "Organic Buy Walls",
        type: "bar",
        barMaxWidth: 14,
        data: bidPoints.map((p) => ({ value: [p.price, p.val], meta: p })),
        itemStyle: { color: "#25E58D", borderRadius: [3, 3, 0, 0] },
        z: 3,
      },
      {
        name: "Organic Sell Walls",
        type: "bar",
        barMaxWidth: 14,
        data: askPoints.map((p) => ({ value: [p.price, p.val], meta: p })),
        itemStyle: { color: "#FF2B54", borderRadius: [3, 3, 0, 0] },
        z: 3,
      },
      {
        name: "Stop-Loss (SL) Clusters",
        type: "bar",
        barMaxWidth: 14,
        data: slPoints.map((p) => ({ value: [p.price, p.val], meta: p })),
        itemStyle: { color: "#F6B51E", borderRadius: [3, 3, 0, 0] },
        z: 4,
      },
      {
        name: "Take-Profit (TP) Clusters",
        type: "bar",
        barMaxWidth: 14,
        data: tpPoints.map((p) => ({ value: [p.price, p.val], meta: p })),
        itemStyle: { color: "#68CDFF", borderRadius: [3, 3, 0, 0] },
        z: 4,
      },
      {
        name: "Mark Price",
        type: "line",
        data: [],
        markLine: {
          silent: true,
          symbol: ["none", "none"],
          lineStyle: { color: "#F4F4F7", type: "dashed", width: 1.5 },
          label: {
            show: true,
            position: "insideEndTop",
            formatter: `Mark ${formatPrice(mark)}`,
            color: "#05060C",
            backgroundColor: "#F4F4F7",
            padding: [3, 6],
            borderRadius: 4,
            fontSize: 10,
            fontWeight: 700,
          },
          data: [{ xAxis: mark }],
        },
      }
    );

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "item",
          backgroundColor: "#0D0F1A",
          borderColor: "#262A40",
          textStyle: { color: "#F4F4F7", fontSize: 12 },
          formatter: (param: any) => {
            const meta: PointMeta | undefined = param?.data?.meta;
            if (!meta) return "";
            const distSign = meta.distPct >= 0 ? "+" : "";
            return `
              <div style="font-family:var(--font-mono),monospace;min-width:190px">
                <div style="font-weight:700;color:#fff;margin-bottom:5px">${meta.label}</div>
                <div style="display:flex;justify-content:space-between;color:#DFE0E7">
                  <span>Price Level:</span>
                  <strong>${formatPrice(meta.price)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#8B8D9C;margin-top:2px">
                  <span>From Mark:</span>
                  <strong>${distSign}${meta.distPct.toFixed(2)}%</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#25E58D;margin-top:2px">
                  <span>Est. Liquidity:</span>
                  <strong>${formatUSD(meta.val, 0)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#8B8D9C;margin-top:2px">
                  <span>Orders at Level:</span>
                  <strong>${meta.count}</strong>
                </div>
              </div>
            `;
          },
        },
        grid: { left: 56, right: 24, top: 34, bottom: 32 },
        xAxis: {
          type: "value",
          min: minX,
          max: maxX,
          axisLine: { lineStyle: { color: "#26293C" } },
          axisLabel: {
            color: "#7E8299",
            fontSize: 10,
            formatter: (v: number) => formatPrice(v),
          },
          splitLine: { lineStyle: { color: "#171A28", type: "dashed" } },
        },
        yAxis: {
          type: "value",
          axisLabel: {
            color: "#7E8299",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(v),
          },
          splitLine: { lineStyle: { color: "#1A1D2D", type: "dashed" } },
        },
        series,
      },
      true
    );

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [selectedMarket, priceRangePct, showMM]);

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

  if (!data || !selectedMarket) return null;

  const orgTotalUsd = selectedMarket.organicBidUsd + selectedMarket.organicAskUsd;
  const orgBidPct =
    orgTotalUsd > 0 ? (selectedMarket.organicBidUsd / orgTotalUsd) * 100 : 50;
  const mmTotalUsd = selectedMarket.mmBidUsd + selectedMarket.mmAskUsd;
  const grandBookUsd = orgTotalUsd + mmTotalUsd;
  const organicBookSharePct =
    grandBookUsd > 0 ? (orgTotalUsd / grandBookUsd) * 100 : 0;

  const hasChartData =
    selectedMarket.organicLimits.length > 0 ||
    selectedMarket.conditionals.length > 0 ||
    (showMM && selectedMarket.mmLimits.length > 0);

  return (
    <div className="space-y-5">
      {/* Top Header + Market Selector Pills */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                L3 Orderbook X-Ray & TP/SL Stop-Hunt Radar
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[#161927] border border-[#262A40] text-[10px] font-semibold text-[#8B8D9C] mono">
                {netCfg.shortLabel} • {data.summary.totalOrganicLimits} Organic Walls •{" "}
                {data.summary.totalConditionals} Live TP/SL
              </span>
            </div>
            <p className="text-xs text-[#8B8D9C] mt-1">
              On-chain Level-3 resting limit walls (Market Makers filtered out) and live conditional Stop-Loss / Take-Profit trigger clusters across every REAL market.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMM((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                showMM
                  ? "bg-[#356BF8]/15 text-[#7CA4FF] border-[#356BF8]/40"
                  : "bg-[#090A12] text-[#8B8D9C] border-[#222536] hover:text-white"
              }`}
            >
              {showMM ? "MM Quotes: Visible" : "MM Quotes: Hidden"}
            </button>
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              className="px-3 py-1.5 rounded-xl bg-[#131624] hover:bg-[#1B1F33] border border-[#262A40] text-xs font-semibold text-[#DFE0E7] transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {refreshing ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </div>

        {/* Market Picker Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-2 border-t border-[#1B1E2E]">
          {data.markets.map((m) => {
            const active = m.symbol === selectedMarket.symbol;
            return (
              <button
                key={m.marketId}
                type="button"
                onClick={() => setSelectedSymbol(m.symbol)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#181C2E] text-white border-[#356BF8]"
                    : "bg-[#090A12] text-[#8B8D9C] border-[#1D2030] hover:text-white hover:border-[#2C314A]"
                }`}
              >
                <TokenBadge symbol={m.underlying} size={16} />
                <span>{m.underlying}</span>
                {m.conditionalCount > 0 && (
                  <span className="px-1 py-0.2 rounded bg-[#F6B51E]/15 text-[#FFD268] text-[9.5px] font-bold mono">
                    {m.conditionalCount}
                  </span>
                )}
                {m.organicLimitCount > 0 && (
                  <span className="px-1 py-0.2 rounded bg-[#25E58D]/12 text-[#25E58D] text-[9.5px] font-bold mono">
                    {m.organicLimitCount}W
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* 4 Selected Market X-Ray KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* KPI 1: Organic Whale Limit Walls */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Organic Limit Walls</span>
            <span className="mono text-[11px] text-[#DFE0E7]">
              {selectedMarket.organicLimitCount} Orders
            </span>
          </div>
          <div className="text-xl font-bold text-white mono">
            {formatUSD(orgTotalUsd, 0)}
          </div>
          <div className="mt-2.5">
            <div className="h-1.5 w-full rounded-full bg-[#FF2B54] overflow-hidden flex">
              <div
                className="h-full bg-[#25E58D]"
                style={{ width: `${orgBidPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] mt-1 mono">
              <span className="text-[#25E58D]">
                Bids {formatCompactUSD(selectedMarket.organicBidUsd)}
              </span>
              <span className="text-[#FF5B79]">
                Asks {formatCompactUSD(selectedMarket.organicAskUsd)}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 2: Stop-Loss Hunting Zones */}
        <div className="bg-[#0C0D16] border border-[#F6B51E]/25 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Stop-Loss Clusters (SL)</span>
            <span className="mono text-[11px] text-[#FFD268]">
              {selectedMarket.slCount} Active SL
            </span>
          </div>
          <div className="text-xl font-bold text-[#FFD268] mono">
            {selectedMarket.slTotalUsd > 0
              ? formatUSD(selectedMarket.slTotalUsd, 0)
              : selectedMarket.slCount > 0
              ? `${selectedMarket.slCount} Triggers`
              : "$0"}
          </div>
          <div className="mt-2 text-[11px] text-[#8B8D9C] mono truncate">
            Nearest SL:{" "}
            <strong className="text-white">
              {selectedMarket.nearestSl
                ? `${formatPrice(selectedMarket.nearestSl.triggerPrice)} (${
                    selectedMarket.nearestSl.distancePct >= 0 ? "+" : ""
                  }${selectedMarket.nearestSl.distancePct.toFixed(1)}%)`
                : "None"}
            </strong>
          </div>
        </div>

        {/* KPI 3: Take-Profit Target Walls */}
        <div className="bg-[#0C0D16] border border-[#356BF8]/25 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Take-Profit Targets (TP)</span>
            <span className="mono text-[11px] text-[#7CA4FF]">
              {selectedMarket.tpCount} Active TP
            </span>
          </div>
          <div className="text-xl font-bold text-[#68CDFF] mono">
            {selectedMarket.tpTotalUsd > 0
              ? formatUSD(selectedMarket.tpTotalUsd, 0)
              : selectedMarket.tpCount > 0
              ? `${selectedMarket.tpCount} Triggers`
              : "$0"}
          </div>
          <div className="mt-2 text-[11px] text-[#8B8D9C] mono truncate">
            Nearest TP:{" "}
            <strong className="text-white">
              {selectedMarket.nearestTp
                ? `${formatPrice(selectedMarket.nearestTp.triggerPrice)} (${
                    selectedMarket.nearestTp.distancePct >= 0 ? "+" : ""
                  }${selectedMarket.nearestTp.distancePct.toFixed(1)}%)`
                : "None"}
            </strong>
          </div>
        </div>

        {/* KPI 4: L3 Book Composition (Organic vs MM) */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>L3 Book Composition</span>
            <span className="mono text-[11px] text-[#DFE0E7]">
              {selectedMarket.totalOrdersCount} L3 Orders
            </span>
          </div>
          <div className="text-xl font-bold text-white mono">
            {organicBookSharePct.toFixed(1)}%{" "}
            <span className="text-xs font-normal text-[#8B8D9C]">Organic</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
            <span>MM: {formatCompactUSD(mmTotalUsd)}</span>
            <span>Mark: {formatPrice(selectedMarket.markPrice)}</span>
          </div>
        </div>
      </section>

      {/* ECharts L3 Price Magnet Map */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <TokenBadge symbol={selectedMarket.underlying} size={22} />
            <div>
              <h3 className="text-sm font-bold text-white">
                {selectedMarket.symbol} L3 Price Magnet Map
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Organic whale limit walls, Stop-Loss hunt clusters & Take-Profit targets around Mark Price
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Legend */}
            <div className="hidden md:flex items-center gap-3 text-[10px] mono mr-2">
              <span className="flex items-center gap-1 text-[#25E58D]">
                <span className="w-2 h-2 rounded-xs bg-[#25E58D]" />
                Buy Wall
              </span>
              <span className="flex items-center gap-1 text-[#FF5B79]">
                <span className="w-2 h-2 rounded-xs bg-[#FF2B54]" />
                Sell Wall
              </span>
              <span className="flex items-center gap-1 text-[#FFD268]">
                <span className="w-2 h-2 rounded-xs bg-[#F6B51E]" />
                Stop-Loss
              </span>
              <span className="flex items-center gap-1 text-[#68CDFF]">
                <span className="w-2 h-2 rounded-xs bg-[#68CDFF]" />
                Take-Profit
              </span>
            </div>

            {/* Range Zoom Selector */}
            <div className="inline-flex items-center bg-[#070810] p-0.5 rounded-lg border border-[#222536]">
              {[
                { label: "±5%", val: 5 },
                { label: "±15%", val: 15 },
                { label: "±25%", val: 25 },
                { label: "All", val: 100 },
              ].map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => setPriceRangePct(r.val)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold mono transition cursor-pointer ${
                    priceRangePct === r.val
                      ? "bg-[#1A1E32] text-white"
                      : "text-[#676A7C] hover:text-white"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="relative h-[290px] w-full">
          <div ref={chartRef} className="w-full h-full" />
          {!hasChartData && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
              <p className="text-xs font-semibold text-[#DFE0E7]">
                No organic limit walls or conditional TP/SL orders on {selectedMarket.symbol} right now.
              </p>
              <button
                type="button"
                onClick={() => setShowMM(true)}
                className="mt-2 px-3 py-1.5 rounded-lg bg-[#181C2E] border border-[#2B314E] text-xs font-semibold text-white cursor-pointer"
              >
                Show Market Maker Quotes ({selectedMarket.mmLimitCount})
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Bottom Interactive L3 Tables */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="px-4 border-b border-[#1C1E2A] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("triggers")}
              className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                activeTab === "triggers"
                  ? "border-[#F6B51E] text-white"
                  : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
              }`}
            >
              {selectedMarket.underlying} TP/SL Triggers (
              {selectedMarket.conditionals.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("walls")}
              className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                activeTab === "walls"
                  ? "border-[#25E58D] text-white"
                  : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
              }`}
            >
              {selectedMarket.underlying} Whale Limit Walls (
              {selectedMarket.organicLimits.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("global-triggers")}
              className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                activeTab === "global-triggers"
                  ? "border-[#356BF8] text-white"
                  : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
              }`}
            >
              All-Market Nearest Stop-Hunts ({data.globalNearestTriggers.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("matrix")}
              className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                activeTab === "matrix"
                  ? "border-[#68CDFF] text-white"
                  : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
              }`}
            >
              All-Markets L3 Matrix ({data.markets.length})
            </button>
          </div>
          <span className="hidden sm:inline text-[11px] text-[#676A7C]">
            Click any wallet to inspect portfolio
          </span>
        </div>

        {/* TAB 1: Selected Market Conditional TP/SL */}
        {activeTab === "triggers" && (
          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full text-left border-collapse text-xs min-w-[740px]">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                  <th className="py-3 px-4 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Wallet</th>
                  <th className="py-3 px-4 font-medium">Trigger Price</th>
                  <th className="py-3 px-4 font-medium">Distance</th>
                  <th className="py-3 px-4 font-medium">Condition</th>
                  <th className="py-3 px-4 font-medium">Est. Value / Size</th>
                  <th className="py-3 px-4 font-medium">Ref Price</th>
                  <th className="py-3 px-4 font-medium text-right">Placed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181A27]">
                {selectedMarket.conditionals.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="py-8 text-center text-xs text-[#8B8D9C]"
                    >
                      No active conditional TP/SL triggers on {selectedMarket.symbol}. Check All-Market Nearest Stop-Hunts tab.
                    </td>
                  </tr>
                ) : (
                  selectedMarket.conditionals.map((c) => {
                    const badge = triggerLabel(c);
                    return (
                      <tr key={c.id} className="hover:bg-[#12141F] transition">
                        <td className="py-2.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => onInspectAccount(c.address || c.accountId)}
                            className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                          >
                            {shortHash(c.address || c.accountId)}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 mono font-bold text-white">
                          {formatPrice(c.triggerPrice)}
                        </td>
                        <td
                          className={`py-2.5 px-4 mono font-semibold ${
                            c.distancePct >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                          }`}
                        >
                          {c.distancePct >= 0 ? "+" : ""}
                          {c.distancePct.toFixed(2)}%
                        </td>
                        <td className="py-2.5 px-4 mono text-[#DFE0E7] text-[11px]">
                          {c.triggerCondition === "RisesAbove"
                            ? "Price ≥ Trigger"
                            : c.triggerCondition === "FallsBelow"
                            ? "Price ≤ Trigger"
                            : c.triggerCondition}
                        </td>
                        <td className="py-2.5 px-4 mono">
                          {c.estimatedUsd > 0 ? (
                            <span className="text-white font-semibold">
                              {formatUSD(c.estimatedUsd, 0)}
                            </span>
                          ) : (
                            <span className="text-[#8B8D9C]">Conditional</span>
                          )}
                          {c.positionPct !== null && (
                            <span className="ml-1.5 text-[10px] text-[#8B8D9C]">
                              ({c.positionPct.toFixed(0)}% pos)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 mono text-[11px] text-[#8B8D9C]">
                          {c.referencePrice}
                        </td>
                        <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                          {timeAgo(c.createdAtMs)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 2: Selected Market Organic Whale Limit Walls */}
        {activeTab === "walls" && (
          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full text-left border-collapse text-xs min-w-[740px]">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                  <th className="py-3 px-4 font-medium">Side</th>
                  <th className="py-3 px-4 font-medium">Wallet</th>
                  <th className="py-3 px-4 font-medium">Limit Price</th>
                  <th className="py-3 px-4 font-medium">Distance</th>
                  <th className="py-3 px-4 font-medium">Wall Value</th>
                  <th className="py-3 px-4 font-medium">Remaining Qty</th>
                  <th className="py-3 px-4 font-medium">Flags</th>
                  <th className="py-3 px-4 font-medium text-right">Placed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181A27]">
                {selectedMarket.organicLimits.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="py-8 text-center text-xs text-[#8B8D9C]"
                    >
                      No organic resting limit orders on {selectedMarket.symbol} right now (100% MM liquidity).
                    </td>
                  </tr>
                ) : (
                  selectedMarket.organicLimits.map((o) => (
                    <tr key={o.id} className="hover:bg-[#12141F] transition">
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${
                            o.side === "Buy"
                              ? "bg-[#25E58D]/15 text-[#25E58D]"
                              : "bg-[#FF2B54]/15 text-[#FF5B79]"
                          }`}
                        >
                          {o.side === "Buy" ? "BUY WALL" : "SELL WALL"}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => onInspectAccount(o.address || o.accountId)}
                          className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                        >
                          {shortHash(o.address || o.accountId)}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 mono font-bold text-white">
                        {formatPrice(o.price)}
                      </td>
                      <td
                        className={`py-2.5 px-4 mono font-semibold ${
                          o.distancePct >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                        }`}
                      >
                        {o.distancePct >= 0 ? "+" : ""}
                        {o.distancePct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-4 mono font-bold text-white">
                        {formatUSD(o.orderValueUsd, 2)}
                      </td>
                      <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                        {o.remainingQty.toLocaleString("en-US", {
                          maximumFractionDigits: 4,
                        })}{" "}
                        {o.underlying}
                      </td>
                      <td className="py-2.5 px-4 mono text-[10px] space-x-1">
                        {o.reduceOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F6B51E]/15 text-[#FFD268]">
                            Reduce-Only
                          </span>
                        )}
                        {o.postOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-[#356BF8]/15 text-[#7CA4FF]">
                            Post-Only
                          </span>
                        )}
                        {!o.reduceOnly && !o.postOnly && (
                          <span className="text-[#676A7C]">{o.tif}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                        {timeAgo(o.createdAtMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: Global Nearest Stop-Hunts across ALL markets */}
        {activeTab === "global-triggers" && (
          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full text-left border-collapse text-xs min-w-[760px]">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                  <th className="py-3 px-4 font-medium">Market</th>
                  <th className="py-3 px-4 font-medium">Type</th>
                  <th className="py-3 px-4 font-medium">Wallet</th>
                  <th className="py-3 px-4 font-medium">Trigger Price</th>
                  <th className="py-3 px-4 font-medium">Distance</th>
                  <th className="py-3 px-4 font-medium">Est. Value</th>
                  <th className="py-3 px-4 font-medium text-right">Placed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181A27]">
                {data.globalNearestTriggers.map((c) => {
                  const badge = triggerLabel(c);
                  return (
                    <tr key={c.id} className="hover:bg-[#12141F] transition">
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSymbol(c.symbol);
                            setActiveTab("triggers");
                          }}
                          className="flex items-center gap-2 font-semibold text-white hover:text-[#68CDFF] cursor-pointer"
                        >
                          <TokenBadge symbol={c.underlying} size={18} />
                          <span>{c.symbol}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${badge.cls}`}
                        >
                          {badge.text}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => onInspectAccount(c.address || c.accountId)}
                          className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                        >
                          {shortHash(c.address || c.accountId)}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 mono font-bold text-white">
                        {formatPrice(c.triggerPrice)}
                      </td>
                      <td
                        className={`py-2.5 px-4 mono font-semibold ${
                          Math.abs(c.distancePct) <= 3
                            ? "text-[#FFD268]"
                            : c.distancePct >= 0
                            ? "text-[#25E58D]"
                            : "text-[#FF5B79]"
                        }`}
                      >
                        {c.distancePct >= 0 ? "+" : ""}
                        {c.distancePct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-4 mono text-white">
                        {c.estimatedUsd > 0
                          ? formatUSD(c.estimatedUsd, 0)
                          : c.positionPct !== null
                          ? `${c.positionPct.toFixed(0)}% pos`
                          : "Conditional"}
                      </td>
                      <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                        {timeAgo(c.createdAtMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 4: All-Markets L3 Matrix */}
        {activeTab === "matrix" && (
          <div className="overflow-x-auto max-h-[440px]">
            <table className="w-full text-left border-collapse text-xs min-w-[780px]">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                  <th className="py-3 px-4 font-medium">Market</th>
                  <th className="py-3 px-4 font-medium">Mark Price</th>
                  <th className="py-3 px-4 font-medium">Organic Walls</th>
                  <th className="py-3 px-4 font-medium">Organic Bid / Ask</th>
                  <th className="py-3 px-4 font-medium">Active SL / TP</th>
                  <th className="py-3 px-4 font-medium">Nearest SL</th>
                  <th className="py-3 px-4 font-medium text-right">MM Quotes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181A27]">
                {data.markets.map((m) => (
                  <tr
                    key={m.marketId}
                    onClick={() => {
                      setSelectedSymbol(m.symbol);
                      setActiveTab("triggers");
                    }}
                    className={`cursor-pointer transition ${
                      m.symbol === selectedMarket.symbol
                        ? "bg-[#356BF8]/12"
                        : "hover:bg-[#12141F]"
                    }`}
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <TokenBadge symbol={m.underlying} size={18} />
                        <span className="font-semibold text-white">{m.symbol}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                      {formatPrice(m.markPrice)}
                    </td>
                    <td className="py-2.5 px-4 mono font-semibold text-white">
                      {m.organicLimitCount}{" "}
                      <span className="text-[#8B8D9C] font-normal">
                        ({formatCompactUSD(m.organicBidUsd + m.organicAskUsd)})
                      </span>
                    </td>
                    <td className="py-2.5 px-4 mono text-[11px]">
                      <span className="text-[#25E58D]">
                        {formatCompactUSD(m.organicBidUsd)}
                      </span>
                      <span className="text-[#4F5368] mx-1">/</span>
                      <span className="text-[#FF5B79]">
                        {formatCompactUSD(m.organicAskUsd)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 mono">
                      <span className="text-[#FFD268] font-semibold">
                        {m.slCount} SL
                      </span>
                      <span className="text-[#4F5368] mx-1">/</span>
                      <span className="text-[#68CDFF] font-semibold">
                        {m.tpCount} TP
                      </span>
                    </td>
                    <td className="py-2.5 px-4 mono text-[11px] text-[#DFE0E7]">
                      {m.nearestSl
                        ? `${formatPrice(m.nearestSl.triggerPrice)} (${
                            m.nearestSl.distancePct >= 0 ? "+" : ""
                          }${m.nearestSl.distancePct.toFixed(1)}%)`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                      {m.mmLimitCount} ({formatCompactUSD(m.mmBidUsd + m.mmAskUsd)})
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
