"use client";

import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { WhaleTapeSkeleton } from "@/components/NetworkSkeletons";

export interface WhaleTapeEvent {
  id: string;
  type: "trade" | "deposit" | "withdrawal" | "liquidation";
  timeMs: number;
  marketId?: string;
  symbol: string;
  underlying: string;
  side: "Buy" | "Sell" | "Long" | "Short" | "Deposit" | "Withdraw";
  price: number;
  size: number;
  notionalUsd: number;
  primaryAccountId: string;
  primaryAddress?: string;
  counterpartyAccountId?: string;
  counterpartyAddress?: string;
  isMmToMm?: boolean;
  isPrimaryMm?: boolean;
  txHash?: string;
  outcome?: string;
  marginGroup?: string;
  status?: string;
  source: "rest" | "ws";
  isFresh?: boolean;
}

interface MarketInfo {
  id: string;
  symbol: string;
  underlying: string;
  markPrice: number;
}

interface WhaleTapeApiResponse {
  timestampMs: number;
  markets: MarketInfo[];
  marketMakerIds: string[];
  accountAddressMap: Record<string, string>;
  events: WhaleTapeEvent[];
}

const SIZE_THRESHOLDS = [
  { value: 0, label: "All" },
  { value: 500, label: "$500+" },
  { value: 2_500, label: "$2.5K+" },
  { value: 10_000, label: "$10K+" },
  { value: 25_000, label: "$25K+" },
  { value: 50_000, label: "$50K+" },
  { value: 100_000, label: "$100K+" },
];

const MAX_EVENTS = 450;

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

function shortHash(hash?: string): string {
  if (!hash) return "-";
  if (hash.length <= 13) return hash;
  return `${hash.slice(0, 6)}...${hash.slice(-4)}`;
}

