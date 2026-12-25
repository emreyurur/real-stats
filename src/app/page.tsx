"use client";

import React, { useEffect, useState, useCallback } from "react";
import { KNOWN_MARKETS, getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";
import LiquidationSniperView from "@/components/LiquidationSniperView";
import SafeExecutionMonitorView from "@/components/SafeExecutionMonitorView";
import WhaleTapeView from "@/components/WhaleTapeView";
import SmartMoneyView from "@/components/SmartMoneyView";
import OrderbookXRayView from "@/components/OrderbookXRayView";
import FundingArbView from "@/components/FundingArbView";
import ProtocolHealthView from "@/components/ProtocolHealthView";
import CapitalFlowsView from "@/components/CapitalFlowsView";
import FollowingAlertsDrawer from "@/components/FollowingAlertsDrawer";
import PortfolioTradingJournal, {
  PortfolioJournalData,
} from "@/components/PortfolioTradingJournal";
import type { TrackedPosition } from "@/app/api/alerts/positions/route";
import {
  AlertSettings,
  DEFAULT_ALERT_SETTINGS,
  FollowedTrader,
  TraderAlertEvent,
  diffTrackedPositions,
  dispatchDiscordWebhook,
  loadAlertLog,
  loadAlertSettings,
  loadFollowedTraders,
  playAlertChime,
  saveAlertLog,
  saveAlertSettings,
  saveFollowedTraders,
  sendDesktopNotification,
} from "@/lib/traderFollowStore";
import TerminalSidebar, {
  MainView,
  NAV_ITEMS,
} from "@/components/TerminalSidebar";
import RealSplashLoader, { RealEmblemMark } from "@/components/RealSplashLoader";
import {
  ExchangeStatsSkeleton,
  PortfolioSkeleton,
} from "@/components/NetworkSkeletons";

const RECENT_WALLETS_KEY = "real_community_recent_wallets_v1";

interface MarketTicker {
  id: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  high24h?: number;
  low24h?: number;
  priceChange24h: number;
  turnover24h: number;
  volume24h?: number;
  openInterestValue: number;
  insuranceAvailable?: number;
  fundingRate: number;
  nextFundingTimeMs?: number;
  maxLeverage: number;
  longOiValue?: number;
  shortOiValue?: number;
}

interface MarketStat {
  marketId: string;
  symbol: string;
  underlying: string;
  volume: number;
  makerVolume: number;
  takerVolume: number;
  fillsCount: number;
  realisedPnl: number;
  fees: number;
}

interface LivePosition {
  accountId?: string;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: string;
  size: number;
  entryPrice: number;
  markPrice: number;
  liqPrice: number;
  notionalValue: number;
  marginAllocated?: number;
  unrealisedPnl: number;
  realisedPnl?: number;
  marginMode: string;
}

interface HistoricPosition {
  marketId: string;
  symbol: string;
  underlying: string;
  direction: string;
  status: string;
  tradedVolume: number;
  tradedTurnover: number;
  entryPrice: number;
  closePrice: number;
  realisedPnl: number;
  updatedAtMs: number;
}

interface FillItem {
  id: string;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: string;
  orderType: string;
  isMaker: boolean;
  price: number;
  volume: number;
  filledValue: number;
  fee: number;
  realisedPnl: number;
  tradeContext: string;
  createdAtMs: number;
}

interface DepositItem {
  id: string;
  txDigest: string;
  amount: number;
  depositedAtMs: number;
}

interface FundingItem {
  id: string;
  symbol: string;
  underlying: string;
  payment: number;
  rate: number;
  side: string;
  size: number;
  updatedAtMs: number;
}

interface GlobalTradeItem {
  id: string;
  symbol: string;
  underlying: string;
  side: string;
  price: number;
  volume: number;
  notional: number;
  buyerAccountId?: string;
  sellerAccountId?: string;
  createdAtMs: number;
}

interface GlobalLiquidationItem {
  id: number | string;
  accountId: string;
  symbol: string;
  underlying: string;
  size: number;
  estValue: number;
  status: string;
  createdAtMs: number;
}

interface TopTraderItem {
  id: string;
  address: string;
  equity: number;
  realisedPnl: number;
  unrealisedPnl: number;
  totalPnl: number;
}

interface TraderVolumeEntry {
  rank: number;
  accountId: string;
  address: string;
  totalVolume: number;
  makerVolume: number;
  takerVolume: number;
  makerRatio: number;
  fillsCount: number;
  totalFees: number;
  equity: number;
  realisedPnl: number;
  unrealisedPnl: number;
  totalPnl: number;
  activeDays: number;
  volumeSharePct: number;
  percentile: number;
}

interface OpenOrderItem {
  id: string;
  marketId: string;
  symbol: string;
  underlying: string;
  side: "Buy" | "Sell";
  orderKind: "Limit" | "SL" | "TP" | "Trigger";
  status: string;
  price: number;
  markPrice: number;
  remainingQty: number;
  orderValue: number;
  positionPct: number | null;
  reduceOnly: boolean;
  postOnly: boolean;
  triggerCondition: string;
  referencePrice: string;
  createdAtMs: number;
}

interface StatsResponse {
  found: boolean;
  account?: {
    id: string;
    address: string;
    accountObjectId: string;
    createdAtMs: number;
    equity: number;
    availableBalance: number;
    marginAllocated: number;
    realisedPnl: number;
    unrealisedPnl: number;
    totalPnl: number;
    roiPct: number;
  };
  stats?: {
    airdropScore: number;
    tier: "S" | "A" | "B" | "C";
    volumeRank: number;
    totalRankedTraders: number;
    volumePercentile: number;
    volumeSharePct: number;
    volumeToNextRank: number;
    totalVolume: number;
    makerVolume: number;
    takerVolume: number;
    makerRatio: number;
    totalFees: number;
    fillsCount: number;
    makerFillsCount: number;
    takerFillsCount: number;
    totalDeposits: number;
    depositsCount: number;
    totalWithdrawals: number;
    withdrawalsCount: number;
    netDeposits: number;
    openPositionsCount: number;
    openInterestHeld: number;
    closedPositionsCount: number;
    closedTurnover: number;
    winRate: number;
    winningPositions: number;
    fundingCount: number;
    netFunding: number;
    liquidationsCount: number;
    activeDays: number;
    activeWeeks: number;
    marketsTradedCount: number;
    totalMarketsCount: number;
  };
  marketBreakdown?: MarketStat[];
  livePositions?: LivePosition[];
  historicPositions?: HistoricPosition[];
  recentFills?: FillItem[];
  deposits?: DepositItem[];
  fundingPayments?: FundingItem[];
  openOrders?: OpenOrderItem[];
  journal?: PortfolioJournalData;
  exchange?: {
    tvl: number;
    maxTvl: number;
    tvlUtilizationPct: number;
    turnover24h: number;
    openInterest: number;
    insuranceFund: number;
    cooldownCount: number;
    cooldownTotal: number;
    totalLongOi: number;
    totalShortOi: number;
    longShortRatioPct: number;
    openPositionsCount: number;
    globalLongCount: number;
    globalShortCount: number;
    markets: MarketTicker[];
    whalePositions: LivePosition[];
    recentGlobalTrades: GlobalTradeItem[];
    recentGlobalLiquidations: GlobalLiquidationItem[];
    topTraders: TopTraderItem[];
    volumeLeaderboard?: {
      totalTraders: number;
      totalExchangeUserVolume: number;
      entries: TraderVolumeEntry[];
    };
  };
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
  if (Math.abs(val) >= 1_000_000) {
    return `$${(val / 1_000_000).toFixed(2)}M`;
  }
  if (Math.abs(val) >= 10_000) {
    return `$${(val / 1_000).toFixed(1)}K`;
  }
  return formatUSD(val, 2);
}

function formatPrice(val: number): string {
  if (!val) return "$0.00";
  if (val >= 1000) {
    return `$${val.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (val >= 10) {
    return `$${val.toFixed(3)}`;
  }
  return `$${val.toFixed(4)}`;
}

function shortHash(hash?: string): string {
  if (!hash) return "-";
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 6)}...${hash.slice(-4)}`;
}

function formatTime(ms?: number): string {
  if (!ms) return "-";
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function TokenIcon({
  symbol,
  size = 24,
}: {
  symbol: string;
  size?: number;
}) {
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

export default function RealStatsPage() {
  const [network, setNetwork] = useState<RealNetwork>("mainnet");
  const [switchingNetwork, setSwitchingNetwork] = useState(false);
  const [mainView, setMainView] = useState<MainView>("exchange");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [followedTraders, setFollowedTraders] = useState<FollowedTrader[]>([]);
  const [alertSettings, setAlertSettings] = useState<AlertSettings>(DEFAULT_ALERT_SETTINGS);
  const [traderAlerts, setTraderAlerts] = useState<TraderAlertEvent[]>([]);
  const [alertToasts, setAlertToasts] = useState<TraderAlertEvent[]>([]);
  const [followedLivePositions, setFollowedLivePositions] = useState<TrackedPosition[]>([]);
  const prevTrackedPosRef = React.useRef<Map<string, TrackedPosition>>(new Map());
  const hasSeededTrackedPosRef = React.useRef<boolean>(false);
  const [searchInput, setSearchInput] = useState("");
  const [recentWallets, setRecentWallets] = useState<string[]>([]);
  const [data, setData] = useState<StatsResponse | null>(null);
  const [liveMarkets, setLiveMarkets] = useState<MarketTicker[]>([]);
  const [loading, setLoading] = useState(true);
  const [walletLoading, setWalletLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "positions" | "orders" | "history" | "fills" | "transfers" | "ranking"
  >("positions");
  const [exchangeTab, setExchangeTab] = useState<
    "volume" | "whales" | "leaderboard" | "trades" | "liquidations"
  >("volume");
  const [rankFilterQuery, setRankFilterQuery] = useState("");
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const tickerRef = React.useRef<HTMLDivElement | null>(null);
  const isTickerHovered = React.useRef(false);
  const networkRef = React.useRef<RealNetwork>("mainnet");
  const liveMarketsRef = React.useRef<MarketTicker[]>([]);

  useEffect(() => {
    liveMarketsRef.current = liveMarkets;
  }, [liveMarkets]);

  const netCfg = getNetworkConfig(network);

  useEffect(() => {
    networkRef.current = network;
  }, [network]);

  // Hydrate followed traders, alert settings & alert history from localStorage
  useEffect(() => {
    setFollowedTraders(loadFollowedTraders());
    setAlertSettings(loadAlertSettings());
    setTraderAlerts(loadAlertLog());
  }, []);

  const isFollowingTrader = useCallback(
    (accountId: string) => {
      const lower = accountId.toLowerCase();
      return followedTraders.some(
        (t) => t.network === network && t.accountId.toLowerCase() === lower
      );
    },
    [followedTraders, network]
  );

  const handleToggleFollow = useCallback(
    (trader: { accountId: string; address: string; label?: string }) => {
      const lower = trader.accountId.toLowerCase();
      setFollowedTraders((prev) => {
        const exists = prev.some(
          (t) => t.network === network && t.accountId.toLowerCase() === lower
        );
        const next = exists
          ? prev.filter(
              (t) => !(t.network === network && t.accountId.toLowerCase() === lower)
            )
          : [
              {
                accountId: trader.accountId,
                address: trader.address || "",
                label: trader.label || "",
                network,
                followedAtMs: Date.now(),
              },
              ...prev,
            ].slice(0, 25);
        saveFollowedTraders(next);
        return next;
      });
    },
    [network]
  );

  const handleUnfollowTrader = useCallback(
    (accountId: string) => {
      const lower = accountId.toLowerCase();
      setFollowedTraders((prev) => {
        const next = prev.filter(
          (t) => !(t.network === network && t.accountId.toLowerCase() === lower)
        );
        saveFollowedTraders(next);
        return next;
      });
    },
    [network]
  );

  const handleAddManualTrader = useCallback(
    async (
      walletOrId: string,
      label: string
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(
          `/api/alerts/positions?accounts=${encodeURIComponent(
            walletOrId
          )}&net=${network}`,
          { cache: "no-store" }
        );
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        const json = await res.json();
        const resolved = json?.resolvedMap?.[walletOrId.toLowerCase()];
        if (!resolved?.accountId) {
          return {
            ok: false,
            error: `Account not found on ${getNetworkConfig(network).label}.`,
          };
        }
        setFollowedTraders((prev) => {
          const filtered = prev.filter(
            (t) =>
              !(
                t.network === network &&
                t.accountId.toLowerCase() === resolved.accountId.toLowerCase()
              )
          );
          const next: FollowedTrader[] = [
            {
              accountId: resolved.accountId,
              address: resolved.address || walletOrId,
              label,
              network,
              followedAtMs: Date.now(),
            },
            ...filtered,
          ].slice(0, 25);
          saveFollowedTraders(next);
          return next;
        });
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.message || "Failed to resolve wallet" };
      }
    },
    [network]
  );

  const handleUpdateAlertSettings = useCallback((partial: Partial<AlertSettings>) => {
    setAlertSettings((prev) => {
      const next = { ...prev, ...partial };
      saveAlertSettings(next);
      return next;
    });
  }, []);

  const triggerAlertEvents = useCallback(
    async (events: TraderAlertEvent[]) => {
      if (events.length === 0) return;
      setTraderAlerts((prev) => {
        const next = [...events, ...prev].slice(0, 60);
        saveAlertLog(next);
        return next;
      });
      setAlertToasts((prev) => [...events, ...prev].slice(0, 4));
      for (const ev of events) {
        setTimeout(() => {
          setAlertToasts((prev) => prev.filter((t) => t.id !== ev.id));
        }, 7000);
      }
      if (alertSettings.soundEnabled) {
        playAlertChime(events[0].kind, events[0].direction);
      }
      if (alertSettings.desktopEnabled) {
        for (const ev of events) sendDesktopNotification(ev);
      }
      if (alertSettings.discordWebhookUrl.trim()) {
        for (const ev of events) {
          await dispatchDiscordWebhook(alertSettings.discordWebhookUrl, ev);
        }
      }
    },
    [alertSettings]
  );

  const handleSendTestAlert = useCallback(async () => {
    const netFollowed = followedTraders.filter((t) => t.network === network);
    const sampleTrader = netFollowed[0];
    const sampleMkt = liveMarkets[0];
    const markPx = sampleMkt?.markPrice || 48000;
    const ev: TraderAlertEvent = {
      id: `test:${Date.now()}`,
      kind: "TEST",
      network,
      accountId: sampleTrader?.accountId || "0x88735b7c00000000000000000000000000002c84",
      address: sampleTrader?.address || "0x88735b7c00000000000000000000000000002c84",
      traderLabel: sampleTrader?.label || "Smart #1",
      symbol: sampleMkt?.symbol || "BTC-USDT",
      underlying: sampleMkt?.underlying || "BTC",
      direction: "Long",
      notionalValue: 50000,
      deltaNotional: 50000,
      entryPrice: markPx,
      markPrice: markPx,
      timestampMs: Date.now(),
      read: false,
    };

    setTraderAlerts((prev) => {
      const next = [ev, ...prev].slice(0, 60);
      saveAlertLog(next);
      return next;
    });
    setAlertToasts((prev) => [ev, ...prev].slice(0, 4));
    setTimeout(() => {
      setAlertToasts((prev) => prev.filter((t) => t.id !== ev.id));
    }, 7000);

    if (alertSettings.soundEnabled) {
      playAlertChime("OPENED", "Long");
    }
    if (alertSettings.desktopEnabled) {
      sendDesktopNotification(ev);
    }
    let webhookMsg: string | undefined;
    if (alertSettings.discordWebhookUrl.trim()) {
      const wh = await dispatchDiscordWebhook(alertSettings.discordWebhookUrl, ev);
      webhookMsg = wh.ok ? "Discord webhook sent" : `Webhook err: ${wh.error}`;
    }
    return { ok: true, webhookMsg };
  }, [followedTraders, network, liveMarkets, alertSettings]);

  // Global direct-CORS live position watcher (0 Vercel invocations; falls back to /api/alerts/positions on CORS error)
  useEffect(() => {
    const netFollowed = followedTraders.filter((t) => t.network === network);
    hasSeededTrackedPosRef.current = false;
    prevTrackedPosRef.current = new Map();

    if (netFollowed.length === 0) {
      setFollowedLivePositions([]);
      return;
    }

    let cancelled = false;
    const apiBase = getNetworkConfig(network).apiBase;
    const followedByAcc = new Map<string, FollowedTrader>();
    for (const t of netFollowed) {
      followedByAcc.set(t.accountId.toLowerCase(), t);
    }
    const accountParam = netFollowed.map((t) => t.accountId).join(",");

    const fetchDirectPositions = async (): Promise<TrackedPosition[] | null> => {
      try {
        const res = await fetch(
          `${apiBase}/positions/live?f[account_ids]=${encodeURIComponent(
            accountParam
          )}&p[s]=500`,
          { cache: "no-store" }
        );
        if (!res.ok) return null;
        const json = await res.json();
        const rawPos = Array.isArray(json) ? json : json?.data || [];
        const marketById = new Map(liveMarketsRef.current.map((m) => [m.id, m]));

        return rawPos
          .map((p: any) => {
            const lm = marketById.get(p.market_id);
            const known = KNOWN_MARKETS[p.market_id];
            const symbol = lm?.symbol || known?.symbol || "UNKNOWN";
            const underlying =
              lm?.underlying || known?.underlying || symbol.split("-")[0];
            const size = parseFloat(p.size || "0") || 0;
            const markPrice =
              parseFloat(p.live_values?.mark_price || "0") ||
              lm?.markPrice ||
              0;
            const notionalValue =
              parseFloat(p.live_values?.notional_value || "0") ||
              size * markPrice;
            return {
              key: `${String(p.account_id).toLowerCase()}:${p.market_id}`,
              accountId: String(p.account_id),
              marketId: String(p.market_id),
              symbol,
              underlying,
              direction: (p.direction === "Short" ? "Short" : "Long") as
                | "Long"
                | "Short",
              size,
              notionalValue,
              entryPrice: parseFloat(p.average_entry_price || "0") || 0,
              markPrice,
              liqPrice:
                parseFloat(p.live_values?.estimated_liquidation_price || "0") ||
                0,
              unrealisedPnl:
                parseFloat(p.live_values?.unrealised_pnl || "0") || 0,
              marginMode: String(p.current_margin_mode || "Cross"),
              updatedAtMs: Number(p.updated_at_ms || p.created_at_ms || Date.now()),
            };
          })
          .filter((p: TrackedPosition) => p.size > 0 && p.notionalValue > 0);
      } catch {
        return null;
      }
    };

    const pollPositions = async () => {
      try {
        let positions = await fetchDirectPositions();
        if (positions === null && !cancelled) {
          // Fallback to Next.js API route only if direct CORS call fails
          const res = await fetch(
            `/api/alerts/positions?accounts=${encodeURIComponent(
              accountParam
            )}&net=${network}`,
            { cache: "no-store" }
          );
          if (!res.ok || cancelled) return;
          const json = await res.json();
          positions = Array.isArray(json?.positions) ? json.positions : [];
        }
        if (cancelled || !positions) return;
        setFollowedLivePositions(positions);

        if (hasSeededTrackedPosRef.current) {
          const newEvents = diffTrackedPositions(
            prevTrackedPosRef.current,
            positions,
            followedByAcc,
            network
          );
          if (newEvents.length > 0) {
            triggerAlertEvents(newEvents);
          }
        } else {
          hasSeededTrackedPosRef.current = true;
        }

        const nextMap = new Map<string, TrackedPosition>();
        for (const p of positions) nextMap.set(p.key, p);
        prevTrackedPosRef.current = nextMap;
      } catch {
        // silent poll retry
      }
    };

    pollPositions();
    const id = setInterval(pollPositions, 8_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [followedTraders, network, triggerAlertEvents]);

  const saveRecentWallet = useCallback((wallet: string) => {
    const clean = wallet.trim();
    if (!clean) return;
    setRecentWallets((prev) => {
      const next = [clean, ...prev.filter((w) => w.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
      try {
        localStorage.setItem(RECENT_WALLETS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  const fetchExchangeOverview = useCallback(
    async (targetNet: RealNetwork, isSwitch = false) => {
      if (isSwitch) setSwitchingNetwork(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/stats?net=${targetNet}`, {
          cache: "no-store",
        });
        const json: StatsResponse = await res.json();
        if (networkRef.current !== targetNet) return;
        if (json.exchange?.markets) {
          setLiveMarkets(json.exchange.markets);
        }
        setData(json);
      } catch {
        if (networkRef.current === targetNet) {
          setError(`Failed to load ${getNetworkConfig(targetNet).label} telemetry.`);
        }
      } finally {
        if (networkRef.current === targetNet) {
          setLoading(false);
          setSwitchingNetwork(false);
        }
      }
    },
    []
  );

  const fetchStats = useCallback(
    async (query: string, targetNet?: RealNetwork) => {
      const clean = query.trim();
      if (!clean) return;
      const activeNet = targetNet || networkRef.current;
      setWalletLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/stats?q=${encodeURIComponent(clean)}&net=${activeNet}`,
          { cache: "no-store" }
        );
        const json: StatsResponse = await res.json();
        if (networkRef.current !== activeNet) return;
        if (json.exchange?.markets) {
          setLiveMarkets(json.exchange.markets);
        }
        if (!res.ok || !json.found) {
          setError(
            `Account not found on ${getNetworkConfig(activeNet).label}. Check the wallet address or Account ID.`
          );
          setData((prev) => ({
            ...json,
            exchange: json.exchange || prev?.exchange,
          }));
        } else {
          setData(json);
          const resolvedAddr = json.account?.address || clean;
          saveRecentWallet(resolvedAddr);
          if (typeof window !== "undefined") {
            const url = new URL(window.location.href);
            url.searchParams.set("wallet", resolvedAddr);
            if (activeNet === "testnet") url.searchParams.set("net", "testnet");
            else url.searchParams.delete("net");
            window.history.replaceState({}, "", url.toString());
          }
        }
      } catch {
        if (networkRef.current === activeNet) {
          setError("Failed to load wallet stats.");
        }
      } finally {
        if (networkRef.current === activeNet) {
          setLoading(false);
          setWalletLoading(false);
          setSwitchingNetwork(false);
        }
      }
    },
    [saveRecentWallet]
  );

  const handleSwitchNetwork = useCallback(
    (nextNet: RealNetwork) => {
      if (nextNet === network) return;
      networkRef.current = nextNet;
      setNetwork(nextNet);
      setSwitchingNetwork(true);
      setError(null);

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (nextNet === "testnet") url.searchParams.set("net", "testnet");
        else url.searchParams.delete("net");
        window.history.replaceState({}, "", url.toString());
      }

      if (mainView === "portfolio" && searchInput.trim()) {
        fetchStats(searchInput, nextNet);
      } else {
        // Clear stale previous-network account while keeping smooth skeleton
        setData((prev) => (prev ? { found: false, exchange: prev.exchange } : null));
        fetchExchangeOverview(nextNet, true);
      }
    },
    [network, mainView, searchInput, fetchStats, fetchExchangeOverview]
  );

  useEffect(() => {
    try {
      const raw = localStorage.getItem(RECENT_WALLETS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentWallets(parsed.filter((x) => typeof x === "string").slice(0, 5));
        }
      }
    } catch {
      // ignore
    }

    let initialNet: RealNetwork = "mainnet";
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      initialNet = parseNetwork(params.get("net"));
      networkRef.current = initialNet;
      setNetwork(initialNet);
      const urlWallet = (params.get("wallet") || params.get("q") || "").trim();
      if (urlWallet) {
        setSearchInput(urlWallet);
        setMainView("portfolio");
        fetchStats(urlWallet, initialNet);
        return;
      }
    }
    fetchExchangeOverview(initialNet, false);
  }, [fetchExchangeOverview, fetchStats]);

  // Fast live price ticker polling (every 3 seconds directly from active REAL Indexer)
  useEffect(() => {
    const apiBase = getNetworkConfig(network).apiBase;
    const updateTickers = async () => {
      try {
        const res = await fetch(`${apiBase}/markets/tickers?p[s]=100`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = await res.json();
        const list = Array.isArray(json) ? json : json?.data || [];
        if (list.length > 0) {
          setLiveMarkets((prev) =>
            prev.map((m) => {
              const found = list.find(
                (t: any) => t.market_id === m.id || t.symbol === m.symbol
              );
              if (!found) return m;
              return {
                ...m,
                markPrice:
                  parseFloat(found.mark_price || found.last_traded_price || "0") ||
                  m.markPrice,
                high24h: parseFloat(found.high_price_24h || "0") || m.high24h,
                low24h: parseFloat(found.low_price_24h || "0") || m.low24h,
                priceChange24h:
                  (parseFloat(found.price_change_24h || "0") || 0) * 100,
                turnover24h:
                  parseFloat(found.turnover_24h || "0") || m.turnover24h,
                openInterestValue:
                  parseFloat(found.open_interest_value || "0") ||
                  m.openInterestValue,
                fundingRate:
                  (parseFloat(found.perp_next_funding_rate || "0") || 0) * 100,
              };
            })
          );
        }
      } catch {
        // silent fallback
      }
    };
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      updateTickers();
    }, 4000);
    const onVisible = () => {
      if (!document.hidden) updateTickers();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [network]);

  // 60fps continuous horizontal ticker slider
  useEffect(() => {
    let offset = 0;
    let frameId: number;

    const step = () => {
      const el = tickerRef.current;
      if (el && !isTickerHovered.current) {
        offset -= 0.65;
        const halfWidth = el.scrollWidth / 2;
        if (halfWidth > 0 && Math.abs(offset) >= halfWidth) {
          offset += halfWidth;
        }
        el.style.transform = `translate3d(${offset}px, 0, 0)`;
      }
      frameId = requestAnimationFrame(step);
    };

    frameId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameId);
  }, [liveMarkets.length]);

  const handleCopy = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 1800);
  };

  const inspectAccount = (targetHash?: string) => {
    if (!targetHash) return;
    setSearchInput(targetHash);
    setMainView("portfolio");
    fetchStats(targetHash);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const acc = data?.account;
  const stats = data?.stats;
  const exchange = data?.exchange;
  const markets = liveMarkets.length > 0 ? liveMarkets : exchange?.markets || [];
  const breakdown = data?.marketBreakdown || [];

  const marketCards = markets.map((m) => {
    const userStat = breakdown.find(
      (b) => b.marketId === m.id || b.symbol === m.symbol
    );
    return {
      ...m,
      userVolume: userStat?.volume || 0,
      userMakerVolume: userStat?.makerVolume || 0,
      userFills: userStat?.fillsCount || 0,
      userPnl: userStat?.realisedPnl || 0,
    };
  });

  const tierColors: Record<string, string> = {
    S: "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/30",
    A: "bg-[#356BF8]/15 text-[#68CDFF] border-[#356BF8]/30",
    B: "bg-[#F6B51E]/15 text-[#FFD268] border-[#F6B51E]/30",
    C: "bg-white/10 text-[#B0B1BD] border-white/15",
  };

  const currentNav =
    NAV_ITEMS.find((i) => i.id === mainView) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-[#05060C] text-[#F4F4F7] overflow-x-clip">
      {/* Modern Trading Sidebar + Mobile Drawer + Mobile Bottom Bar */}
      <TerminalSidebar
        mainView={mainView}
        onSelectView={(view) => {
          setMainView(view);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        network={network}
        onSwitchNetwork={handleSwitchNetwork}
        mobileOpen={mobileSidebarOpen}
        onOpenMobile={() => setMobileSidebarOpen(true)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        marketsCount={markets.length}
      />

      {/* Right Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Top Infinite Marquee Ticker Bar */}
        {markets.length > 0 && (
          <div
            className="h-9 border-b border-[#1C1E2A] bg-[#080911] flex flex-row items-center overflow-hidden relative select-none"
            onMouseEnter={() => {
              isTickerHovered.current = true;
            }}
            onMouseLeave={() => {
              isTickerHovered.current = false;
            }}
          >
            {/* Scrolling Pairs Track */}
            <div className="flex-1 min-w-0 overflow-hidden h-full flex items-center relative">
              <div
                ref={tickerRef}
                className="flex flex-row flex-nowrap items-center w-max will-change-transform"
              >
                {[...markets, ...markets, ...markets, ...markets].map((m, idx) => {
                  const isUp = m.priceChange24h >= 0;
                  return (
                    <div
                      key={`${m.id}-${idx}`}
                      className="inline-flex flex-row items-center gap-2.5 px-4 sm:px-5 border-r border-[#181B28] text-xs whitespace-nowrap shrink-0"
                    >
                      <TokenIcon symbol={m.underlying} size={16} />
                      <span className="font-semibold text-[#DFE0E7]">
                        {m.symbol}
                      </span>
                      <span className="mono text-[#F4F4F7] font-medium">
                        {formatPrice(m.markPrice)}
                      </span>
                      <span
                        className={`mono text-[11px] font-medium px-1.5 py-0.5 rounded ${
                          isUp
                            ? "bg-[#25E58D]/10 text-[#25E58D]"
                            : "bg-[#FF2B54]/10 text-[#FF2B54]"
                        }`}
                      >
                        {isUp ? "+" : ""}
                        {m.priceChange24h.toFixed(2)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Pinned Protocol Stats */}
            {exchange && (
              <div className="hidden xl:flex items-center gap-4 px-4 h-full bg-[#080911] border-l border-[#1C1E2A] text-[11px] text-[#8B8D9C] shrink-0 z-10">
                <span>
                  TVL{" "}
                  <strong className="mono text-[#F4F4F7]">
                    {formatCompactUSD(exchange.tvl)}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  24h Vol{" "}
                  <strong className="mono text-[#F4F4F7]">
                    {formatCompactUSD(exchange.turnover24h)}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  OI{" "}
                  <strong className="mono text-[#F4F4F7]">
                    {formatCompactUSD(exchange.openInterest)}
                  </strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Sleek Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-[#1A1D2B] bg-[#05060C]/92 backdrop-blur-md">
          <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-2.5 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
            {/* Left: Mobile Drawer Trigger + Logo + Network | Desktop Active View Header */}
            <div className="flex items-center justify-between md:justify-start gap-3 min-w-0">
              <div className="flex items-center gap-2.5 lg:hidden min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(true)}
                  aria-label="Open navigation menu"
                  className="w-9 h-9 rounded-lg bg-[#0C0D16] hover:bg-[#151828] border border-[#222536] flex items-center justify-center text-[#DFE0E7] shrink-0 transition cursor-pointer"
                >
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <line x1="4" y1="6" x2="20" y2="6" />
                    <line x1="4" y1="12" x2="20" y2="12" />
                    <line x1="4" y1="18" x2="20" y2="18" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => setMainView("exchange")}
                  className="cursor-pointer flex items-center shrink-0"
                  title={`${netCfg.label} Analytics`}
                >
                  <img
                    src="/real-logo.svg"
                    alt="REAL"
                    className="h-[18px] w-auto select-none"
                  />
                </button>
              </div>

              {/* Mobile / Tablet Compact Network Switcher */}
              <div
                className="inline-flex lg:hidden items-center bg-[#0C0D16] p-0.5 rounded-lg border border-[#222536] shrink-0"
                role="group"
                aria-label="Mobile network selector"
              >
                <button
                  type="button"
                  onClick={() => handleSwitchNetwork("mainnet")}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                    network === "mainnet"
                      ? "bg-[#191D2E] text-white border border-[#2E3450]"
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
                  onClick={() => handleSwitchNetwork("testnet")}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                    network === "testnet"
                      ? "bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/35"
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

              {/* Desktop Active View Context Breadcrumb */}
              <div className="hidden lg:flex items-center gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="text-sm font-bold text-white tracking-tight truncate">
                      {currentNav.label}
                    </h1>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold mono ${
                        network === "mainnet"
                          ? "bg-[#25E58D]/10 text-[#25E58D] border border-[#25E58D]/25"
                          : "bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/30"
                      }`}
                    >
                      {netCfg.shortLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#676A7C] truncate">
                    {currentNav.subtitle}
                  </p>
                </div>
              </div>
            </div>

            {/* Right: Alerts Hub Bell + Global Search Wallet / Account ID */}
            <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!searchInput.trim()) return;
                  setMainView("portfolio");
                  fetchStats(searchInput);
                }}
                className="flex items-center gap-2 flex-1 md:w-[310px] xl:w-[360px]"
              >
                <div className="relative flex-1 min-w-0">
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={`Search ${netCfg.shortLabel} wallet or Account ID (0x...)`}
                    className="w-full bg-[#0C0D16] border border-[#242738] focus:border-[#356BF8] rounded-lg pl-3.5 pr-8 py-2 text-xs text-[#F4F4F7] placeholder-[#676A7C] mono focus:outline-none transition"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#676A7C] hover:text-white text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={walletLoading || !searchInput.trim()}
                  className="px-3.5 py-2 rounded-lg bg-[#F4F4F7] hover:bg-white text-[#05060C] font-semibold text-xs transition shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {walletLoading ? "Searching..." : "Search"}
                </button>
              </form>

              {/* Trader Alerts & Following Hub Button */}
              {(() => {
                const netFollowCount = followedTraders.filter(
                  (t) => t.network === network
                ).length;
                const unreadCount = traderAlerts.filter(
                  (a) => a.network === network && !a.read
                ).length;
                return (
                  <button
                    type="button"
                    onClick={() => setAlertsDrawerOpen(true)}
                    title="Trader Alerts & Following Hub"
                    aria-label="Open trader alerts and following hub"
                    className={`relative h-[34px] px-2.5 rounded-lg border flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shrink-0 ${
                      netFollowCount > 0 || unreadCount > 0
                        ? "bg-[#141828] border-[#2E3656] text-white hover:border-[#356BF8]"
                        : "bg-[#0C0D16] border-[#242738] text-[#8B8D9C] hover:text-white hover:border-[#356BF8]"
                    }`}
                  >
                    <svg
                      className="w-4 h-4 shrink-0"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    </svg>
                    <span className="hidden sm:inline text-[11px]">
                      Alerts
                    </span>
                    {netFollowCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded bg-[#1E243C] text-[#DFE0E7] text-[10px] mono font-bold">
                        {netFollowCount}
                      </span>
                    )}
                    {unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#25E58D] text-[#05060C] text-[9.5px] font-extrabold mono flex items-center justify-center">
                        {unreadCount > 9 ? "9+" : unreadCount}
                      </span>
                    )}
                  </button>
                );
              })()}
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-6 space-y-6 min-w-0">
          {/* ==================== VIEW -7: PROTOCOL HEALTH & 3-LAYER INSURANCE ==================== */}
          {mainView === "protocol-health" && (
            <ProtocolHealthView
              network={network}
              onSelectWallet={inspectAccount}
            />
          )}

          {/* ==================== VIEW -6: CAPITAL FLOWS, TVL & USER GROWTH ==================== */}
          {mainView === "capital-flows" && (
            <CapitalFlowsView
              network={network}
              onSelectWallet={inspectAccount}
              isFollowed={isFollowingTrader}
              onToggleFollow={handleToggleFollow}
            />
          )}

          {/* ==================== VIEW -5: 8-VENUE FUNDING RATE & CARRY ARBITRAGE ==================== */}
          {mainView === "funding-arb" && (
            <FundingArbView network={network} />
          )}

          {/* ==================== VIEW -4: L3 ORDERBOOK X-RAY & TP/SL RADAR ==================== */}
          {mainView === "orderbook-xray" && (
            <OrderbookXRayView
              onInspectAccount={inspectAccount}
              network={network}
            />
          )}

          {/* ==================== VIEW -3: SMART MONEY CONSENSUS & REKT HALL OF FAME ==================== */}
          {mainView === "smart-money" && (
            <SmartMoneyView
              onInspectAccount={inspectAccount}
              network={network}
              isFollowing={isFollowingTrader}
              onToggleFollow={handleToggleFollow}
            />
          )}

          {/* ==================== VIEW -2: LIVE WHALE & LIQUIDATION TAPE ==================== */}
          {mainView === "whales" && (
            <WhaleTapeView onInspectAccount={inspectAccount} network={network} />
          )}

        {/* ==================== VIEW -1: SAFE EXECUTION MONITOR ==================== */}
        {mainView === "execution" && (
          <SafeExecutionMonitorView network={network} />
        )}

        {/* ==================== VIEW 0: LIQUIDATION HEATMAP & SNIPER ==================== */}
        {mainView === "liquidations" && (
          <LiquidationSniperView
            onInspectAccount={inspectAccount}
            network={network}
          />
        )}

        {/* ==================== VIEW 1: EXCHANGE GLOBAL STATS ==================== */}
        {mainView === "exchange" && loading && !exchange && (
          <RealSplashLoader
            title={`Syncing ${netCfg.label}`}
            subtitle="Loading live markets, open interest, volume rankings & protocol telemetry..."
          />
        )}

        {mainView === "exchange" && switchingNetwork && (
          <ExchangeStatsSkeleton />
        )}

        {mainView === "exchange" && !switchingNetwork && exchange && (
          <div className="space-y-6">
            {/* Global Protocol KPI Cards (6 Cards) */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {/* 1. TVL & Vault Capacity */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Total Value Locked (TVL)</span>
                  <div className="flex items-center gap-1 text-[11px] text-[#DFE0E7] mono">
                    <TokenIcon symbol="USDT0" size={14} />
                    <span>USDT0</span>
                  </div>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {formatUSD(exchange.tvl)}
                </div>
                <div className="mt-2.5">
                  <div className="h-1.5 w-full rounded-full bg-[#191C2B] overflow-hidden">
                    <div
                      className="h-full bg-[#25E58D] rounded-full"
                      style={{
                        width: `${Math.min(100, exchange.tvlUtilizationPct)}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-[#8B8D9C] mt-1 mono">
                    <span>{exchange.tvlUtilizationPct.toFixed(1)}% Cap</span>
                    <span>Max: {formatCompactUSD(exchange.maxTvl)}</span>
                  </div>
                </div>
              </div>

              {/* 2. 24h Exchange Turnover */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>24h Volume</span>
                  <span className="mono text-[11px] text-[#68CDFF]">
                    {markets.length} Perp Markets
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {formatUSD(exchange.turnover24h)}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Top Pair</span>
                  <span className="text-[#DFE0E7]">
                    {markets[0]?.symbol || "-"} (
                    {formatCompactUSD(markets[0]?.turnover24h || 0)})
                  </span>
                </div>
              </div>

              {/* 3. Open Interest & Long/Short Skew */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Open Interest</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {exchange.openPositionsCount} Active Pos
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {formatUSD(exchange.openInterest)}
                </div>
                <div className="mt-2.5">
                  <div className="h-1.5 w-full rounded-full bg-[#FF2B54] overflow-hidden flex">
                    <div
                      className="h-full bg-[#25E58D]"
                      style={{ width: `${exchange.longShortRatioPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] mt-1 mono">
                    <span className="text-[#25E58D]">
                      Long {exchange.longShortRatioPct.toFixed(1)}%
                    </span>
                    <span className="text-[#FF2B54]">
                      Short {(100 - exchange.longShortRatioPct).toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>

              {/* 4. Long vs Short OI Breakdown */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Long vs Short Value</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {exchange.globalLongCount}L / {exchange.globalShortCount}S
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-1">
                  <div>
                    <div className="text-[10px] text-[#8B8D9C]">Long OI</div>
                    <div className="text-base sm:text-lg font-bold text-[#25E58D] mono">
                      {formatCompactUSD(exchange.totalLongOi)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-[#8B8D9C]">Short OI</div>
                    <div className="text-base sm:text-lg font-bold text-[#FF2B54] mono">
                      {formatCompactUSD(exchange.totalShortOi)}
                    </div>
                  </div>
                </div>
              </div>

              {/* 5. Insurance Fund */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Insurance Fund</span>
                  <span className="mono text-[11px] text-[#25E58D]">Active</span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {formatUSD(exchange.insuranceFund)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Recent Liquidations</span>
                  <span className="text-[#DFE0E7]">
                    {exchange.recentGlobalLiquidations.length}
                  </span>
                </div>
              </div>

              {/* 6. Withdrawal Queue */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Cooldown Queue</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {exchange.cooldownCount} Pending
                  </span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {formatUSD(exchange.cooldownTotal)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Vault Status</span>
                  <span className="text-[#25E58D]">Instant / Normal</span>
                </div>
              </div>
            </section>

            {/* All Perpetual Markets Table */}
            <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#1C1E2A] flex items-center justify-between bg-[#090A12]">
                <h2 className="text-sm font-semibold text-white">
                  Perpetual Markets Overview
                </h2>
                <span className="text-xs text-[#8B8D9C] mono">
                  Live Indexer Feed
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1C1E2A] text-[#8B8D9C] bg-[#090A12]">
                      <th className="py-3 px-4 font-medium">Market</th>
                      <th className="py-3 px-4 font-medium">Mark Price</th>
                      <th className="py-3 px-4 font-medium">24h Change</th>
                      <th className="py-3 px-4 font-medium">24h High / Low</th>
                      <th className="py-3 px-4 font-medium">24h Volume</th>
                      <th className="py-3 px-4 font-medium">Open Interest</th>
                      <th className="py-3 px-4 font-medium">Long / Short</th>
                      <th className="py-3 px-4 font-medium text-right">
                        1h Funding
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A1C29]">
                    {markets.map((m) => {
                      const isUp = m.priceChange24h >= 0;
                      const totalMktOi =
                        (m.longOiValue || 0) + (m.shortOiValue || 0);
                      const longPct =
                        totalMktOi > 0
                          ? ((m.longOiValue || 0) / totalMktOi) * 100
                          : 50;
                      return (
                        <tr key={m.id} className="hover:bg-[#12141F] transition">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <TokenIcon symbol={m.underlying} size={24} />
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-white">
                                    {m.symbol}
                                  </span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1C1E2A] text-[#8B8D9C] mono">
                                    {m.maxLeverage}x
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 mono font-semibold text-white">
                            {formatPrice(m.markPrice)}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`mono font-semibold px-2 py-0.5 rounded text-[11px] ${
                                isUp
                                  ? "bg-[#25E58D]/15 text-[#25E58D]"
                                  : "bg-[#FF2B54]/15 text-[#FF2B54]"
                              }`}
                            >
                              {isUp ? "+" : ""}
                              {m.priceChange24h.toFixed(2)}%
                            </span>
                          </td>
                          <td className="py-3 px-4 mono text-[#8B8D9C]">
                            <span className="text-[#DFE0E7]">
                              {formatPrice(m.high24h || m.markPrice)}
                            </span>{" "}
                            / {formatPrice(m.low24h || m.markPrice)}
                          </td>
                          <td className="py-3 px-4 mono font-medium text-white">
                            {formatUSD(m.turnover24h)}
                          </td>
                          <td className="py-3 px-4 mono text-[#DFE0E7]">
                            {formatUSD(m.openInterestValue)}
                          </td>
                          <td className="py-3 px-4 w-36">
                            <div className="min-w-[88px]">
                              <div className="h-1.5 w-full rounded-full bg-[#FF2B54] overflow-hidden flex">
                                <div
                                  className="h-full bg-[#25E58D]"
                                  style={{ width: `${longPct}%` }}
                                />
                              </div>
                              <div className="flex justify-between gap-2 text-[10px] mono mt-1 whitespace-nowrap">
                                <span className="text-[#25E58D]">
                                  {longPct.toFixed(0)}% L
                                </span>
                                <span className="text-[#FF2B54]">
                                  {(100 - longPct).toFixed(0)}% S
                                </span>
                              </div>
                            </div>
                          </td>
                          <td
                            className={`py-3 px-4 mono text-right font-medium ${
                              m.fundingRate >= 0
                                ? "text-[#25E58D]"
                                : "text-[#FF2B54]"
                            }`}
                          >
                            {m.fundingRate >= 0 ? "+" : ""}
                            {m.fundingRate.toFixed(4)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Global Activity Feeds (Volume Leaderboard, Whale Positions, Top PnL, Trade Tape, Liquidations) */}
            <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#1C1E2A] px-3 pt-2 bg-[#090A12] overflow-x-auto">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setExchangeTab("volume")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                      exchangeTab === "volume"
                        ? "border-[#356BF8] text-white"
                        : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                    }`}
                  >
                    Volume Ranking (
                    {exchange.volumeLeaderboard?.totalTraders || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExchangeTab("whales")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                      exchangeTab === "whales"
                        ? "border-[#356BF8] text-white"
                        : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                    }`}
                  >
                    Whale Positions ({exchange.whalePositions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExchangeTab("leaderboard")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                      exchangeTab === "leaderboard"
                        ? "border-[#356BF8] text-white"
                        : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                    }`}
                  >
                    Top PnL ({exchange.topTraders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExchangeTab("trades")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                      exchangeTab === "trades"
                        ? "border-[#356BF8] text-white"
                        : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                    }`}
                  >
                    Live Trades ({exchange.recentGlobalTrades.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExchangeTab("liquidations")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                      exchangeTab === "liquidations"
                        ? "border-[#356BF8] text-white"
                        : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                    }`}
                  >
                    Liquidations ({exchange.recentGlobalLiquidations.length})
                  </button>
                </div>
                <span className="hidden sm:inline text-[11px] text-[#8B8D9C] pr-2">
                  Click any account to inspect portfolio
                </span>
              </div>

              {/* Volume Ranking Leaderboard */}
              {exchangeTab === "volume" && exchange.volumeLeaderboard && (
                <div>
                  <div className="px-4 py-2.5 bg-[#090A12] border-b border-[#1C1E2A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-4 text-[#8B8D9C]">
                      <span>
                        Ranked Wallets:{" "}
                        <strong className="text-white mono">
                          {exchange.volumeLeaderboard.totalTraders}
                        </strong>
                      </span>
                      <span>•</span>
                      <span>
                        Total Trader Volume:{" "}
                        <strong className="text-[#25E58D] mono">
                          {formatUSD(
                            exchange.volumeLeaderboard.totalExchangeUserVolume
                          )}
                        </strong>
                      </span>
                    </div>
                    <input
                      type="text"
                      value={rankFilterQuery}
                      onChange={(e) => setRankFilterQuery(e.target.value)}
                      placeholder="Filter wallet or account ID..."
                      className="w-full sm:w-64 bg-[#0C0D16] border border-[#222536] rounded-lg px-3 py-1 text-xs text-white mono focus:outline-none focus:border-[#356BF8]"
                    />
                  </div>
                  <div className="overflow-x-auto max-h-[460px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#090A12] z-10">
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                          <th className="py-3 px-4 font-medium">Rank</th>
                          <th className="py-3 px-4 font-medium">Wallet</th>
                          <th className="py-3 px-4 font-medium">Total Volume</th>
                          <th className="py-3 px-4 font-medium">Maker Share</th>
                          <th className="py-3 px-4 font-medium">Fills</th>
                          <th className="py-3 px-4 font-medium">Equity</th>
                          <th className="py-3 px-4 font-medium">Total PnL</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Vol Share
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {exchange.volumeLeaderboard.entries
                          .filter((e) => {
                            const q = rankFilterQuery.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              e.address.toLowerCase().includes(q) ||
                              e.accountId.toLowerCase().includes(q) ||
                              `#${e.rank}` === q
                            );
                          })
                          .map((e) => {
                            const isCurrentUser =
                              acc &&
                              (e.accountId.toLowerCase() ===
                                acc.id.toLowerCase() ||
                                (acc.address &&
                                  e.address.toLowerCase() ===
                                    acc.address.toLowerCase()));
                            return (
                              <tr
                                key={e.accountId}
                                className={`transition ${
                                  isCurrentUser
                                    ? "bg-[#356BF8]/15 hover:bg-[#356BF8]/20"
                                    : "hover:bg-[#12141F]"
                                }`}
                              >
                                <td className="py-2.5 px-4 mono font-bold">
                                  <span
                                    className={
                                      e.rank === 1
                                        ? "text-[#F6E626]"
                                        : e.rank <= 3
                                        ? "text-[#25E58D]"
                                        : "text-[#DFE0E7]"
                                    }
                                  >
                                    #{e.rank}
                                  </span>
                                  <span className="ml-1.5 text-[10px] text-[#8B8D9C] font-normal">
                                    (Top {e.percentile.toFixed(1)}%)
                                  </span>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        inspectAccount(e.address || e.accountId)
                                      }
                                      className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                                      title={e.address || e.accountId}
                                    >
                                      {shortHash(e.address || e.accountId)}
                                    </button>
                                    {isCurrentUser && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#25E58D]/20 text-[#25E58D] text-[10px] font-bold mono">
                                        YOU
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleFollow({
                                          accountId: e.accountId,
                                          address: e.address,
                                          label: `Rank #${e.rank}`,
                                        })
                                      }
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition cursor-pointer ${
                                        isFollowingTrader(e.accountId)
                                          ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                                          : "bg-[#131624] text-[#8B8D9C] border-[#24283D] hover:text-white hover:border-[#356BF8]"
                                      }`}
                                    >
                                      {isFollowingTrader(e.accountId)
                                        ? "Following"
                                        : "Follow"}
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 mono font-bold text-white">
                                  {formatUSD(e.totalVolume)}
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {e.makerRatio.toFixed(1)}%{" "}
                                  <span className="text-[#8B8D9C] text-[11px]">
                                    ({formatCompactUSD(e.makerVolume)})
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {e.fillsCount >= 1000
                                    ? "1,000+"
                                    : e.fillsCount.toLocaleString("en-US")}
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {formatUSD(e.equity)}
                                </td>
                                <td
                                  className={`py-2.5 px-4 mono font-medium ${
                                    e.totalPnl >= 0
                                      ? "text-[#25E58D]"
                                      : "text-[#FF2B54]"
                                  }`}
                                >
                                  {e.totalPnl >= 0 ? "+" : ""}
                                  {formatUSD(e.totalPnl)}
                                </td>
                                <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                                  {e.volumeSharePct.toFixed(2)}%
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Whale Positions */}
              {exchangeTab === "whales" && (
                <div className="overflow-x-auto max-h-[440px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#090A12]">
                      <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                        <th className="py-3 px-4 font-medium">Account</th>
                        <th className="py-3 px-4 font-medium">Market</th>
                        <th className="py-3 px-4 font-medium">Side</th>
                        <th className="py-3 px-4 font-medium">Notional Size</th>
                        <th className="py-3 px-4 font-medium">Entry Price</th>
                        <th className="py-3 px-4 font-medium">Mark Price</th>
                        <th className="py-3 px-4 font-medium">Liq. Price</th>
                        <th className="py-3 px-4 font-medium text-right">
                          Unrealised PnL
                        </th>
                        <th className="py-3 px-4 font-medium text-right">Alerts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1C29]">
                      {exchange.whalePositions.map((pos, i) => {
                        const isLong = pos.direction === "Long";
                        const followed = Boolean(
                          pos.accountId && isFollowingTrader(pos.accountId)
                        );
                        return (
                          <tr key={i} className="hover:bg-[#12141F] transition">
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => inspectAccount(pos.accountId)}
                                className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                              >
                                {shortHash(pos.accountId)}
                              </button>
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2">
                                <TokenIcon symbol={pos.underlying} size={18} />
                                <span className="font-semibold text-white">
                                  {pos.symbol}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-4">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  isLong
                                    ? "bg-[#25E58D]/15 text-[#25E58D]"
                                    : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                }`}
                              >
                                {pos.direction}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 mono font-semibold text-white">
                              {formatUSD(pos.notionalValue)}{" "}
                              <span className="text-[#8B8D9C] font-normal">
                                ({pos.size} {pos.underlying})
                              </span>
                            </td>
                            <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                              {formatPrice(pos.entryPrice)}
                            </td>
                            <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                              {formatPrice(pos.markPrice)}
                            </td>
                            <td className="py-2.5 px-4 mono text-[#F6B51E]">
                              {pos.liqPrice > 0
                                ? formatPrice(pos.liqPrice)
                                : "-"}
                            </td>
                            <td
                              className={`py-2.5 px-4 mono font-semibold text-right ${
                                pos.unrealisedPnl >= 0
                                  ? "text-[#25E58D]"
                                  : "text-[#FF2B54]"
                              }`}
                            >
                              {pos.unrealisedPnl >= 0 ? "+" : ""}
                              {formatUSD(pos.unrealisedPnl)}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {pos.accountId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleFollow({
                                      accountId: pos.accountId!,
                                      address: "",
                                      label: `${pos.underlying} Whale`,
                                    })
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                                    followed
                                      ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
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

              {/* Top Traders Leaderboard */}
              {exchangeTab === "leaderboard" && (
                <div className="overflow-x-auto max-h-[440px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#090A12]">
                      <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                        <th className="py-3 px-4 font-medium">Rank</th>
                        <th className="py-3 px-4 font-medium">Wallet</th>
                        <th className="py-3 px-4 font-medium">Account ID</th>
                        <th className="py-3 px-4 font-medium">Account Equity</th>
                        <th className="py-3 px-4 font-medium">Realised PnL</th>
                        <th className="py-3 px-4 font-medium">Live PnL</th>
                        <th className="py-3 px-4 font-medium text-right">
                          Total PnL
                        </th>
                        <th className="py-3 px-4 font-medium text-right">Alerts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1C29]">
                      {exchange.topTraders.map((t, i) => {
                        const followed = isFollowingTrader(t.id);
                        return (
                        <tr key={t.id} className="hover:bg-[#12141F] transition">
                          <td className="py-2.5 px-4 mono font-bold text-[#DFE0E7]">
                            #{i + 1}
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => inspectAccount(t.address)}
                              className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            >
                              {shortHash(t.address)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => inspectAccount(t.id)}
                              className="mono text-[#8B8D9C] hover:text-white cursor-pointer"
                            >
                              {shortHash(t.id)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4 mono font-semibold text-white">
                            {formatUSD(t.equity)}
                          </td>
                          <td
                            className={`py-2.5 px-4 mono ${
                              t.realisedPnl >= 0
                                ? "text-[#25E58D]"
                                : "text-[#FF2B54]"
                            }`}
                          >
                            {t.realisedPnl >= 0 ? "+" : ""}
                            {formatUSD(t.realisedPnl)}
                          </td>
                          <td
                            className={`py-2.5 px-4 mono ${
                              t.unrealisedPnl >= 0
                                ? "text-[#25E58D]"
                                : "text-[#FF2B54]"
                            }`}
                          >
                            {t.unrealisedPnl >= 0 ? "+" : ""}
                            {formatUSD(t.unrealisedPnl)}
                          </td>
                          <td
                            className={`py-2.5 px-4 mono font-bold text-right ${
                              t.totalPnl >= 0
                                ? "text-[#25E58D]"
                                : "text-[#FF2B54]"
                            }`}
                          >
                            {t.totalPnl >= 0 ? "+" : ""}
                            {formatUSD(t.totalPnl)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleFollow({
                                  accountId: t.id,
                                  address: t.address,
                                  label: `Top PnL #${i + 1}`,
                                })
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                                followed
                                  ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                                  : "bg-[#141828] text-[#DFE0E7] border-[#282E4A] hover:border-[#356BF8] hover:text-white"
                              }`}
                            >
                              {followed ? "Following" : "+ Follow"}
                            </button>
                          </td>
                        </tr>
                      );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Global Live Trades */}
              {exchangeTab === "trades" && (
                <div className="overflow-x-auto max-h-[440px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#090A12]">
                      <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                        <th className="py-3 px-4 font-medium">Market</th>
                        <th className="py-3 px-4 font-medium">Side</th>
                        <th className="py-3 px-4 font-medium">Price</th>
                        <th className="py-3 px-4 font-medium">Size</th>
                        <th className="py-3 px-4 font-medium">Value</th>
                        <th className="py-3 px-4 font-medium">Buyer</th>
                        <th className="py-3 px-4 font-medium">Seller</th>
                        <th className="py-3 px-4 font-medium text-right">
                          Time
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1C29]">
                      {exchange.recentGlobalTrades.map((t, i) => {
                        const isBuy =
                          t.side.toLowerCase() === "buy" ||
                          t.side.toLowerCase() === "long";
                        return (
                          <tr key={i} className="hover:bg-[#12141F] transition">
                            <td className="py-2.5 px-4">
                              <div className="flex items-center gap-2">
                                <TokenIcon symbol={t.underlying} size={18} />
                                <span className="font-semibold text-white">
                                  {t.symbol}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-4">
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                  isBuy
                                    ? "bg-[#25E58D]/15 text-[#25E58D]"
                                    : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                }`}
                              >
                                {t.side}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                              {formatPrice(t.price)}
                            </td>
                            <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                              {t.volume} {t.underlying}
                            </td>
                            <td className="py-2.5 px-4 mono font-medium text-white">
                              {formatUSD(t.notional)}
                            </td>
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => inspectAccount(t.buyerAccountId)}
                                className="mono text-[#68CDFF] hover:underline cursor-pointer"
                              >
                                {shortHash(t.buyerAccountId)}
                              </button>
                            </td>
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => inspectAccount(t.sellerAccountId)}
                                className="mono text-[#68CDFF] hover:underline cursor-pointer"
                              >
                                {shortHash(t.sellerAccountId)}
                              </button>
                            </td>
                            <td className="py-2.5 px-4 text-right text-[#8B8D9C] mono">
                              {formatTime(t.createdAtMs)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Global Liquidations */}
              {exchangeTab === "liquidations" && (
                <div className="overflow-x-auto max-h-[440px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#090A12]">
                      <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                        <th className="py-3 px-4 font-medium">Account</th>
                        <th className="py-3 px-4 font-medium">Market</th>
                        <th className="py-3 px-4 font-medium">
                          Liquidated Size
                        </th>
                        <th className="py-3 px-4 font-medium">Est. Value</th>
                        <th className="py-3 px-4 font-medium">Type</th>
                        <th className="py-3 px-4 font-medium text-right">
                          Time
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1C29]">
                      {exchange.recentGlobalLiquidations.map((liq, i) => (
                        <tr key={i} className="hover:bg-[#12141F] transition">
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => inspectAccount(liq.accountId)}
                              className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                            >
                              {shortHash(liq.accountId)}
                            </button>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <TokenIcon symbol={liq.underlying} size={18} />
                              <span className="font-semibold text-white">
                                {liq.symbol}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 mono text-[#FF2B54] font-semibold">
                            {liq.size} {liq.underlying}
                          </td>
                          <td className="py-2.5 px-4 mono text-white">
                            {formatUSD(liq.estValue)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="px-2 py-0.5 rounded bg-[#FF2B54]/15 text-[#FF2B54] text-[10px] font-semibold mono">
                              {liq.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right text-[#8B8D9C] mono">
                            {formatTime(liq.createdAtMs)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ==================== VIEW 2: USER PORTFOLIO STATS ==================== */}
        {mainView === "portfolio" && switchingNetwork && <PortfolioSkeleton />}

        {mainView === "portfolio" && !switchingNetwork && (loading || walletLoading) && (
          <RealSplashLoader
            title="Loading Wallet Analytics"
            subtitle={`Resolving positions, trade history, maker/taker volume & global rank on ${netCfg.label}...`}
          />
        )}

        {mainView === "portfolio" && !switchingNetwork && !loading && !walletLoading && error && (
          <div className="bg-[#FF2B54]/10 border border-[#FF2B54]/30 rounded-xl px-4 py-3 text-xs text-[#FF8FA4] flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSearchInput("");
              }}
              className="underline font-semibold text-white cursor-pointer shrink-0"
            >
              Clear
            </button>
          </div>
        )}

        {mainView === "portfolio" && !switchingNetwork && !loading && !walletLoading && !acc && (
          <section className="max-w-3xl mx-auto py-8 sm:py-12 space-y-6">
            <div className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-6 sm:p-8 text-center relative overflow-hidden">
              <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 bg-[#356BF8]/10 blur-3xl rounded-full pointer-events-none" />
              <div className="relative flex flex-col items-center">
                <div className="h-14 w-14 rounded-2xl bg-[#12141F] border border-[#26293D] flex items-center justify-center mb-4 shadow-[0_0_24px_rgba(53,107,248,0.12)]">
                  <RealEmblemMark size={28} className="text-white" />
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                  {netCfg.label} Trader Portfolio &amp; Rank
                </h1>
                <p className="text-xs sm:text-sm text-[#8B8D9C] mt-2 max-w-lg">
                  Enter any wallet address or REAL Account ID to inspect live volume rank, maker/taker split, PnL, open positions, and fills.
                </p>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!searchInput.trim()) return;
                    fetchStats(searchInput);
                  }}
                  className="mt-6 w-full max-w-xl flex flex-col sm:flex-row gap-2.5"
                >
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Paste wallet address or Account ID (0x...)"
                    className="flex-1 bg-[#080911] border border-[#2A2E42] focus:border-[#356BF8] rounded-xl px-4 py-3 text-xs sm:text-sm text-white placeholder-[#676A7C] mono focus:outline-none transition"
                  />
                  <button
                    type="submit"
                    disabled={!searchInput.trim()}
                    className="px-6 py-3 rounded-xl bg-[#F4F4F7] hover:bg-white text-[#05060C] font-bold text-xs sm:text-sm transition disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    Lookup Wallet
                  </button>
                </form>

                {recentWallets.length > 0 && (
                  <div className="mt-5 w-full max-w-xl text-left">
                    <div className="text-[11px] text-[#676A7C] uppercase tracking-wider font-semibold mb-2">
                      Your Recent Lookups
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {recentWallets.map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => inspectAccount(w)}
                          className="px-3 py-1.5 rounded-lg bg-[#12141F] hover:bg-[#191C2B] border border-[#222536] text-xs mono text-[#DFE0E7] hover:text-white transition cursor-pointer"
                        >
                          {shortHash(w)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {exchange?.volumeLeaderboard?.entries &&
              exchange.volumeLeaderboard.entries.length > 0 && (
                <div className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3.5">
                    <div>
                      <h3 className="text-xs sm:text-sm font-bold text-white">
                        Explore Top Volume Traders
                      </h3>
                      <p className="text-[11px] text-[#8B8D9C]">
                        Click any public leaderboard trader to preview live portfolio analytics
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMainView("exchange")}
                      className="text-xs text-[#68CDFF] hover:underline cursor-pointer"
                    >
                      Full Leaderboard →
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {exchange.volumeLeaderboard.entries.slice(0, 3).map((tr) => (
                      <button
                        key={tr.accountId}
                        type="button"
                        onClick={() => inspectAccount(tr.address || tr.accountId)}
                        className="text-left bg-[#080911] hover:bg-[#12141F] border border-[#1E2132] hover:border-[#356BF8]/50 rounded-xl p-3.5 transition cursor-pointer"
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#F6E626]/12 text-[#F6E626] mono">
                            #{tr.rank} Volume
                          </span>
                          <span className="text-[10px] text-[#25E58D] mono">
                            {tr.makerRatio.toFixed(0)}% Maker
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-white mono">
                          {shortHash(tr.address || tr.accountId)}
                        </div>
                        <div className="mt-2 flex items-baseline justify-between text-[11px] mono">
                          <span className="text-[#8B8D9C]">Volume</span>
                          <span className="font-bold text-[#DFE0E7]">
                            {formatCompactUSD(tr.totalVolume)}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
          </section>
        )}

        {mainView === "portfolio" && !switchingNetwork && !loading && !walletLoading && acc && stats && (
          <>
            {/* Profile Identity & Score Bar */}
            <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#356BF8] to-[#25E58D] p-[1px]">
                  <div className="w-full h-full bg-[#0C0D16] rounded-[11px] flex items-center justify-center font-bold text-sm mono text-white">
                    {acc.address ? acc.address.slice(2, 4).toUpperCase() : "RL"}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleCopy(acc.address, "Wallet copied")}
                      className="flex items-center gap-1.5 text-sm font-semibold text-white hover:text-[#68CDFF] transition mono cursor-pointer"
                      title={acc.address}
                    >
                      <span>{shortHash(acc.address)}</span>
                      <span className="text-[10px] text-[#8B8D9C] bg-[#191C2B] px-1.5 py-0.5 rounded">
                        Wallet
                      </span>
                    </button>

                    <span className="text-[#3A3C4D]">/</span>

                    <button
                      type="button"
                      onClick={() => handleCopy(acc.id, "Account ID copied")}
                      className="flex items-center gap-1.5 text-xs text-[#B0B1BD] hover:text-white transition mono cursor-pointer"
                      title={acc.id}
                    >
                      <span>{shortHash(acc.id)}</span>
                      <span className="text-[10px] text-[#8B8D9C] bg-[#191C2B] px-1.5 py-0.5 rounded">
                        Account
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          typeof window !== "undefined"
                            ? `${window.location.origin}/?${
                                network === "testnet" ? "net=testnet&" : ""
                              }wallet=${encodeURIComponent(acc.address || acc.id)}`
                            : acc.address || acc.id,
                          "Share link copied"
                        )
                      }
                      className="text-[10px] text-[#68CDFF] hover:text-white bg-[#356BF8]/15 border border-[#356BF8]/30 px-2 py-0.5 rounded transition cursor-pointer font-semibold"
                    >
                      Share Link
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleToggleFollow({
                          accountId: acc.id,
                          address: acc.address,
                          label: stats.volumeRank ? `Rank #${stats.volumeRank}` : "",
                        })
                      }
                      className={`text-[10px] px-2.5 py-0.5 rounded border transition cursor-pointer font-semibold ${
                        isFollowingTrader(acc.id)
                          ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                          : "bg-[#141726] text-[#DFE0E7] border-[#292E47] hover:border-[#356BF8] hover:text-white"
                      }`}
                    >
                      {isFollowingTrader(acc.id)
                        ? "Following • Alerts On"
                        : "Follow & Alert"}
                    </button>

                    {copiedText && (
                      <span className="text-[11px] text-[#25E58D] font-medium">
                        ✓ {copiedText}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 mt-1 text-xs text-[#8B8D9C]">
                    <span>
                      Active{" "}
                      <strong className="text-[#DFE0E7] mono">
                        {stats.activeDays}d
                      </strong>{" "}
                      ({stats.activeWeeks}w)
                    </span>
                    <span>•</span>
                    <span>
                      Pairs{" "}
                      <strong className="text-[#DFE0E7] mono">
                        {stats.marketsTradedCount}/{stats.totalMarketsCount}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      Liquidations{" "}
                      <strong className="text-[#DFE0E7] mono">
                        {stats.liquidationsCount}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Right: Volume Rank & Airdrop Tier */}
              <div className="flex flex-wrap items-center gap-3 self-start lg:self-auto">
                {/* Global Volume Rank Badge */}
                <button
                  type="button"
                  onClick={() => setActiveTab("ranking")}
                  className="flex items-center gap-3.5 bg-[#12141F] hover:bg-[#191C2B] border border-[#2C3047] rounded-xl px-4 py-2.5 transition cursor-pointer text-left"
                >
                  <div>
                    <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
                      Volume Rank
                    </div>
                    <div className="flex items-baseline gap-1.5 mt-0.5">
                      <span className="text-base font-bold text-[#F6E626] mono">
                        #{stats.volumeRank}
                      </span>
                      <span className="text-xs text-[#8B8D9C] mono">
                        / {stats.totalRankedTraders}
                      </span>
                    </div>
                  </div>
                  <div className="border-l border-[#222536] pl-3">
                    <div className="text-[11px] font-semibold text-[#25E58D] mono">
                      Top {stats.volumePercentile.toFixed(1)}%
                    </div>
                    <div className="text-[10px] text-[#8B8D9C] mono">
                      {stats.volumeToNextRank > 0
                        ? `+${formatCompactUSD(stats.volumeToNextRank)} to #${
                            stats.volumeRank - 1
                          }`
                        : "#1 Leader"}
                    </div>
                  </div>
                </button>

                {/* Airdrop Tier & Score */}
                <div className="flex items-center gap-4 bg-[#12141F] border border-[#222536] rounded-xl px-4 py-2.5">
                  <div>
                    <div className="text-[10px] text-[#8B8D9C] uppercase tracking-wider">
                      Rank Tier
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-xs font-bold border mono ${
                          tierColors[stats.tier]
                        }`}
                      >
                        TIER {stats.tier}
                      </span>
                      <span className="text-sm font-bold text-white mono">
                        {stats.airdropScore}
                        <span className="text-xs text-[#8B8D9C] font-normal">
                          /100
                        </span>
                      </span>
                    </div>
                  </div>
                  <div className="w-20 sm:w-28">
                    <div className="h-2 rounded-full bg-[#1C1E2A] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#356BF8] to-[#25E58D] rounded-full transition-all duration-500"
                        style={{ width: `${stats.airdropScore}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-[#8B8D9C] mt-1 mono">
                      <span>Score</span>
                      <span>{stats.airdropScore}%</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Primary KPI Cards (8 Cards in 2x4 Grid) */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {/* 1. Account Equity */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Account Equity</span>
                  <div className="flex items-center gap-1 text-[11px] text-[#DFE0E7] mono">
                    <TokenIcon symbol="USDT0" size={14} />
                    <span>USDT0</span>
                  </div>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {formatUSD(acc.equity)}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Free: {formatUSD(acc.availableBalance)}</span>
                  <span>Margin: {formatUSD(acc.marginAllocated)}</span>
                </div>
              </div>

              {/* 2. Total PnL */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Total PnL</span>
                  <span
                    className={`mono text-[11px] font-semibold ${
                      acc.roiPct >= 0 ? "text-[#25E58D]" : "text-[#FF2B54]"
                    }`}
                  >
                    {acc.roiPct >= 0 ? "+" : ""}
                    {acc.roiPct.toFixed(1)}% ROI
                  </span>
                </div>
                <div
                  className={`text-xl sm:text-2xl font-bold mono ${
                    acc.totalPnl >= 0 ? "text-[#25E58D]" : "text-[#FF2B54]"
                  }`}
                >
                  {acc.totalPnl >= 0 ? "+" : ""}
                  {formatUSD(acc.totalPnl)}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Realised: {formatUSD(acc.realisedPnl)}</span>
                  <span>Live: {formatUSD(acc.unrealisedPnl)}</span>
                </div>
              </div>

              {/* 3. Trading Volume */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Perp Volume</span>
                  <span className="mono text-[11px] font-semibold text-[#F6E626]">
                    Rank #{stats.volumeRank} ({stats.fillsCount} Fills)
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {formatUSD(stats.totalVolume)}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Volume Share</span>
                  <span className="text-[#DFE0E7]">
                    {stats.volumeSharePct.toFixed(2)}% of Users
                  </span>
                </div>
              </div>

              {/* 4. Maker / Taker Ratio */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Maker Share</span>
                  <span className="mono text-[11px] text-[#25E58D]">
                    {stats.makerFillsCount}M / {stats.takerFillsCount}T
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-bold text-white mono">
                  {stats.makerRatio.toFixed(1)}%
                </div>
                <div className="mt-2.5">
                  <div className="h-1.5 w-full rounded-full bg-[#191C2B] overflow-hidden flex">
                    <div
                      className="h-full bg-[#25E58D]"
                      style={{ width: `${stats.makerRatio}%` }}
                    />
                    <div
                      className="h-full bg-[#356BF8]"
                      style={{ width: `${100 - stats.makerRatio}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-[#8B8D9C] mt-1 mono">
                    <span>M: {formatCompactUSD(stats.makerVolume)}</span>
                    <span>T: {formatCompactUSD(stats.takerVolume)}</span>
                  </div>
                </div>
              </div>

              {/* 5. Net Deposits */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Net Deposits</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {stats.depositsCount} In / {stats.withdrawalsCount} Out
                  </span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {formatUSD(stats.netDeposits)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>In: {formatUSD(stats.totalDeposits)}</span>
                  <span>Out: {formatUSD(stats.totalWithdrawals)}</span>
                </div>
              </div>

              {/* 6. Open Interest Held */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Active Open Interest</span>
                  <span className="mono text-[11px] text-[#25E58D]">
                    {stats.openPositionsCount} Open
                  </span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {formatUSD(stats.openInterestHeld)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Closed Positions</span>
                  <span className="text-[#DFE0E7]">
                    {stats.closedPositionsCount}
                  </span>
                </div>
              </div>

              {/* 7. Win Rate */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Win Rate</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {stats.winningPositions}/{stats.closedPositionsCount} Won
                  </span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {stats.winRate.toFixed(1)}%
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Capital Turnover</span>
                  <span className="text-[#DFE0E7]">
                    {acc.equity > 0
                      ? `${(stats.totalVolume / acc.equity).toFixed(1)}x`
                      : "0x"}
                  </span>
                </div>
              </div>

              {/* 8. Fees & Funding */}
              <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4">
                <div className="flex items-center justify-between text-xs text-[#8B8D9C] mb-1.5">
                  <span>Fees Paid</span>
                  <span className="mono text-[11px] text-[#DFE0E7]">
                    {stats.fundingCount} Funding Tx
                  </span>
                </div>
                <div className="text-lg sm:text-xl font-bold text-white mono">
                  {formatUSD(stats.totalFees)}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                  <span>Net Funding</span>
                  <span
                    className={
                      stats.netFunding >= 0
                        ? "text-[#25E58D]"
                        : "text-[#FF2B54]"
                    }
                  >
                    {stats.netFunding >= 0 ? "+" : ""}
                    {formatUSD(stats.netFunding, 4)}
                  </span>
                </div>
              </div>
            </section>

            {/* Portfolio Trading Journal & PnL X-Ray */}
            {data?.journal && (
              <PortfolioTradingJournal
                journal={data.journal}
                makerRatio={stats.makerRatio}
              />
            )}

            {/* Markets Volume Breakdown with Token Logos */}
            <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-white">
                  Markets & Volume Breakdown
                </h2>
                <span className="text-xs text-[#8B8D9C] mono">
                  {stats.marketsTradedCount} of {marketCards.length} Markets
                  Traded
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {marketCards
                  .sort((a, b) => b.userVolume - a.userVolume)
                  .map((m) => {
                    const sharePct =
                      stats.totalVolume > 0
                        ? (m.userVolume / stats.totalVolume) * 100
                        : 0;
                    const isTraded = m.userVolume > 0;
                    return (
                      <div
                        key={m.id}
                        className={`rounded-xl p-3.5 border transition ${
                          isTraded
                            ? "bg-[#12141F] border-[#2C3047]"
                            : "bg-[#090A12] border-[#1A1C29] opacity-75"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <TokenIcon symbol={m.underlying} size={28} />
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-white">
                                  {m.symbol}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1C1E2A] text-[#8B8D9C] mono">
                                  {m.maxLeverage}x
                                </span>
                              </div>
                              <div className="text-[11px] text-[#8B8D9C] mono">
                                {formatPrice(m.markPrice)}
                              </div>
                            </div>
                          </div>

                          <div className="text-right">
                            <div className="text-xs font-bold text-white mono">
                              {formatUSD(m.userVolume)}
                            </div>
                            <div className="text-[11px] text-[#8B8D9C] mono">
                              {m.userFills} fills ({sharePct.toFixed(1)}%)
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 h-1.5 w-full rounded-full bg-[#1C1E2A] overflow-hidden">
                          <div
                            className="h-full bg-[#356BF8] rounded-full"
                            style={{
                              width: `${Math.max(sharePct, isTraded ? 4 : 0)}%`,
                            }}
                          />
                        </div>

                        <div className="mt-2 flex items-center justify-between text-[11px] text-[#8B8D9C] mono">
                          <span>
                            Maker: {formatCompactUSD(m.userMakerVolume)}
                          </span>
                          <span
                            className={
                              m.userPnl > 0
                                ? "text-[#25E58D]"
                                : m.userPnl < 0
                                ? "text-[#FF2B54]"
                                : "text-[#8B8D9C]"
                            }
                          >
                            PnL: {m.userPnl >= 0 ? "+" : ""}
                            {formatUSD(m.userPnl)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>

            {/* Activity Tables Section */}
            <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl overflow-hidden">
              {/* Tabs Header */}
              <div className="flex items-center gap-1 border-b border-[#1C1E2A] px-3 pt-2 bg-[#090A12] overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setActiveTab("positions")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "positions"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Open Positions ({data.livePositions?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("orders")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "orders"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Open Orders & TP/SL ({data.openOrders?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "history"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Position History ({data.historicPositions?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("fills")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "fills"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Trade Fills ({data.recentFills?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("transfers")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "transfers"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Deposits & Funding ({data.deposits?.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("ranking")}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition whitespace-nowrap cursor-pointer ${
                    activeTab === "ranking"
                      ? "border-[#356BF8] text-white"
                      : "border-transparent text-[#8B8D9C] hover:text-[#DFE0E7]"
                  }`}
                >
                  Volume Ranking (#{stats.volumeRank} /{" "}
                  {stats.totalRankedTraders})
                </button>
              </div>

              {/* TAB 1: Open Positions */}
              {activeTab === "positions" && (
                <div className="overflow-x-auto">
                  {!data.livePositions || data.livePositions.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#8B8D9C]">
                      No open positions.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C] bg-[#090A12]">
                          <th className="py-3 px-4 font-medium">Market</th>
                          <th className="py-3 px-4 font-medium">Side</th>
                          <th className="py-3 px-4 font-medium">Size</th>
                          <th className="py-3 px-4 font-medium">Notional</th>
                          <th className="py-3 px-4 font-medium">Entry Price</th>
                          <th className="py-3 px-4 font-medium">Mark Price</th>
                          <th className="py-3 px-4 font-medium">Liq. Price</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Unrealised PnL
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {data.livePositions.map((pos, i) => {
                          const isLong = pos.direction === "Long";
                          return (
                            <tr
                              key={i}
                              className="hover:bg-[#12141F] transition"
                            >
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <TokenIcon symbol={pos.underlying} size={20} />
                                  <span className="font-semibold text-white">
                                    {pos.symbol}
                                  </span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1C1E2A] text-[#8B8D9C] mono">
                                    {pos.marginMode}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    isLong
                                      ? "bg-[#25E58D]/15 text-[#25E58D]"
                                      : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                  }`}
                                >
                                  {pos.direction}
                                </span>
                              </td>
                              <td className="py-3 px-4 mono text-white">
                                {pos.size} {pos.underlying}
                              </td>
                              <td className="py-3 px-4 mono text-white">
                                {formatUSD(pos.notionalValue)}
                              </td>
                              <td className="py-3 px-4 mono text-[#DFE0E7]">
                                {formatPrice(pos.entryPrice)}
                              </td>
                              <td className="py-3 px-4 mono text-[#DFE0E7]">
                                {formatPrice(pos.markPrice)}
                              </td>
                              <td className="py-3 px-4 mono text-[#F6B51E]">
                                {pos.liqPrice > 0
                                  ? formatPrice(pos.liqPrice)
                                  : "-"}
                              </td>
                              <td
                                className={`py-3 px-4 mono font-semibold text-right ${
                                  pos.unrealisedPnl >= 0
                                    ? "text-[#25E58D]"
                                    : "text-[#FF2B54]"
                                }`}
                              >
                                {pos.unrealisedPnl >= 0 ? "+" : ""}
                                {formatUSD(pos.unrealisedPnl)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* TAB 1B: Open Orders & Conditional TP/SL */}
              {activeTab === "orders" && (
                <div className="overflow-x-auto">
                  {!data.openOrders || data.openOrders.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#8B8D9C]">
                      No active resting limit orders or conditional TP/SL triggers for this account.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                      <thead>
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C] bg-[#090A12]">
                          <th className="py-3 px-4 font-medium">Market</th>
                          <th className="py-3 px-4 font-medium">Type</th>
                          <th className="py-3 px-4 font-medium">Side</th>
                          <th className="py-3 px-4 font-medium">Price / Trigger</th>
                          <th className="py-3 px-4 font-medium">Distance</th>
                          <th className="py-3 px-4 font-medium">Size / Value</th>
                          <th className="py-3 px-4 font-medium">Flags</th>
                          <th className="py-3 px-4 font-medium text-right">Placed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {data.openOrders.map((ord) => {
                          const distPct =
                            ord.markPrice > 0 && ord.price > 0
                              ? ((ord.price - ord.markPrice) / ord.markPrice) * 100
                              : null;
                          const kindCls =
                            ord.orderKind === "SL"
                              ? "bg-[#F6B51E]/15 text-[#FFD268] border border-[#F6B51E]/35"
                              : ord.orderKind === "TP"
                              ? "bg-[#356BF8]/15 text-[#7CA4FF] border border-[#356BF8]/35"
                              : ord.orderKind === "Trigger"
                              ? "bg-[#1A1D2D] text-[#DFE0E7] border border-[#2C314A]"
                              : "bg-[#181B2A] text-[#B8BCCF] border border-[#282D44]";
                          return (
                            <tr
                              key={ord.id}
                              className="hover:bg-[#12141F] transition"
                            >
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <TokenIcon symbol={ord.underlying} size={18} />
                                  <span className="font-semibold text-white">
                                    {ord.symbol}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${kindCls}`}
                                >
                                  {ord.orderKind === "SL"
                                    ? "STOP-LOSS"
                                    : ord.orderKind === "TP"
                                    ? "TAKE-PROFIT"
                                    : ord.orderKind.toUpperCase()}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    ord.side === "Buy"
                                      ? "bg-[#25E58D]/15 text-[#25E58D]"
                                      : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                  }`}
                                >
                                  {ord.side}
                                </span>
                              </td>
                              <td className="py-3 px-4 mono font-semibold text-white">
                                {formatPrice(ord.price)}
                              </td>
                              <td
                                className={`py-3 px-4 mono ${
                                  distPct === null
                                    ? "text-[#8B8D9C]"
                                    : distPct >= 0
                                    ? "text-[#25E58D]"
                                    : "text-[#FF5B79]"
                                }`}
                              >
                                {distPct !== null
                                  ? `${distPct >= 0 ? "+" : ""}${distPct.toFixed(2)}%`
                                  : "-"}
                              </td>
                              <td className="py-3 px-4 mono text-white">
                                {ord.orderValue > 0
                                  ? formatUSD(ord.orderValue)
                                  : ord.remainingQty > 0
                                  ? `${ord.remainingQty} ${ord.underlying}`
                                  : "-"}
                                {ord.positionPct !== null && (
                                  <span className="ml-1.5 text-[10px] text-[#8B8D9C]">
                                    ({ord.positionPct.toFixed(0)}% pos)
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 mono text-[10px] space-x-1">
                                {ord.reduceOnly && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#F6B51E]/15 text-[#FFD268]">
                                    Reduce-Only
                                  </span>
                                )}
                                {ord.postOnly && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#356BF8]/15 text-[#7CA4FF]">
                                    Post-Only
                                  </span>
                                )}
                                {ord.referencePrice && (
                                  <span className="text-[#8B8D9C]">
                                    {ord.referencePrice}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 mono text-right text-[#8B8D9C]">
                                {ord.createdAtMs ? formatTime(ord.createdAtMs) : "-"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* TAB 2: Position History */}
              {activeTab === "history" && (
                <div className="overflow-x-auto">
                  {!data.historicPositions ||
                  data.historicPositions.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#8B8D9C]">
                      No closed positions found.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C] bg-[#090A12]">
                          <th className="py-3 px-4 font-medium">Market</th>
                          <th className="py-3 px-4 font-medium">Side</th>
                          <th className="py-3 px-4 font-medium">Turnover</th>
                          <th className="py-3 px-4 font-medium">Volume</th>
                          <th className="py-3 px-4 font-medium">Avg Entry</th>
                          <th className="py-3 px-4 font-medium">Avg Exit</th>
                          <th className="py-3 px-4 font-medium">Closed At</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Realised PnL
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {data.historicPositions.map((pos, i) => {
                          const isLong = pos.direction === "Long";
                          return (
                            <tr
                              key={i}
                              className="hover:bg-[#12141F] transition"
                            >
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <TokenIcon symbol={pos.underlying} size={20} />
                                  <span className="font-semibold text-white">
                                    {pos.symbol}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    isLong
                                      ? "bg-[#25E58D]/15 text-[#25E58D]"
                                      : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                  }`}
                                >
                                  {pos.direction}
                                </span>
                              </td>
                              <td className="py-3 px-4 mono text-white">
                                {formatUSD(pos.tradedTurnover)}
                              </td>
                              <td className="py-3 px-4 mono text-[#DFE0E7]">
                                {pos.tradedVolume} {pos.underlying}
                              </td>
                              <td className="py-3 px-4 mono text-[#DFE0E7]">
                                {formatPrice(pos.entryPrice)}
                              </td>
                              <td className="py-3 px-4 mono text-[#DFE0E7]">
                                {formatPrice(pos.closePrice)}
                              </td>
                              <td className="py-3 px-4 text-[#8B8D9C] mono">
                                {formatTime(pos.updatedAtMs)}
                              </td>
                              <td
                                className={`py-3 px-4 mono font-semibold text-right ${
                                  pos.realisedPnl >= 0
                                    ? "text-[#25E58D]"
                                    : "text-[#FF2B54]"
                                }`}
                              >
                                {pos.realisedPnl >= 0 ? "+" : ""}
                                {formatUSD(pos.realisedPnl)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* TAB 3: Trade Fills */}
              {activeTab === "fills" && (
                <div className="overflow-x-auto max-h-[420px]">
                  {!data.recentFills || data.recentFills.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#8B8D9C]">
                      No trade fills found.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#090A12]">
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                          <th className="py-3 px-4 font-medium">Market</th>
                          <th className="py-3 px-4 font-medium">Action</th>
                          <th className="py-3 px-4 font-medium">Role</th>
                          <th className="py-3 px-4 font-medium">Price</th>
                          <th className="py-3 px-4 font-medium">Size</th>
                          <th className="py-3 px-4 font-medium">Value</th>
                          <th className="py-3 px-4 font-medium">Fee</th>
                          <th className="py-3 px-4 font-medium">PnL</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Time
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {data.recentFills.map((f, i) => {
                          const isLong = f.direction === "Long";
                          return (
                            <tr
                              key={i}
                              className="hover:bg-[#12141F] transition"
                            >
                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-2">
                                  <TokenIcon symbol={f.underlying} size={18} />
                                  <span className="font-semibold text-white">
                                    {f.symbol}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                    isLong
                                      ? "bg-[#25E58D]/15 text-[#25E58D]"
                                      : "bg-[#FF2B54]/15 text-[#FF2B54]"
                                  }`}
                                >
                                  {f.direction}
                                </span>
                              </td>
                              <td className="py-2.5 px-4">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold mono ${
                                    f.isMaker
                                      ? "bg-[#25E58D]/10 text-[#25E58D]"
                                      : "bg-[#356BF8]/15 text-[#68CDFF]"
                                  }`}
                                >
                                  {f.isMaker ? "MAKER" : "TAKER"}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                {formatPrice(f.price)}
                              </td>
                              <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                {f.volume} {f.underlying}
                              </td>
                              <td className="py-2.5 px-4 mono font-medium text-white">
                                {formatUSD(f.filledValue)}
                              </td>
                              <td className="py-2.5 px-4 mono text-[#8B8D9C]">
                                {formatUSD(f.fee, 3)}
                              </td>
                              <td
                                className={`py-2.5 px-4 mono ${
                                  f.realisedPnl > 0
                                    ? "text-[#25E58D]"
                                    : f.realisedPnl < 0
                                    ? "text-[#FF2B54]"
                                    : "text-[#8B8D9C]"
                                }`}
                              >
                                {f.realisedPnl !== 0
                                  ? `${f.realisedPnl > 0 ? "+" : ""}${formatUSD(
                                      f.realisedPnl
                                    )}`
                                  : "-"}
                              </td>
                              <td className="py-2.5 px-4 text-right text-[#8B8D9C] mono">
                                {formatTime(f.createdAtMs)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* TAB 4: Deposits & Funding */}
              {activeTab === "transfers" && (
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#1C1E2A]">
                  {/* Deposits */}
                  <div>
                    <div className="px-4 py-2.5 bg-[#090A12] border-b border-[#1C1E2A] text-xs font-semibold text-[#DFE0E7] flex items-center justify-between">
                      <span>Deposits</span>
                      <span className="mono text-[#25E58D]">
                        {formatUSD(stats.totalDeposits)}
                      </span>
                    </div>
                    <div className="divide-y divide-[#1A1C29] max-h-80 overflow-y-auto">
                      {!data.deposits || data.deposits.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#8B8D9C]">
                          No deposits found.
                        </div>
                      ) : (
                        data.deposits.map((d) => (
                          <div
                            key={d.id}
                            className="px-4 py-3 flex items-center justify-between text-xs hover:bg-[#12141F]"
                          >
                            <div className="flex items-center gap-2.5">
                              <TokenIcon symbol="USDT0" size={20} />
                              <div>
                                <div className="font-semibold text-white mono">
                                  +{formatUSD(d.amount)} USDT0
                                </div>
                                <div className="text-[11px] text-[#8B8D9C] mono">
                                  Tx: {shortHash(d.txDigest)}
                                </div>
                              </div>
                            </div>
                            <span className="text-[#8B8D9C] mono">
                              {formatTime(d.depositedAtMs)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Recent Funding Payments */}
                  <div>
                    <div className="px-4 py-2.5 bg-[#090A12] border-b border-[#1C1E2A] text-xs font-semibold text-[#DFE0E7] flex items-center justify-between">
                      <span>Recent Funding</span>
                      <span
                        className={`mono ${
                          stats.netFunding >= 0
                            ? "text-[#25E58D]"
                            : "text-[#FF2B54]"
                        }`}
                      >
                        {stats.netFunding >= 0 ? "+" : ""}
                        {formatUSD(stats.netFunding, 4)}
                      </span>
                    </div>
                    <div className="divide-y divide-[#1A1C29] max-h-80 overflow-y-auto">
                      {!data.fundingPayments ||
                      data.fundingPayments.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#8B8D9C]">
                          No funding payments found.
                        </div>
                      ) : (
                        data.fundingPayments.map((fp) => (
                          <div
                            key={fp.id}
                            className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#12141F]"
                          >
                            <div className="flex items-center gap-2">
                              <TokenIcon symbol={fp.underlying} size={18} />
                              <span className="font-medium text-white">
                                {fp.symbol}
                              </span>
                              <span className="text-[11px] text-[#8B8D9C] mono">
                                ({fp.size} {fp.underlying})
                              </span>
                            </div>
                            <div className="flex items-center gap-3 mono">
                              <span
                                className={
                                  fp.payment >= 0
                                    ? "text-[#25E58D]"
                                    : "text-[#FF2B54]"
                                }
                              >
                                {fp.payment >= 0 ? "+" : ""}
                                {formatUSD(fp.payment, 4)}
                              </span>
                              <span className="text-[11px] text-[#8B8D9C]">
                                {formatTime(fp.updatedAtMs)}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 5: Global Volume Ranking (with Searched Wallet Pinned) */}
              {activeTab === "ranking" && exchange?.volumeLeaderboard && (
                <div>
                  <div className="px-4 py-3 bg-[#090A12] border-b border-[#1C1E2A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-3 text-[#8B8D9C]">
                      <span>
                        Your Rank:{" "}
                        <strong className="text-[#F6E626] mono">
                          #{stats.volumeRank} / {stats.totalRankedTraders}
                        </strong>{" "}
                        (Top {stats.volumePercentile.toFixed(1)}%)
                      </span>
                      <span>•</span>
                      <span>
                        Your Volume:{" "}
                        <strong className="text-white mono">
                          {formatUSD(stats.totalVolume)}
                        </strong>
                      </span>
                      {stats.volumeToNextRank > 0 && (
                        <>
                          <span>•</span>
                          <span>
                            Next Rank (#{stats.volumeRank - 1}):{" "}
                            <strong className="text-[#25E58D] mono">
                              +{formatUSD(stats.volumeToNextRank)} needed
                            </strong>
                          </span>
                        </>
                      )}
                    </div>
                    <input
                      type="text"
                      value={rankFilterQuery}
                      onChange={(e) => setRankFilterQuery(e.target.value)}
                      placeholder="Search wallet in leaderboard..."
                      className="w-full sm:w-64 bg-[#0C0D16] border border-[#222536] rounded-lg px-3 py-1 text-xs text-white mono focus:outline-none focus:border-[#356BF8]"
                    />
                  </div>

                  <div className="overflow-x-auto max-h-[440px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#090A12] z-10">
                        <tr className="border-b border-[#1C1E2A] text-[#8B8D9C]">
                          <th className="py-3 px-4 font-medium">Rank</th>
                          <th className="py-3 px-4 font-medium">Wallet</th>
                          <th className="py-3 px-4 font-medium">Total Volume</th>
                          <th className="py-3 px-4 font-medium">Maker Share</th>
                          <th className="py-3 px-4 font-medium">Fills</th>
                          <th className="py-3 px-4 font-medium">Equity</th>
                          <th className="py-3 px-4 font-medium">Total PnL</th>
                          <th className="py-3 px-4 font-medium text-right">
                            Vol Share
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1A1C29]">
                        {exchange.volumeLeaderboard.entries
                          .filter((e) => {
                            const q = rankFilterQuery.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              e.address.toLowerCase().includes(q) ||
                              e.accountId.toLowerCase().includes(q) ||
                              `#${e.rank}` === q
                            );
                          })
                          .map((e) => {
                            const isCurrentUser =
                              e.accountId.toLowerCase() ===
                                acc.id.toLowerCase() ||
                              (acc.address &&
                                e.address.toLowerCase() ===
                                  acc.address.toLowerCase());
                            return (
                              <tr
                                key={e.accountId}
                                className={`transition ${
                                  isCurrentUser
                                    ? "bg-[#356BF8]/15 hover:bg-[#356BF8]/20"
                                    : "hover:bg-[#12141F]"
                                }`}
                              >
                                <td className="py-2.5 px-4 mono font-bold">
                                  <span
                                    className={
                                      e.rank === 1
                                        ? "text-[#F6E626]"
                                        : e.rank <= 3
                                        ? "text-[#25E58D]"
                                        : "text-[#DFE0E7]"
                                    }
                                  >
                                    #{e.rank}
                                  </span>
                                  <span className="ml-1.5 text-[10px] text-[#8B8D9C] font-normal">
                                    (Top {e.percentile.toFixed(1)}%)
                                  </span>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        inspectAccount(e.address || e.accountId)
                                      }
                                      className="mono text-[#68CDFF] hover:underline font-medium cursor-pointer"
                                      title={e.address || e.accountId}
                                    >
                                      {shortHash(e.address || e.accountId)}
                                    </button>
                                    {isCurrentUser && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#25E58D]/20 text-[#25E58D] text-[10px] font-bold mono">
                                        YOU
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleFollow({
                                          accountId: e.accountId,
                                          address: e.address,
                                          label: `Rank #${e.rank}`,
                                        })
                                      }
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition cursor-pointer ${
                                        isFollowingTrader(e.accountId)
                                          ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                                          : "bg-[#131624] text-[#8B8D9C] border-[#24283D] hover:text-white hover:border-[#356BF8]"
                                      }`}
                                    >
                                      {isFollowingTrader(e.accountId)
                                        ? "Following"
                                        : "Follow"}
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 mono font-bold text-white">
                                  {formatUSD(e.totalVolume)}
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {e.makerRatio.toFixed(1)}%{" "}
                                  <span className="text-[#8B8D9C] text-[11px]">
                                    ({formatCompactUSD(e.makerVolume)})
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {e.fillsCount >= 1000
                                    ? "1,000+"
                                    : e.fillsCount.toLocaleString("en-US")}
                                </td>
                                <td className="py-2.5 px-4 mono text-[#DFE0E7]">
                                  {formatUSD(e.equity)}
                                </td>
                                <td
                                  className={`py-2.5 px-4 mono font-medium ${
                                    e.totalPnl >= 0
                                      ? "text-[#25E58D]"
                                      : "text-[#FF2B54]"
                                  }`}
                                >
                                  {e.totalPnl >= 0 ? "+" : ""}
                                  {formatUSD(e.totalPnl)}
                                </td>
                                <td className="py-2.5 px-4 mono text-right text-[#8B8D9C]">
                                  {e.volumeSharePct.toFixed(2)}%
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* REAL Ecosystem Community Footer */}
      <footer className="border-t border-[#181B28] bg-[#070810] mt-10 pb-16 md:pb-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-[#8B8D9C]">
          <div className="flex items-center gap-2.5">
            <RealEmblemMark size={15} className="text-[#DFE0E7]" />
            <span className="font-semibold text-[#DFE0E7]">
              REAL Community Analytics
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
            {[
              { label: "Trade", href: "https://app.real.xyz/perp/BTC-USDT" },
              { label: "Realscan", href: "https://realscan.xyz/" },
              { label: "Website", href: "https://real.xyz/" },
              { label: "Testnet", href: "https://testnet.real.xyz/" },
              { label: "Docs", href: "https://docs.real.xyz/" },
              { label: "Swagger UI", href: "https://indexer-swagger-ui.real.xyz/" },
              { label: "Rust SDK", href: "https://github.com/realmarkets/rust-sdk" },
              { label: "Support", href: "https://support.real.xyz/" },
            ].map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-white transition"
              >
                {link.label}
              </a>
            ))}
          </div>
        </div>
      </footer>
      </div>

      {/* Following & Live Position Alerts Hub + Floating Toasts */}
      <FollowingAlertsDrawer
        open={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        network={network}
        followedTraders={followedTraders}
        livePositions={followedLivePositions}
        alerts={traderAlerts}
        toasts={alertToasts}
        onDismissToast={(id) =>
          setAlertToasts((prev) => prev.filter((t) => t.id !== id))
        }
        settings={alertSettings}
        onUpdateSettings={handleUpdateAlertSettings}
        onAddManualTrader={handleAddManualTrader}
        onUnfollow={handleUnfollowTrader}
        onMarkAllRead={() => {
          setTraderAlerts((prev) => {
            const next = prev.map((a) =>
              a.network === network ? { ...a, read: true } : a
            );
            saveAlertLog(next);
            return next;
          });
        }}
        onClearAlerts={() => {
          setTraderAlerts((prev) => {
            const next = prev.filter((a) => a.network !== network);
            saveAlertLog(next);
            return next;
          });
        }}
        onSendTestAlert={handleSendTestAlert}
        onInspectAccount={inspectAccount}
      />
    </div>
  );
}
