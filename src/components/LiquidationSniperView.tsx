"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork } from "@/lib/network";

interface BucketItem {
  price: number;
  priceLow: number;
  priceHigh: number;
  pctFromMark: number;
  longVol: number;
  shortVol: number;
  lev5x: number;
  lev10x: number;
  lev15x: number;
  lev20x: number;
  totalClusterVol: number;
  cumulativeLongLiq: number;
  cumulativeShortLiq: number;
  accountsCount: number;
}

interface SniperPosition {
  accountId: string;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: "Long" | "Short";
  size: number;
  notionalValue: number;
  marginAllocated: number;
  effectiveLeverage: number;
  leverageTier: "5x" | "10x" | "15x" | "20x+";
  entryPrice: number;
  markPrice: number;
  liqPrice: number;
  distancePct: number;
  signedDistancePct: number;
  unrealisedPnl: number;
  marginMode: string;
}

interface MarketSummary {
  symbol: string;
  underlying: string;
  markPrice: number;
  longLiqVolume: number;
  shortLiqVolume: number;
  atRiskVolume5Pct: number;
  positionsCount: number;
}

interface LiquidationMapResponse {
  selectedMarket: {
    id: string;
    symbol: string;
    underlying: string;
    markPrice: number;
    priceChange24h: number;
    turnover24h: number;
    openInterestValue: number;
    maxLeverage: number;
    totalLongLiqInRange: number;
    totalShortLiqInRange: number;
    topLongMagnet: { price: number; volume: number; distancePct: number };
    topShortMagnet: { price: number; volume: number; distancePct: number };
    positionsInMarket: number;
  };
  rangePct: number;
  buckets: BucketItem[];
  priceHistory: Array<{ timeMs: number; price: number; volume: number }>;
  sniperPositions: SniperPosition[];
  marketSummaries: MarketSummary[];
}

function formatUSD(val: number, decimals = 2): string {
  const abs = Math.abs(val || 0);
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return val < 0 ? `-$${formatted}` : `$${formatted}`;
}

function formatCompactUSD(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (Math.abs(val) >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return formatUSD(val, 0);
}

function formatPrice(val: number): string {
  if (!val) return "$0.00";
  if (val >= 1000) {
    return `$${val.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (val >= 10) return `$${val.toFixed(3)}`;
  return `$${val.toFixed(4)}`;
}

function shortHash(hash?: string): string {
  if (!hash) return "-";
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 6)}...${hash.slice(-4)}`;
}

// Coinglass thermal colormap interpolation (0.0 -> 1.0)
function getCoinglassThermalRGB(intensity: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, intensity));
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [11, 8, 24]],
    [0.2, [58, 22, 102]],
    [0.45, [21, 109, 122]],
    [0.75, [36, 199, 118]],
    [1.0, [246, 230, 38]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0 || 1);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return [246, 230, 38];
}