function formatTimeAgo(ms: number, nowMs: number): string {
  if (!ms) return "-";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 3) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const d = new Date(ms);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatClock(ms: number): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function playWhaleChime(kind: "whale" | "liquidation") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = kind === "liquidation" ? [523.25, 392.0] : [587.33, 880.0];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === "liquidation" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.13);
    });
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {
    // Ignore autoplay blocks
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

export default function WhaleTapeView({
  onInspectAccount,
  network = "mainnet",
}: {
  onInspectAccount: (accountId: string) => void;
  network?: RealNetwork;
}) {
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState<WhaleTapeEvent[]>([]);
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [wsStatus, setWsStatus] = useState<
    "connecting" | "live" | "reconnecting" | "paused"
  >("connecting");
  const [liveFramesCount, setLiveFramesCount] = useState(0);
  const [paused, setPaused] = useState(false);
  const [bufferedCount, setBufferedCount] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Filters
  const [minNotionalUsd, setMinNotionalUsd] = useState<number>(0);
  const [selectedMarket, setSelectedMarket] = useState<string>("ALL");
  const [showTrades, setShowTrades] = useState(true);
  const [showLiquidations, setShowLiquidations] = useState(true);
  const [showDeposits, setShowDeposits] = useState(true);
  const [showWithdrawals, setShowWithdrawals] = useState(true);
  const [hideMmToMm, setHideMmToMm] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);

  // Refs for WebSocket & delta merging without stale closures
  const marketsByIdRef = useRef<Map<string, MarketInfo>>(new Map());
  const mmSetRef = useRef<Set<string>>(new Set());
  const addrMapRef = useRef<Record<string, string>>({});
  const pausedRef = useRef(paused);
  const pausedBufferRef = useRef<WhaleTapeEvent[]>([]);
  const soundRef = useRef(soundEnabled);
  const minThresholdRef = useRef(minNotionalUsd);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    soundRef.current = soundEnabled;
  }, [soundEnabled]);
  useEffect(() => {
    minThresholdRef.current = minNotionalUsd;
  }, [minNotionalUsd]);

  // Tick relative timestamps every second
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const mergeIncomingEvents = useCallback(
    (incoming: WhaleTapeEvent[], isInitial = false) => {
      if (!incoming.length) return;

      const novel: WhaleTapeEvent[] = [];
      for (const ev of incoming) {
        if (!seenIdsRef.current.has(ev.id)) {
          seenIdsRef.current.add(ev.id);
          novel.push(isInitial ? ev : { ...ev, isFresh: true });
        }
      }
      if (!novel.length) return;

      // Play audio alert for live whale prints (>= $10K or active threshold) or liquidations
      if (!isInitial && soundRef.current) {
        const alertFloor = Math.max(10_000, minThresholdRef.current);
        const hasLiq = novel.some((e) => e.type === "liquidation");
        const hasWhale = novel.some((e) => e.notionalUsd >= alertFloor);
        if (hasLiq) {
          playWhaleChime("liquidation");
        } else if (hasWhale) {
          playWhaleChime("whale");
        }
      }

      if (!isInitial && pausedRef.current) {
        pausedBufferRef.current = [...novel, ...pausedBufferRef.current].slice(
          0,
          200
        );
        setBufferedCount(pausedBufferRef.current.length);
        return;
      }

      setEvents((prev) => {
        const map = new Map<string, WhaleTapeEvent>();
        for (const ev of novel) map.set(ev.id, ev);
        for (const ev of prev) {
          if (!map.has(ev.id)) {
            map.set(ev.id, ev.isFresh ? { ...ev, isFresh: false } : ev);
          }
        }
        return Array.from(map.values())
          .sort((a, b) => b.timeMs - a.timeMs)
          .slice(0, MAX_EVENTS);
      });
    },
    []
  );

  // Initial seed + 6s REST delta sync for Deposits, Withdrawals & Liquidations
  const fetchRestSnapshot = useCallback(
    async (net: RealNetwork, isInitial = false) => {
      try {
        const res = await fetch(`/api/whale-tape?net=${net}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json: WhaleTapeApiResponse = await res.json();

        if (json.markets?.length) {
          const mMap = new Map<string, MarketInfo>();
          for (const m of json.markets) mMap.set(m.id, m);
          marketsByIdRef.current = mMap;
          setMarkets(json.markets);
        }
        if (json.marketMakerIds?.length) {
          mmSetRef.current = new Set(
            json.marketMakerIds.map((x) => x.toLowerCase())
          );
        }
        if (json.accountAddressMap) {
          addrMapRef.current = {
            ...addrMapRef.current,
            ...json.accountAddressMap,
          };
        }

        if (json.events?.length) {
          mergeIncomingEvents(json.events, isInitial);
        }
      } catch {
        // retry on next interval
      } finally {
        if (isInitial) setLoading(false);
      }
    },
    [mergeIncomingEvents]
  );

  useEffect(() => {
    // Cleanly reset state and show transition skeleton when switching Mainnet <-> Testnet
    setLoading(true);
    setEvents([]);
    setMarkets([]);
    setSelectedMarket("ALL");
    setLiveFramesCount(0);
    setBufferedCount(0);
    seenIdsRef.current = new Set();
    pausedBufferRef.current = [];
    marketsByIdRef.current = new Map();
    addrMapRef.current = {};

    fetchRestSnapshot(network, true);
    // Trades stream directly over native WebSocket; REST delta only syncs deposits/withdrawals/liqs
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchRestSnapshot(network, false);
    }, 20_000);
    const onVisible = () => {
      if (!document.hidden) fetchRestSnapshot(network, false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [network, fetchRestSnapshot]);

  // Direct Native WebSocket Live Stream (Mainnet or Testnet)
  useEffect(() => {
    if (markets.length === 0) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let attempt = 0;
    const wsUrl = getNetworkConfig(network).wsUrl;

    const connect = () => {
      if (disposed) return;
      setWsStatus(attempt === 0 ? "connecting" : "reconnecting");

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.addEventListener("open", () => {
        if (disposed || !ws) return;
        attempt = 0;
        setWsStatus(pausedRef.current ? "paused" : "live");
        const marketIds = Array.from(marketsByIdRef.current.keys());
        ws.send(
          JSON.stringify({
            n: "Subscribe",
            d: {
              tag: "whale_tape_live",
              trades_market_ids: marketIds,
            },
          })
        );
      });

      ws.addEventListener("message", (evt) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(evt.data));
          if (msg.n === "TradeExecuted" && msg.d) {
            const d = msg.d;
            const marketId = String(d.m || "");
            const mInfo = marketsByIdRef.current.get(marketId);
            const symbol = mInfo?.symbol || "UNKNOWN";
            const underlying = mInfo?.underlying || symbol.split("-")[0];
            const price = parseFloat(d.p || "0") || 0;
            const size = parseFloat(d.v || "0") || 0;
            const notionalUsd = price * size;
            const side: "Buy" | "Sell" =
              String(d.s || "").toLowerCase() === "buy" ? "Buy" : "Sell";

            const buyerId = String(d.ba || "");
            const sellerId = String(d.sa || "");
            const primaryAccountId = side === "Buy" ? buyerId : sellerId;
            const counterpartyAccountId = side === "Buy" ? sellerId : buyerId;

            const buyerMm = mmSetRef.current.has(buyerId.toLowerCase());
            const sellerMm = mmSetRef.current.has(sellerId.toLowerCase());

            const tradeEvent: WhaleTapeEvent = {
              id: `trade:${marketId}:${d.i}`,
              type: "trade",
              timeMs: Number(d.ca_ms || msg.t_ms || Date.now()),
              marketId,
              symbol,
              underlying,
              side,
              price,
              size,
              notionalUsd,
              primaryAccountId,
              primaryAddress: addrMapRef.current[primaryAccountId.toLowerCase()],
              counterpartyAccountId,
              counterpartyAddress:
                addrMapRef.current[counterpartyAccountId.toLowerCase()],
              isMmToMm: buyerMm && sellerMm,
              isPrimaryMm: side === "Buy" ? buyerMm : sellerMm,
              source: "ws",
            };

            setLiveFramesCount((c) => c + 1);
            mergeIncomingEvents([tradeEvent], false);
          }
        } catch {
          // Ignore malformed frames
        }
      });

      ws.addEventListener("close", () => {
        if (!disposed) scheduleReconnect();
      });

      ws.addEventListener("error", () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      });
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      attempt += 1;
      setWsStatus("reconnecting");
      const delay = Math.min(12_000, 1200 * attempt);
      reconnectTimer = setTimeout(connect, delay);
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [markets.length, network, mergeIncomingEvents]);

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      if (!next && pausedBufferRef.current.length > 0) {
        const flushed = pausedBufferRef.current;
        pausedBufferRef.current = [];
        setBufferedCount(0);
        setEvents((curr) => {
          const map = new Map<string, WhaleTapeEvent>();
          for (const ev of flushed) map.set(ev.id, ev);
          for (const ev of curr) {
            if (!map.has(ev.id)) map.set(ev.id, ev);
          }
          return Array.from(map.values())
            .sort((a, b) => b.timeMs - a.timeMs)
            .slice(0, MAX_EVENTS);
        });
      }
      setWsStatus(next ? "paused" : "live");
      return next;
    });
  };

  // Filtered Tape Events
  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (ev.type === "trade" && !showTrades) return false;
      if (ev.type === "liquidation" && !showLiquidations) return false;
      if (ev.type === "deposit" && !showDeposits) return false;
      if (ev.type === "withdrawal" && !showWithdrawals) return false;
      if (hideMmToMm && ev.type === "trade" && ev.isMmToMm) return false;
      if (
        selectedMarket !== "ALL" &&
        ev.type !== "deposit" &&
        ev.type !== "withdrawal" &&
        ev.symbol !== selectedMarket
      ) {
        return false;
      }
      if (ev.notionalUsd < minNotionalUsd) return false;
      return true;
    });
  }, [
    events,
    showTrades,
    showLiquidations,
    showDeposits,
    showWithdrawals,
    hideMmToMm,
    selectedMarket,
    minNotionalUsd,
  ]);

  // Live KPI Aggregates
  const kpis = useMemo(() => {
    let buyVol = 0;
    let sellVol = 0;
    let depositsTotal = 0;
    let depositsCount = 0;
    let withdrawalsTotal = 0;
    let withdrawalsCount = 0;
    let liqsTotal = 0;
    let liqsCount = 0;
    let longLiqs = 0;
    let shortLiqs = 0;
    let whaleEventsCount = 0;
    let largestEvent: WhaleTapeEvent | null = null;

    for (const ev of events) {
      if (ev.type === "trade") {
        if (!hideMmToMm || !ev.isMmToMm) {
          if (ev.side === "Buy") buyVol += ev.notionalUsd;
          else sellVol += ev.notionalUsd;
        }
      } else if (ev.type === "deposit") {
        depositsTotal += ev.notionalUsd;
        depositsCount += 1;
      } else if (ev.type === "withdrawal") {
        withdrawalsTotal += ev.notionalUsd;
        withdrawalsCount += 1;
      } else if (ev.type === "liquidation") {
        liqsTotal += ev.notionalUsd;
        liqsCount += 1;
        if (ev.side === "Long") longLiqs += 1;
        else shortLiqs += 1;
      }

      if (ev.notionalUsd >= 10_000) whaleEventsCount += 1;
      if (!largestEvent || ev.notionalUsd > largestEvent.notionalUsd) {
        largestEvent = ev;
      }
    }

    const totalTradeVol = buyVol + sellVol;
    const buyPct = totalTradeVol > 0 ? (buyVol / totalTradeVol) * 100 : 50;

    return {
      buyVol,
      sellVol,
      buyPct,
      depositsTotal,
      depositsCount,
      withdrawalsTotal,
      withdrawalsCount,
      netFlow: depositsTotal - withdrawalsTotal,
      liqsTotal,
      liqsCount,
      longLiqs,
      shortLiqs,
      whaleEventsCount,
      largestEvent,
    };
  }, [events, hideMmToMm]);

  // Pinned Biggest Prints / Transfers
  const topWhaleHighlights = useMemo(() => {
    return [...events]
      .filter((ev) => !hideMmToMm || !ev.isMmToMm)
      .sort((a, b) => b.notionalUsd - a.notionalUsd)
      .slice(0, 8);
  }, [events, hideMmToMm]);

  // Dedicated Liquidations + Capital Moves Spotlight
  const capitalAndLiqFeed = useMemo(() => {
    return events
      .filter((ev) => ev.type !== "trade")
      .slice(0, 18);
  }, [events]);

  if (loading && events.length === 0) {
    return <WhaleTapeSkeleton />;
  }

  return (
    <div className="space-y-5">
      {/* ==================== TOP LIVE STREAM HEADER & CONTROLS ==================== */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-2.5 w-2.5 rounded-full ${
                  wsStatus === "live"
                    ? "bg-[#25E58D] shadow-[0_0_8px_#25E58D] animate-pulse"
                    : wsStatus === "paused"
                      ? "bg-[#F6B51E]"
                      : "bg-[#356BF8] animate-pulse"
                }`}
              />
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
                Live Whale &amp; Liquidation Tape
              </h2>
            </div>

            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded border mono uppercase ${
                wsStatus === "live"
                  ? "bg-[#25E58D]/12 text-[#25E58D] border-[#25E58D]/30"
                  : wsStatus === "paused"
                    ? "bg-[#F6B51E]/12 text-[#FFD268] border-[#F6B51E]/30"
                    : "bg-[#356BF8]/15 text-[#85B4FF] border-[#356BF8]/30"
              }`}
            >
              {wsStatus === "live"
                ? `WS LIVE • ${liveFramesCount} pushed`
                : wsStatus === "paused"
                  ? `PAUSED${bufferedCount > 0 ? ` (+${bufferedCount})` : ""}`
                  : wsStatus === "reconnecting"
                    ? "RECONNECTING..."
                    : "CONNECTING..."}
            </span>

            <span className="text-[11px] text-[#8B8D9C] mono">
              {filteredEvents.length} / {events.length} events shown
            </span>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              onClick={handleTogglePause}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                paused
                  ? "bg-[#25E58D] text-[#05060C] border-[#25E58D]"
                  : "bg-[#12141F] text-[#DFE0E7] border-[#262836] hover:border-[#3A3E57]"
              }`}
            >
              {paused
                ? `Resume Stream${bufferedCount > 0 ? ` (+${bufferedCount})` : ""}`
                : "Pause Stream"}
            </button>

            <button
              type="button"
              onClick={() => setHideMmToMm((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                hideMmToMm
                  ? "bg-[#356BF8]/18 text-[#9CC5FF] border-[#356BF8]/40"
                  : "bg-[#12141F] text-[#8B8D9C] border-[#262836] hover:text-white"
              }`}
              title="Filter out pure Market Maker-to-Market Maker internal trades"
            >
              {hideMmToMm ? "MM Noise: Hidden" : "Hide MM-to-MM"}
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                soundEnabled
                  ? "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/35"
                  : "bg-[#12141F] text-[#8B8D9C] border-[#262836] hover:text-white"
              }`}
              title="Play subtle chime on $10K+ whale events or liquidations"
            >
              {soundEnabled ? "Whale Chime: ON" : "Whale Chime: OFF"}
            </button>
          </div>
        </div>

        {/* Filter Bar: Size Thresholds + Event Type Toggles + Market Filter */}
        <div className="pt-3 border-t border-[#1D2030] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Min USD Threshold Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase tracking-wider text-[#676A7C] font-semibold mr-1">
              Min Size
            </span>
            {SIZE_THRESHOLDS.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setMinNotionalUsd(t.value)}
                className={`px-2.5 py-1 rounded-md text-xs mono font-semibold border transition cursor-pointer ${
                  minNotionalUsd === t.value
                    ? t.value >= 25_000
                      ? "bg-[#F6B51E] text-[#05060C] border-[#F6B51E]"
                      : "bg-[#F4F4F7] text-[#05060C] border-[#F4F4F7]"
                    : "bg-[#080911] text-[#8B8D9C] border-[#222536] hover:text-white hover:border-[#3A3E57]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Type Toggles + Pair Dropdown */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setShowTrades((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                showTrades
                  ? "bg-[#356BF8]/15 text-[#85B4FF] border-[#356BF8]/35"
                  : "bg-[#080911] text-[#676A7C] border-[#1F2233]"
              }`}
            >
              Trades
            </button>
            <button
              type="button"
              onClick={() => setShowLiquidations((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                showLiquidations
                  ? "bg-[#FF2B54]/15 text-[#FF6B86] border-[#FF2B54]/35"
                  : "bg-[#080911] text-[#676A7C] border-[#1F2233]"
              }`}
            >
              Liquidations ({kpis.liqsCount})
            </button>
            <button
              type="button"
              onClick={() => setShowDeposits((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                showDeposits
                  ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                  : "bg-[#080911] text-[#676A7C] border-[#1F2233]"
              }`}
            >
              Deposits ({kpis.depositsCount})
            </button>
            <button
              type="button"
              onClick={() => setShowWithdrawals((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                showWithdrawals
                  ? "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/35"
                  : "bg-[#080911] text-[#676A7C] border-[#1F2233]"
              }`}
            >
              Withdrawals ({kpis.withdrawalsCount})
            </button>

            <select
              value={selectedMarket}
              onChange={(e) => setSelectedMarket(e.target.value)}
              className="bg-[#080911] border border-[#262836] rounded-lg px-2.5 py-1 text-xs text-[#DFE0E7] focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Markets ({markets.length})</option>
              {markets.map((m) => (
                <option key={m.id} value={m.symbol}>
                  {m.symbol}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* ==================== LIVE FLOW KPI CARDS (4 CARDS) ==================== */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* 1. Live Buy vs Sell Tape Flow */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Live Tape Flow</span>
            <span className="mono text-[11px] text-[#DFE0E7]">
              {kpis.buyPct.toFixed(0)}% Buy
            </span>
          </div>
          <div className="text-xl font-bold text-white mono">
            {formatCompactUSD(kpis.buyVol + kpis.sellVol)}
          </div>
          <div className="mt-2.5 space-y-1">
            <div className="h-1.5 w-full rounded-full bg-[#FF2B54]/80 overflow-hidden flex">
              <div
                className="h-full bg-[#25E58D] transition-all duration-300"
                style={{ width: `${kpis.buyPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] mono">
              <span className="text-[#25E58D]">
                Buy {formatCompactUSD(kpis.buyVol)}
              </span>
              <span className="text-[#FF2B54]">
                Sell {formatCompactUSD(kpis.sellVol)}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Net USDT0 Capital Flow */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Net USDT0 Capital Flow</span>
            <TokenBadge symbol="USDT0" size={14} />
          </div>
          <div
            className={`text-xl font-bold mono ${
              kpis.netFlow >= 0 ? "text-[#25E58D]" : "text-[#FF2B54]"
            }`}
          >
            {kpis.netFlow >= 0 ? "+" : ""}
            {formatCompactUSD(kpis.netFlow)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] mono text-[#8B8D9C]">
            <span className="text-[#25E58D]">
              In {formatCompactUSD(kpis.depositsTotal)}
            </span>
            <span className="text-[#FFD268]">
              Out {formatCompactUSD(kpis.withdrawalsTotal)}
            </span>
          </div>
        </div>

        {/* 3. Recent Liquidations */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Liquidations Tracked</span>
            <span className="mono text-[11px] text-[#FF6B86]">
              {kpis.liqsCount} Events
            </span>
          </div>
          <div className="text-xl font-bold text-[#FF2B54] mono">
            {formatCompactUSD(kpis.liqsTotal)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] mono text-[#8B8D9C]">
            <span>Longs Rekt: {kpis.longLiqs}</span>
            <span>Shorts Rekt: {kpis.shortLiqs}</span>
          </div>
        </div>

        {/* 4. Largest Single Print */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
            <span>Largest Tape Event</span>
            <span className="mono text-[11px] text-[#F6B51E]">
              {kpis.whaleEventsCount} ($10K+)
            </span>
          </div>
          <div className="text-xl font-bold text-[#F6E626] mono">
            {kpis.largestEvent
              ? formatCompactUSD(kpis.largestEvent.notionalUsd)
              : "—"}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] mono text-[#8B8D9C]">
            <span>
              {kpis.largestEvent
                ? `${kpis.largestEvent.symbol} ${kpis.largestEvent.side}`
                : "—"}
            </span>
            {kpis.largestEvent && (
              <button
                type="button"
                onClick={() =>
                  onInspectAccount(
                    kpis.largestEvent?.primaryAddress ||
                      kpis.largestEvent?.primaryAccountId ||
                      ""
                  )
                }
                className="text-[#68CDFF] hover:underline cursor-pointer"
              >
                {shortHash(
                  kpis.largestEvent.primaryAddress ||
                    kpis.largestEvent.primaryAccountId
                )}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ==================== MAIN TWO-COLUMN WHALE TERMINAL ==================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT (8 COLS): UNIFIED REAL-TIME WHALE TAPE */}
        <div className="lg:col-span-8 bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1C1F2E] flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">
                Real-Time Unified Tape
              </h3>
              <p className="text-[11px] text-[#8B8D9C]">
                Click any trader wallet to inspect full Portfolio &amp; Volume Rank
              </p>
            </div>
            <span className="text-[10px] text-[#676A7C] mono">
              WebSocket + 6s Transfer Sync
            </span>
          </div>

          <div className="overflow-x-auto max-h-[680px] overflow-y-auto">
            {filteredEvents.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <div className="text-sm font-semibold text-[#DFE0E7]">
                  No events match your current threshold ({formatCompactUSD(minNotionalUsd)})
                </div>
                <p className="text-xs text-[#8B8D9C]">
                  Waiting for incoming whale trades, transfers or liquidations — or lower the Min Size filter.
                </p>
                {minNotionalUsd > 0 && (
                  <button
                    type="button"
                    onClick={() => setMinNotionalUsd(0)}
                    className="mt-2 px-3 py-1.5 rounded-lg bg-[#191C2B] hover:bg-[#22263A] text-xs text-[#68CDFF] font-semibold cursor-pointer"
                  >
                    Reset to All Events
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-[#080911] text-[#8B8D9C] text-[10px] uppercase tracking-wider border-b border-[#1C1F2E]">
                  <tr>
                    <th className="text-left py-2.5 px-3.5 font-semibold">
                      Event / Pair
                    </th>
                    <th className="text-left py-2.5 px-2.5 font-semibold">
                      Side
                    </th>
                    <th className="text-right py-2.5 px-2.5 font-semibold">
                      Value (USD)
                    </th>
                    <th className="text-right py-2.5 px-2.5 font-semibold">
                      Price / Size
                    </th>
                    <th className="text-left py-2.5 px-2.5 font-semibold">
                      Trader Wallet
                    </th>
                    <th className="text-right py-2.5 px-3.5 font-semibold">
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151825] mono">
                  {filteredEvents.map((ev) => {
                    const isWhale = ev.notionalUsd >= 25_000;
                    const isMidWhale = ev.notionalUsd >= 5_000 && !isWhale;
                    const targetWallet =
                      ev.primaryAddress || ev.primaryAccountId;

                    let leftBorder = "border-l-transparent";
                    let sideBadge =
                      "bg-[#25E58D]/12 text-[#25E58D] border-[#25E58D]/25";
                    let sideLabel: string = ev.side;

                    if (ev.type === "liquidation") {
                      leftBorder = "border-l-[#FF2B54]";
                      sideBadge =
                        "bg-[#FF2B54]/20 text-[#FF6B86] border-[#FF2B54]/40";
                      sideLabel = `LIQ ${ev.side.toUpperCase()}`;
                    } else if (ev.type === "deposit") {
                      leftBorder = "border-l-[#25E58D]";
                      sideBadge =
                        "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35";
                      sideLabel = "DEPOSIT";
                    } else if (ev.type === "withdrawal") {
                      leftBorder = "border-l-[#F6B51E]";
                      sideBadge =
                        "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/35";
                      sideLabel = "WITHDRAW";
                    } else if (ev.side === "Sell") {
                      leftBorder = isWhale
                        ? "border-l-[#F6B51E]"
                        : "border-l-[#FF2B54]/70";
                      sideBadge =
                        "bg-[#FF2B54]/12 text-[#FF6B86] border-[#FF2B54]/25";
                    } else {
                      leftBorder = isWhale
                        ? "border-l-[#F6B51E]"
                        : "border-l-[#25E58D]/70";
                    }

                    return (
                      <tr
                        key={ev.id}
                        className={`border-l-2 ${leftBorder} hover:bg-[#131624] transition ${
                          ev.isFresh ? "tape-row-flash" : ""
                        } ${isWhale ? "bg-[#F6B51E]/[0.04]" : ""}`}
                      >
                        <td className="py-2.5 px-3.5 font-sans">
                          <div className="flex items-center gap-2">
                            <TokenBadge symbol={ev.underlying} size={18} />
                            <div className="min-w-0">
                              <div className="font-semibold text-white flex items-center gap-1.5">
                                <span>{ev.symbol}</span>
                                {isWhale && (
                                  <span className="text-[9px] mono font-bold px-1.5 py-0.2 rounded bg-[#F6B51E]/20 text-[#F6E626] border border-[#F6B51E]/40">
                                    WHALE
                                  </span>
                                )}
                                {ev.source === "ws" && (
                                  <span
                                    className="h-1.5 w-1.5 rounded-full bg-[#25E58D]"
                                    title="Pushed via live WebSocket"
                                  />
                                )}
                              </div>
                              {ev.outcome && (
                                <div className="text-[10px] text-[#FF8CA1] truncate max-w-[140px]">
                                  {ev.outcome}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 px-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${sideBadge}`}
                          >
                            {sideLabel}
                          </span>
                        </td>

                        <td className="py-2.5 px-2.5 text-right">
                          <span
                            className={`font-bold ${
                              isWhale
                                ? "text-[#F6E626] text-[13px]"
                                : isMidWhale
                                  ? "text-white"
                                  : "text-[#DFE0E7]"
                            }`}
                          >
                            {formatUSD(
                              ev.notionalUsd,
                              ev.notionalUsd >= 1000 ? 0 : 2
                            )}
                          </span>
                        </td>

                        <td className="py-2.5 px-2.5 text-right text-[11px]">
                          {ev.type === "deposit" || ev.type === "withdrawal" ? (
                            <span className="text-[#8B8D9C]">
                              {ev.status || "USDT0"}
                            </span>
                          ) : (
                            <div>
                              <div className="text-[#DFE0E7]">
                                {formatPrice(ev.price)}
                              </div>
                              <div className="text-[10px] text-[#676A7C]">
                                {ev.size.toLocaleString("en-US", {
                                  maximumFractionDigits: 4,
                                })}{" "}
                                {ev.underlying}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-2.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectAccount(targetWallet)}
                              className="text-[#68CDFF] hover:text-white hover:underline cursor-pointer text-[11px]"
                              title={`Inspect ${targetWallet}`}
                            >
                              {shortHash(targetWallet)}
                            </button>
                            {ev.isPrimaryMm && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-[#191C2B] text-[#8B8D9C] border border-[#2A2E42]">
                                MM
                              </span>
                            )}
                            {ev.txHash && (
                              <a
                                href={`https://realscan.xyz/tx/${ev.txHash}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[10px] text-[#8B8D9C] hover:text-white"
                                title="View on Realscan"
                              >
                                ↗
                              </a>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3.5 text-right">
                          <div className="text-[11px] text-[#DFE0E7]">
                            {formatTimeAgo(ev.timeMs, nowMs)}
                          </div>
                          <div className="text-[10px] text-[#676A7C]">
                            {formatClock(ev.timeMs)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* RIGHT RAIL (4 COLS): PINNED WHALE HIGHLIGHTS + LIQUIDATIONS & TRANSFERS */}
        <div className="lg:col-span-4 space-y-4">
          {/* Pinned Top Whale Prints */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Biggest Tape Prints
                </h3>
                <p className="text-[11px] text-[#8B8D9C]">
                  Largest trades, deposits &amp; withdrawals in live window
                </p>
              </div>
              <span className="text-[10px] mono px-2 py-0.5 rounded bg-[#F6B51E]/15 text-[#F6E626] border border-[#F6B51E]/30">
                TOP 8
              </span>
            </div>

            <div className="space-y-2">
              {topWhaleHighlights.map((ev) => {
                const wallet = ev.primaryAddress || ev.primaryAccountId;
                return (
                  <div
                    key={`top-${ev.id}`}
                    className="bg-[#080911] border border-[#1B1E2D] hover:border-[#31354D] rounded-lg px-3 py-2 flex items-center justify-between gap-2 transition"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TokenBadge symbol={ev.underlying} size={18} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="font-bold text-white">
                            {ev.symbol}
                          </span>
                          <span
                            className={`text-[10px] font-bold mono ${
                              ev.type === "deposit" || ev.side === "Buy"
                                ? "text-[#25E58D]"
                                : ev.type === "withdrawal"
                                  ? "text-[#FFD268]"
                                  : "text-[#FF6B86]"
                            }`}
                          >
                            {ev.type === "liquidation"
                              ? `LIQ ${ev.side}`
                              : ev.side}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectAccount(wallet)}
                          className="text-[10px] mono text-[#68CDFF] hover:underline cursor-pointer"
                        >
                          {shortHash(wallet)}
                        </button>
                      </div>
                    </div>

                    <div className="text-right mono shrink-0">
                      <div className="text-xs font-bold text-[#F6E626]">
                        {formatUSD(ev.notionalUsd, 0)}
                      </div>
                      <div className="text-[10px] text-[#676A7C]">
                        {formatTimeAgo(ev.timeMs, nowMs)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Dedicated Liquidations & Capital Transfers Spotlight */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Liquidations &amp; Capital Flows
                </h3>
                <p className="text-[11px] text-[#8B8D9C]">
                  USDT0 deposits, withdrawals &amp; backstop liquidations
                </p>
              </div>
              <span className="text-[10px] mono text-[#676A7C]">Live 6s</span>
            </div>

            <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
              {capitalAndLiqFeed.map((ev) => {
                const wallet = ev.primaryAddress || ev.primaryAccountId;
                return (
                  <div
                    key={`cap-${ev.id}`}
                    className="bg-[#080911] border border-[#1B1E2D] rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TokenBadge symbol={ev.underlying} size={16} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.2 rounded mono uppercase ${
                              ev.type === "liquidation"
                                ? "bg-[#FF2B54]/20 text-[#FF6B86]"
                                : ev.type === "deposit"
                                  ? "bg-[#25E58D]/15 text-[#25E58D]"
                                  : "bg-[#F6B51E]/15 text-[#FFD268]"
                            }`}
                          >
                            {ev.type === "liquidation"
                              ? `LIQ ${ev.side}`
                              : ev.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => onInspectAccount(wallet)}
                            className="text-[11px] mono text-[#68CDFF] hover:underline cursor-pointer truncate"
                          >
                            {shortHash(wallet)}
                          </button>
                        </div>
                        <div className="text-[10px] text-[#676A7C] mono flex items-center gap-1.5 mt-0.5">
                          <span>{ev.symbol}</span>
                          <span>•</span>
                          <span>{formatTimeAgo(ev.timeMs, nowMs)}</span>
                          {ev.txHash && (
                            <>
                              <span>•</span>
                              <a
                                href={`https://realscan.xyz/tx/${ev.txHash}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#8B8D9C] hover:text-white"
                              >
                                Realscan ↗
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mono font-bold text-white text-right shrink-0">
                      {formatUSD(ev.notionalUsd, ev.notionalUsd >= 100 ? 0 : 2)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
