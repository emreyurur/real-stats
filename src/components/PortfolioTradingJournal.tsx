"use client";

import React, { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";

export interface JournalEquityPoint {
  ts: number;
  symbol: string;
  underlying: string;
  direction: string;
  tradeNetPnl: number;
  tradeGrossPnl: number;
  tradeFee: number;
  cumNetPnl: number;
  cumGrossPnl: number;
  cumFees: number;
  drawdown: number;
}

export interface JournalMarketRow {
  marketId: string;
  symbol: string;
  underlying: string;
  tradesCount: number;
  winsCount: number;
  lossesCount: number;
  winRatePct: number;
  grossTradePnl: number;
  fees: number;
  funding: number;
  liquidationTransfer: number;
  netPnl: number;
  turnover: number;
}

export interface PortfolioJournalData {
  totalClosedTrades: number;
  attribution: {
    grossTradePnl: number;
    tradeFees: number;
    fundingPnl: number;
    liquidationTransfer: number;
    netRealisedPnl: number;
    accountRealisedPnl: number;
    avgFeeBps: number;
  };
  metrics: {
    wins: number;
    losses: number;
    breakeven: number;
    winRatePct: number;
    profitFactor: number;
    avgWinUsd: number;
    avgLossUsd: number;
    payoffRatio: number;
    expectancyUsd: number;
    maxDrawdownUsd: number;
    avgHoldDurationMs: number;
    currentStreak: number;
    maxWinStreak: number;
    maxLossStreak: number;
    bestTrade: { pnl: number; symbol: string; direction: string; ts: number } | null;
    worstTrade: { pnl: number; symbol: string; direction: string; ts: number } | null;
    longCount: number;
    longWins: number;
    longWinRatePct: number;
    longPnl: number;
    shortCount: number;
    shortWins: number;
    shortWinRatePct: number;
    shortPnl: number;
  };
  equityCurve: JournalEquityPoint[];
  byMarket: JournalMarketRow[];
}

function formatSignedUSD(val: number, decimals = 2): string {
  const eps = 0.5 / Math.pow(10, decimals);
  if (Math.abs(val) < eps) {
    return `$${(0).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }
  const str = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (val > 0) return `+$${str}`;
  return `-$${str}`;
}

function formatUSD(val: number, decimals = 2): string {
  const str = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val < 0 ? "-" : ""}$${str}`;
}

function formatCompactUSD(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatHoldDuration(ms: number): string {
  if (!ms || ms < 1000) return "<1m";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function formatShortDate(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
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

export default function PortfolioTradingJournal({
  journal,
  makerRatio,
}: {
  journal: PortfolioJournalData;
  makerRatio: number;
}) {
  const [curveMode, setCurveMode] = useState<"pnl" | "drawdown">("pnl");
  const equityChartRef = useRef<HTMLDivElement | null>(null);
  const equityInstanceRef = useRef<echarts.ECharts | null>(null);
  const marketChartRef = useRef<HTMLDivElement | null>(null);
  const marketInstanceRef = useRef<echarts.ECharts | null>(null);

  const { attribution: attr, metrics: m, equityCurve, byMarket } = journal;

  // Compute automated actionable diagnosis for the trader
  const diagnosis = (() => {
    const absFees = Math.abs(attr.tradeFees);
    if (journal.totalClosedTrades === 0) return null;
    if (attr.grossTradePnl > 0 && attr.netRealisedPnl <= 0 && absFees > attr.grossTradePnl * 0.5) {
      return {
        tone: "warn" as const,
        title: "Fee Drag Alert",
        body: `Your directional trades actually made ${formatSignedUSD(
          attr.grossTradePnl
        )}, but fees (${formatSignedUSD(
          attr.tradeFees
        )}) and funding (${formatSignedUSD(
          attr.fundingPnl
        )}) pushed net PnL negative. Increasing Post-Only maker share (currently ${makerRatio.toFixed(
          0
        )}%) can flip this profitable.`,
      };
    }
    if (attr.grossTradePnl > 20 && absFees > attr.grossTradePnl * 0.35) {
      const pct = Math.min(100, (absFees / attr.grossTradePnl) * 100);
      return {
        tone: "warn" as const,
        title: `Fees Consumed ${pct.toFixed(0)}% of Gross Profit`,
        body: `You generated ${formatSignedUSD(
          attr.grossTradePnl
        )} gross trade profit, paying ${formatUSD(
          absFees
        )} in execution fees (${attr.avgFeeBps.toFixed(2)} bps avg).`,
      };
    }
    if (m.longPnl > 25 && m.shortPnl < -25) {
      return {
        tone: "info" as const,
        title: "Directional Asymmetry: Longs Outperform Shorts",
        body: `Longs produced ${formatSignedUSD(m.longPnl)} (${m.longWinRatePct.toFixed(
          0
        )}% WR across ${m.longCount} trades) while Shorts lost ${formatSignedUSD(
          m.shortPnl
        )} (${m.shortWinRatePct.toFixed(0)}% WR).`,
      };
    }
    if (m.shortPnl > 25 && m.longPnl < -25) {
      return {
        tone: "info" as const,
        title: "Directional Asymmetry: Shorts Outperform Longs",
        body: `Shorts produced ${formatSignedUSD(m.shortPnl)} (${m.shortWinRatePct.toFixed(
          0
        )}% WR across ${m.shortCount} trades) while Longs lost ${formatSignedUSD(
          m.longPnl
        )} (${m.longWinRatePct.toFixed(0)}% WR).`,
      };
    }
    if (m.profitFactor >= 1.5 && attr.netRealisedPnl > 0) {
      return {
        tone: "good" as const,
        title: `Strong Net Edge (${m.profitFactor >= 99 ? "∞" : `${m.profitFactor.toFixed(2)}x`} Profit Factor)`,
        body: `Expectancy is ${formatSignedUSD(m.expectancyUsd)}/trade with ${m.winRatePct.toFixed(
          0
        )}% win rate and ${makerRatio.toFixed(0)}% maker execution.`,
      };
    }
    return null;
  })();

  // 1. ECharts Cumulative Realized PnL / Drawdown Curve
  useEffect(() => {
    const el = equityChartRef.current;
    if (!el || equityCurve.length === 0) return;

    const existing = echarts.getInstanceByDom(el);
    if (equityInstanceRef.current && equityInstanceRef.current !== existing) {
      equityInstanceRef.current.dispose();
      equityInstanceRef.current = null;
    }
    const chart = existing || echarts.init(el);
    equityInstanceRef.current = chart;

    const labels = equityCurve.map((pt, i) =>
      pt.ts ? formatShortDate(pt.ts) : `#${i + 1}`
    );
    const netSeries = equityCurve.map((pt) => Number(pt.cumNetPnl.toFixed(2)));
    const grossSeries = equityCurve.map((pt) => Number(pt.cumGrossPnl.toFixed(2)));
    const ddSeries = equityCurve.map((pt) => Number((-pt.drawdown).toFixed(2)));

    const isNetPositive = (netSeries[netSeries.length - 1] ?? 0) >= 0;
    const netColor = isNetPositive ? "#25E58D" : "#FF2B54";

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
            const pt = equityCurve[idx];
            if (!pt) return "";
            const dt = pt.ts
              ? new Date(pt.ts).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : `Trade #${idx + 1}`;
            return `
              <div style="font-family:var(--font-mono),monospace;min-width:210px">
                <div style="font-weight:700;color:#fff;margin-bottom:4px">${dt} • ${pt.symbol} ${pt.direction}</div>
                <div style="display:flex;justify-content:space-between;color:${pt.tradeNetPnl >= 0 ? "#25E58D" : "#FF5B79"}">
                  <span>Trade Net:</span>
                  <strong>${formatSignedUSD(pt.tradeNetPnl)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#DFE0E7;margin-top:2px">
                  <span>Cum. Net PnL:</span>
                  <strong>${formatSignedUSD(pt.cumNetPnl)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#7CA4FF;margin-top:2px">
                  <span>Cum. Gross (Pre-Fee):</span>
                  <strong>${formatSignedUSD(pt.cumGrossPnl)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#FFD268;margin-top:2px">
                  <span>Cum. Fees:</span>
                  <strong>${formatSignedUSD(pt.cumFees)}</strong>
                </div>
                ${
                  pt.drawdown > 0
                    ? `<div style="display:flex;justify-content:space-between;color:#FF5B79;margin-top:2px"><span>Drawdown:</span><strong>-${formatUSD(pt.drawdown)}</strong></div>`
                    : ""
                }
              </div>
            `;
          },
        },
        grid: { left: 56, right: 18, top: 20, bottom: 28 },
        xAxis: {
          type: "category",
          data: labels,
          boundaryGap: false,
          axisLine: { lineStyle: { color: "#222638" } },
          axisLabel: { color: "#7E8299", fontSize: 10 },
        },
        yAxis: {
          type: "value",
          axisLabel: {
            color: "#7E8299",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(v),
          },
          splitLine: { lineStyle: { color: "#191C2C", type: "dashed" } },
        },
        series:
          curveMode === "pnl"
            ? [
                {
                  name: "Gross Trade PnL",
                  type: "line",
                  smooth: 0.25,
                  showSymbol: false,
                  data: grossSeries,
                  lineStyle: { color: "#68CDFF", width: 1.5, type: "dashed" },
                },
                {
                  name: "Net Realised PnL",
                  type: "line",
                  smooth: 0.25,
                  showSymbol: equityCurve.length <= 15,
                  symbolSize: 5,
                  data: netSeries,
                  lineStyle: { color: netColor, width: 2.2 },
                  itemStyle: { color: netColor },
                  areaStyle: {
                    color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      {
                        offset: 0,
                        color: isNetPositive
                          ? "rgba(37, 229, 141, 0.22)"
                          : "rgba(255, 43, 84, 0.22)",
                      },
                      { offset: 1, color: "rgba(5, 6, 12, 0)" },
                    ]),
                  },
                },
              ]
            : [
                {
                  name: "Drawdown",
                  type: "line",
                  smooth: 0.2,
                  showSymbol: false,
                  data: ddSeries,
                  lineStyle: { color: "#FF2B54", width: 2 },
                  areaStyle: {
                    color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      { offset: 0, color: "rgba(255, 43, 84, 0.05)" },
                      { offset: 1, color: "rgba(255, 43, 84, 0.28)" },
                    ]),
                  },
                },
              ],
      },
      true
    );

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [equityCurve, curveMode]);

  // 2. ECharts Per-Market Net PnL Bar Chart
  useEffect(() => {
    const el = marketChartRef.current;
    if (!el || byMarket.length === 0) return;

    const existing = echarts.getInstanceByDom(el);
    if (marketInstanceRef.current && marketInstanceRef.current !== existing) {
      marketInstanceRef.current.dispose();
      marketInstanceRef.current = null;
    }
    const chart = existing || echarts.init(el);
    marketInstanceRef.current = chart;

    const topMarkets = byMarket.slice(0, 10);
    const cats = topMarkets.map((r) => r.underlying);
    const vals = topMarkets.map((r) => ({
      value: Number(r.netPnl.toFixed(2)),
      itemStyle: {
        color: r.netPnl >= 0 ? "#25E58D" : "#FF2B54",
        borderRadius: r.netPnl >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4],
      },
    }));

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
            const r = topMarkets[params[0].dataIndex];
            if (!r) return "";
            return `
              <div style="font-family:var(--font-mono),monospace;min-width:195px">
                <div style="font-weight:700;color:#fff;margin-bottom:5px">${r.symbol} (${r.tradesCount} closed)</div>
                <div style="display:flex;justify-content:space-between;color:${r.netPnl >= 0 ? "#25E58D" : "#FF5B79"}">
                  <span>Net PnL:</span>
                  <strong>${formatSignedUSD(r.netPnl)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#DFE0E7;margin-top:2px">
                  <span>Gross Trade PnL:</span>
                  <strong>${formatSignedUSD(r.grossTradePnl)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#FFD268;margin-top:2px">
                  <span>Fees:</span>
                  <strong>${formatSignedUSD(r.fees)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;color:#8B8D9C;margin-top:2px">
                  <span>Funding:</span>
                  <strong>${formatSignedUSD(r.funding)}</strong>
                </div>
                <div style="border-top:1px solid #222536;margin-top:5px;padding-top:4px;display:flex;justify-content:space-between;color:#DFE0E7">
                  <span>Win Rate:</span>
                  <strong>${r.winRatePct.toFixed(0)}% (${r.winsCount}W/${r.lossesCount}L)</strong>
                </div>
              </div>
            `;
          },
        },
        grid: { left: 52, right: 20, top: 14, bottom: 26 },
        xAxis: {
          type: "value",
          axisLabel: {
            color: "#7E8299",
            fontSize: 10,
            formatter: (v: number) => formatCompactUSD(v),
          },
          splitLine: { lineStyle: { color: "#191C2C", type: "dashed" } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: cats,
          axisLine: { lineStyle: { color: "#222638" } },
          axisTick: { show: false },
          axisLabel: { color: "#DFE0E7", fontSize: 11, fontWeight: 600 },
        },
        series: [
          {
            type: "bar",
            barMaxWidth: 16,
            data: vals,
          },
        ],
      },
      true
    );

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [byMarket]);

  useEffect(() => {
    return () => {
      equityInstanceRef.current?.dispose();
      equityInstanceRef.current = null;
      marketInstanceRef.current?.dispose();
      marketInstanceRef.current = null;
    };
  }, []);

  if (journal.totalClosedTrades === 0) {
    return (
      <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-6 text-center space-y-1.5">
        <h3 className="text-sm font-bold text-white">
          Trading Journal &amp; PnL X-Ray
        </h3>
        <p className="text-xs text-[#8B8D9C]">
          No closed positions recorded for this account yet. Once positions are closed, your cumulative PnL curve, fee/funding attribution, and per-coin edge will appear here.
        </p>
      </section>
    );
  }

  return (
    <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-4 sm:p-5 space-y-5">
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
              Trading Journal &amp; PnL X-Ray
            </h2>
            <span className="px-2 py-0.5 rounded bg-[#141828] border border-[#252B44] text-[10px] font-semibold text-[#8B8D9C] mono">
              {journal.totalClosedTrades} Closed Positions
            </span>
          </div>
          <p className="text-xs text-[#8B8D9C] mt-0.5">
            Exact realized PnL decomposition (Gross Trade PnL vs. Fees vs. Funding), equity curve &amp; per-market performance
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px] mono text-[#8B8D9C]">
          <span>
            Avg Hold:{" "}
            <strong className="text-[#DFE0E7]">
              {formatHoldDuration(m.avgHoldDurationMs)}
            </strong>
          </span>
          <span>•</span>
          <span>
            Streaks:{" "}
            <strong className="text-[#25E58D]">{m.maxWinStreak}W</strong> /{" "}
            <strong className="text-[#FF5B79]">{m.maxLossStreak}L</strong>
          </span>
        </div>
      </div>

      {/* Actionable Diagnosis Callout */}
      {diagnosis && (
        <div
          className={`rounded-xl px-4 py-3 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            diagnosis.tone === "warn"
              ? "bg-[#F6B51E]/8 border-[#F6B51E]/30 text-[#FFE29E]"
              : diagnosis.tone === "good"
              ? "bg-[#25E58D]/8 border-[#25E58D]/30 text-[#A8F7D1]"
              : "bg-[#356BF8]/10 border-[#356BF8]/30 text-[#B8D0FF]"
          }`}
        >
          <div>
            <span className="font-bold mr-1.5">{diagnosis.title}:</span>
            <span className="opacity-90">{diagnosis.body}</span>
          </div>
        </div>
      )}

      {/* PnL X-Ray Attribution Waterfall Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#080912] border border-[#1C2032] rounded-xl p-3.5">
          <div className="text-[11px] text-[#8B8D9C]">Gross Trade PnL</div>
          <div
            className={`text-lg font-bold mono mt-1 ${
              attr.grossTradePnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(attr.grossTradePnl)}
          </div>
          <div className="text-[10px] text-[#676A7C] mt-1">
            Pure price movement before fees
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1C2032] rounded-xl p-3.5">
          <div className="flex items-center justify-between text-[11px] text-[#8B8D9C]">
            <span>Execution Fees</span>
            <span className="mono text-[10px] text-[#FFD268]">
              {attr.avgFeeBps.toFixed(2)} bps
            </span>
          </div>
          <div
            className={`text-lg font-bold mono mt-1 ${
              attr.tradeFees >= 0 ? "text-[#25E58D]" : "text-[#FFD268]"
            }`}
          >
            {formatSignedUSD(attr.tradeFees)}
          </div>
          <div className="text-[10px] text-[#676A7C] mt-1">
            Maker share: {makerRatio.toFixed(1)}%
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1C2032] rounded-xl p-3.5">
          <div className="text-[11px] text-[#8B8D9C]">Funding Payments</div>
          <div
            className={`text-lg font-bold mono mt-1 ${
              attr.fundingPnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(attr.fundingPnl)}
          </div>
          <div className="text-[10px] text-[#676A7C] mt-1">
            {attr.liquidationTransfer !== 0
              ? `Liq transfer: ${formatSignedUSD(attr.liquidationTransfer)}`
              : "Carry earned / paid"}
          </div>
        </div>

        <div className="bg-[#080912] border border-[#282E4A] rounded-xl p-3.5">
          <div className="text-[11px] text-[#DFE0E7] font-medium">
            Net Closed PnL
          </div>
          <div
            className={`text-lg font-bold mono mt-1 ${
              attr.netRealisedPnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(attr.netRealisedPnl)}
          </div>
          <div className="text-[10px] text-[#676A7C] mt-1">
            Gross + Fees + Funding
          </div>
        </div>
      </div>

      {/* Edge Scorecard (5 Compact Metrics) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-[#080912] border border-[#1A1E2E] rounded-xl p-3">
          <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
            Profit Factor
          </div>
          <div
            className={`text-base font-bold mono mt-1 ${
              m.profitFactor >= 1.5
                ? "text-[#25E58D]"
                : m.profitFactor >= 1
                ? "text-[#FFD268]"
                : "text-[#FF5B79]"
            }`}
          >
            {m.profitFactor >= 99 ? "∞" : `${m.profitFactor.toFixed(2)}x`}
          </div>
          <div className="text-[10px] text-[#676A7C] mono mt-0.5">
            {m.wins}W / {m.losses}L ({m.winRatePct.toFixed(0)}%)
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1A1E2E] rounded-xl p-3">
          <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
            Avg Win / Loss
          </div>
          <div className="text-sm font-bold mono mt-1 whitespace-nowrap">
            <span className="text-[#25E58D]">{formatCompactUSD(m.avgWinUsd)}</span>
            <span className="text-[#4F5368] mx-1">/</span>
            <span className="text-[#FF5B79]">{formatCompactUSD(m.avgLossUsd)}</span>
          </div>
          <div className="text-[10px] text-[#676A7C] mono mt-0.5">
            Payoff: {m.payoffRatio >= 99 ? "∞" : `${m.payoffRatio.toFixed(2)}R`}
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1A1E2E] rounded-xl p-3">
          <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
            Expectancy / Trade
          </div>
          <div
            className={`text-base font-bold mono mt-1 ${
              m.expectancyUsd >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
            }`}
          >
            {formatSignedUSD(m.expectancyUsd)}
          </div>
          <div className="text-[10px] text-[#676A7C] mono mt-0.5 truncate">
            Best: {m.bestTrade ? `${formatSignedUSD(m.bestTrade.pnl, 0)} ${m.bestTrade.symbol.split("-")[0]}` : "—"}
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1A1E2E] rounded-xl p-3">
          <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
            Max Drawdown
          </div>
          <div className="text-base font-bold mono mt-1 text-[#FF5B79]">
            {m.maxDrawdownUsd > 0 ? `-${formatUSD(m.maxDrawdownUsd)}` : "$0.00"}
          </div>
          <div className="text-[10px] text-[#676A7C] mono mt-0.5 truncate">
            Worst: {m.worstTrade ? `${formatSignedUSD(m.worstTrade.pnl, 0)} ${m.worstTrade.symbol.split("-")[0]}` : "—"}
          </div>
        </div>

        <div className="bg-[#080912] border border-[#1A1E2E] rounded-xl p-3 col-span-2 sm:col-span-1">
          <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
            Long vs. Short
          </div>
          <div className="text-[11px] mono mt-1 space-y-0.5">
            <div className="flex justify-between">
              <span className="text-[#8B8D9C]">Long ({m.longWinRatePct.toFixed(0)}%)</span>
              <span
                className={
                  m.longPnl >= 0 ? "text-[#25E58D] font-semibold" : "text-[#FF5B79] font-semibold"
                }
              >
                {formatSignedUSD(m.longPnl, 0)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8B8D9C]">Short ({m.shortWinRatePct.toFixed(0)}%)</span>
              <span
                className={
                  m.shortPnl >= 0 ? "text-[#25E58D] font-semibold" : "text-[#FF5B79] font-semibold"
                }
              >
                {formatSignedUSD(m.shortPnl, 0)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Charts Row: Cumulative Equity Curve + Per-Market Net PnL */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Cumulative Realized PnL Curve */}
        <div className="xl:col-span-7 bg-[#080912] border border-[#1C2032] rounded-xl p-4 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-white">
                {curveMode === "pnl"
                  ? "Cumulative Realized PnL (Net vs. Pre-Fee Gross)"
                  : "Realized Drawdown Curve"}
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                {curveMode === "pnl"
                  ? "Gap between dashed cyan (Gross) and solid line (Net) shows total fee & funding drag"
                  : "Peak-to-trough realized drawdown across closed trades"}
              </p>
            </div>
            <div className="inline-flex items-center bg-[#0C0E18] p-0.5 rounded-lg border border-[#222638]">
              <button
                type="button"
                onClick={() => setCurveMode("pnl")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  curveMode === "pnl"
                    ? "bg-[#191E32] text-white"
                    : "text-[#676A7C] hover:text-white"
                }`}
              >
                Equity Curve
              </button>
              <button
                type="button"
                onClick={() => setCurveMode("drawdown")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  curveMode === "drawdown"
                    ? "bg-[#191E32] text-white"
                    : "text-[#676A7C] hover:text-white"
                }`}
              >
                Drawdown
              </button>
            </div>
          </div>

          <div ref={equityChartRef} className="w-full h-[250px]" />
        </div>

        {/* Right: Per-Market Net PnL Breakdown */}
        <div className="xl:col-span-5 bg-[#080912] border border-[#1C2032] rounded-xl p-4 flex flex-col">
          <div className="mb-2">
            <h3 className="text-xs sm:text-sm font-bold text-white">
              Net PnL by Market
            </h3>
            <p className="text-[11px] text-[#8B8D9C]">
              Best winners vs. biggest leaking pairs
            </p>
          </div>
          <div ref={marketChartRef} className="w-full h-[250px]" />
        </div>
      </div>

      {/* Per-Market PnL Attribution Mini-Table */}
      {byMarket.length > 0 && (
        <div className="bg-[#080912] border border-[#1C2032] rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#181B2A] flex items-center justify-between">
            <span className="text-xs font-semibold text-white">
              Market-by-Market PnL &amp; Fee Attribution
            </span>
            <span className="text-[10px] text-[#676A7C] mono">
              Sorted by Net PnL
            </span>
          </div>
          <div className="overflow-x-auto max-h-[280px]">
            <table className="w-full text-left border-collapse text-xs min-w-[660px]">
              <thead className="sticky top-0 bg-[#080912] z-10">
                <tr className="border-b border-[#181B2A] text-[#8B8D9C]">
                  <th className="py-2.5 px-4 font-medium">Market</th>
                  <th className="py-2.5 px-4 font-medium">Trades</th>
                  <th className="py-2.5 px-4 font-medium">Win Rate</th>
                  <th className="py-2.5 px-4 font-medium">Gross Trade PnL</th>
                  <th className="py-2.5 px-4 font-medium">Fees</th>
                  <th className="py-2.5 px-4 font-medium">Funding</th>
                  <th className="py-2.5 px-4 font-medium text-right">Net PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151826]">
                {byMarket.map((row) => (
                  <tr key={row.marketId} className="hover:bg-[#111422] transition">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <TokenBadge symbol={row.underlying} size={18} />
                        <span className="font-semibold text-white">
                          {row.symbol}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                      {row.tradesCount}
                    </td>
                    <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                      {row.winRatePct.toFixed(0)}%{" "}
                      <span className="text-[10px] text-[#676A7C]">
                        ({row.winsCount}W/{row.lossesCount}L)
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-4 mono ${
                        row.grossTradePnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                      }`}
                    >
                      {formatSignedUSD(row.grossTradePnl)}
                    </td>
                    <td className="py-2.5 px-4 mono text-[#FFD268]">
                      {formatSignedUSD(row.fees)}
                    </td>
                    <td
                      className={`py-2.5 px-4 mono ${
                        row.funding >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                      }`}
                    >
                      {formatSignedUSD(row.funding)}
                    </td>
                    <td
                      className={`py-2.5 px-4 mono font-bold text-right ${
                        row.netPnl >= 0 ? "text-[#25E58D]" : "text-[#FF5B79]"
                      }`}
                    >
                      {formatSignedUSD(row.netPnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