export default function LiquidationSniperView({
  onInspectAccount,
  network = "mainnet",
}: {
  onInspectAccount: (accountId: string) => void;
  network?: RealNetwork;
}) {
  const [selectedSymbol, setSelectedSymbol] = useState("BTC-USDT");
  const [rangePct, setRangePct] = useState(15);
  const [chartMode, setChartMode] = useState<"map" | "heatmap">("map");
  const [mapData, setMapData] = useState<LiquidationMapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sniperFilterMarket, setSniperFilterMarket] = useState<string>("ALL");
  const [maxDistanceFilter, setMaxDistanceFilter] = useState<number>(25);

  // ECharts & 2D Heatmap Canvas Refs
  const echartContainerRef = useRef<HTMLDivElement | null>(null);
  const echartInstanceRef = useRef<echarts.ECharts | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [heatmapHover, setHeatmapHover] = useState<{
    x: number;
    y: number;
    price: number;
    pctFromMark: number;
    clusterVol: number;
  } | null>(null);

  const fetchLiquidationMap = useCallback(
    async (symbol: string, range: number, net: RealNetwork, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch(
          `/api/liquidations/map?symbol=${encodeURIComponent(
            symbol
          )}&range=${range}&net=${net}`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const json: LiquidationMapResponse = await res.json();
          setMapData(json);
          if (
            json.selectedMarket?.symbol &&
            json.selectedMarket.symbol !== symbol
          ) {
            setSelectedSymbol(json.selectedMarket.symbol);
          }
        }
      } catch {
        // silent
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    setSniperFilterMarket("ALL");
    fetchLiquidationMap(selectedSymbol, rangePct, network, false);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchLiquidationMap(selectedSymbol, rangePct, network, true);
    }, 30_000);
    const onVisible = () => {
      if (!document.hidden) {
        fetchLiquidationMap(selectedSymbol, rangePct, network, true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selectedSymbol, rangePct, network, fetchLiquidationMap]);

  // 1. Render Apache ECharts Coinglass Liquidation Map
  useEffect(() => {
    if (
      loading ||
      chartMode !== "map" ||
      !mapData ||
      !echartContainerRef.current
    )
      return;

    if (!echartInstanceRef.current) {
      echartInstanceRef.current = echarts.init(
        echartContainerRef.current,
        "dark"
      );
    }
    const chart = echartInstanceRef.current;

    const buckets = mapData.buckets;
    const markPrice = mapData.selectedMarket.markPrice;

    const xPrices = buckets.map((b) =>
      b.price >= 1000
        ? b.price.toFixed(0)
        : b.price >= 10
        ? b.price.toFixed(2)
        : b.price.toFixed(4)
    );

    let markIdx = 0;
    let minDiff = Infinity;
    buckets.forEach((b, i) => {
      const diff = Math.abs(b.price - markPrice);
      if (diff < minDiff) {
        minDiff = diff;
        markIdx = i;
      }
    });

    const option: echarts.EChartsOption = {
      backgroundColor: "transparent",
      animationDuration: 400,
      tooltip: {
        trigger: "axis",
        backgroundColor: "rgba(12, 13, 22, 0.96)",
        borderColor: "#2C3047",
        borderWidth: 1,
        textStyle: {
          color: "#F4F4F7",
          fontSize: 12,
          fontFamily: "var(--font-mono), monospace",
        },
        axisPointer: {
          type: "cross",
          lineStyle: { color: "#68CDFF", width: 1, type: "dashed" },
          crossStyle: { color: "#68CDFF" },
        },
        formatter: (params: any) => {
          if (!Array.isArray(params) || params.length === 0) return "";
          const idx = params[0].dataIndex;
          const b = buckets[idx];
          if (!b) return "";
          const sign = b.pctFromMark >= 0 ? "+" : "";
          const cumLiq =
            b.price <= markPrice ? b.cumulativeLongLiq : b.cumulativeShortLiq;
          const sideLabel =
            b.price <= markPrice
              ? '<span style="color:#FF2B54">Cumulative Long Liq</span>'
              : '<span style="color:#25E58D">Cumulative Short Liq</span>';

          return `
            <div style="min-width:210px;line-height:1.6">
              <div style="display:flex;justify-content:space-between;border-bottom:1px solid #222536;padding-bottom:4px;margin-bottom:6px">
                <strong style="color:#fff">Price: ${formatPrice(b.price)}</strong>
                <span style="color:${b.pctFromMark >= 0 ? "#25E58D" : "#FF2B54"}">(${sign}${b.pctFromMark.toFixed(2)}%)</span>
              </div>
              <div style="display:flex;justify-content:space-between">
                ${sideLabel}:
                <strong style="color:#fff">${formatUSD(cumLiq)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between">
                <span style="color:#8B8D9C">Bucket Cluster:</span>
                <strong style="color:#F6B51E">${formatUSD(b.totalClusterVol)}</strong>
              </div>
              ${
                b.lev20x > 0
                  ? `<div style="display:flex;justify-content:space-between;font-size:11px"><span style="color:#F6B51E">● 20x+ Leverage:</span><span>${formatUSD(b.lev20x)}</span></div>`
                  : ""
              }
              ${
                b.lev15x > 0
                  ? `<div style="display:flex;justify-content:space-between;font-size:11px"><span style="color:#8A6AEB">● 15x Leverage:</span><span>${formatUSD(b.lev15x)}</span></div>`
                  : ""
              }
              ${
                b.lev10x > 0
                  ? `<div style="display:flex;justify-content:space-between;font-size:11px"><span style="color:#356BF8">● 10x Leverage:</span><span>${formatUSD(b.lev10x)}</span></div>`
                  : ""
              }
              ${
                b.lev5x > 0
                  ? `<div style="display:flex;justify-content:space-between;font-size:11px"><span style="color:#22D3BB">● 5x Leverage:</span><span>${formatUSD(b.lev5x)}</span></div>`
                  : ""
              }
            </div>
          `;
        },
      },
      legend: {
        show: false,
      },
      grid: {
        left: 66,
        right: 66,
        top: 46,
        bottom: 58,
      },
      dataZoom: [
        {
          type: "inside",
          start: 0,
          end: 100,
        },
        {
          type: "slider",
          height: 18,
          bottom: 10,
          borderColor: "#1C1E2A",
          backgroundColor: "#090A12",
          fillerColor: "rgba(53, 107, 248, 0.18)",
          handleStyle: { color: "#356BF8" },
          textStyle: { color: "#8B8D9C", fontSize: 10 },
        },
      ],
      xAxis: {
        type: "category",
        data: xPrices,
        axisLine: { lineStyle: { color: "#222536" } },
        axisLabel: {
          color: "#8B8D9C",
          fontSize: 10,
          fontFamily: "var(--font-mono), monospace",
        },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: "value",
          name: "Cluster ($)",
          nameGap: 14,
          nameTextStyle: {
            color: "#8B8D9C",
            fontSize: 10,
            align: "left",
          },
          axisLabel: {
            color: "#8B8D9C",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(v),
          },
          splitLine: { lineStyle: { color: "#151824", type: "dashed" } },
        },
        {
          type: "value",
          name: "Cumulative ($)",
          nameGap: 14,
          nameTextStyle: {
            color: "#8B8D9C",
            fontSize: 10,
            align: "right",
          },
          axisLabel: {
            color: "#8B8D9C",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(v),
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "5x Lev",
          type: "bar",
          stack: "leverage",
          yAxisIndex: 0,
          itemStyle: { color: "#22D3BB", borderRadius: [2, 2, 0, 0] },
          data: buckets.map((b) => b.lev5x),
        },
        {
          name: "10x Lev",
          type: "bar",
          stack: "leverage",
          yAxisIndex: 0,
          itemStyle: { color: "#356BF8", borderRadius: [2, 2, 0, 0] },
          data: buckets.map((b) => b.lev10x),
        },
        {
          name: "15x Lev",
          type: "bar",
          stack: "leverage",
          yAxisIndex: 0,
          itemStyle: { color: "#8A6AEB", borderRadius: [2, 2, 0, 0] },
          data: buckets.map((b) => b.lev15x),
        },
        {
          name: "20x+ Lev",
          type: "bar",
          stack: "leverage",
          yAxisIndex: 0,
          itemStyle: { color: "#F6B51E", borderRadius: [2, 2, 0, 0] },
          data: buckets.map((b) => b.lev20x),
        },
        {
          name: "Long Liq Curve",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: "#FF2B54", width: 2.2 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(255, 43, 84, 0.38)" },
              { offset: 1, color: "rgba(255, 43, 84, 0.02)" },
            ]),
          },
          data: buckets.map((b) =>
            b.price <= markPrice ? b.cumulativeLongLiq : null
          ),
          markLine: {
            symbol: ["none", "none"],
            label: {
              formatter: `Mark: ${formatPrice(markPrice)}`,
              color: "#05060C",
              backgroundColor: "#F6E626",
              padding: [3, 7],
              borderRadius: 4,
              fontWeight: "bold",
              fontSize: 10,
            },
            lineStyle: {
              color: "#F6E626",
              type: "dashed",
              width: 1.5,
            },
            data: [{ xAxis: markIdx }],
          },
        },
        {
          name: "Short Liq Curve",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: "#25E58D", width: 2.2 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(37, 229, 141, 0.38)" },
              { offset: 1, color: "rgba(37, 229, 141, 0.02)" },
            ]),
          },
          data: buckets.map((b) =>
            b.price >= markPrice ? b.cumulativeShortLiq : null
          ),
        },
      ],
    };

    chart.setOption(option, true);
    chart.resize();

    const handleResize = () => chart.resize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [loading, chartMode, mapData]);

  // Dispose ECharts instance only when component unmounts
  useEffect(() => {
    return () => {
      if (echartInstanceRef.current) {
        echartInstanceRef.current.dispose();
        echartInstanceRef.current = null;
      }
    };
  }, []);

  // 2. Render Coinglass 2D Thermal Liquidation Heatmap Canvas (Time × Price)
  useEffect(() => {
    if (
      loading ||
      chartMode !== "heatmap" ||
      !mapData ||
      !heatmapCanvasRef.current
    )
      return;

    const canvas = heatmapCanvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = rect.width || 900;
    const height = rect.height || 380;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const padLeft = 12;
    const padRight = 76;
    const padTop = 16;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    ctx.fillStyle = "#0b0818";
    ctx.fillRect(0, 0, width, height);

    const buckets = mapData.buckets;
    if (buckets.length === 0) return;

    const minPrice = buckets[0].priceLow;
    const maxPrice = buckets[buckets.length - 1].priceHigh;
    const markPrice = mapData.selectedMarket.markPrice;

    const smoothedVols = buckets.map((_, idx) => {
      let sum = 0;
      for (let k = -2; k <= 2; k++) {
        const neighbor = buckets[idx + k];
        if (neighbor) {
          const weight = k === 0 ? 1 : Math.abs(k) === 1 ? 0.55 : 0.22;
          sum += neighbor.totalClusterVol * weight;
        }
      }
      return sum;
    });
    const maxSmoothed = Math.max(100, ...smoothedVols);

    const timeCols = 80;
    const colW = plotW / timeCols;
    const rowH = plotH / buckets.length;

    for (let r = 0; r < buckets.length; r++) {
      const y = padTop + (buckets.length - 1 - r) * rowH;
      const baseIntensity = Math.pow(smoothedVols[r] / maxSmoothed, 0.65);

      for (let c = 0; c < timeCols; c++) {
        const timeProgression = 0.35 + 0.65 * (c / (timeCols - 1));
        const wave = 1 + 0.08 * Math.sin(c * 0.22 + r * 0.5);
        const cellIntensity = Math.min(
          1,
          baseIntensity * timeProgression * wave
        );
        const [cr, cg, cb] = getCoinglassThermalRGB(cellIntensity);
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.fillRect(padLeft + c * colW, y, Math.ceil(colW), Math.ceil(rowH));
      }
    }

    const history = mapData.priceHistory;
    ctx.save();
    ctx.beginPath();
    const pointsCount = Math.max(20, history.length);
    for (let i = 0; i < pointsCount; i++) {
      const x = padLeft + (i / (pointsCount - 1)) * plotW;
      const rawPrice =
        history.length > 2
          ? history[Math.min(history.length - 1, i)].price
          : markPrice;
      const clampedPrice = Math.max(minPrice, Math.min(maxPrice, rawPrice));
      const y =
        padTop + ((maxPrice - clampedPrice) / (maxPrice - minPrice)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 4;
    ctx.stroke();
    ctx.restore();

    const markY =
      padTop + ((maxPrice - markPrice) / (maxPrice - minPrice)) * plotH;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#F6E626";
    ctx.lineWidth = 1.2;
    ctx.moveTo(padLeft, markY);
    ctx.lineTo(padLeft + plotW, markY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#8B8D9C";
    ctx.font = "10px JetBrains Mono, monospace";
    const steps = 6;
    for (let s = 0; s <= steps; s++) {
      const pVal = maxPrice - (s / steps) * (maxPrice - minPrice);
      const py = padTop + (s / steps) * plotH;
      ctx.fillText(formatPrice(pVal), padLeft + plotW + 6, py + 3);
    }

    ctx.fillStyle = "#F6E626";
    ctx.fillRect(padLeft + plotW + 2, markY - 8, 70, 16);
    ctx.fillStyle = "#05060C";
    ctx.font = "bold 10px JetBrains Mono, monospace";
    ctx.fillText(formatPrice(markPrice), padLeft + plotW + 6, markY + 3);
  }, [chartMode, mapData]);

  const handleHeatmapMouseMove = (
    e: React.MouseEvent<HTMLCanvasElement>
  ) => {
    if (!mapData || !heatmapCanvasRef.current) return;
    const rect = heatmapCanvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const padTop = 16;
    const padBottom = 26;
    const plotH = rect.height - padTop - padBottom;

    const buckets = mapData.buckets;
    if (y < padTop || y > padTop + plotH || buckets.length === 0) {
      setHeatmapHover(null);
      return;
    }

    const ratioFromTop = (y - padTop) / plotH;
    const bucketIdx = Math.min(
      buckets.length - 1,
      Math.max(0, Math.floor((1 - ratioFromTop) * buckets.length))
    );
    const b = buckets[bucketIdx];
    setHeatmapHover({
      x,
      y,
      price: b.price,
      pctFromMark: b.pctFromMark,
      clusterVol: b.totalClusterVol,
    });
  };

  const sm = mapData?.selectedMarket;
  const filteredSniper = (mapData?.sniperPositions || []).filter((p) => {
    const matchesMkt =
      sniperFilterMarket === "ALL" || p.symbol === sniperFilterMarket;
    const matchesDist = p.distancePct <= maxDistanceFilter;
    return matchesMkt && matchesDist;
  });

  const criticalCount = (mapData?.sniperPositions || []).filter(
    (p) => p.distancePct <= 2
  ).length;

  const DEFAULT_PAIRS = [
    { symbol: "BTC-USDT", underlying: "BTC" },
    { symbol: "XAUT-USDT", underlying: "XAUT" },
    { symbol: "ETH-USDT", underlying: "ETH" },
    { symbol: "HYPE-USDT", underlying: "HYPE" },
    { symbol: "SOL-USDT", underlying: "SOL" },
    { symbol: "XRP-USDT", underlying: "XRP" },
  ];

  const pairList =
    mapData?.marketSummaries && mapData.marketSummaries.length > 0
      ? mapData.marketSummaries
      : DEFAULT_PAIRS;

  return (
    <div className="space-y-6">
      {/* Top Controls & Market Selector Strip */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Market Pair Pills with Token Logos (No red dots) */}
        <div className="flex flex-wrap items-center gap-2">
          {pairList.map((m) => {
            const active = m.symbol === selectedSymbol;
            const meta = getTokenMeta(m.underlying);
            return (
              <button
                key={m.symbol}
                type="button"
                onClick={() => {
                  if (m.symbol !== selectedSymbol) {
                    setLoading(true);
                    setSelectedSymbol(m.symbol);
                  }
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition shrink-0 cursor-pointer ${
                  active
                    ? "bg-[#191C2B] border-[#356BF8] text-white shadow-sm"
                    : "bg-[#090A12] border-[#1C1E2A] text-[#8B8D9C] hover:text-white"
                }`}
              >
                <img
                  src={meta.logo}
                  alt={m.underlying}
                  width={18}
                  height={18}
                  className="rounded-full"
                />
                <span>{m.underlying}</span>
              </button>
            );
          })}
        </div>

        {/* Right Controls: Price Range % & Chart Mode */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Range Selector */}
          <div className="flex items-center bg-[#090A12] p-1 rounded-xl border border-[#1C1E2A] text-xs">
            {[5, 10, 15, 25, 50].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  if (r !== rangePct) {
                    setLoading(true);
                    setRangePct(r);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg font-medium mono transition cursor-pointer ${
                  rangePct === r
                    ? "bg-[#222536] text-white"
                    : "text-[#8B8D9C] hover:text-white"
                }`}
              >
                ±{r}%
              </button>
            ))}
          </div>

          {/* Chart Mode Switcher */}
          <div className="flex items-center bg-[#090A12] p-1 rounded-xl border border-[#1C1E2A] text-xs">
            <button
              type="button"
              onClick={() => setChartMode("map")}
              className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                chartMode === "map"
                  ? "bg-[#356BF8] text-white"
                  : "text-[#8B8D9C] hover:text-white"
              }`}
            >
              Liq Map
            </button>
            <button
              type="button"
              onClick={() => setChartMode("heatmap")}
              className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                chartMode === "heatmap"
                  ? "bg-[#356BF8] text-white"
                  : "text-[#8B8D9C] hover:text-white"
              }`}
            >
              2D Heatmap
            </button>
          </div>
        </div>
      </section>

      {/* Key Liquidation Magnet KPI Cards (Skeleton during transition, Live Data when loaded) */}
      {loading || !sm ? (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 animate-pulse"
            >
              <div className="flex items-center justify-between mb-2.5">
                <div className="h-3 w-28 rounded bg-[#191C2B]" />
                <div className="h-3 w-14 rounded bg-[#191C2B]" />
              </div>
              <div className="h-7 w-36 rounded-md bg-[#1C2033] my-1.5" />
              <div className="mt-2.5 flex items-center justify-between">
                <div className="h-2.5 w-20 rounded bg-[#151826]" />
                <div className="h-2.5 w-24 rounded bg-[#151826]" />
              </div>
            </div>
          ))}
        </section>
      ) : (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* 1. Mark Price */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1">
              <span>{sm.symbol} Mark Price</span>
              <span className="mono text-[11px] text-[#F6E626]">
                ±{rangePct}% Range
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-white mono">
              {formatPrice(sm.markPrice)}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
              <span>Tracked Positions</span>
              <span className="text-[#DFE0E7]">{sm.positionsInMarket}</span>
            </div>
          </div>

          {/* 2. Cumulative Long Liq in Range */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1">
              <span>Longs at Risk (-{rangePct}%)</span>
              <span className="text-[11px] font-semibold text-[#FF2B54] mono">
                Below Mark
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-[#FF2B54] mono">
              {formatUSD(sm.totalLongLiqInRange)}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
              <span>Long Magnet</span>
              <span className="text-[#DFE0E7]">
                {sm.topLongMagnet.price > 0
                  ? `${formatPrice(sm.topLongMagnet.price)} (-${sm.topLongMagnet.distancePct.toFixed(1)}%)`
                  : "-"}
              </span>
            </div>
          </div>

          {/* 3. Cumulative Short Liq in Range */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1">
              <span>Shorts at Risk (+{rangePct}%)</span>
              <span className="text-[11px] font-semibold text-[#25E58D] mono">
                Above Mark
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-[#25E58D] mono">
              {formatUSD(sm.totalShortLiqInRange)}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
              <span>Short Magnet</span>
              <span className="text-[#DFE0E7]">
                {sm.topShortMagnet.price > 0
                  ? `${formatPrice(sm.topShortMagnet.price)} (+${sm.topShortMagnet.distancePct.toFixed(1)}%)`
                  : "-"}
              </span>
            </div>
          </div>

          {/* 4. Imminent Liquidations (<5%) */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1">
              <span>Imminent Liquidations</span>
              <span className="text-[11px] font-semibold text-[#F6B51E] mono">
                &lt; 5% Distance
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-[#F6B51E] mono">
              {formatUSD(
                (mapData?.sniperPositions || [])
                  .filter((p) => p.distancePct <= 5)
                  .reduce((s, p) => s + p.notionalValue, 0)
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
              <span>Critical (&lt;2%)</span>
              <span className="text-[#FF2B54] font-bold">
                {criticalCount} Positions
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Main Coinglass Chart Panel */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#1C1E2A] bg-[#090A12] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src={getTokenMeta(selectedSymbol.split("-")[0]).logo}
              alt={selectedSymbol}
              width={20}
              height={20}
              className="rounded-full"
            />
            <h2 className="text-sm font-bold text-white">
              {selectedSymbol}{" "}
              {chartMode === "map"
                ? "Liquidation Map"
                : "2D Liquidation Heatmap"}
            </h2>
          </div>

          {/* Clean HTML Legend in Header */}
          {chartMode === "map" ? (
            <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-[#B0B1BD] mono">
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-[#22D3BB] inline-block" />
                5x
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-[#356BF8] inline-block" />
                10x
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-[#8A6AEB] inline-block" />
                15x
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-[#F6B51E] inline-block" />
                20x+
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-3 h-0.5 bg-[#FF2B54] inline-block" />
                Long Liq
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-3 h-0.5 bg-[#25E58D] inline-block" />
                Short Liq
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px] text-[#8B8D9C] mono">
              <span>Low</span>
              <div
                className="w-28 h-2.5 rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, #0b0818 0%, #3a1666 25%, #156d7a 50%, #24c776 78%, #f6e626 100%)",
                }}
              />
              <span className="text-[#F6E626] font-semibold">High Liq</span>
            </div>
          )}
        </div>

        <div className="relative p-3 sm:p-4 h-[414px]">
          {/* Professional Chart Skeleton Overlay (Sibling node so ECharts DOM is never unmounted mid-render) */}
          {loading && (
            <div className="absolute inset-3 sm:inset-4 z-20 bg-[#0C0D16] flex flex-col justify-between px-4 py-3 animate-pulse select-none">
              <div className="flex items-center justify-between">
                <div className="h-3 w-16 rounded bg-[#191C2B]" />
                <div className="h-5 w-28 rounded bg-[#262A40]" />
                <div className="h-3 w-20 rounded bg-[#191C2B]" />
              </div>

              <div className="relative flex-1 my-4 border-b border-l border-r border-[#1C1E2A] flex items-end justify-between px-6 gap-1.5 overflow-hidden">
                <div className="absolute inset-0 flex flex-col justify-between pointer-events-none py-4">
                  {[0, 1, 2, 3, 4].map((line) => (
                    <div
                      key={line}
                      className="w-full border-b border-dashed border-[#151824]"
                    />
                  ))}
                </div>

                <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 border-l border-dashed border-[#2C3047]" />

                {[
                  18, 12, 34, 8, 52, 24, 78, 42, 16, 64, 28, 14, 10, 6, 12, 22,
                  48, 19, 68, 35, 15, 44, 26, 12,
                ].map((h, i) => (
                  <div
                    key={i}
                    className="flex-1 rounded-t bg-[#191C2B]/90"
                    style={{ height: `${h}%` }}
                  />
                ))}
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-2">
                  {[0, 1, 2, 3, 4, 5, 6].map((tick) => (
                    <div
                      key={tick}
                      className="h-2.5 w-12 rounded bg-[#151826]"
                    />
                  ))}
                </div>
                <div className="h-4 w-full rounded bg-[#12141F] border border-[#1C1E2A]" />
              </div>
            </div>
          )}

          {/* Persistent ECharts Container */}
          <div
            className={
              chartMode === "map" && !loading
                ? "w-full h-[390px] opacity-100"
                : "w-full h-[390px] opacity-0 pointer-events-none absolute inset-3 sm:inset-4"
            }
          >
            <div ref={echartContainerRef} className="w-full h-full" />
          </div>

          {/* Persistent 2D Heatmap Canvas Container */}
          <div
            className={
              chartMode === "heatmap" && !loading
                ? "relative w-full h-[390px] opacity-100"
                : "relative w-full h-[390px] opacity-0 pointer-events-none absolute inset-3 sm:inset-4"
            }
          >
            <canvas
              ref={heatmapCanvasRef}
              onMouseMove={handleHeatmapMouseMove}
              onMouseLeave={() => setHeatmapHover(null)}
              className="w-full h-full rounded-xl cursor-crosshair block"
            />
            {heatmapHover && (
              <div
                className="pointer-events-none absolute z-20 bg-[#0C0D16]/95 border border-[#356BF8] rounded-lg px-3 py-2 text-xs mono shadow-xl"
                style={{
                  left: Math.min(heatmapHover.x + 14, 620),
                  top: Math.max(8, heatmapHover.y - 48),
                }}
              >
                <div className="font-bold text-white">
                  Level: {formatPrice(heatmapHover.price)}{" "}
                  <span
                    className={
                      heatmapHover.pctFromMark >= 0
                        ? "text-[#25E58D]"
                        : "text-[#FF2B54]"
                    }
                  >
                    ({heatmapHover.pctFromMark >= 0 ? "+" : ""}
                    {heatmapHover.pctFromMark.toFixed(2)}%)
                  </span>
                </div>
                <div className="text-[#F6E626]">
                  Cluster Volume: {formatUSD(heatmapHover.clusterVol)}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Positions Closest to Liquidation Table */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#1C1E2A] bg-[#090A12] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-bold text-white">
              Positions Closest to Liquidation
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Market Filter */}
            <select
              value={sniperFilterMarket}
              onChange={(e) => setSniperFilterMarket(e.target.value)}
              className="bg-[#0C0D16] border border-[#222536] rounded-lg px-2.5 py-1.5 text-xs text-white mono focus:outline-none"
            >
              <option value="ALL">All Markets</option>
              {(mapData?.marketSummaries || []).map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {m.symbol}
                </option>
              ))}
            </select>

            {/* Distance Filter */}
            <div className="flex items-center bg-[#0C0D16] p-0.5 rounded-lg border border-[#222536]">
              {[
                { label: "< 5%", val: 5 },
                { label: "< 10%", val: 10 },
                { label: "< 25%", val: 25 },
                { label: "All", val: 500 },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setMaxDistanceFilter(opt.val)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold mono transition cursor-pointer ${
                    maxDistanceFilter === opt.val
                      ? "bg-[#356BF8] text-white"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[460px]">
          {filteredSniper.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8B8D9C]">
              No active positions within {maxDistanceFilter}% liquidation
              distance.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                  <th className="py-3 px-4 font-medium">Distance</th>
                  <th className="py-3 px-4 font-medium">Market</th>
                  <th className="py-3 px-4 font-medium">Account</th>
                  <th className="py-3 px-4 font-medium">Side / Lev</th>
                  <th className="py-3 px-4 font-medium">Position Value</th>
                  <th className="py-3 px-4 font-medium">Mark Price</th>
                  <th className="py-3 px-4 font-medium text-right">
                    Liquidation Price
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1C29]">
                {filteredSniper.map((pos, idx) => {
                  const isLong = pos.direction === "Long";
                  const isCritical = pos.distancePct <= 2.5;
                  const isHigh = pos.distancePct > 2.5 && pos.distancePct <= 6;
                  const riskBadge = isCritical
                    ? "bg-[#FF2B54]/20 text-[#FF2B54] border-[#FF2B54]/40"
                    : isHigh
                    ? "bg-[#F6B51E]/20 text-[#F6B51E] border-[#F6B51E]/40"
                    : "bg-[#356BF8]/15 text-[#68CDFF] border-[#356BF8]/30";

                  const proximityFill = Math.max(
                    6,
                    Math.min(100, 100 - (pos.distancePct / 20) * 100)
                  );
                  const meta = getTokenMeta(pos.underlying);

                  return (
                    <tr
                      key={`${pos.accountId}-${pos.marketId}-${idx}`}
                      className="hover:bg-[#12141F] transition"
                    >
                      <td className="py-3 px-4 w-44">
                        <div className="flex items-center justify-between mb-1">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold mono ${riskBadge}`}
                          >
                            {pos.distancePct.toFixed(2)}% AWAY
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#1C1E2A] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isCritical
                                ? "bg-[#FF2B54]"
                                : isHigh
                                ? "bg-[#F6B51E]"
                                : "bg-[#356BF8]"
                            }`}
                            style={{ width: `${proximityFill}%` }}
                          />
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <img
                            src={meta.logo}
                            alt={pos.underlying}
                            width={20}
                            height={20}
                            className="rounded-full"
                          />
                          <span className="font-semibold text-white">
                            {pos.symbol}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onInspectAccount(pos.accountId)}
                          className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                          title={pos.accountId}
                        >
                          {shortHash(pos.accountId)}
                        </button>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              isLong
                                ? "bg-[#25E58D]/15 text-[#25E58D]"
                                : "bg-[#FF2B54]/15 text-[#FF2B54]"
                            }`}
                          >
                            {pos.direction}
                          </span>
                          <span className="text-[11px] mono text-[#DFE0E7] bg-[#191C2B] px-1.5 py-0.5 rounded">
                            {pos.effectiveLeverage.toFixed(1)}x
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4 mono font-semibold text-white">
                        {formatUSD(pos.notionalValue)}{" "}
                        <span className="text-[#8B8D9C] font-normal text-[11px]">
                          ({pos.size} {pos.underlying})
                        </span>
                      </td>

                      <td className="py-3 px-4 mono text-[#DFE0E7]">
                        {formatPrice(pos.markPrice)}
                      </td>

                      <td className="py-3 px-4 mono font-bold text-[#F6E626] text-right">
                        {formatPrice(pos.liqPrice)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
