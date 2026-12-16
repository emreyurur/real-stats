"use client";

import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import * as echarts from "echarts";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import {
  OrderbookLevel,
  DepthBand,
  SLIPPAGE_PRESET_SIZES,
  simulateOrderExecution,
} from "@/lib/executionMath";

interface MarketExecutionSummary {
  id: string;
  symbol: string;
  underlying: string;
  maxLeverage: number;
  takerFeeBps: number;
  makerFeeBps: number;
  makerShieldMs: number;
  tickSize: number;
  effectiveMode: string;
  turnover24h: number;
  openInterestValue: number;
  priceChange24h: number;
  fundingRatePct: number;
  markPrice: number;
  indexPrice: number;
  lastTradedPrice: number;
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  spreadUsd: number;
  spreadBps: number;
  midVsIndexBps: number;
  midVsMarkBps: number;
  markVsIndexBps: number;
  tickerUpdatedAtMs: number;
  depthUpdatedAtMs: number;
  bookAgeMs: number;
  bidLevelsCount: number;
  askLevelsCount: number;
  totalBidUsd: number;
  totalAskUsd: number;
  depth25BpsBidUsd: number;
  depth25BpsAskUsd: number;
  depth25BpsTotalUsd: number;
  imbalance25BpsPct: number;
  imbalanceFullPct: number;
  safeMaxBuy10BpsUsd: number;
  safeMaxSell10BpsUsd: number;
  healthScore: number;
  status: "HEALTHY" | "THIN_BOOK" | "SPREAD_SPIKE" | "ORACLE_LAG";
  slippageGrid: Record<
    number,
    {
      buyBps: number;
      sellBps: number;
      buyFillPct: number;
      sellFillPct: number;
      buyExhausted: boolean;
      sellExhausted: boolean;
    }
  >;
}

interface BasisHistoryPoint {
  timeMs: number;
  tradePrice: number;
  basisVsIndexBps: number;
  basisVsMarkBps: number;
  volumeUsd: number;
}

interface ExecutionMonitorResponse {
  timestampMs: number;
  marketsCount: number;
  markets: MarketExecutionSummary[];
  selectedMarket: MarketExecutionSummary | null;
  orderbook: {
    bids: OrderbookLevel[];
    asks: OrderbookLevel[];
    depthBands: DepthBand[];
  };
  basisHistory: BasisHistoryPoint[];
}

interface LiveBasisSample {
  timeMs: number;
  label: string;
  midVsIndexBps: number;
  midVsMarkBps: number;
  spreadBps: number;
  depth25BpsTotalUsd: number;
}

interface ShockAlertEvent {
  id: string;
  timeMs: number;
  symbol: string;
  underlying: string;
  type: "SPREAD_SPIKE" | "THIN_BOOK" | "ORACLE_LAG";
  severity: "warning" | "critical";
  title: string;
  detail: string;
}

