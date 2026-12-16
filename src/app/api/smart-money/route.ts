import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";

const DEFAULT_SYSTEM_ACCOUNT_IDS = [
  "0xfdb52e334f5445643b0778b67e6f3e3a68ab1e179e44c1e0d3b69c7c2d77a7ad",
  "0xaa1569e10df674de4387e4f884eef752f2bad659a20ddf9e165e7fe7e1dd02d2",
];

const CACHE_TTL_MS = 45_000;

interface CacheEntry {
  updatedAtMs: number;
  payload: any;
}

const cacheByNetwork: Record<RealNetwork, CacheEntry | null> = {
  mainnet: null,
  testnet: null,
};

async function fetchJson<T = any>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface SmartPosition {
  accountId: string;
  address: string;
  traderRank: number;
  traderTotalPnl: number;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: "Long" | "Short";
  size: number;
  notionalValue: number;
  entryPrice: number;
  markPrice: number;
  liqPrice: number;
  unrealisedPnl: number;
  marginMode: string;
}

export interface MarketConsensus {
  marketId: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  smartLongOi: number;
  smartShortOi: number;
  smartTotalOi: number;
  smartLongCount: number;
  smartShortCount: number;
  smartLongPct: number;
  netExposure: number;
  weightedAvgLongEntry: number;
  weightedAvgShortEntry: number;
  smartUnrealisedPnl: number;
  crowdLongOi: number;
  crowdShortOi: number;
  crowdLongPct: number;
  divergencePct: number; // smartLongPct - crowdLongPct
  signal: "Strong Long" | "Long" | "Neutral" | "Short" | "Strong Short";
}

export interface SmartTraderSummary {
  rank: number;
  accountId: string;
  address: string;
  equity: number;
  realisedPnl: number;
  unrealisedPnl: number;
  totalPnl: number;
  winRatePct: number | null;
  winsCount: number;
  lossesCount: number;
  openPositionsCount: number;
  openNotional: number;
  openLongNotional: number;
  openShortNotional: number;
  dominantBias: "Long" | "Short" | "Hedged" | "Flat";
  positions: SmartPosition[];
}

export interface HallOfFameTrade {
  id: string;
  accountId: string;
  address: string;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: "Long" | "Short";
  status: "Closed" | "Live Open";
  pnl: number;
  notional: number;
  returnOnNotionalPct: number;
  entryPrice: number;
  exitPrice: number;
  wasLiquidated: boolean;
  durationMs: number;
  timestampMs: number;
}

export interface RektLiquidationEntry {
  id: string;
  liquidationId: string;
  accountId: string;
  address: string;
  marketId: string;
  symbol: string;
  underlying: string;
  direction: "Long" | "Short" | "Unknown";
  size: number;
  markPrice: number;
  liquidatedValue: number;
  marginGroup: string;
  outcome: string;
  reason: string;
  txHash: string;
  createdAtMs: number;
}

