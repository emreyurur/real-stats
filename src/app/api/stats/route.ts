import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import {
  getGlobalVolumeLeaderboard,
  fetchFullPositionTurnover,
} from "@/lib/volumeLeaderboard";
import { parseNetwork, getNetworkConfig } from "@/lib/network";

export const maxDuration = 60;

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

async function resolveAccount(baseUrl: string, query: string) {
  const q = query.trim();
  if (!q) return null;

  // 1. Direct account_id lookup
  const direct = await fetchJson<{ data?: any }>(`${baseUrl}/accounts/${encodeURIComponent(q)}`);
  const directObj = direct?.data || direct;
  if (directObj && typeof directObj === "object" && directObj.id) {
    return directObj;
  }

  // 2. Wallet address lookup
  const byAddr = await fetchJson<{ data?: any[] }>(
    `${baseUrl}/accounts?f[address]=${encodeURIComponent(q)}`
  );
  const addrList = Array.isArray(byAddr) ? byAddr : byAddr?.data || [];
  if (addrList.length > 0) return addrList[0];

  // 3. Account object ID lookup
  const byObj = await fetchJson<{ data?: any[] }>(
    `${baseUrl}/accounts?f[account_object_id]=${encodeURIComponent(q)}`
  );
  const objList = Array.isArray(byObj) ? byObj : byObj?.data || [];
  if (objList.length > 0) return objList[0];

  return null;
}

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") || "").trim();
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const baseUrl = getNetworkConfig(network).apiBase;

  const [
    account,
    marketsRes,
    tickersRes,
    assetsRes,
    insuranceSourcesRes,
    globalLivePosRes,
    globalTradesRes,
    globalLiqsRes,
    globalAccsRes,
    volumeLeaderboard,
  ] = await Promise.all([
    query ? resolveAccount(baseUrl, query) : Promise.resolve(null),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/assets`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/insurance-sources`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/positions/live?p[s]=500`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/trades?p[s]=40`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/liquidations?p[s]=30`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/accounts?p[s]=300`),
    getGlobalVolumeLeaderboard(network),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];
  const assetsList = Array.isArray(assetsRes) ? assetsRes : assetsRes?.data || [];
  const insuranceSourcesList = Array.isArray(insuranceSourcesRes)
    ? insuranceSourcesRes
    : insuranceSourcesRes?.data || [];
  const globalLivePositions = Array.isArray(globalLivePosRes)
    ? globalLivePosRes
    : globalLivePosRes?.data || [];
  const globalTrades = Array.isArray(globalTradesRes)
    ? globalTradesRes
    : globalTradesRes?.data || [];
  const globalLiquidations = Array.isArray(globalLiqsRes)
    ? globalLiqsRes
    : globalLiqsRes?.data || [];
  const globalAccounts = Array.isArray(globalAccsRes)
    ? globalAccsRes
    : globalAccsRes?.data || [];

  const marketMap: Record<
    string,
    {
      id: string;
      symbol: string;
      underlying: string;
      markPrice: number;
      high24h: number;
      low24h: number;
      priceChange24h: number;
      turnover24h: number;
      volume24h: number;
      openInterestValue: number;
      insuranceAvailable: number;
      fundingRate: number;
      nextFundingTimeMs: number;
      maxLeverage: number;
      longOiValue: number;
      shortOiValue: number;
    }
  > = {};

  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketMap[m.id] = {
      id: m.id,
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
      high24h: 0,
      low24h: 0,
      priceChange24h: 0,
      turnover24h: 0,
      volume24h: 0,
      openInterestValue: 0,
      insuranceAvailable: 0,
      fundingRate: 0,
      nextFundingTimeMs: 0,
      maxLeverage: parseFloat(m.risk_engine?.max_leverage || "20") || 20,
      longOiValue: 0,
      shortOiValue: 0,
    };
  }

  let exchangeTurnover24h = 0;
  let exchangeOpenInterest = 0;
  let exchangeInsurance = 0;

  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol = t.symbol || marketMap[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying = marketMap[id]?.underlying || known?.underlying || symbol.split("-")[0];
    const turnover = parseFloat(t.turnover_24h || "0") || 0;
    const oiVal = parseFloat(t.open_interest_value || "0") || 0;
    const insVal = parseFloat(t.insurance_available || "0") || 0;

    exchangeTurnover24h += turnover;
    exchangeOpenInterest += oiVal;
    exchangeInsurance += insVal;

    marketMap[id] = {
      id,
      symbol,
      underlying,
      markPrice:
        parseFloat(t.mark_price || t.last_traded_price || "0") ||
        marketMap[id]?.markPrice ||
        0,
      high24h: parseFloat(t.high_price_24h || "0") || 0,
      low24h: parseFloat(t.low_price_24h || "0") || 0,
      priceChange24h: (parseFloat(t.price_change_24h || "0") || 0) * 100,
      turnover24h: turnover,
      volume24h: parseFloat(t.volume_24h || "0") || 0,
      openInterestValue: oiVal,
      insuranceAvailable: insVal,
      fundingRate: (parseFloat(t.perp_next_funding_rate || "0") || 0) * 100,
      nextFundingTimeMs: Number(t.perp_next_funding_time_ms || 0),
      maxLeverage: marketMap[id]?.maxLeverage || 20,
      longOiValue: 0,
      shortOiValue: 0,
    };
  }

  // Identify official Market Makers & Designated Liquidator so Long/Short skew reflects organic trader positioning
  const systemAccountSet = new Set<string>([
    "0xfdb52e334f5445643b0778b67e6f3e3a68ab1e179e44c1e0d3b69c7c2d77a7ad",
    "0xaa1569e10df674de4387e4f884eef752f2bad659a20ddf9e165e7fe7e1dd02d2",
  ]);
  for (const m of marketsList) {
    if (Array.isArray(m.roles?.market_makers)) {
      for (const mm of m.roles.market_makers) {
        if (typeof mm === "string") systemAccountSet.add(mm.toLowerCase());
      }
    }
    if (typeof m.roles?.designated_liquidator_account_id === "string") {
      systemAccountSet.add(m.roles.designated_liquidator_account_id.toLowerCase());
    }
  }

  // Compute organic trader Long vs Short Open Interest and Whale Live Positions
  let totalLongOi = 0;
  let totalShortOi = 0;
  let globalLongCount = 0;
  let globalShortCount = 0;

  const whalePositions = globalLivePositions
    .map((p) => {
      const mInfo = marketMap[p.market_id] || KNOWN_MARKETS[p.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const size = parseFloat(p.size || "0") || 0;
      const markPrice =
        parseFloat(p.live_values?.mark_price || "0") || mInfo.markPrice || 0;
      const notional =
        parseFloat(p.live_values?.notional_value || "0") || size * markPrice;
      const isLong = p.direction === "Long";
      const isSystem = systemAccountSet.has(String(p.account_id || "").toLowerCase());

      if (notional > 0 && !isSystem) {
        if (isLong) {
          totalLongOi += notional;
          globalLongCount += 1;
          if (marketMap[p.market_id]) {
            marketMap[p.market_id].longOiValue += notional;
          }
        } else {
          totalShortOi += notional;
          globalShortCount += 1;
          if (marketMap[p.market_id]) {
            marketMap[p.market_id].shortOiValue += notional;
          }
        }
      }

      return {
        accountId: p.account_id,
        marketId: p.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: p.direction,
        size,
        notionalValue: notional,
        entryPrice: parseFloat(p.average_entry_price || "0") || 0,
        markPrice,
        liqPrice:
          parseFloat(p.live_values?.estimated_liquidation_price || "0") || 0,
        unrealisedPnl: parseFloat(p.live_values?.unrealised_pnl || "0") || 0,
        marginMode: p.current_margin_mode || "Cross",
      };
    })
    .filter((p) => p.notionalValue > 0)
    .sort((a, b) => b.notionalValue - a.notionalValue)
    .slice(0, 30);

  // Format Global Trade Tape
  const recentGlobalTrades = globalTrades.slice(0, 35).map((t) => {
    const mInfo = marketMap[t.market_id] || KNOWN_MARKETS[t.market_id] || {
      symbol: "UNKNOWN",
      underlying: "USDT",
    };
    const price = parseFloat(t.price || "0") || 0;
    const volume = parseFloat(t.volume || "0") || 0;
    return {
      id: t.id,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      side: t.side || "Buy",
      price,
      volume,
      notional: price * volume,
      buyerAccountId: t.buyer_account_id,
      sellerAccountId: t.seller_account_id,
      createdAtMs: t.created_at_ms,
    };
  });

  // Format Global Liquidations (supports both v1 flat liquidation schema and legacy positions[] array)
  const recentGlobalLiquidations = globalLiquidations.slice(0, 25).map((liq) => {
    const firstPos = liq.positions?.[0] || {};
    const marketId = liq.market_id || firstPos.market_id;
    const mInfo = marketMap[marketId] ||
      KNOWN_MARKETS[marketId] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
    const size =
      parseFloat(
        liq.outcome_detail?.size ||
          liq.position_before?.size ||
          firstPos.liquidated_position_size ||
          "0"
      ) || 0;
    const liqPrice =
      parseFloat(liq.outcome_detail?.price || liq.mark_price || "0") ||
      mInfo.markPrice ||
      0;
    return {
      id: liq.liquidation_id,
      accountId: liq.account_id,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      size,
      estValue: size * liqPrice,
      status: liq.outcome || firstPos.status || "Liquidated",
      createdAtMs: liq.created_at_ms,
    };
  });

  // Format Top Accounts Leaderboard
  const topTraders = globalAccounts
    .map((a) => {
      const equity = parseFloat(a.equity || "0") || 0;
      const realisedPnl = parseFloat(a.realised_pnl || "0") || 0;
      const unrealisedPnl = parseFloat(a.unrealised_pnl || "0") || 0;
      return {
        id: a.id,
        address: a.address,
        equity,
        realisedPnl,
        unrealisedPnl,
        totalPnl: realisedPnl + unrealisedPnl,
      };
    })
    .filter((a) => a.equity > 0 || a.totalPnl !== 0)
    .sort((a, b) => b.totalPnl - a.totalPnl)
    .slice(0, 25);

  const primaryAsset = assetsList[0] || {};
  const exchangeTvl = parseFloat(primaryAsset.current_tvl || "0") || 0;
  const maxTvl = parseFloat(primaryAsset.max_tvl || "2000000") || 2000000;
  const cooldownCount = Number(primaryAsset.cooldown_withdrawal_count || 0);
  const cooldownTotal = parseFloat(primaryAsset.cooldown_withdrawal_total || "0") || 0;

  // True shared Insurance Fund pool balance from /api/v1/insurance-sources (avoid double-counting per-market caps)
  const trueInsurancePool = insuranceSourcesList.reduce(
    (sum: number, src: any) =>
      sum + (parseFloat(src?.available_balance || src?.balance || "0") || 0),
    0
  );

  const exchangePayload = {
    tvl: exchangeTvl,
    maxTvl,
    tvlUtilizationPct: maxTvl > 0 ? (exchangeTvl / maxTvl) * 100 : 0,
    turnover24h: exchangeTurnover24h,
    openInterest: exchangeOpenInterest,
    insuranceFund: trueInsurancePool > 0 ? trueInsurancePool : exchangeInsurance,
    cooldownCount,
    cooldownTotal,
    totalLongOi,
    totalShortOi,
    longShortRatioPct:
      totalLongOi + totalShortOi > 0
        ? (totalLongOi / (totalLongOi + totalShortOi)) * 100
        : 50,
    openPositionsCount: globalLongCount + globalShortCount,
    globalLongCount,
    globalShortCount,
    markets: Object.values(marketMap).sort((a, b) => b.turnover24h - a.turnover24h),
    whalePositions,
    recentGlobalTrades,
    recentGlobalLiquidations,
    topTraders,
    volumeLeaderboard: {
      totalTraders: volumeLeaderboard.totalTraders,
      totalExchangeUserVolume: volumeLeaderboard.totalExchangeUserVolume,
      entries: volumeLeaderboard.entries,
    },
  };

  if (!query) {
    const hasLeaderboard = volumeLeaderboard.entries.length > 0;
    return NextResponse.json(
      {
        found: false,
        query: "",
        exchange: exchangePayload,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": hasLeaderboard
            ? "public, max-age=0, s-maxage=30, stale-while-revalidate=60"
            : "no-store",
        },
      }
    );
  }

  if (!account) {
    return NextResponse.json(
      {
        found: false,
        query,
        exchange: exchangePayload,
      },
      { status: 404 }
    );
  }

  const accountId = account.id;

  const [
    fillsRes,
    livePosRes,
    histPosRes,
    depositsRes,
    withdrawalsRes,
    fundingRes,
    liqRes,
    ordersRes,
  ] = await Promise.all([
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/accounts/${encodeURIComponent(accountId)}/fills?p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/positions/live?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/positions/historic?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/deposits?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/withdrawals?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/funding-payments?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/liquidations?f[account_ids]=${encodeURIComponent(accountId)}&p[s]=1000`
    ),
    fetchJson<{ data?: any[] }>(
      `${baseUrl}/accounts/${encodeURIComponent(accountId)}/orders?p[s]=200`
    ),
  ]);

  const fills = Array.isArray(fillsRes) ? fillsRes : fillsRes?.data || [];
  const livePositions = Array.isArray(livePosRes) ? livePosRes : livePosRes?.data || [];
  const historicPositions = Array.isArray(histPosRes) ? histPosRes : histPosRes?.data || [];
  const deposits = Array.isArray(depositsRes) ? depositsRes : depositsRes?.data || [];
  const withdrawals = Array.isArray(withdrawalsRes) ? withdrawalsRes : withdrawalsRes?.data || [];
  const fundingPayments = Array.isArray(fundingRes) ? fundingRes : fundingRes?.data || [];
  const liquidations = Array.isArray(liqRes) ? liqRes : liqRes?.data || [];
  const rawOrders = Array.isArray(ordersRes) ? ordersRes : ordersRes?.data || [];

  const openOrders = rawOrders
    .filter((o) => {
      const st = String(o?.status || "");
      return st === "Active" || st === "Pending";
    })
    .map((o) => {
      const mInfo = marketMap[o.market_id] || KNOWN_MARKETS[o.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const isConditional = Boolean(o.conditional && typeof o.conditional === "object");
      const cid = String(o.client_order_id || "").toUpperCase();
      const side: "Buy" | "Sell" = o.side === "Sell" ? "Sell" : "Buy";
      const reduceOnly = Boolean(o.reduce_only);
      const triggerCond = String(o.conditional?.trigger_condition || "");

      let orderKind: "Limit" | "SL" | "TP" | "Trigger" = "Limit";
      if (isConditional) {
        if (cid.startsWith("SL-") || cid.startsWith("SL_")) orderKind = "SL";
        else if (cid.startsWith("TP-") || cid.startsWith("TP_")) orderKind = "TP";
        else if (reduceOnly && side === "Sell" && triggerCond === "FallsBelow") orderKind = "SL";
        else if (reduceOnly && side === "Sell" && triggerCond === "RisesAbove") orderKind = "TP";
        else if (reduceOnly && side === "Buy" && triggerCond === "RisesAbove") orderKind = "SL";
        else if (reduceOnly && side === "Buy" && triggerCond === "FallsBelow") orderKind = "TP";
        else orderKind = "Trigger";
      }

      const price = isConditional
        ? parseFloat(o.conditional?.trigger_price || o.price || "0") || 0
        : parseFloat(o.price || "0") || 0;
      const remainingQty = parseFloat(o.remaining_quantity || o.quantity || "0") || 0;
      const condQty = parseFloat(o.conditional?.quantity || "0") || 0;
      const qtyType = String(o.conditional?.quantity_type || "");
      const positionPct =
        isConditional && qtyType === "PercentageOfPositionAtTrigger" && condQty > 0
          ? Math.min(100, condQty * 100)
          : null;

      let orderValue = parseFloat(o.order_value || "0") || (price > 0 && remainingQty > 0 ? price * remainingQty : 0);
      if (orderValue <= 0 && positionPct !== null) {
        const matchingPos = livePositions.find((p) => p.market_id === o.market_id);
        const posSize = parseFloat(matchingPos?.size || "0") || 0;
        if (posSize > 0 && price > 0) {
          orderValue = posSize * (positionPct / 100) * price;
        }
      }

      return {
        id: String(o.id),
        marketId: o.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        side,
        orderKind,
        status: String(o.status || "Active"),
        price,
        markPrice: mInfo.markPrice || 0,
        remainingQty,
        orderValue,
        positionPct,
        reduceOnly,
        postOnly: Boolean(o.post_only),
        triggerCondition: triggerCond,
        referencePrice: String(o.conditional?.reference_price || ""),
        createdAtMs: Number(o.created_at_ms || o.updated_at_ms || 0),
      };
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  let totalVolume = 0;
  let makerVolume = 0;
  let takerVolume = 0;
  let totalFees = 0;
  let makerFillsCount = 0;
  let takerFillsCount = 0;

  const uniqueDays = new Set<string>();
  const uniqueWeeks = new Set<string>();

  const perMarketStats: Record<
    string,
    {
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
  > = {};

  for (const f of fills) {
    const filledVal = parseFloat(f.filled_value || "0");
    const price = parseFloat(f.price || "0");
    const qty = parseFloat(f.volume || f.quantity || f.size || "0");
    const vol = !isNaN(filledVal) && filledVal > 0 ? filledVal : price * qty;

    const rawFee = f.realised_pnl_attribution?.trade_fee ?? f.fee ?? "0";
    const fee = Math.abs(parseFloat(rawFee) || 0);
    const pnl = parseFloat(f.realised_pnl || "0") || 0;

    const isMaker =
      typeof f.is_taker === "boolean"
        ? !f.is_taker
        : typeof f.is_maker === "boolean"
        ? f.is_maker
        : f.order_type === "Limit";

    const mId = f.market_id || "unknown";
    const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
      symbol: "UNKNOWN",
      underlying: "USDT",
    };

    if (!perMarketStats[mId]) {
      perMarketStats[mId] = {
        marketId: mId,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        volume: 0,
        makerVolume: 0,
        takerVolume: 0,
        fillsCount: 0,
        realisedPnl: 0,
        fees: 0,
      };
    }

    if (vol > 0) {
      totalVolume += vol;
      perMarketStats[mId].volume += vol;
      perMarketStats[mId].fillsCount += 1;

      if (isMaker) {
        makerVolume += vol;
        makerFillsCount += 1;
        perMarketStats[mId].makerVolume += vol;
      } else {
        takerVolume += vol;
        takerFillsCount += 1;
        perMarketStats[mId].takerVolume += vol;
      }
    }

    totalFees += fee;
    perMarketStats[mId].fees += fee;
    perMarketStats[mId].realisedPnl += pnl;

    if (f.created_at_ms) {
      const dt = new Date(Number(f.created_at_ms));
      if (!isNaN(dt.getTime())) {
        uniqueDays.add(dt.toISOString().slice(0, 10));
        const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
        const weekNo = Math.ceil(
          ((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7
        );
        uniqueWeeks.add(`${dt.getUTCFullYear()}-W${weekNo}`);
      }
    }
  }

  const totalDeposits = deposits.reduce(
    (sum, d) => sum + (parseFloat(d.amount || "0") || 0),
    0
  );
  const totalWithdrawals = withdrawals.reduce((sum, w) => {
    if (w.status && w.status !== "Completed") return sum;
    return sum + (parseFloat(w.amount_withdrawn || w.amount || "0") || 0);
  }, 0);
  const netDeposits = totalDeposits - totalWithdrawals;

  const netFunding = fundingPayments.reduce(
    (sum, fp) => sum + (parseFloat(fp.payment || fp.payment_amount || "0") || 0),
    0
  );

  // If account exceeded the 1,000-fill single-page cap, reconcile full-history volume & fees from positions
  const userRankEntryPreview = volumeLeaderboard.entries.find(
    (e) =>
      e.accountId.toLowerCase() === accountId.toLowerCase() ||
      (account.address &&
        e.address.toLowerCase() === String(account.address).toLowerCase())
  );
  const fillsTruncated = Boolean(
    (fillsRes as any)?.pagination?.next_cursor || fills.length >= 1000
  );

  let closedTurnover = historicPositions.reduce(
    (sum, p) => sum + (parseFloat(p.traded_turnover || "0") || 0),
    0
  );
  const liveTurnover = livePositions.reduce(
    (sum, p) => sum + (parseFloat(p.traded_turnover || "0") || 0),
    0
  );

  if (fillsTruncated) {
    const histTruncated = Boolean(
      (histPosRes as any)?.pagination?.next_cursor || historicPositions.length >= 1000
    );
    let reconciledVol = closedTurnover + liveTurnover;
    if (userRankEntryPreview && userRankEntryPreview.totalVolume > reconciledVol) {
      reconciledVol = userRankEntryPreview.totalVolume;
    } else if (histTruncated) {
      const fullPos = await fetchFullPositionTurnover(baseUrl, accountId, 6);
      reconciledVol = Math.max(reconciledVol, fullPos.totalVolume);
      closedTurnover = Math.max(closedTurnover, fullPos.closedTurnover);
      totalFees = Math.max(totalFees, fullPos.totalFees);
      for (const day of fullPos.activeDays) uniqueDays.add(day);
    }
    if (reconciledVol > totalVolume) {
      const observedMakerRatio = totalVolume > 0 ? makerVolume / totalVolume : 0;
      totalVolume = reconciledVol;
      makerVolume = totalVolume * observedMakerRatio;
      takerVolume = totalVolume * (1 - observedMakerRatio);
    }
    if (userRankEntryPreview && userRankEntryPreview.totalFees > totalFees) {
      totalFees = userRankEntryPreview.totalFees;
    }
  }
  const winningPositions = historicPositions.filter(
    (p) => (parseFloat(p.realised_pnl || "0") || 0) > 0
  ).length;
  const winRate =
    historicPositions.length > 0
      ? (winningPositions / historicPositions.length) * 100
      : 0;

  const openInterestHeld = livePositions.reduce(
    (sum, p) => sum + (parseFloat(p.live_values?.notional_value || "0") || 0),
    0
  );

  const equity = parseFloat(account.equity || "0") || 0;
  const availableBalance = parseFloat(account.available_balance || "0") || 0;
  const marginAllocated =
    (parseFloat(account.margin_allocated_cross_contracts || "0") || 0) +
    (parseFloat(account.margin_allocated_isolated_contracts || "0") || 0);
  const realisedPnl = parseFloat(account.realised_pnl || "0") || 0;
  const unrealisedPnl = parseFloat(account.unrealised_pnl || "0") || 0;

  const makerRatio = totalVolume > 0 ? (makerVolume / totalVolume) * 100 : 0;
  const marketsTradedCount = Object.keys(perMarketStats).length;
  const totalMarketsCount = Object.keys(marketMap).length || 6;

  // Weighted Airdrop Score (0 - 100)
  const volScore = Math.min(45, (Math.log10(Math.max(1, totalVolume)) / 5) * 33 + (makerRatio / 100) * 12);
  const oiScore =
    Math.min(15, (fundingPayments.length / 40) * 15) +
    (openInterestHeld > 0 ? 10 : Math.min(10, (historicPositions.length / 5) * 10));
  const tvlScore = Math.min(20, (Math.log10(Math.max(1, equity + netDeposits)) / 4) * 20);
  const consistencyScore = Math.min(
    10,
    (marketsTradedCount / totalMarketsCount) * 5 + Math.min(5, uniqueDays.size * 0.8)
  );
  const airdropScore = Math.min(
    100,
    Math.round(volScore + oiScore + tvlScore + consistencyScore)
  );

  const tier =
    airdropScore >= 80
      ? "S"
      : airdropScore >= 60
      ? "A"
      : airdropScore >= 35
      ? "B"
      : "C";

  // Find user's exact Volume Rank in the global leaderboard
  const userRankEntry = volumeLeaderboard.entries.find(
    (e) =>
      e.accountId.toLowerCase() === accountId.toLowerCase() ||
      (account.address &&
        e.address.toLowerCase() === account.address.toLowerCase())
  );
  const volumeRank = userRankEntry
    ? userRankEntry.rank
    : volumeLeaderboard.entries.filter((e) => e.totalVolume > totalVolume)
        .length + 1;
  const totalRankedTraders = Math.max(
    volumeLeaderboard.totalTraders,
    volumeRank
  );
  const volumePercentile =
    totalRankedTraders > 0 ? (volumeRank / totalRankedTraders) * 100 : 100;
  const volumeSharePct =
    volumeLeaderboard.totalExchangeUserVolume > 0
      ? (totalVolume / volumeLeaderboard.totalExchangeUserVolume) * 100
      : 0;
  const prevRankEntry =
    volumeRank > 1 ? volumeLeaderboard.entries[volumeRank - 2] : null;
  const volumeToNextRank = prevRankEntry
    ? Math.max(0, prevRankEntry.totalVolume - totalVolume)
    : 0;

  // Build exact Portfolio Trading Journal & PnL X-Ray from closed positions
  const chronoHistoric = [...historicPositions].sort(
    (a, b) =>
      Number(a.updated_at_ms || a.created_at_ms || 0) -
      Number(b.updated_at_ms || b.created_at_ms || 0)
  );

  let jGrossTradePnl = 0;
  let jTradeFees = 0; // signed (negative = fee paid)
  let jFundingPnl = 0;
  let jLiqTransfer = 0;
  let jNetClosedPnl = 0;

  let grossWinsSum = 0;
  let grossLossesSum = 0; // positive magnitude
  let jWins = 0;
  let jLosses = 0;
  let jBreakeven = 0;

  let longCount = 0;
  let longWins = 0;
  let longPnl = 0;
  let shortCount = 0;
  let shortWins = 0;
  let shortPnl = 0;

  let totalHoldDurationMs = 0;
  let holdDurationCount = 0;

  let curStreak = 0; // positive = win streak, negative = loss streak
  let maxWinStreak = 0;
  let maxLossStreak = 0;

  let bestTrade: { pnl: number; symbol: string; direction: string; ts: number } | null = null;
  let worstTrade: { pnl: number; symbol: string; direction: string; ts: number } | null = null;

  let runningNet = 0;
  let runningGross = 0;
  let runningFees = 0;
  let peakNet = 0;
  let maxDrawdownUsd = 0;

  const rawCurve: {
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
  }[] = [];

  const journalByMarketMap: Record<
    string,
    {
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
  > = {};

  for (const p of chronoHistoric) {
    const mId = p.market_id || "unknown";
    const mInfo = marketMap[mId] || KNOWN_MARKETS[mId] || {
      symbol: "UNKNOWN",
      underlying: "USDT",
    };

    const net = parseFloat(p.realised_pnl || "0") || 0;
    const attr = p.realised_pnl_attribution;
    const hasAttr = attr && typeof attr === "object";
    const tradePnl = hasAttr ? parseFloat(attr.trade_pnl || "0") || 0 : net;
    const tradeFee = hasAttr ? parseFloat(attr.trade_fee || "0") || 0 : 0;
    const funding = hasAttr ? parseFloat(attr.funding_payments || "0") || 0 : 0;
    const liqTrans = hasAttr
      ? parseFloat(attr.liquidation_collateral_transfer || "0") || 0
      : 0;
    const turnover = parseFloat(p.traded_turnover || "0") || 0;
    const createdMs = Number(p.created_at_ms || 0);
    const updatedMs = Number(p.updated_at_ms || createdMs || 0);
    const dir = p.direction === "Short" ? "Short" : "Long";

    jGrossTradePnl += tradePnl;
    jTradeFees += tradeFee;
    jFundingPnl += funding;
    jLiqTransfer += liqTrans;
    jNetClosedPnl += net;

    if (net > 0.005) {
      jWins += 1;
      grossWinsSum += net;
      curStreak = curStreak >= 0 ? curStreak + 1 : 1;
      if (curStreak > maxWinStreak) maxWinStreak = curStreak;
    } else if (net < -0.005) {
      jLosses += 1;
      grossLossesSum += Math.abs(net);
      curStreak = curStreak <= 0 ? curStreak - 1 : -1;
      if (Math.abs(curStreak) > maxLossStreak) maxLossStreak = Math.abs(curStreak);
    } else {
      jBreakeven += 1;
    }

    if (dir === "Long") {
      longCount += 1;
      longPnl += net;
      if (net > 0.005) longWins += 1;
    } else {
      shortCount += 1;
      shortPnl += net;
      if (net > 0.005) shortWins += 1;
    }

    if (createdMs > 0 && updatedMs > createdMs) {
      totalHoldDurationMs += updatedMs - createdMs;
      holdDurationCount += 1;
    }

    if (!bestTrade || net > bestTrade.pnl) {
      bestTrade = { pnl: net, symbol: mInfo.symbol, direction: dir, ts: updatedMs };
    }
    if (!worstTrade || net < worstTrade.pnl) {
      worstTrade = { pnl: net, symbol: mInfo.symbol, direction: dir, ts: updatedMs };
    }

    runningNet += net;
    runningGross += tradePnl;
    runningFees += tradeFee;
    if (runningNet > peakNet) peakNet = runningNet;
    const dd = peakNet - runningNet;
    if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;

    rawCurve.push({
      ts: updatedMs,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      direction: dir,
      tradeNetPnl: net,
      tradeGrossPnl: tradePnl,
      tradeFee,
      cumNetPnl: runningNet,
      cumGrossPnl: runningGross,
      cumFees: runningFees,
      drawdown: dd,
    });

    if (!journalByMarketMap[mId]) {
      journalByMarketMap[mId] = {
        marketId: mId,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        tradesCount: 0,
        winsCount: 0,
        lossesCount: 0,
        winRatePct: 0,
        grossTradePnl: 0,
        fees: 0,
        funding: 0,
        liquidationTransfer: 0,
        netPnl: 0,
        turnover: 0,
      };
    }
    const jm = journalByMarketMap[mId];
    jm.tradesCount += 1;
    if (net > 0.005) jm.winsCount += 1;
    else if (net < -0.005) jm.lossesCount += 1;
    jm.grossTradePnl += tradePnl;
    jm.fees += tradeFee;
    jm.funding += funding;
    jm.liquidationTransfer += liqTrans;
    jm.netPnl += net;
    jm.turnover += turnover;
  }

  // Downsample curve cleanly if > 250 closed trades so payload & ECharts remain super fast
  let equityCurve = rawCurve;
  if (rawCurve.length > 250) {
    const step = Math.ceil(rawCurve.length / 250);
    equityCurve = rawCurve.filter(
      (_, idx) => idx === 0 || idx === rawCurve.length - 1 || idx % step === 0
    );
  }

  const journalByMarket = Object.values(journalByMarketMap)
    .map((m) => ({
      ...m,
      winRatePct:
        m.winsCount + m.lossesCount > 0
          ? (m.winsCount / (m.winsCount + m.lossesCount)) * 100
          : 0,
    }))
    .sort((a, b) => b.netPnl - a.netPnl);

  const decidedTrades = jWins + jLosses;
  const avgWinUsd = jWins > 0 ? grossWinsSum / jWins : 0;
  const avgLossUsd = jLosses > 0 ? -(grossLossesSum / jLosses) : 0;
  const profitFactor =
    grossLossesSum > 0 ? grossWinsSum / grossLossesSum : grossWinsSum > 0 ? 999 : 0;
  const payoffRatio =
    Math.abs(avgLossUsd) > 0 ? avgWinUsd / Math.abs(avgLossUsd) : avgWinUsd > 0 ? 999 : 0;
  const expectancyUsd =
    decidedTrades > 0 ? (grossWinsSum - grossLossesSum) / decidedTrades : 0;

  const journalPayload = {
    totalClosedTrades: chronoHistoric.length,
    attribution: {
      grossTradePnl: jGrossTradePnl,
      tradeFees: jTradeFees,
      fundingPnl: jFundingPnl,
      liquidationTransfer: jLiqTransfer,
      netRealisedPnl: jNetClosedPnl,
      accountRealisedPnl: realisedPnl,
      avgFeeBps:
        totalVolume > 0 ? (Math.abs(jTradeFees || totalFees) / totalVolume) * 10_000 : 0,
    },
    metrics: {
      wins: jWins,
      losses: jLosses,
      breakeven: jBreakeven,
      winRatePct: decidedTrades > 0 ? (jWins / decidedTrades) * 100 : 0,
      profitFactor,
      avgWinUsd,
      avgLossUsd,
      payoffRatio,
      expectancyUsd,
      maxDrawdownUsd,
      avgHoldDurationMs:
        holdDurationCount > 0 ? totalHoldDurationMs / holdDurationCount : 0,
      currentStreak: curStreak,
      maxWinStreak,
      maxLossStreak,
      bestTrade,
      worstTrade,
      longCount,
      longWins,
      longWinRatePct: longCount > 0 ? (longWins / longCount) * 100 : 0,
      longPnl,
      shortCount,
      shortWins,
      shortWinRatePct: shortCount > 0 ? (shortWins / shortCount) * 100 : 0,
      shortPnl,
    },
    equityCurve,
    byMarket: journalByMarket,
  };

  return NextResponse.json({
    found: true,
    account: {
      id: account.id,
      address: account.address,
      accountObjectId: account.account_object_id,
      createdAtMs: account.created_at_ms,
      equity,
      availableBalance,
      marginAllocated,
      realisedPnl,
      unrealisedPnl,
      totalPnl: realisedPnl + unrealisedPnl,
      roiPct: netDeposits > 0 ? ((realisedPnl + unrealisedPnl) / netDeposits) * 100 : 0,
    },
    stats: {
      airdropScore,
      tier,
      volumeRank,
      totalRankedTraders,
      volumePercentile,
      volumeSharePct,
      volumeToNextRank,
      totalVolume,
      makerVolume,
      takerVolume,
      makerRatio,
      totalFees,
      fillsCount: fills.length,
      makerFillsCount,
      takerFillsCount,
      totalDeposits,
      depositsCount: deposits.length,
      totalWithdrawals,
      withdrawalsCount: withdrawals.length,
      netDeposits,
      openPositionsCount: livePositions.length,
      openInterestHeld,
      closedPositionsCount: historicPositions.length,
      closedTurnover,
      winRate,
      winningPositions,
      fundingCount: fundingPayments.length,
      netFunding,
      liquidationsCount: liquidations.length,
      activeDays: uniqueDays.size,
      activeWeeks: uniqueWeeks.size,
      marketsTradedCount,
      totalMarketsCount,
    },
    marketBreakdown: Object.values(perMarketStats).sort((a, b) => b.volume - a.volume),
    livePositions: livePositions.map((p) => {
      const mInfo = marketMap[p.market_id] || KNOWN_MARKETS[p.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
      };
      return {
        marketId: p.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: p.direction,
        size: parseFloat(p.size || "0") || 0,
        entryPrice: parseFloat(p.average_entry_price || "0") || 0,
        markPrice: parseFloat(p.live_values?.mark_price || "0") || 0,
        liqPrice: parseFloat(p.live_values?.estimated_liquidation_price || "0") || 0,
        notionalValue: parseFloat(p.live_values?.notional_value || "0") || 0,
        marginAllocated: parseFloat(p.live_values?.margin_allocated_contracts || "0") || 0,
        unrealisedPnl: parseFloat(p.live_values?.unrealised_pnl || "0") || 0,
        realisedPnl: parseFloat(p.realised_pnl || "0") || 0,
        marginMode: p.current_margin_mode || "Cross",
      };
    }),
    historicPositions: historicPositions.slice(0, 50).map((p) => {
      const mInfo = marketMap[p.market_id] || KNOWN_MARKETS[p.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
      };
      return {
        marketId: p.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: p.direction,
        status: p.status,
        tradedVolume: parseFloat(p.traded_volume || "0") || 0,
        tradedTurnover: parseFloat(p.traded_turnover || "0") || 0,
        entryPrice: parseFloat(p.average_entry_price || "0") || 0,
        closePrice: parseFloat(p.average_closing_price || "0") || 0,
        realisedPnl: parseFloat(p.realised_pnl || "0") || 0,
        updatedAtMs: p.updated_at_ms || p.created_at_ms,
      };
    }),
    recentFills: fills.slice(0, 50).map((f) => {
      const mInfo = marketMap[f.market_id] || KNOWN_MARKETS[f.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
      };
      const isMaker =
        typeof f.is_taker === "boolean"
          ? !f.is_taker
          : f.order_type === "Limit";
      return {
        id: f.trade_id || f.order_id,
        marketId: f.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: f.direction,
        orderType: f.order_type,
        isMaker,
        price: parseFloat(f.price || "0") || 0,
        volume: parseFloat(f.volume || "0") || 0,
        filledValue: parseFloat(f.filled_value || "0") || 0,
        fee: Math.abs(parseFloat(f.realised_pnl_attribution?.trade_fee || "0") || 0),
        realisedPnl: parseFloat(f.realised_pnl || "0") || 0,
        tradeContext: f.trade_context || "Trade",
        createdAtMs: f.created_at_ms,
      };
    }),
    deposits: deposits.map((d) => ({
      id: d.id,
      txDigest: d.tx_digest,
      amount: parseFloat(d.amount || "0") || 0,
      depositedAtMs: d.deposited_at_ms,
    })),
    fundingPayments: fundingPayments.slice(0, 30).map((fp) => {
      const mInfo = marketMap[fp.market_id] || KNOWN_MARKETS[fp.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
      };
      return {
        id: fp.id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        payment: parseFloat(fp.payment || "0") || 0,
        rate: (parseFloat(fp.rate || "0") || 0) * 100,
        side: fp.position_side,
        size: parseFloat(fp.position_size || "0") || 0,
        updatedAtMs: fp.updated_at_ms,
      };
    }),
    openOrders,
    journal: journalPayload,
    exchange: exchangePayload,
  },
  {
    headers: {
      "Cache-Control": "public, max-age=0, s-maxage=15, stale-while-revalidate=30",
    },
  });
}