interface MarketBaseline {
  avgDepth25Bps: number;
  avgSpreadBps: number;
  samples: number;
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
  const abs = Math.abs(val || 0);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatPrice(val: number): string {
  if (!val || !Number.isFinite(val)) return "$0.00";
  if (val >= 1000) {
    return `$${val.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (val >= 10) return `$${val.toFixed(3)}`;
  if (val >= 1) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(5)}`;
}

function formatBps(val: number, signed = false): string {
  if (!Number.isFinite(val)) return "0.00 bps";
  const prefix = signed && val > 0 ? "+" : "";
  return `${prefix}${val.toFixed(2)} bps`;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function playAlertTone(severity: "warning" | "critical") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      severity === "critical" ? [880, 1174.66, 880] : [659.25, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = severity === "critical" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.12);
      gain.gain.setValueAtTime(0.001, now + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.11);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.12);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

function TokenBadge({ symbol, size = 18 }: { symbol: string; size?: number }) {
  const meta = getTokenMeta(symbol);
  return (
    <img
      src={meta.logo}
      alt={meta.symbol}
      width={size}
      height={size}
      className="rounded-full object-cover shrink-0 bg-[#191C2B] ring-1 ring-white/10"
    />
  );
}

function slipBadgeClass(bps: number, exhausted?: boolean): string {
  if (exhausted) return "text-[#FF2B54] bg-[#FF2B54]/12 border-[#FF2B54]/30";
  if (bps <= 5) return "text-[#25E58D] bg-[#25E58D]/10 border-[#25E58D]/25";
  if (bps <= 20) return "text-[#F6B51E] bg-[#F6B51E]/10 border-[#F6B51E]/25";
  return "text-[#FF2B54] bg-[#FF2B54]/10 border-[#FF2B54]/25";
}

function statusPill(status: MarketExecutionSummary["status"]) {
  switch (status) {
    case "SPREAD_SPIKE":
      return {
        label: "SPREAD SPIKE",
        cls: "bg-[#FF2B54]/15 text-[#FF2B54] border-[#FF2B54]/30",
        dot: "bg-[#FF2B54]",
      };
    case "ORACLE_LAG":
      return {
        label: "ORACLE LAG",
        cls: "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/30",
        dot: "bg-[#F6B51E]",
      };
    case "THIN_BOOK":
      return {
        label: "THIN BOOK",
        cls: "bg-[#FF7849]/15 text-[#FF9770] border-[#FF7849]/30",
        dot: "bg-[#FF7849]",
      };
    default:
      return {
        label: "HEALTHY",
        cls: "bg-[#25E58D]/12 text-[#25E58D] border-[#25E58D]/25",
        dot: "bg-[#25E58D]",
      };
  }
}

export default function SafeExecutionMonitorView({
  network = "mainnet",
}: {
  network?: RealNetwork;
}) {
  const [selectedSymbol, setSelectedSymbol] = useState("BTC-USDT");
  const [data, setData] = useState<ExecutionMonitorResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [switchingMarket, setSwitchingMarket] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number>(0);

  // Slippage Simulator Controls
  const [simSide, setSimSide] = useState<"buy" | "sell">("buy");
  const [simOrderType, setSimOrderType] = useState<"market" | "limit">("market");
  const [simSizeUsd, setSimSizeUsd] = useState<number>(100_000);
  const [simLimitOffsetBps, setSimLimitOffsetBps] = useState<number>(-2);

  // Basis chart mode: default to "compare" (all 12 markets exact live basis) + "stream" (true 2.5s live samples)
  const [basisChartMode, setBasisChartMode] = useState<"stream" | "compare">(
    "compare"
  );
  // Depth chart range in bps around Mid
  const [depthRangeBps, setDepthRangeBps] = useState<number>(100);

  // Alert Engine State
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [browserNotifEnabled, setBrowserNotifEnabled] = useState(false);
  const [showAlertConfig, setShowAlertConfig] = useState(false);
  const [spreadAlertBps, setSpreadAlertBps] = useState<number>(6);
  const [depthDropAlertPct, setDepthDropAlertPct] = useState<number>(25);
  const [oracleLagAlertBps, setOracleLagAlertBps] = useState<number>(15);
  const [alerts, setAlerts] = useState<ShockAlertEvent[]>([]);

  // Matrix Table Filters
  const [matrixSearch, setMatrixSearch] = useState("");
  const [matrixSort, setMatrixSort] = useState<
    "depth" | "spread" | "basis" | "slip100k" | "turnover"
  >("depth");

  // Live Basis Stream per symbol
  const [liveSeriesBySymbol, setLiveSeriesBySymbol] = useState<
    Record<string, LiveBasisSample[]>
  >({});

  // Baselines & Cooldown refs for real-time liquidity shock detection
  const baselinesRef = useRef<Record<string, MarketBaseline>>({});
  const alertCooldownRef = useRef<Record<string, number>>({});
  const soundEnabledRef = useRef(soundEnabled);
  const browserNotifRef = useRef(browserNotifEnabled);
  const thresholdsRef = useRef({
    spreadAlertBps,
    depthDropAlertPct,
    oracleLagAlertBps,
  });

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  useEffect(() => {
    browserNotifRef.current = browserNotifEnabled;
  }, [browserNotifEnabled]);
  useEffect(() => {
    thresholdsRef.current = {
      spreadAlertBps,
      depthDropAlertPct,
      oracleLagAlertBps,
    };
  }, [spreadAlertBps, depthDropAlertPct, oracleLagAlertBps]);

  // ECharts Refs (permanently mounted containers!)
  const depthChartRef = useRef<HTMLDivElement | null>(null);
  const depthChartInstance = useRef<echarts.ECharts | null>(null);
  const basisChartRef = useRef<HTMLDivElement | null>(null);
  const basisChartInstance = useRef<echarts.ECharts | null>(null);

  const emitShockAlert = useCallback((event: Omit<ShockAlertEvent, "id">) => {
    const cooldownKey = `${event.symbol}:${event.type}`;
    const now = Date.now();
    const lastFired = alertCooldownRef.current[cooldownKey] || 0;
    if (now - lastFired < 30_000) return;
    alertCooldownRef.current[cooldownKey] = now;

    const fullEvent: ShockAlertEvent = {
      ...event,
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    };

    setAlerts((prev) => [fullEvent, ...prev].slice(0, 30));

    if (soundEnabledRef.current) {
      playAlertTone(event.severity);
    }

    if (
      browserNotifRef.current &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(`REAL Safe Execution • ${event.symbol}`, {
          body: `${event.title}: ${event.detail}`,
        });
      } catch {
        // Ignore browser notification failures
      }
    }
  }, []);

  const evaluateLiquidityShocks = useCallback(
    (markets: MarketExecutionSummary[]) => {
      const { spreadAlertBps: spThresh, depthDropAlertPct: dpThresh, oracleLagAlertBps: orThresh } =
        thresholdsRef.current;
      const now = Date.now();

      for (const m of markets) {
        const prev = baselinesRef.current[m.symbol];

        if (!prev) {
          baselinesRef.current[m.symbol] = {
            avgDepth25Bps: m.depth25BpsTotalUsd,
            avgSpreadBps: m.spreadBps,
            samples: 1,
          };
          // Trigger immediate alert on initial load only for severe live anomalies (e.g. extreme oracle lag or wide spread)
          if (Math.abs(m.midVsIndexBps) >= Math.max(orThresh * 1.5, 25)) {
            emitShockAlert({
              timeMs: now,
              symbol: m.symbol,
              underlying: m.underlying,
              type: "ORACLE_LAG",
              severity: "warning",
              title: "Oracle-Lag / Basis Divergence",
              detail: `Mid vs Index at ${formatBps(m.midVsIndexBps, true)} (threshold ±${orThresh} bps)`,
            });
          }
          continue;
        }

        // 1. Sudden Liquidity Pull / Thin Book detection
        if (prev.avgDepth25Bps > 5_000) {
          const dropPct =
            ((prev.avgDepth25Bps - m.depth25BpsTotalUsd) / prev.avgDepth25Bps) *
            100;
          if (dropPct >= dpThresh) {
            emitShockAlert({
              timeMs: now,
              symbol: m.symbol,
              underlying: m.underlying,
              type: "THIN_BOOK",
              severity: dropPct >= dpThresh * 1.5 ? "critical" : "warning",
              title: "Liquidity Pull Detected",
              detail: `±25bps depth dropped ${dropPct.toFixed(1)}% (${formatCompactUSD(prev.avgDepth25Bps)} → ${formatCompactUSD(m.depth25BpsTotalUsd)})`,
            });
          }
        }

        // 2. Spread Spike detection (absolute threshold OR >2.2x baseline when >= 2bps)
        const isSpreadSpike =
          m.spreadBps >= spThresh ||
          (prev.avgSpreadBps > 0.2 &&
            m.spreadBps >= 2.0 &&
            m.spreadBps >= prev.avgSpreadBps * 2.2);
        if (isSpreadSpike) {
          emitShockAlert({
            timeMs: now,
            symbol: m.symbol,
            underlying: m.underlying,
            type: "SPREAD_SPIKE",
            severity: m.spreadBps >= spThresh * 1.5 ? "critical" : "warning",
            title: "Spread Spike Alert",
            detail: `Spread widened to ${m.spreadBps.toFixed(2)} bps (avg ${prev.avgSpreadBps.toFixed(2)} bps)`,
          });
        }

        // 3. Oracle Lag / Basis Spike detection
        if (Math.abs(m.midVsIndexBps) >= orThresh) {
          emitShockAlert({
            timeMs: now,
            symbol: m.symbol,
            underlying: m.underlying,
            type: "ORACLE_LAG",
            severity:
              Math.abs(m.midVsIndexBps) >= orThresh * 2
                ? "critical"
                : "warning",
            title: "Oracle Basis Divergence",
            detail: `Perp Mid vs Index diverged to ${formatBps(m.midVsIndexBps, true)}`,
          });
        }

        // Smooth EMA update of rolling baseline
        const alpha = 0.18;
        baselinesRef.current[m.symbol] = {
          avgDepth25Bps:
            prev.avgDepth25Bps * (1 - alpha) + m.depth25BpsTotalUsd * alpha,
          avgSpreadBps:
            prev.avgSpreadBps * (1 - alpha) + m.spreadBps * alpha,
          samples: prev.samples + 1,
        };
      }
    },
    [emitShockAlert]
  );

  const fetchExecutionData = useCallback(
    async (symbol: string, net: RealNetwork, isSwitch = false) => {
      if (isSwitch) setSwitchingMarket(true);
      try {
        const res = await fetch(
          `/api/execution/monitor?symbol=${encodeURIComponent(
            symbol
          )}&net=${net}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json: ExecutionMonitorResponse = await res.json();
        setData(json);
        setLastUpdatedMs(Date.now());
        if (
          json.selectedMarket?.symbol &&
          json.selectedMarket.symbol !== symbol
        ) {
          setSelectedSymbol(json.selectedMarket.symbol);
        }

        if (json.markets?.length) {
          evaluateLiquidityShocks(json.markets);
        }

        if (json.selectedMarket) {
          const sel = json.selectedMarket;
          const sample: LiveBasisSample = {
            timeMs: Date.now(),
            label: formatClock(Date.now()),
            midVsIndexBps: sel.midVsIndexBps,
            midVsMarkBps: sel.midVsMarkBps,
            spreadBps: sel.spreadBps,
            depth25BpsTotalUsd: sel.depth25BpsTotalUsd,
          };

          setLiveSeriesBySymbol((prev) => {
            const existing = prev[sel.symbol] || [];
            return {
              ...prev,
              [sel.symbol]: [...existing, sample].slice(-60),
            };
          });
        }
      } catch {
        // Silent retry on next poll
      } finally {
        setLoading(false);
        setSwitchingMarket(false);
      }
    },
    [evaluateLiquidityShocks]
  );

  // Reset per-network baselines/streams cleanly when network changes
  useEffect(() => {
    baselinesRef.current = {};
    alertCooldownRef.current = {};
    setLiveSeriesBySymbol({});
    setAlerts([]);
    setSwitchingMarket(true);
    fetchExecutionData(selectedSymbol, network, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [network]);

  // Initial fetch & market change fetch
  useEffect(() => {
    fetchExecutionData(selectedSymbol, network, data !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol]);

  // Visibility-aware 5s Live Polling Loop (pauses when tab is hidden)
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchExecutionData(selectedSymbol, network, false);
    }, 5000);
    const onVisible = () => {
      if (!document.hidden) {
        fetchExecutionData(selectedSymbol, network, false);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [autoRefresh, selectedSymbol, network, fetchExecutionData]);

  const handleToggleBrowserNotif = async () => {
    if (browserNotifEnabled) {
      setBrowserNotifEnabled(false);
      return;
    }
    if (typeof window === "undefined" || !("Notification" in window)) {
      return;
    }
    if (Notification.permission === "granted") {
      setBrowserNotifEnabled(true);
    } else if (Notification.permission !== "denied") {
      const perm = await Notification.requestPermission();
      if (perm === "granted") {
        setBrowserNotifEnabled(true);
      }
    }
  };

  const handleTestAlert = () => {
    playAlertTone("warning");
    const sel = data?.selectedMarket;
    const now = Date.now();
    const testEvent: ShockAlertEvent = {
      id: `test-${now}`,
      timeMs: now,
      symbol: sel?.symbol || selectedSymbol,
      underlying: sel?.underlying || selectedSymbol.split("-")[0],
      type: "SPREAD_SPIKE",
      severity: "warning",
      title: "Test Liquidity Alert",
      detail: `Audio & notification alert system verified on ${sel?.symbol || selectedSymbol}`,
    };
    setAlerts((prev) => [testEvent, ...prev].slice(0, 30));
    if (
      browserNotifEnabled &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification(`REAL Safe Execution • Test`, {
          body: testEvent.detail,
        });
      } catch {
        // ignore
      }
    }
  };

  const selectedMarket = data?.selectedMarket || null;
  const bids = data?.orderbook?.bids || [];
  const asks = data?.orderbook?.asks || [];
  const depthBands = data?.orderbook?.depthBands || [];
  const allMarkets = data?.markets || [];

  // Instant 0ms Live Order Execution Simulation
  const simResult = useMemo(() => {
    if (!selectedMarket) return null;
    return simulateOrderExecution({
      bids,
      asks,
      side: simSide,
      targetUsd: simSizeUsd,
      midPrice: selectedMarket.midPrice,
      takerFeeBps: selectedMarket.takerFeeBps,
      makerFeeBps: selectedMarket.makerFeeBps,
      orderType: simOrderType,
      limitOffsetBps: simLimitOffsetBps,
    });
  }, [
    selectedMarket,
    bids,
    asks,
    simSide,
    simSizeUsd,
    simOrderType,
    simLimitOffsetBps,
  ]);

  // Opposite-side simulation for quick comparison
  const oppSimResult = useMemo(() => {
    if (!selectedMarket) return null;
    return simulateOrderExecution({
      bids,
      asks,
      side: simSide === "buy" ? "sell" : "buy",
      targetUsd: simSizeUsd,
      midPrice: selectedMarket.midPrice,
      takerFeeBps: selectedMarket.takerFeeBps,
      makerFeeBps: selectedMarket.makerFeeBps,
      orderType: simOrderType,
      limitOffsetBps: simLimitOffsetBps,
    });
  }, [
    selectedMarket,
    bids,
    asks,
    simSide,
    simSizeUsd,
    simOrderType,
    simLimitOffsetBps,
  ]);

  // Smart Execution Advice
  const executionGuidance = useMemo(() => {
    if (!simResult || !selectedMarket) return null;
    if (simResult.orderType === "limit" && simResult.restingMakerUsd > 0) {
      const makerPct = (simResult.restingMakerUsd / simResult.targetUsd) * 100;
      return {
        tone: "info" as const,
        label: `Maker Savings Active (${makerPct.toFixed(0)}% Resting)`,
        desc: `Saves ${(selectedMarket.takerFeeBps - simResult.feeBps).toFixed(2)} bps in taker fees with ${formatCompactUSD(simResult.queueAheadUsd)} resting ahead in queue.`,
      };
    }
    if (simResult.exhausted) {
      return {
        tone: "danger" as const,
        label: `Book Exhausted (${simResult.fillPct.toFixed(1)}% Fillable)`,
        desc: `Visible ${simSide === "buy" ? "ask" : "bid"} liquidity is ${formatCompactUSD(simResult.filledUsd)}. Do NOT market execute — use Post-Only Limit or TWAP.`,
      };
    }
    if (simResult.slippageBps > 20) {
      const safeClip = Math.max(
        10_000,
        Math.round(
          (simSide === "buy"
            ? selectedMarket.safeMaxBuy10BpsUsd
            : selectedMarket.safeMaxSell10BpsUsd) / 5_000
        ) * 5_000
      );
      const clips = Math.max(2, Math.ceil(simSizeUsd / Math.max(10_000, safeClip)));
      return {
        tone: "danger" as const,
        label: `High Slippage (${simResult.slippageBps.toFixed(1)} bps)`,
        desc: `Split into ~${clips}× ${formatCompactUSD(simSizeUsd / clips)} TWAP clips or switch to Passive Limit to save ${formatUSD(simResult.slippageUsd)}.`,
      };
    }
    if (simResult.slippageBps > 6) {
      return {
        tone: "warning" as const,
        label: `Moderate Impact (${simResult.slippageBps.toFixed(2)} bps)`,
        desc: `Consumes ${simResult.levelsConsumed} book levels. Consider splitting into 2–3 clips or crossing via Limit at ±${Math.ceil(simResult.slippageBps + 1)} bps.`,
      };
    }
    return {
      tone: "safe" as const,
      label: `Safe for Single Clip (${simResult.slippageBps.toFixed(2)} bps)`,
      desc: `Tight execution across ${simResult.levelsConsumed} book level${simResult.levelsConsumed === 1 ? "" : "s"}. All-in cost including taker fee is ${simResult.allInCostBps.toFixed(2)} bps.`,
    };
  }, [simResult, selectedMarket, simSide, simSizeUsd]);

  // Sorted & filtered all-markets matrix
  const filteredMatrix = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    const list = allMarkets.filter(
      (m) =>
        !q ||
        m.symbol.toLowerCase().includes(q) ||
        m.underlying.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => {
      switch (matrixSort) {
        case "spread":
          return b.spreadBps - a.spreadBps;
        case "basis":
          return Math.abs(b.midVsIndexBps) - Math.abs(a.midVsIndexBps);
        case "slip100k": {
          const sa = Math.max(
            a.slippageGrid[100_000]?.buyExhausted ? 9999 : a.slippageGrid[100_000]?.buyBps || 0,
            a.slippageGrid[100_000]?.sellExhausted ? 9999 : a.slippageGrid[100_000]?.sellBps || 0
          );
          const sb = Math.max(
            b.slippageGrid[100_000]?.buyExhausted ? 9999 : b.slippageGrid[100_000]?.buyBps || 0,
            b.slippageGrid[100_000]?.sellExhausted ? 9999 : b.slippageGrid[100_000]?.sellBps || 0
          );
          return sb - sa;
        }
        case "turnover":
          return b.turnover24h - a.turnover24h;
        default:
          return b.depth25BpsTotalUsd - a.depth25BpsTotalUsd;
      }
    });
  }, [allMarkets, matrixSearch, matrixSort]);

  // ==================== ECHARTS 1: ORDERBOOK DEPTH CURVE ====================
  useEffect(() => {
    const container = depthChartRef.current;
    if (!container || !selectedMarket) return;

    if (!depthChartInstance.current) {
      depthChartInstance.current = echarts.init(container);
    }
    const chart = depthChartInstance.current;

    const mid = selectedMarket.midPrice;
    const minPrice = mid * (1 - depthRangeBps / 10_000);
    const maxPrice = mid * (1 + depthRangeBps / 10_000);

    // Filter bids and asks within range and build stepped cumulative series
    const visibleBids = bids
      .filter((b) => b.price >= minPrice)
      .slice()
      .reverse(); // ascending price left -> mid
    const visibleAsks = asks.filter((a) => a.price <= maxPrice); // ascending price mid -> right

    const bidPoints: Array<[number, number]> = visibleBids.map((b) => [
      b.price,
      b.cumulativeNotional,
    ]);
    const askPoints: Array<[number, number]> = visibleAsks.map((a) => [
      a.price,
      a.cumulativeNotional,
    ]);

    const markLines: Array<Record<string, unknown>> = [
      {
        xAxis: mid,
        lineStyle: { color: "#F4F4F7", type: "dashed", width: 1.5 },
        label: {
          show: true,
          position: "insideEndTop",
          formatter: `Mid ${formatPrice(mid)}`,
          backgroundColor: "#191C2B",
          borderColor: "#31354D",
          borderWidth: 1,
          borderRadius: 4,
          padding: [3, 6],
          color: "#F4F4F7",
          fontSize: 10,
          fontFamily: "monospace",
        },
      },
    ];

    if (
      selectedMarket.indexPrice > 0 &&
      selectedMarket.indexPrice >= minPrice &&
      selectedMarket.indexPrice <= maxPrice
    ) {
      markLines.push({
        xAxis: selectedMarket.indexPrice,
        lineStyle: { color: "#F6B51E", type: "dotted", width: 1.5 },
        label: {
          show: true,
          position: "insideMiddleTop",
          formatter: `Index`,
          backgroundColor: "rgba(246,181,30,0.16)",
          borderColor: "rgba(246,181,30,0.45)",
          borderWidth: 1,
          borderRadius: 4,
          padding: [2, 5],
          color: "#FFD268",
          fontSize: 10,
          fontFamily: "monospace",
        },
      });
    }

    if (
      simResult &&
      simResult.worstPrice > 0 &&
      simResult.worstPrice >= minPrice &&
      simResult.worstPrice <= maxPrice
    ) {
      markLines.push({
        xAxis: simResult.worstPrice,
        lineStyle: { color: "#356BF8", type: "solid", width: 2 },
        label: {
          show: true,
          position: "insideStartBottom",
          formatter: `Sim Fill ${formatCompactUSD(simSizeUsd)}`,
          backgroundColor: "rgba(53,107,248,0.22)",
          borderColor: "#356BF8",
          borderWidth: 1,
          borderRadius: 4,
          padding: [3, 6],
          color: "#9CC5FF",
          fontSize: 10,
          fontFamily: "monospace",
        },
      });
    }

    const option: echarts.EChartsOption = {
      animation: false,
      backgroundColor: "transparent",
      grid: {
        left: 64,
        right: 22,
        top: 28,
        bottom: 36,
      },
      tooltip: {
        trigger: "axis",
        backgroundColor: "#0C0D16",
        borderColor: "#2C3046",
        borderWidth: 1,
        textStyle: {
          color: "#F4F4F7",
          fontSize: 11,
          fontFamily: "monospace",
        },
        axisPointer: {
          type: "cross",
          lineStyle: { color: "#4A4E69", type: "dashed" },
          crossStyle: { color: "#4A4E69" },
        },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [params];
          const first = items[0] as {
            seriesName?: string;
            value?: [number, number];
            color?: string;
          };
          if (!first?.value) return "";
          const [px, cumUsd] = first.value;
          const distBps = mid > 0 ? ((px - mid) / mid) * 10_000 : 0;
          const isBid = first.seriesName === "Bid Depth";
          return `
            <div style="min-width:170px">
              <div style="color:${isBid ? "#25E58D" : "#FF2B54"};font-weight:700;margin-bottom:4px">
                ${first.seriesName}
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#8B8D9C">Price</span>
                <span>${formatPrice(px)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#8B8D9C">From Mid</span>
                <span>${distBps >= 0 ? "+" : ""}${distBps.toFixed(2)} bps</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;margin-top:2px">
                <span style="color:#8B8D9C">Cum. Depth</span>
                <span style="font-weight:700">${formatUSD(cumUsd, 0)}</span>
              </div>
            </div>
          `;
        },
      },
      xAxis: {
        type: "value",
        min: minPrice,
        max: maxPrice,
        axisLine: { lineStyle: { color: "#222536" } },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: "#151826" } },
        axisLabel: {
          color: "#8B8D9C",
          fontSize: 10,
          fontFamily: "monospace",
          formatter: (val: number) => {
            if (val >= 1000) return `$${val.toFixed(0)}`;
            if (val >= 10) return `$${val.toFixed(2)}`;
            return `$${val.toFixed(4)}`;
          },
        },
      },
      yAxis: {
        type: "value",
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: "#151826" } },
        axisLabel: {
          color: "#8B8D9C",
          fontSize: 10,
          fontFamily: "monospace",
          formatter: (val: number) => formatCompactUSD(val),
        },
      },
      series: [
        {
          name: "Bid Depth",
          type: "line",
          step: "start",
          showSymbol: false,
          lineStyle: { color: "#25E58D", width: 2 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(37,229,141,0.32)" },
              { offset: 1, color: "rgba(37,229,141,0.03)" },
            ]),
          },
          data: bidPoints,
          markLine: {
            silent: true,
            symbol: ["none", "none"],
            data: markLines as never,
          },
        },
        {
          name: "Ask Depth",
          type: "line",
          step: "end",
          showSymbol: false,
          lineStyle: { color: "#FF2B54", width: 2 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(255,43,84,0.32)" },
              { offset: 1, color: "rgba(255,43,84,0.03)" },
            ]),
          },
          data: askPoints,
        },
      ],
    };

    chart.setOption(option, true);
  }, [selectedMarket, bids, asks, depthRangeBps, simResult, simSizeUsd]);

  // ==================== ECHARTS 2: BASIS & ORACLE-LAG CHART ====================
  useEffect(() => {
    const container = basisChartRef.current;
    if (!container || !selectedMarket) return;

    if (!basisChartInstance.current) {
      basisChartInstance.current = echarts.init(container);
    }
    const chart = basisChartInstance.current;

    if (basisChartMode === "stream") {
      const series = liveSeriesBySymbol[selectedMarket.symbol] || [];
      const labels = series.map((s) => s.label);
      const midIdx = series.map((s) => Number(s.midVsIndexBps.toFixed(2)));
      const midMark = series.map((s) => Number(s.midVsMarkBps.toFixed(2)));
      const spreads = series.map((s) => Number(s.spreadBps.toFixed(2)));

      const option: echarts.EChartsOption = {
        animation: false,
        backgroundColor: "transparent",
        grid: {
          left: 56,
          right: 52,
          top: 26,
          bottom: 34,
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#0C0D16",
          borderColor: "#2C3046",
          borderWidth: 1,
          textStyle: {
            color: "#F4F4F7",
            fontSize: 11,
            fontFamily: "monospace",
          },
        },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: "#222536" } },
          axisTick: { show: false },
          axisLabel: {
            color: "#8B8D9C",
            fontSize: 10,
            fontFamily: "monospace",
          },
        },
        yAxis: [
          {
            type: "value",
            name: "Basis (bps)",
            nameTextStyle: {
              color: "#8B8D9C",
              fontSize: 10,
              padding: [0, 0, 0, 12],
            },
            splitLine: { lineStyle: { color: "#151826" } },
            axisLabel: {
              color: "#8B8D9C",
              fontSize: 10,
              fontFamily: "monospace",
              formatter: (v: number) => `${v > 0 ? "+" : ""}${v}`,
            },
          },
          {
            type: "value",
            name: "Spread",
            nameTextStyle: {
              color: "#68CDFF",
              fontSize: 10,
              padding: [0, 12, 0, 0],
            },
            min: 0,
            splitLine: { show: false },
            axisLabel: {
              color: "#68CDFF",
              fontSize: 10,
              fontFamily: "monospace",
              formatter: (v: number) => `${v.toFixed(1)}`,
            },
          },
        ],
        series: [
          {
            name: "Mid vs Index (bps)",
            type: "line",
            smooth: 0.25,
            showSymbol: false,
            lineStyle: { color: "#F6B51E", width: 2 },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: "rgba(246,181,30,0.22)" },
                { offset: 1, color: "rgba(246,181,30,0.01)" },
              ]),
            },
            data: midIdx,
            markLine: {
              silent: true,
              symbol: ["none", "none"],
              lineStyle: { color: "#31354D", type: "dashed" },
              label: { show: false },
              data: [{ yAxis: 0 }],
            },
          },
          {
            name: "Mid vs Mark (bps)",
            type: "line",
            smooth: 0.25,
            showSymbol: false,
            lineStyle: { color: "#A78BFA", width: 1.5, type: "dashed" },
            data: midMark,
          },
          {
            name: "Spread (bps)",
            type: "bar",
            yAxisIndex: 1,
            barMaxWidth: 8,
            itemStyle: {
              color: "rgba(53,107,248,0.45)",
              borderRadius: [2, 2, 0, 0],
            },
            data: spreads,
          },
        ],
      };
      chart.setOption(option, true);
    } else {
      // Compare ALL markets Mid vs Index basis & Spread
      const sorted = [...allMarkets].sort(
        (a, b) => Math.abs(b.midVsIndexBps) - Math.abs(a.midVsIndexBps)
      );
      const cats = sorted.map((m) => m.underlying);
      const basisVals = sorted.map((m) => ({
        value: Number(m.midVsIndexBps.toFixed(2)),
        itemStyle: {
          color:
            Math.abs(m.midVsIndexBps) >= oracleLagAlertBps
              ? "#FF2B54"
              : m.midVsIndexBps >= 0
                ? "#25E58D"
                : "#F6B51E",
          borderRadius: [3, 3, 3, 3],
        },
      }));
      const spreadVals = sorted.map((m) => Number(m.spreadBps.toFixed(2)));

      const option: echarts.EChartsOption = {
        animation: false,
        backgroundColor: "transparent",
        grid: {
          left: 52,
          right: 46,
          top: 26,
          bottom: 34,
        },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#0C0D16",
          borderColor: "#2C3046",
          borderWidth: 1,
          textStyle: {
            color: "#F4F4F7",
            fontSize: 11,
            fontFamily: "monospace",
          },
        },
        xAxis: {
          type: "category",
          data: cats,
          axisLine: { lineStyle: { color: "#222536" } },
          axisTick: { show: false },
          axisLabel: {
            color: "#DFE0E7",
            fontSize: 10,
            fontFamily: "monospace",
          },
        },
        yAxis: [
          {
            type: "value",
            name: "Mid-Idx bps",
            nameTextStyle: { color: "#8B8D9C", fontSize: 10 },
            splitLine: { lineStyle: { color: "#151826" } },
            axisLabel: {
              color: "#8B8D9C",
              fontSize: 10,
              fontFamily: "monospace",
            },
          },
          {
            type: "value",
            name: "Spread",
            nameTextStyle: { color: "#68CDFF", fontSize: 10 },
            min: 0,
            splitLine: { show: false },
            axisLabel: {
              color: "#68CDFF",
              fontSize: 10,
              fontFamily: "monospace",
            },
          },
        ],
        series: [
          {
            name: "Mid vs Index (bps)",
            type: "bar",
            barMaxWidth: 22,
            data: basisVals,
          },
          {
            name: "Spread (bps)",
            type: "line",
            yAxisIndex: 1,
            symbol: "circle",
            symbolSize: 6,
            lineStyle: { color: "#68CDFF", width: 2 },
            itemStyle: { color: "#68CDFF" },
            data: spreadVals,
          },
        ],
      };
      chart.setOption(option, true);
    }
  }, [
    selectedMarket,
    basisChartMode,
    liveSeriesBySymbol,
    allMarkets,
    oracleLagAlertBps,
  ]);

  // Window Resize & Unmount Cleanup for ECharts
  useEffect(() => {
    const onResize = () => {
      depthChartInstance.current?.resize();
      basisChartInstance.current?.resize();
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      depthChartInstance.current?.dispose();
      depthChartInstance.current = null;
      basisChartInstance.current?.dispose();
      basisChartInstance.current = null;
    };
  }, []);

  // Logarithmic slider helpers ($10K to $1M)
  const sliderMinLog = Math.log10(10_000);
  const sliderMaxLog = Math.log10(1_000_000);
  const sliderVal = Math.max(
    sliderMinLog,
    Math.min(sliderMaxLog, Math.log10(Math.max(10_000, simSizeUsd)))
  );

  const selStatus = selectedMarket ? statusPill(selectedMarket.status) : null;

  return (
    <div className="space-y-5">
      {/* ==================== TOP HEADER & ALERT CONTROL STRIP ==================== */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#25E58D] shadow-[0_0_8px_#25E58D]" />
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
                Safe Execution Monitor
              </h2>
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#191C2B] border border-[#2A2E42] text-[#8B8D9C] mono">
              {allMarkets.length || "—"} Live L2 Orderbooks
            </span>
            {lastUpdatedMs > 0 && (
              <span className="text-[11px] text-[#676A7C] mono">
                Sync {formatClock(lastUpdatedMs)}
              </span>
            )}
          </div>

          {/* Live Polling & Alert Engine Controls */}
          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                autoRefresh
                  ? "bg-[#25E58D]/12 text-[#25E58D] border-[#25E58D]/30"
                  : "bg-[#12141F] text-[#8B8D9C] border-[#262836]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  autoRefresh ? "bg-[#25E58D] animate-pulse" : "bg-[#676A7C]"
                }`}
              />
              {autoRefresh ? "Live 2.5s" : "Paused"}
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                soundEnabled
                  ? "bg-[#356BF8]/15 text-[#85B4FF] border-[#356BF8]/35"
                  : "bg-[#12141F] text-[#8B8D9C] border-[#262836]"
              }`}
              title="Toggle audio chime on liquidity pull or spread spike"
            >
              {soundEnabled ? "Sound Alerts: ON" : "Sound Alerts: OFF"}
            </button>

            <button
              type="button"
              onClick={handleToggleBrowserNotif}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                browserNotifEnabled
                  ? "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/35"
                  : "bg-[#12141F] text-[#8B8D9C] border-[#262836]"
              }`}
              title="Toggle desktop notifications for thin book / spread spikes"
            >
              {browserNotifEnabled ? "Desktop Push: ON" : "Desktop Push"}
            </button>

            <button
              type="button"
              onClick={() => setShowAlertConfig((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                showAlertConfig
                  ? "bg-white text-[#05060C] border-white"
                  : "bg-[#12141F] text-[#DFE0E7] border-[#262836] hover:border-[#3A3E57]"
              }`}
            >
              Alert Rules {alerts.length > 0 ? `(${alerts.length})` : ""}
            </button>

            <button
              type="button"
              onClick={handleTestAlert}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[#191C2B] hover:bg-[#22263A] text-[#DFE0E7] border border-[#2C3046] transition cursor-pointer"
            >
              Test Alert
            </button>
          </div>
        </div>

        {/* Configurable Alert Rules & Live Shock Feed */}
        {showAlertConfig && (
          <div className="pt-3 border-t border-[#1D2030] grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[#080911] border border-[#1E2132] rounded-lg p-3 space-y-2.5">
              <div className="text-[11px] font-semibold text-[#DFE0E7] uppercase tracking-wider">
                Shock Detection Thresholds
              </div>
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] text-[#8B8D9C] block">
                    Spread Spike (bps)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={0.5}
                    value={spreadAlertBps}
                    onChange={(e) =>
                      setSpreadAlertBps(Math.max(0.5, Number(e.target.value) || 6))
                    }
                    className="w-full bg-[#12141F] border border-[#262836] rounded px-2 py-1 text-xs mono text-white focus:outline-none focus:border-[#356BF8]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-[#8B8D9C] block">
                    Depth Drop (%)
                  </span>
                  <input
                    type="number"
                    min={5}
                    max={90}
                    step={5}
                    value={depthDropAlertPct}
                    onChange={(e) =>
                      setDepthDropAlertPct(
                        Math.max(5, Number(e.target.value) || 25)
                      )
                    }
                    className="w-full bg-[#12141F] border border-[#262836] rounded px-2 py-1 text-xs mono text-white focus:outline-none focus:border-[#356BF8]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-[#8B8D9C] block">
                    Oracle Lag (bps)
                  </span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    step={1}
                    value={oracleLagAlertBps}
                    onChange={(e) =>
                      setOracleLagAlertBps(
                        Math.max(2, Number(e.target.value) || 15)
                      )
                    }
                    className="w-full bg-[#12141F] border border-[#262836] rounded px-2 py-1 text-xs mono text-white focus:outline-none focus:border-[#356BF8]"
                  />
                </label>
              </div>
              <p className="text-[11px] text-[#676A7C]">
                Monitors all {allMarkets.length} REAL L2 books every 2.5s against rolling depth &amp; spread baselines.
              </p>
            </div>

            <div className="lg:col-span-7 bg-[#080911] border border-[#1E2132] rounded-lg p-3 flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold text-[#DFE0E7] uppercase tracking-wider">
                  Live Shock Alert Feed ({alerts.length})
                </span>
                {alerts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAlerts([])}
                    className="text-[10px] text-[#8B8D9C] hover:text-white cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>
              {alerts.length === 0 ? (
                <div className="text-xs text-[#676A7C] py-3 text-center">
                  No liquidity pulls, spread spikes, or oracle lag alerts triggered yet.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                  {alerts.map((al) => (
                    <div
                      key={al.id}
                      onClick={() => setSelectedSymbol(al.symbol)}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#12141F] hover:bg-[#191C2B] border border-[#222536] cursor-pointer text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <TokenBadge symbol={al.underlying} size={16} />
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded mono ${
                            al.severity === "critical"
                              ? "bg-[#FF2B54]/20 text-[#FF2B54]"
                              : "bg-[#F6B51E]/20 text-[#FFD268]"
                          }`}
                        >
                          {al.type.replace("_", " ")}
                        </span>
                        <span className="font-semibold text-white shrink-0">
                          {al.symbol}
                        </span>
                        <span className="text-[#8B8D9C] truncate">
                          {al.detail}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#676A7C] mono shrink-0">
                        {formatClock(al.timeMs)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Latest Shock Banner (when config panel is collapsed & alerts exist) */}
        {!showAlertConfig && alerts.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#FF2B54]/8 border border-[#FF2B54]/25 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-2 w-2 rounded-full bg-[#FF2B54] animate-pulse shrink-0" />
              <span className="font-bold text-[#FF6B86] uppercase text-[10px] mono shrink-0">
                {alerts[0].type.replace("_", " ")}
              </span>
              <span className="font-semibold text-white shrink-0">
                {alerts[0].symbol}
              </span>
              <span className="text-[#DFE0E7] truncate">{alerts[0].detail}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10px] text-[#8B8D9C] mono">
                {formatClock(alerts[0].timeMs)}
              </span>
              <button
                type="button"
                onClick={() => setShowAlertConfig(true)}
                className="text-[11px] text-[#68CDFF] hover:underline cursor-pointer"
              >
                Log ({alerts.length})
              </button>
            </div>
          </div>
        )}

        {/* Market Selector Strip (All Live REAL Markets) */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {loading && allMarkets.length === 0
            ? Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-9 w-28 rounded-lg bg-[#151826] animate-pulse shrink-0"
                />
              ))
            : allMarkets.map((m) => {
                const active = m.symbol === selectedSymbol;
                const st = statusPill(m.status);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedSymbol(m.symbol)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition shrink-0 cursor-pointer ${
                      active
                        ? "bg-[#191D2E] border-[#356BF8] text-white shadow-[0_0_0_1px_rgba(53,107,248,0.4)]"
                        : "bg-[#080911] border-[#1F2233] text-[#B0B1BD] hover:border-[#31354D] hover:text-white"
                    }`}
                  >
                    <TokenBadge symbol={m.underlying} size={17} />
                    <span>{m.underlying}</span>
                    <span className="mono text-[10px] text-[#8B8D9C]">
                      {m.spreadBps.toFixed(1)}bp
                    </span>
                    {m.status !== "HEALTHY" && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${st.dot}`}
                        title={st.label}
                      />
                    )}
                  </button>
                );
              })}
        </div>
      </section>

      {/* ==================== SELECTED MARKET KPI STRIP (4 CARDS) ==================== */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* 1. Mid / Mark / Index & Oracle Lag */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <div className="flex items-center gap-1.5">
              {selectedMarket && (
                <TokenBadge symbol={selectedMarket.underlying} size={16} />
              )}
              <span className="font-semibold text-[#DFE0E7]">
                {selectedMarket?.symbol || selectedSymbol} Mid
              </span>
            </div>
            {selStatus && (
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border mono ${selStatus.cls}`}
              >
                {selStatus.label}
              </span>
            )}
          </div>
          <div className="text-xl sm:text-2xl font-bold text-white mono">
            {selectedMarket ? formatPrice(selectedMarket.midPrice) : "—"}
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px] mono">
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">Index</span>
              <span className="text-[#DFE0E7]">
                {selectedMarket ? formatPrice(selectedMarket.indexPrice) : "—"}
              </span>
            </div>
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">
                Mid vs Index
              </span>
              <span
                className={
                  selectedMarket && Math.abs(selectedMarket.midVsIndexBps) >= 15
                    ? "text-[#FF2B54] font-semibold"
                    : selectedMarket && selectedMarket.midVsIndexBps >= 0
                      ? "text-[#25E58D]"
                      : "text-[#FFD268]"
                }
              >
                {selectedMarket
                  ? formatBps(selectedMarket.midVsIndexBps, true)
                  : "—"}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Spread & ±25bps Liquidity */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Live Spread &amp; Depth</span>
            <span className="mono text-[11px] text-[#68CDFF]">
              {selectedMarket
                ? `${selectedMarket.bidLevelsCount}B / ${selectedMarket.askLevelsCount}A`
                : "—"}
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span
              className={`text-xl sm:text-2xl font-bold mono ${
                selectedMarket && selectedMarket.spreadBps >= spreadAlertBps
                  ? "text-[#FF2B54]"
                  : selectedMarket && selectedMarket.spreadBps <= 1.5
                    ? "text-[#25E58D]"
                    : "text-white"
              }`}
            >
              {selectedMarket ? `${selectedMarket.spreadBps.toFixed(2)} bps` : "—"}
            </span>
            <span className="text-xs text-[#8B8D9C] mono">
              {selectedMarket ? formatPrice(selectedMarket.spreadUsd) : ""}
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px] mono">
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">
                ±25 bps Depth
              </span>
              <span className="text-white font-semibold">
                {selectedMarket
                  ? formatCompactUSD(selectedMarket.depth25BpsTotalUsd)
                  : "—"}
              </span>
            </div>
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">
                Full L2 Book
              </span>
              <span className="text-[#DFE0E7]">
                {selectedMarket
                  ? formatCompactUSD(
                      selectedMarket.totalBidUsd + selectedMarket.totalAskUsd
                    )
                  : "—"}
              </span>
            </div>
          </div>
        </div>

        {/* 3. Bid/Ask Depth Imbalance */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Book Imbalance (±25 bps)</span>
            <span
              className={`mono text-[11px] font-semibold ${
                (selectedMarket?.imbalance25BpsPct || 0) >= 0
                  ? "text-[#25E58D]"
                  : "text-[#FF2B54]"
              }`}
            >
              {selectedMarket
                ? `${selectedMarket.imbalance25BpsPct >= 0 ? "+" : ""}${selectedMarket.imbalance25BpsPct.toFixed(1)}%`
                : "—"}
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-white mono">
            {selectedMarket
              ? Math.abs(selectedMarket.imbalance25BpsPct) < 8
                ? "Balanced"
                : selectedMarket.imbalance25BpsPct > 0
                  ? "Bid-Heavy"
                  : "Ask-Heavy"
              : "—"}
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="h-2 w-full rounded-full bg-[#FF2B54]/80 overflow-hidden flex">
              <div
                className="h-full bg-[#25E58D] transition-all duration-300"
                style={{
                  width: `${
                    selectedMarket && selectedMarket.depth25BpsTotalUsd > 0
                      ? (selectedMarket.depth25BpsBidUsd /
                          selectedMarket.depth25BpsTotalUsd) *
                        100
                      : 50
                  }%`,
                }}
              />
            </div>
            <div className="flex justify-between text-[10px] mono">
              <span className="text-[#25E58D]">
                Bid{" "}
                {selectedMarket
                  ? formatCompactUSD(selectedMarket.depth25BpsBidUsd)
                  : "—"}
              </span>
              <span className="text-[#FF2B54]">
                Ask{" "}
                {selectedMarket
                  ? formatCompactUSD(selectedMarket.depth25BpsAskUsd)
                  : "—"}
              </span>
            </div>
          </div>
        </div>

        {/* 4. Safe Max Clip & Execution Health */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Max Safe Clip (&lt;10 bps)</span>
            <span className="mono text-[11px] text-[#DFE0E7]">
              Health {selectedMarket?.healthScore ?? "—"}/100
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-white mono">
            {selectedMarket
              ? formatCompactUSD(
                  Math.min(
                    selectedMarket.safeMaxBuy10BpsUsd,
                    selectedMarket.safeMaxSell10BpsUsd
                  )
                )
              : "—"}
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px] mono">
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">
                Taker / Maker
              </span>
              <span className="text-[#DFE0E7]">
                {selectedMarket
                  ? `${selectedMarket.takerFeeBps.toFixed(1)} / ${selectedMarket.makerFeeBps.toFixed(1)}bp`
                  : "—"}
              </span>
            </div>
            <div className="bg-[#080911] border border-[#1B1E2D] rounded px-2 py-1">
              <span className="text-[#676A7C] block text-[10px]">
                Maker Shield
              </span>
              <span className="text-[#68CDFF]">
                {selectedMarket ? `${selectedMarket.makerShieldMs}ms` : "—"}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== INTERACTIVE $10K–$1M SLIPPAGE CALCULATOR ==================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Interactive Order Simulator */}
        <div className="lg:col-span-7 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-bold text-white">
                Live Slippage &amp; Execution Cost Calculator
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Exact L2 book walk on{" "}
                <span className="text-[#DFE0E7] font-semibold">
                  {selectedMarket?.symbol || selectedSymbol}
                </span>{" "}
                ($10K – $1M+)
              </p>
            </div>

            <div className="flex items-center gap-2">
              {/* Side Toggle */}
              <div className="flex bg-[#080911] p-0.5 rounded-lg border border-[#222536]">
                <button
                  type="button"
                  onClick={() => setSimSide("buy")}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                    simSide === "buy"
                      ? "bg-[#25E58D] text-[#05060C]"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  BUY / LONG
                </button>
                <button
                  type="button"
                  onClick={() => setSimSide("sell")}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                    simSide === "sell"
                      ? "bg-[#FF2B54] text-white"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  SELL / SHORT
                </button>
              </div>

              {/* Order Type Toggle */}
              <div className="flex bg-[#080911] p-0.5 rounded-lg border border-[#222536]">
                <button
                  type="button"
                  onClick={() => setSimOrderType("market")}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    simOrderType === "market"
                      ? "bg-[#F4F4F7] text-[#05060C]"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  Market
                </button>
                <button
                  type="button"
                  onClick={() => setSimOrderType("limit")}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    simOrderType === "limit"
                      ? "bg-[#F4F4F7] text-[#05060C]"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  Limit
                </button>
              </div>
            </div>
          </div>

          {/* Preset Size Buttons + Custom Input & Log Slider */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {SLIPPAGE_PRESET_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setSimSizeUsd(sz)}
                    className={`px-2.5 py-1 rounded-md text-xs mono font-semibold border transition cursor-pointer ${
                      simSizeUsd === sz
                        ? "bg-[#356BF8] text-white border-[#356BF8]"
                        : "bg-[#080911] text-[#B0B1BD] border-[#222536] hover:border-[#3A3E57]"
                    }`}
                  >
                    {formatCompactUSD(sz)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5 bg-[#080911] border border-[#262836] rounded-lg px-2.5 py-1">
                <span className="text-xs text-[#676A7C] mono">$</span>
                <input
                  type="number"
                  min={1000}
                  max={5_000_000}
                  step={5000}
                  value={simSizeUsd}
                  onChange={(e) =>
                    setSimSizeUsd(Math.max(1000, Number(e.target.value) || 10_000))
                  }
                  className="w-24 bg-transparent text-xs mono text-white font-semibold focus:outline-none text-right"
                />
              </div>
            </div>

            <input
              type="range"
              min={sliderMinLog}
              max={sliderMaxLog}
              step={0.01}
              value={sliderVal}
              onChange={(e) => {
                const raw = Math.pow(10, Number(e.target.value));
                const rounded = Math.round(raw / 1000) * 1000;
                setSimSizeUsd(Math.max(10_000, Math.min(1_000_000, rounded)));
              }}
              className="w-full accent-[#356BF8] cursor-pointer"
            />

            {simOrderType === "limit" && (
              <div className="bg-[#080911] border border-[#1E2132] rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="text-[#8B8D9C]">Limit Offset from Mid: </span>
                  <span className="mono font-bold text-[#68CDFF]">
                    {simLimitOffsetBps > 0 ? "+" : ""}
                    {simLimitOffsetBps} bps
                  </span>
                  {simResult?.limitPrice && (
                    <span className="mono text-[#DFE0E7] ml-2">
                      ({formatPrice(simResult.limitPrice)})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[#676A7C] mono">-25bp</span>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={0.5}
                    value={simLimitOffsetBps}
                    onChange={(e) => setSimLimitOffsetBps(Number(e.target.value))}
                    className="w-36 accent-[#25E58D] cursor-pointer"
                  />
                  <span className="text-[10px] text-[#676A7C] mono">+25bp</span>
                </div>
              </div>
            )}
          </div>

          {/* Simulation Metrics Grid */}
          {simResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-[#080911] border border-[#1E2132] rounded-lg p-3">
                <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wide">
                  Slippage vs Mid
                </div>
                <div
                  className={`text-lg font-bold mono mt-1 ${
                    simResult.exhausted || simResult.slippageBps > 20
                      ? "text-[#FF2B54]"
                      : simResult.slippageBps > 5
                        ? "text-[#F6B51E]"
                        : "text-[#25E58D]"
                  }`}
                >
                  {formatBps(simResult.slippageBps, simOrderType === "limit")}
                </div>
                <div className="text-[11px] text-[#8B8D9C] mono mt-0.5">
                  {formatUSD(simResult.slippageUsd)}
                </div>
              </div>

              <div className="bg-[#080911] border border-[#1E2132] rounded-lg p-3">
                <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wide">
                  All-In Cost (+Fee)
                </div>
                <div className="text-lg font-bold text-white mono mt-1">
                  {formatBps(simResult.allInCostBps, simOrderType === "limit")}
                </div>
                <div className="text-[11px] text-[#8B8D9C] mono mt-0.5">
                  {formatUSD(simResult.allInCostUsd)} (fee{" "}
                  {simResult.feeBps.toFixed(1)}bp)
                </div>
              </div>

              <div className="bg-[#080911] border border-[#1E2132] rounded-lg p-3">
                <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wide">
                  Est. Avg Fill
                </div>
                <div className="text-base font-bold text-white mono mt-1">
                  {formatPrice(simResult.avgFillPrice)}
                </div>
                <div className="text-[11px] text-[#8B8D9C] mono mt-0.5">
                  Worst {formatPrice(simResult.worstPrice)}
                </div>
              </div>

              <div className="bg-[#080911] border border-[#1E2132] rounded-lg p-3">
                <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wide">
                  Book Fillability
                </div>
                <div
                  className={`text-lg font-bold mono mt-1 ${
                    simResult.exhausted ? "text-[#FF2B54]" : "text-[#25E58D]"
                  }`}
                >
                  {simResult.fillPct.toFixed(1)}%
                </div>
                <div className="text-[11px] text-[#8B8D9C] mono mt-0.5">
                  {simResult.levelsConsumed} levels • Opp{" "}
                  {oppSimResult ? `${oppSimResult.slippageBps.toFixed(1)}bp` : "—"}
                </div>
              </div>
            </div>
          )}

          {/* Smart Execution Recommendation Banner */}
          {executionGuidance && (
            <div
              className={`rounded-lg px-3.5 py-2.5 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                executionGuidance.tone === "danger"
                  ? "bg-[#FF2B54]/10 border-[#FF2B54]/30 text-[#FF8CA1]"
                  : executionGuidance.tone === "warning"
                    ? "bg-[#F6B51E]/10 border-[#F6B51E]/30 text-[#FFD268]"
                    : executionGuidance.tone === "info"
                      ? "bg-[#356BF8]/12 border-[#356BF8]/35 text-[#9CC5FF]"
                      : "bg-[#25E58D]/10 border-[#25E58D]/25 text-[#25E58D]"
              }`}
            >
              <div>
                <span className="font-bold mr-2">
                  {executionGuidance.label}:
                </span>
                <span className="text-[#DFE0E7]">{executionGuidance.desc}</span>
              </div>
            </div>
          )}
        </div>

        {/* Right: $10K–$1M Slippage Ladder for Selected Pair */}
        <div className="lg:col-span-5 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  $10K – $1M Slippage Ladder
                </h3>
                <p className="text-[11px] text-[#8B8D9C]">
                  Click any tier to load into simulator
                </p>
              </div>
              <span className="text-[10px] mono text-[#676A7C]">
                vs Mid Price
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[#676A7C] text-[10px] uppercase border-b border-[#1C1F2E]">
                    <th className="text-left pb-2 font-semibold">Clip Size</th>
                    <th className="text-right pb-2 font-semibold text-[#25E58D]">
                      Buy Slip
                    </th>
                    <th className="text-right pb-2 font-semibold text-[#FF2B54]">
                      Sell Slip
                    </th>
                    <th className="text-right pb-2 font-semibold">Fillable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#161926] mono">
                  {SLIPPAGE_PRESET_SIZES.map((sz) => {
                    const row = selectedMarket?.slippageGrid[sz];
                    const isSelected = simSizeUsd === sz;
                    const minFill = row
                      ? Math.min(row.buyFillPct, row.sellFillPct)
                      : 0;
                    return (
                      <tr
                        key={sz}
                        onClick={() => setSimSizeUsd(sz)}
                        className={`cursor-pointer transition ${
                          isSelected
                            ? "bg-[#356BF8]/15"
                            : "hover:bg-[#131624]"
                        }`}
                      >
                        <td className="py-2 font-bold text-white">
                          {formatCompactUSD(sz)}
                        </td>
                        <td className="py-2 text-right">
                          {row ? (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[11px] ${slipBadgeClass(
                                row.buyBps,
                                row.buyExhausted
                              )}`}
                            >
                              {row.buyExhausted
                                ? `>${row.buyBps.toFixed(1)}bp`
                                : `${row.buyBps.toFixed(2)}bp`}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-2 text-right">
                          {row ? (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[11px] ${slipBadgeClass(
                                row.sellBps,
                                row.sellExhausted
                              )}`}
                            >
                              {row.sellExhausted
                                ? `>${row.sellBps.toFixed(1)}bp`
                                : `${row.sellBps.toFixed(2)}bp`}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-2 text-right text-[11px]">
                          {row ? (
                            <span
                              className={
                                minFill < 99.9
                                  ? "text-[#FF6B86] font-semibold"
                                  : "text-[#8B8D9C]"
                              }
                            >
                              {minFill.toFixed(0)}%
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== CHARTS: DEPTH CURVE + ORACLE BASIS ==================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Cumulative Orderbook Depth Curve + Band Imbalance */}
        <div className="lg:col-span-6 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                Orderbook Depth Curve &amp; Imbalance
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Cumulative USD depth around Mid, Index &amp; Simulated Fill
              </p>
            </div>
            <div className="flex bg-[#080911] p-0.5 rounded-lg border border-[#222536] mono text-[11px]">
              {[25, 50, 100, 250].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setDepthRangeBps(r)}
                  className={`px-2 py-1 rounded transition cursor-pointer ${
                    depthRangeBps === r
                      ? "bg-[#F4F4F7] text-[#05060C] font-bold"
                      : "text-[#8B8D9C] hover:text-white"
                  }`}
                >
                  ±{r}bp
                </button>
              ))}
            </div>
          </div>

          <div className="relative h-[270px] w-full">
            <div ref={depthChartRef} className="h-full w-full" />
            {(loading || switchingMarket) && (
              <div className="absolute inset-0 z-20 bg-[#0C0D16]/90 backdrop-blur-[2px] flex items-center justify-center rounded-lg">
                <div className="w-full h-full p-4 flex flex-col justify-end gap-3 animate-pulse">
                  <div className="flex items-end justify-between h-44 gap-2">
                    {[65, 52, 44, 30, 18, 10, 14, 24, 38, 55, 70].map((h, i) => (
                      <div
                        key={i}
                        style={{ height: `${h}%` }}
                        className={`flex-1 rounded-t ${
                          i < 5 ? "bg-[#25E58D]/15" : "bg-[#FF2B54]/15"
                        }`}
                      />
                    ))}
                  </div>
                  <div className="h-3 w-48 bg-[#1B1E2E] rounded mx-auto" />
                </div>
              </div>
            )}
          </div>

          {/* Multi-Band Depth Imbalance Strip */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
            {depthBands.map((b) => {
              const bidPct =
                b.totalUsd > 0 ? (b.bidUsd / b.totalUsd) * 100 : 50;
              return (
                <div
                  key={b.label}
                  className="bg-[#080911] border border-[#1B1E2D] rounded-lg p-2 text-center"
                >
                  <div className="text-[10px] text-[#8B8D9C] mono">
                    {b.label}
                  </div>
                  <div className="text-[11px] font-bold text-white mono mt-0.5">
                    {formatCompactUSD(b.totalUsd)}
                  </div>
                  <div className="h-1 w-full bg-[#FF2B54]/70 rounded-full overflow-hidden flex my-1">
                    <div
                      className="h-full bg-[#25E58D]"
                      style={{ width: `${bidPct}%` }}
                    />
                  </div>
                  <div
                    className={`text-[10px] mono font-semibold ${
                      b.imbalancePct >= 0 ? "text-[#25E58D]" : "text-[#FF2B54]"
                    }`}
                  >
                    {b.imbalancePct >= 0 ? "+" : ""}
                    {b.imbalancePct.toFixed(0)}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Perp Mid vs Index / Mark Basis (Oracle-Lag) Chart */}
        <div className="lg:col-span-6 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                Perp Mid vs Index / Mark Basis (Oracle-Lag)
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                {basisChartMode === "stream"
                  ? `Real-time basis divergence & spread stream for ${selectedMarket?.symbol || selectedSymbol}`
                  : "Cross-market Oracle-Lag & Spread comparison across all pairs"}
              </p>
            </div>
            <div className="flex bg-[#080911] p-0.5 rounded-lg border border-[#222536] text-[11px]">
              <button
                type="button"
                onClick={() => setBasisChartMode("compare")}
                className={`px-2.5 py-1 rounded font-semibold transition cursor-pointer ${
                  basisChartMode === "compare"
                    ? "bg-[#F4F4F7] text-[#05060C]"
                    : "text-[#8B8D9C] hover:text-white"
                }`}
              >
                All Markets
              </button>
              <button
                type="button"
                onClick={() => setBasisChartMode("stream")}
                className={`px-2.5 py-1 rounded font-semibold transition cursor-pointer ${
                  basisChartMode === "stream"
                    ? "bg-[#F4F4F7] text-[#05060C]"
                    : "text-[#8B8D9C] hover:text-white"
                }`}
              >
                Live Stream ({(liveSeriesBySymbol[selectedMarket?.symbol || selectedSymbol] || []).length})
              </button>
            </div>
          </div>

          {/* Inline HTML Legend Pills (Zero Overlap) */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8B8D9C] mono">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#F6B51E]" />
              Mid vs Index (bps)
            </span>
            {basisChartMode === "stream" && (
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#A78BFA]" />
                Mid vs Mark (bps)
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#68CDFF]" />
              Spread (bps)
            </span>
          </div>

          <div className="relative h-[270px] w-full">
            <div ref={basisChartRef} className="h-full w-full" />
            {(loading || switchingMarket) && (
              <div className="absolute inset-0 z-20 bg-[#0C0D16]/90 backdrop-blur-[2px] flex items-center justify-center rounded-lg">
                <div className="w-full h-full p-5 flex flex-col justify-center gap-3 animate-pulse">
                  <div className="h-32 w-full bg-[#151826] rounded-lg" />
                  <div className="h-3 w-40 bg-[#1B1E2E] rounded mx-auto" />
                </div>
              </div>
            )}
          </div>

          {/* Oracle Freshness & Price Matrix Footer */}
          {selectedMarket && (
            <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] mono">
              <div className="bg-[#080911] border border-[#1B1E2D] rounded-lg px-2.5 py-1.5">
                <span className="text-[#676A7C] block text-[10px]">
                  Mark Price
                </span>
                <span className="text-white font-semibold">
                  {formatPrice(selectedMarket.markPrice)}
                </span>
              </div>
              <div className="bg-[#080911] border border-[#1B1E2D] rounded-lg px-2.5 py-1.5">
                <span className="text-[#676A7C] block text-[10px]">
                  Mark vs Index
                </span>
                <span className="text-[#DFE0E7]">
                  {formatBps(selectedMarket.markVsIndexBps, true)}
                </span>
              </div>
              <div className="bg-[#080911] border border-[#1B1E2D] rounded-lg px-2.5 py-1.5">
                <span className="text-[#676A7C] block text-[10px]">
                  Oracle-Book Delta
                </span>
                <span
                  className={
                    selectedMarket.bookAgeMs > 5000
                      ? "text-[#F6B51E]"
                      : "text-[#25E58D]"
                  }
                >
                  {selectedMarket.bookAgeMs} ms
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ==================== ALL-MARKETS SAFE EXECUTION MATRIX ==================== */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#1C1F2E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">
              All-Markets Safe Execution Matrix ({allMarkets.length} Pairs)
            </h3>
            <p className="text-[11px] text-[#8B8D9C]">
              Live $50K / $100K / $500K buy-sell slippage, ±25bps depth imbalance &amp; oracle basis across {getNetworkConfig(network).label}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={matrixSearch}
              onChange={(e) => setMatrixSearch(e.target.value)}
              placeholder="Filter pair..."
              className="bg-[#080911] border border-[#262836] focus:border-[#356BF8] rounded-lg px-3 py-1.5 text-xs text-white placeholder-[#676A7C] focus:outline-none w-36"
            />
            <select
              value={matrixSort}
              onChange={(e) =>
                setMatrixSort(
                  e.target.value as
                    | "depth"
                    | "spread"
                    | "basis"
                    | "slip100k"
                    | "turnover"
                )
              }
              className="bg-[#080911] border border-[#262836] rounded-lg px-2.5 py-1.5 text-xs text-[#DFE0E7] focus:outline-none cursor-pointer"
            >
              <option value="depth">Sort: ±25bps Depth</option>
              <option value="spread">Sort: Widest Spread</option>
              <option value="basis">Sort: Largest Oracle Lag</option>
              <option value="slip100k">Sort: Highest $100K Slip</option>
              <option value="turnover">Sort: 24h Volume</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#080911] text-[#8B8D9C] text-[10px] uppercase tracking-wider border-b border-[#1C1F2E]">
                <th className="text-left py-2.5 px-4 font-semibold">Market</th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  Mid / Index
                </th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  Basis (Mid-Idx)
                </th>
                <th className="text-right py-2.5 px-3 font-semibold">Spread</th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  $50K B/S
                </th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  $100K B/S
                </th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  $500K B/S
                </th>
                <th className="text-right py-2.5 px-3 font-semibold">
                  ±25bp Depth
                </th>
                <th className="text-center py-2.5 px-3 font-semibold">
                  Bid / Ask Skew
                </th>
                <th className="text-right py-2.5 px-4 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#161926] mono">
              {filteredMatrix.map((m) => {
                const isSelected = m.symbol === selectedSymbol;
                const st = statusPill(m.status);
                const s50 = m.slippageGrid[50_000];
                const s100 = m.slippageGrid[100_000];
                const s500 = m.slippageGrid[500_000];
                const bidShare =
                  m.depth25BpsTotalUsd > 0
                    ? (m.depth25BpsBidUsd / m.depth25BpsTotalUsd) * 100
                    : 50;

                const renderSlipPair = (
                  cell?: MarketExecutionSummary["slippageGrid"][number]
                ) => {
                  if (!cell) return "—";
                  const worst = Math.max(cell.buyBps, cell.sellBps);
                  const exh = cell.buyExhausted || cell.sellExhausted;
                  return (
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${slipBadgeClass(
                        worst,
                        exh
                      )}`}
                      title={`Buy: ${cell.buyBps.toFixed(2)} bps (${cell.buyFillPct.toFixed(0)}%) | Sell: ${cell.sellBps.toFixed(2)} bps (${cell.sellFillPct.toFixed(0)}%)`}
                    >
                      {exh
                        ? "THIN"
                        : `${cell.buyBps.toFixed(1)} / ${cell.sellBps.toFixed(1)}`}
                    </span>
                  );
                };

                return (
                  <tr
                    key={m.id}
                    onClick={() => {
                      setSelectedSymbol(m.symbol);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? "bg-[#356BF8]/12"
                        : "hover:bg-[#131624]"
                    }`}
                  >
                    <td className="py-2.5 px-4 font-sans">
                      <div className="flex items-center gap-2.5">
                        <TokenBadge symbol={m.underlying} size={20} />
                        <div>
                          <div className="font-bold text-white flex items-center gap-1.5">
                            {m.symbol}
                            <span className="text-[10px] mono px-1 py-0.2 rounded bg-[#191C2B] text-[#8B8D9C]">
                              {m.maxLeverage}x
                            </span>
                          </div>
                          <div className="text-[10px] text-[#676A7C] mono">
                            24h {formatCompactUSD(m.turnover24h)}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="text-white font-semibold">
                        {formatPrice(m.midPrice)}
                      </div>
                      <div className="text-[10px] text-[#676A7C]">
                        Idx {formatPrice(m.indexPrice)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span
                        className={`font-semibold ${
                          Math.abs(m.midVsIndexBps) >= oracleLagAlertBps
                            ? "text-[#FF2B54]"
                            : m.midVsIndexBps >= 0
                              ? "text-[#25E58D]"
                              : "text-[#FFD268]"
                        }`}
                      >
                        {formatBps(m.midVsIndexBps, true)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span
                        className={
                          m.spreadBps >= spreadAlertBps
                            ? "text-[#FF2B54] font-bold"
                            : m.spreadBps <= 1.0
                              ? "text-[#25E58D]"
                              : "text-[#DFE0E7]"
                        }
                      >
                        {m.spreadBps.toFixed(2)} bp
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {renderSlipPair(s50)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {renderSlipPair(s100)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {renderSlipPair(s500)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="text-white font-semibold">
                        {formatCompactUSD(m.depth25BpsTotalUsd)}
                      </div>
                      <div className="text-[10px] text-[#676A7C]">
                        Full {formatCompactUSD(m.totalBidUsd + m.totalAskUsd)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="w-24 mx-auto space-y-1">
                        <div className="h-1.5 w-full bg-[#FF2B54]/75 rounded-full overflow-hidden flex">
                          <div
                            className="h-full bg-[#25E58D]"
                            style={{ width: `${bidShare}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[9px] text-[#8B8D9C]">
                          <span>{bidShare.toFixed(0)}% B</span>
                          <span>{(100 - bidShare).toFixed(0)}% A</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border ${st.cls}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