function buildCohortConsensus(
  cohortAccounts: any[],
  cohortIdSet: Set<string>,
  organicLivePositions: any[],
  marketMap: Record<string, { id: string; symbol: string; underlying: string; markPrice: number }>,
  accountAddressMap: Record<string, string>,
  rankMap: Record<string, { rank: number; totalPnl: number }>,
  crowdByMarket: Record<string, { longOi: number; shortOi: number }>
) {
  let smartLongOi = 0;
  let smartShortOi = 0;
  let smartLongCount = 0;
  let smartShortCount = 0;
  let smartUnrealisedPnl = 0;

  const perMarket: Record<
    string,
    {
      longOi: number;
      shortOi: number;
      longCount: number;
      shortCount: number;
      longEntryWeighted: number;
      shortEntryWeighted: number;
      uPnl: number;
    }
  > = {};

  const livePositions: SmartPosition[] = [];

  for (const p of organicLivePositions) {
    const accId = String(p.account_id || "").toLowerCase();
    if (!cohortIdSet.has(accId)) continue;

    const mId = p.market_id;
    const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
      id: mId,
      symbol: "UNKNOWN",
      underlying: "USDT",
      markPrice: 0,
    };
    const size = parseFloat(p.size || "0") || 0;
    const markPrice = parseFloat(p.live_values?.mark_price || "0") || mInfo.markPrice || 0;
    const notional = parseFloat(p.live_values?.notional_value || "0") || size * markPrice;
    if (notional <= 0) continue;

    const direction: "Long" | "Short" = p.direction === "Short" ? "Short" : "Long";
    const entryPrice = parseFloat(p.average_entry_price || "0") || 0;
    const liqPrice = parseFloat(p.live_values?.estimated_liquidation_price || "0") || 0;
    const uPnl = parseFloat(p.live_values?.unrealised_pnl || "0") || 0;

    if (!perMarket[mId]) {
      perMarket[mId] = {
        longOi: 0,
        shortOi: 0,
        longCount: 0,
        shortCount: 0,
        longEntryWeighted: 0,
        shortEntryWeighted: 0,
        uPnl: 0,
      };
    }

    if (direction === "Long") {
      smartLongOi += notional;
      smartLongCount += 1;
      perMarket[mId].longOi += notional;
      perMarket[mId].longCount += 1;
      perMarket[mId].longEntryWeighted += entryPrice * notional;
    } else {
      smartShortOi += notional;
      smartShortCount += 1;
      perMarket[mId].shortOi += notional;
      perMarket[mId].shortCount += 1;
      perMarket[mId].shortEntryWeighted += entryPrice * notional;
    }
    smartUnrealisedPnl += uPnl;
    perMarket[mId].uPnl += uPnl;

    const meta = rankMap[accId] || { rank: 999, totalPnl: 0 };
    livePositions.push({
      accountId: p.account_id,
      address: accountAddressMap[accId] || "",
      traderRank: meta.rank,
      traderTotalPnl: meta.totalPnl,
      marketId: mId,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      direction,
      size,
      notionalValue: notional,
      entryPrice,
      markPrice,
      liqPrice,
      unrealisedPnl: uPnl,
      marginMode: p.current_margin_mode || "Cross",
    });
  }

  livePositions.sort((a, b) => b.notionalValue - a.notionalValue);

  const marketConsensus: MarketConsensus[] = Object.entries(perMarket)
    .map(([mId, st]) => {
      const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
        id: mId,
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const totalOi = st.longOi + st.shortOi;
      const smartLongPct = totalOi > 0 ? (st.longOi / totalOi) * 100 : 50;

      // Crowd = rest of organic market excluding this cohort
      const totalCrowd = crowdByMarket[mId] || { longOi: 0, shortOi: 0 };
      const crowdLongOi = Math.max(0, totalCrowd.longOi - st.longOi);
      const crowdShortOi = Math.max(0, totalCrowd.shortOi - st.shortOi);
      const crowdTotal = crowdLongOi + crowdShortOi;
      const crowdLongPct = crowdTotal > 0 ? (crowdLongOi / crowdTotal) * 100 : 50;

      let signal: MarketConsensus["signal"] = "Neutral";
      if (smartLongPct >= 70) signal = "Strong Long";
      else if (smartLongPct >= 56) signal = "Long";
      else if (smartLongPct <= 30) signal = "Strong Short";
      else if (smartLongPct <= 44) signal = "Short";

      return {
        marketId: mId,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        markPrice: mInfo.markPrice,
        smartLongOi: st.longOi,
        smartShortOi: st.shortOi,
        smartTotalOi: totalOi,
        smartLongCount: st.longCount,
        smartShortCount: st.shortCount,
        smartLongPct,
        netExposure: st.longOi - st.shortOi,
        weightedAvgLongEntry: st.longOi > 0 ? st.longEntryWeighted / st.longOi : 0,
        weightedAvgShortEntry: st.shortOi > 0 ? st.shortEntryWeighted / st.shortOi : 0,
        smartUnrealisedPnl: st.uPnl,
        crowdLongOi,
        crowdShortOi,
        crowdLongPct,
        divergencePct: smartLongPct - crowdLongPct,
        signal,
      };
    })
    .sort((a, b) => b.smartTotalOi - a.smartTotalOi);

  const smartTotalOi = smartLongOi + smartShortOi;
  const cohortTotalPnl = cohortAccounts.reduce((s, a) => s + a.totalPnl, 0);
  const cohortTotalEquity = cohortAccounts.reduce((s, a) => s + a.equity, 0);

  return {
    cohortCount: cohortAccounts.length,
    cohortTotalPnl,
    cohortTotalEquity,
    smartLongOi,
    smartShortOi,
    smartTotalOi,
    smartLongCount,
    smartShortCount,
    smartLongPct: smartTotalOi > 0 ? (smartLongOi / smartTotalOi) * 100 : 50,
    netExposure: smartLongOi - smartShortOi,
    smartUnrealisedPnl,
    activePositionsCount: livePositions.length,
    marketConsensus,
    livePositions,
  };
}

async function computeSmartMoneyPayload(network: RealNetwork) {
  const baseUrl = getNetworkConfig(network).apiBase;

  const [marketsRes, tickersRes, accountsRes, livePosRes, liqsRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/accounts?p[s]=1000`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/positions/live?p[s]=1000`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/liquidations?p[s]=200`),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];
  const allAccounts = Array.isArray(accountsRes) ? accountsRes : accountsRes?.data || [];
  const allLivePositions = Array.isArray(livePosRes) ? livePosRes : livePosRes?.data || [];
  const allLiquidations = Array.isArray(liqsRes) ? liqsRes : liqsRes?.data || [];

  // Build market metadata map & system account exclusion set
  const marketMap: Record<
    string,
    { id: string; symbol: string; underlying: string; markPrice: number }
  > = {};
  const systemAccountSet = new Set<string>(DEFAULT_SYSTEM_ACCOUNT_IDS);

  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketMap[m.id] = {
      id: m.id,
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
    };
    if (Array.isArray(m.roles?.market_makers)) {
      for (const mm of m.roles.market_makers) {
        if (typeof mm === "string") systemAccountSet.add(mm.toLowerCase());
      }
    }
    if (typeof m.roles?.designated_liquidator_account_id === "string") {
      systemAccountSet.add(m.roles.designated_liquidator_account_id.toLowerCase());
    }
  }

  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol = t.symbol || marketMap[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying = marketMap[id]?.underlying || known?.underlying || symbol.split("-")[0];
    marketMap[id] = {
      id,
      symbol,
      underlying,
      markPrice:
        parseFloat(t.mark_price || t.last_traded_price || "0") ||
        marketMap[id]?.markPrice ||
        0,
    };
  }

  // Normalize organic accounts
  const accountAddressMap: Record<string, string> = {};
  const organicAccounts = allAccounts
    .filter((a) => a?.id && !systemAccountSet.has(String(a.id).toLowerCase()))
    .map((a) => {
      const idLower = String(a.id).toLowerCase();
      accountAddressMap[idLower] = a.address || "";
      const equity = parseFloat(a.equity || "0") || 0;
      const realisedPnl = parseFloat(a.realised_pnl || "0") || 0;
      const unrealisedPnl = parseFloat(a.unrealised_pnl || "0") || 0;
      return {
        id: a.id as string,
        idLower,
        address: (a.address || "") as string,
        equity,
        realisedPnl,
        unrealisedPnl,
        totalPnl: realisedPnl + unrealisedPnl,
      };
    });

  // Also capture addresses of any system accounts just in case
  for (const a of allAccounts) {
    if (a?.id && !accountAddressMap[String(a.id).toLowerCase()]) {
      accountAddressMap[String(a.id).toLowerCase()] = a.address || "";
    }
  }

  const organicSortedDesc = [...organicAccounts].sort((a, b) => b.totalPnl - a.totalPnl);
  const allProfitableAccounts = organicSortedDesc.filter((a) => a.totalPnl > 0);
  const top20Accounts = allProfitableAccounts.slice(0, 20);
  const top25Winners = allProfitableAccounts.slice(0, 25);
  const top25Losers = [...organicAccounts]
    .filter((a) => a.totalPnl < 0)
    .sort((a, b) => a.totalPnl - b.totalPnl)
    .slice(0, 25);

  const rankMap: Record<string, { rank: number; totalPnl: number }> = {};
  allProfitableAccounts.forEach((a, idx) => {
    rankMap[a.idLower] = { rank: idx + 1, totalPnl: a.totalPnl };
  });

  // Filter live positions to organic accounts and compute crowd OI per market
  const organicLivePositions = allLivePositions.filter(
    (p) => p?.account_id && !systemAccountSet.has(String(p.account_id).toLowerCase())
  );

  let totalOrganicLongOi = 0;
  let totalOrganicShortOi = 0;
  const crowdByMarket: Record<string, { longOi: number; shortOi: number }> = {};

  for (const p of organicLivePositions) {
    const mId = p.market_id;
    const mInfo = marketMap[mId] || KNOWN_MARKETS[mId];
    const size = parseFloat(p.size || "0") || 0;
    const markPrice = parseFloat(p.live_values?.mark_price || "0") || mInfo?.markPrice || 0;
    const notional = parseFloat(p.live_values?.notional_value || "0") || size * markPrice;
    if (notional <= 0) continue;
    if (!crowdByMarket[mId]) crowdByMarket[mId] = { longOi: 0, shortOi: 0 };
    if (p.direction === "Short") {
      crowdByMarket[mId].shortOi += notional;
      totalOrganicShortOi += notional;
    } else {
      crowdByMarket[mId].longOi += notional;
      totalOrganicLongOi += notional;
    }
  }

  const top20IdSet = new Set(top20Accounts.map((a) => a.idLower));
  const allProfitableIdSet = new Set(allProfitableAccounts.map((a) => a.idLower));

  const top20Consensus = buildCohortConsensus(
    top20Accounts,
    top20IdSet,
    organicLivePositions,
    marketMap,
    accountAddressMap,
    rankMap,
    crowdByMarket
  );

  const allProfitableConsensus = buildCohortConsensus(
    allProfitableAccounts,
    allProfitableIdSet,
    organicLivePositions,
    marketMap,
    accountAddressMap,
    rankMap,
    crowdByMarket
  );

  // Fetch closed historic positions for Top 25 Winners + Top 25 Losers in parallel (per-account so HFT dust doesn't drown them)
  const targetAccountsForHistory = [
    ...new Map(
      [...top25Winners, ...top25Losers].map((a) => [a.idLower, a])
    ).values(),
  ];

  const historicByAccount: Record<string, any[]> = {};
  const batchSize = 25;
  for (let i = 0; i < targetAccountsForHistory.length; i += batchSize) {
    const batch = targetAccountsForHistory.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (acc) => {
        const res = await fetchJson<{ data?: any[] }>(
          `${baseUrl}/positions/historic?f[account_ids]=${encodeURIComponent(acc.id)}&p[s]=100`
        );
        const list = Array.isArray(res) ? res : res?.data || [];
        return { idLower: acc.idLower, list };
      })
    );
    for (const r of results) {
      historicByAccount[r.idLower] = r.list;
    }
  }

  // Build Top 20 Smart Trader detailed cards (including win rate from closed positions + live positions)
  const positionsByAccount: Record<string, SmartPosition[]> = {};
  for (const p of top20Consensus.livePositions) {
    const key = p.accountId.toLowerCase();
    if (!positionsByAccount[key]) positionsByAccount[key] = [];
    positionsByAccount[key].push(p);
  }

  const top20Traders: SmartTraderSummary[] = top20Accounts.map((acc, idx) => {
    const hist = historicByAccount[acc.idLower] || [];
    let winsCount = 0;
    let lossesCount = 0;
    for (const h of hist) {
      const rp = parseFloat(h.realised_pnl || "0") || 0;
      if (rp > 0.01) winsCount += 1;
      else if (rp < -0.01) lossesCount += 1;
    }
    const decided = winsCount + lossesCount;
    const winRatePct = decided > 0 ? (winsCount / decided) * 100 : null;

    const livePos = positionsByAccount[acc.idLower] || [];
    const openLongNotional = livePos
      .filter((p) => p.direction === "Long")
      .reduce((s, p) => s + p.notionalValue, 0);
    const openShortNotional = livePos
      .filter((p) => p.direction === "Short")
      .reduce((s, p) => s + p.notionalValue, 0);
    const openNotional = openLongNotional + openShortNotional;

    let dominantBias: SmartTraderSummary["dominantBias"] = "Flat";
    if (openNotional > 0) {
      const longShare = openLongNotional / openNotional;
      if (longShare >= 0.7) dominantBias = "Long";
      else if (longShare <= 0.3) dominantBias = "Short";
      else dominantBias = "Hedged";
    }

    return {
      rank: idx + 1,
      accountId: acc.id,
      address: acc.address,
      equity: acc.equity,
      realisedPnl: acc.realisedPnl,
      unrealisedPnl: acc.unrealisedPnl,
      totalPnl: acc.totalPnl,
      winRatePct,
      winsCount,
      lossesCount,
      openPositionsCount: livePos.length,
      openNotional,
      openLongNotional,
      openShortNotional,
      dominantBias,
      positions: livePos,
    };
  });

  // Aggregate closed trades for Hall of Fame (Biggest Wins & Biggest Realized Blowups)
  const closedTrades: HallOfFameTrade[] = [];
  const seenTradeKey = new Set<string>();

  for (const [accLower, list] of Object.entries(historicByAccount)) {
    for (const h of list) {
      const pnl = parseFloat(h.realised_pnl || "0") || 0;
      if (Math.abs(pnl) < 1) continue; // ignore sub-$1 dust
      const key = `${accLower}:${h.market_id}:${h.index}:${h.updated_at_ms}`;
      if (seenTradeKey.has(key)) continue;
      seenTradeKey.add(key);

      const mInfo = marketMap[h.market_id] || KNOWN_MARKETS[h.market_id] || {
        id: h.market_id,
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const maxNotional =
        parseFloat(h.live_values?.max_notional_value || "0") ||
        (parseFloat(h.traded_turnover || "0") || 0) / 2;
      const entryPrice = parseFloat(h.average_entry_price || "0") || 0;
      const exitPrice = parseFloat(h.average_closing_price || "0") || 0;
      const createdAtMs = Number(h.created_at_ms || 0);
      const updatedAtMs = Number(h.updated_at_ms || createdAtMs);

      closedTrades.push({
        id: key,
        accountId: h.account_id,
        address: accountAddressMap[accLower] || "",
        marketId: h.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: h.direction === "Short" ? "Short" : "Long",
        status: "Closed",
        pnl,
        notional: maxNotional,
        returnOnNotionalPct: maxNotional > 0 ? (pnl / maxNotional) * 100 : 0,
        entryPrice,
        exitPrice,
        wasLiquidated: Boolean(h.was_liquidated),
        durationMs: Math.max(0, updatedAtMs - createdAtMs),
        timestampMs: updatedAtMs,
      });
    }
  }

  // Also include massive live open winners so currently running legendary trades shine too
  const liveBigWinners: HallOfFameTrade[] = organicLivePositions
    .map((p) => {
      const uPnl = parseFloat(p.live_values?.unrealised_pnl || "0") || 0;
      const accLower = String(p.account_id || "").toLowerCase();
      const mInfo = marketMap[p.market_id] || KNOWN_MARKETS[p.market_id] || {
        id: p.market_id,
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const size = parseFloat(p.size || "0") || 0;
      const markPrice = parseFloat(p.live_values?.mark_price || "0") || mInfo.markPrice || 0;
      const notional = parseFloat(p.live_values?.notional_value || "0") || size * markPrice;
      const entryPrice = parseFloat(p.average_entry_price || "0") || 0;
      const ts = Number(p.updated_at_ms || p.created_at_ms || Date.now());
      return {
        id: `live:${accLower}:${p.market_id}`,
        accountId: p.account_id as string,
        address: accountAddressMap[accLower] || "",
        marketId: p.market_id as string,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: (p.direction === "Short" ? "Short" : "Long") as "Long" | "Short",
        status: "Live Open" as const,
        pnl: uPnl,
        notional,
        returnOnNotionalPct: notional > 0 ? (uPnl / notional) * 100 : 0,
        entryPrice,
        exitPrice: markPrice,
        wasLiquidated: false,
        durationMs: Math.max(0, Date.now() - Number(p.created_at_ms || ts)),
        timestampMs: ts,
      };
    })
    .filter((t) => t.pnl >= 10);

  // Parse and deduplicate Global Liquidations
  const liqSeen = new Set<string>();
  const parsedLiquidations: RektLiquidationEntry[] = [];

  for (const l of allLiquidations) {
    const accId = String(l.account_id || "");
    const accLower = accId.toLowerCase();
    if (!accId || systemAccountSet.has(accLower)) continue;

    // Support both flat schema and legacy positions[] schema
    if (Array.isArray(l.positions) && l.positions.length > 0) {
      for (const lp of l.positions) {
        const mId = lp.market_id;
        const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
          id: mId,
          symbol: "UNKNOWN",
          underlying: "USDT",
          markPrice: 0,
        };
        const size = parseFloat(lp.size || "0") || 0;
        const markPrice = mInfo.markPrice || 0;
        const val = size * markPrice;
        const key = `${l.liquidation_id}:${mId}:${size}`;
        if (liqSeen.has(key) || val <= 0) continue;
        liqSeen.add(key);

        parsedLiquidations.push({
          id: key,
          liquidationId: String(l.liquidation_id || ""),
          accountId: accId,
          address: accountAddressMap[accLower] || "",
          marketId: mId,
          symbol: mInfo.symbol,
          underlying: mInfo.underlying,
          direction: lp.direction === "Short" ? "Short" : lp.direction === "Long" ? "Long" : "Unknown",
          size,
          markPrice,
          liquidatedValue: val,
          marginGroup: l.margin_group || "Cross",
          outcome: l.outcome || "Liquidation",
          reason: l.outcome_detail?.reason || l.trigger || "",
          txHash: l.sequencer_tx_hash || "",
          createdAtMs: Number(l.created_at_ms || 0),
        });
      }
    } else if (l.market_id) {
      const mId = l.market_id;
      const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
        id: mId,
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const size =
        parseFloat(l.outcome_detail?.size || "0") ||
        parseFloat(l.position_before?.size || "0") ||
        0;
      const markPrice =
        parseFloat(l.outcome_detail?.price || "0") ||
        parseFloat(l.mark_price || "0") ||
        mInfo.markPrice ||
        0;
      const val = size * markPrice;
      const key = `${l.liquidation_id}:${mId}:${size}:${l.created_at_ms}`;
      if (liqSeen.has(key) || val <= 0) continue;
      liqSeen.add(key);

      const dirRaw = l.position_before?.direction;
      parsedLiquidations.push({
        id: key,
        liquidationId: String(l.liquidation_id || ""),
        accountId: accId,
        address: accountAddressMap[accLower] || "",
        marketId: mId,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: dirRaw === "Short" ? "Short" : dirRaw === "Long" ? "Long" : "Unknown",
        size,
        markPrice,
        liquidatedValue: val,
        marginGroup: l.margin_group || "Cross",
        outcome: l.outcome || "Takeover",
        reason: l.outcome_detail?.reason || l.trigger || "",
        txHash: l.sequencer_tx_hash || "",
        createdAtMs: Number(l.created_at_ms || 0),
      });
    }
  }

  const now = Date.now();
  const cutoff7d = now - 7 * 24 * 60 * 60 * 1000;

  function buildHallWindow(minTimestampMs: number) {
    const wins = [...closedTrades.filter((t) => t.pnl > 0 && t.timestampMs >= minTimestampMs), ...liveBigWinners]
      .sort((a, b) => b.pnl - a.pnl)
      .slice(0, 25);

    const blowups = closedTrades
      .filter((t) => t.pnl < 0 && t.timestampMs >= minTimestampMs)
      .sort((a, b) => a.pnl - b.pnl)
      .slice(0, 25);

    const liqs = parsedLiquidations
      .filter((l) => l.createdAtMs >= minTimestampMs)
      .sort((a, b) => b.liquidatedValue - a.liquidatedValue);

    let totalLiquidatedUsd = 0;
    let longLiquidatedUsd = 0;
    let shortLiquidatedUsd = 0;
    const byMkt: Record<string, { symbol: string; underlying: string; totalUsd: number; count: number }> = {};

    for (const l of liqs) {
      totalLiquidatedUsd += l.liquidatedValue;
      if (l.direction === "Long") longLiquidatedUsd += l.liquidatedValue;
      else if (l.direction === "Short") shortLiquidatedUsd += l.liquidatedValue;

      if (!byMkt[l.symbol]) {
        byMkt[l.symbol] = { symbol: l.symbol, underlying: l.underlying, totalUsd: 0, count: 0 };
      }
      byMkt[l.symbol].totalUsd += l.liquidatedValue;
      byMkt[l.symbol].count += 1;
    }

    const mostRektMarket =
      Object.values(byMkt).sort((a, b) => b.totalUsd - a.totalUsd)[0] || null;

    return {
      biggestWins: wins,
      biggestBlowups: blowups,
      biggestLiquidations: liqs.slice(0, 30),
      stats: {
        totalLiquidatedUsd,
        longLiquidatedUsd,
        shortLiquidatedUsd,
        liquidationCount: liqs.length,
        biggestSingleRektUsd: liqs[0]?.liquidatedValue || 0,
        biggestSingleWinUsd: wins[0]?.pnl || 0,
        mostRektMarket,
      },
    };
  }

  const totalOrganicOi = totalOrganicLongOi + totalOrganicShortOi;

  return {
    network,
    updatedAtMs: now,
    organicSummary: {
      totalOrganicAccounts: organicAccounts.length,
      profitableAccountsCount: allProfitableAccounts.length,
      totalOrganicLongOi,
      totalOrganicShortOi,
      organicLongPct: totalOrganicOi > 0 ? (totalOrganicLongOi / totalOrganicOi) * 100 : 50,
    },
    cohorts: {
      top20: top20Consensus,
      allProfitable: allProfitableConsensus,
    },
    top20Traders,
    hallOfFame: {
      "7d": buildHallWindow(cutoff7d),
      all: buildHallWindow(0),
    },
  };
}

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const force = request.nextUrl.searchParams.get("refresh") === "1";

  const cacheHeader = force
    ? "no-store"
    : "public, max-age=0, s-maxage=45, stale-while-revalidate=90";

  const cached = cacheByNetwork[network];
  if (!force && cached && Date.now() - cached.updatedAtMs < CACHE_TTL_MS) {
    return NextResponse.json(cached.payload, {
      status: 200,
      headers: { "Cache-Control": cacheHeader },
    });
  }

  try {
    const payload = await computeSmartMoneyPayload(network);
    cacheByNetwork[network] = {
      updatedAtMs: Date.now(),
      payload,
    };
    return NextResponse.json(payload, {
      status: 200,
      headers: { "Cache-Control": cacheHeader },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load Smart Money telemetry" },
      { status: 500 }
    );
  }
}
