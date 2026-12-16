import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";

const DEFAULT_SYSTEM_ACCOUNT_IDS = [
  "0xfdb52e334f5445643b0778b67e6f3e3a68ab1e179e44c1e0d3b69c7c2d77a7ad",
  "0xaa1569e10df674de4387e4f884eef752f2bad659a20ddf9e165e7fe7e1dd02d2",
];

const CACHE_TTL_MS = 12_000;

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

export interface L3LimitOrder {
  id: string;
  accountId: string;
  address: string;
  isMarketMaker: boolean;
  marketId: string;
  symbol: string;
  underlying: string;
  side: "Buy" | "Sell";
  price: number;
  distancePct: number;
  remainingQty: number;
  orderValueUsd: number;
  reduceOnly: boolean;
  postOnly: boolean;
  tif: string;
  createdAtMs: number;
}

export interface L3ConditionalOrder {
  id: string;
  clientOrderId: string;
  accountId: string;
  address: string;
  isMarketMaker: boolean;
  marketId: string;
  symbol: string;
  underlying: string;
  category: "SL" | "TP" | "Trigger";
  positionTarget: "Long" | "Short" | "Entry";
  side: "Buy" | "Sell";
  triggerCondition: "RisesAbove" | "FallsBelow" | string;
  triggerPrice: number;
  distancePct: number;
  referencePrice: string;
  quantityType: string;
  positionPct: number | null; // 0..100 when PercentageOfPositionAtTrigger
  estimatedQty: number;
  estimatedUsd: number;
  reduceOnly: boolean;
  orderType: string;
  createdAtMs: number;
}

export interface MarketXRayData {
  marketId: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  turnover24h: number;
  openInterestValue: number;
  totalOrdersCount: number;
  organicLimitCount: number;
  mmLimitCount: number;
  conditionalCount: number;
  slCount: number;
  tpCount: number;
  organicBidUsd: number;
  organicAskUsd: number;
  mmBidUsd: number;
  mmAskUsd: number;
  slTotalUsd: number;
  tpTotalUsd: number;
  nearestSl: L3ConditionalOrder | null;
  nearestTp: L3ConditionalOrder | null;
  biggestOrganicWall: L3LimitOrder | null;
  organicLimits: L3LimitOrder[];
  mmLimits: L3LimitOrder[];
  conditionals: L3ConditionalOrder[];
}

function classifyConditional(order: any): {
  category: "SL" | "TP" | "Trigger";
  positionTarget: "Long" | "Short" | "Entry";
} {
  const cid = String(order.client_order_id || "").toUpperCase();
  const side = order.side === "Sell" ? "Sell" : "Buy";
  const reduceOnly = Boolean(order.reduce_only);
  const triggerCond = String(order.conditional?.trigger_condition || "");

  const positionTarget: "Long" | "Short" | "Entry" = reduceOnly
    ? side === "Sell"
      ? "Long"
      : "Short"
    : "Entry";

  if (cid.startsWith("SL-") || cid.startsWith("SL_")) {
    return { category: "SL", positionTarget };
  }
  if (cid.startsWith("TP-") || cid.startsWith("TP_")) {
    return { category: "TP", positionTarget };
  }

  if (reduceOnly) {
    if (side === "Sell") {
      // Closing a Long
      if (triggerCond === "FallsBelow") return { category: "SL", positionTarget: "Long" };
      if (triggerCond === "RisesAbove") return { category: "TP", positionTarget: "Long" };
    } else {
      // Closing a Short
      if (triggerCond === "RisesAbove") return { category: "SL", positionTarget: "Short" };
      if (triggerCond === "FallsBelow") return { category: "TP", positionTarget: "Short" };
    }
  }

  return { category: "Trigger", positionTarget };
}

async function buildXRayPayload(network: RealNetwork) {
  const baseUrl = getNetworkConfig(network).apiBase;

  const [marketsRes, tickersRes, accountsRes, livePosRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/accounts?p[s]=1000`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/positions/live?p[s]=1000`),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];
  const accountsList = Array.isArray(accountsRes) ? accountsRes : accountsRes?.data || [];
  const livePosList = Array.isArray(livePosRes) ? livePosRes : livePosRes?.data || [];

  const systemIds = new Set<string>(DEFAULT_SYSTEM_ACCOUNT_IDS);
  const marketInfoMap: Record<
    string,
    {
      id: string;
      symbol: string;
      underlying: string;
      markPrice: number;
      turnover24h: number;
      openInterestValue: number;
    }
  > = {};

  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketInfoMap[m.id] = {
      id: m.id,
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
      turnover24h: 0,
      openInterestValue: 0,
    };
    if (Array.isArray(m.roles?.market_makers)) {
      for (const mm of m.roles.market_makers) {
        if (typeof mm === "string") systemIds.add(mm.toLowerCase());
      }
    }
    if (typeof m.roles?.designated_liquidator_account_id === "string") {
      systemIds.add(m.roles.designated_liquidator_account_id.toLowerCase());
    }
  }

  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol = t.symbol || marketInfoMap[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying = marketInfoMap[id]?.underlying || known?.underlying || symbol.split("-")[0];
    marketInfoMap[id] = {
      id,
      symbol,
      underlying,
      markPrice:
        parseFloat(t.mark_price || t.last_traded_price || "0") ||
        marketInfoMap[id]?.markPrice ||
        0,
      turnover24h: parseFloat(t.turnover_24h || "0") || 0,
      openInterestValue: parseFloat(t.open_interest_value || "0") || 0,
    };
  }

  const addressByAccount: Record<string, string> = {};
  for (const a of accountsList) {
    if (a?.id) {
      addressByAccount[String(a.id).toLowerCase()] = a.address || "";
    }
  }

  // Live position lookup by (accountId:marketId) so PercentageOfPositionAtTrigger has exact USD estimates
  const livePosLookup: Record<string, { size: number; direction: string; notional: number }> = {};
  for (const p of livePosList) {
    if (!p?.account_id || !p?.market_id) continue;
    const key = `${String(p.account_id).toLowerCase()}:${p.market_id}`;
    const size = parseFloat(p.size || "0") || 0;
    const mark = parseFloat(p.live_values?.mark_price || "0") || marketInfoMap[p.market_id]?.markPrice || 0;
    const notional = parseFloat(p.live_values?.notional_value || "0") || size * mark;
    livePosLookup[key] = { size, direction: p.direction || "Long", notional };
  }

  const orderedMarkets = Object.values(marketInfoMap).sort(
    (a, b) => b.turnover24h - a.turnover24h || b.openInterestValue - a.openInterestValue
  );

  // Fetch L3 orderbook for all markets in parallel
  const marketResults: MarketXRayData[] = await Promise.all(
    orderedMarkets.map(async (m) => {
      const obRes = await fetchJson<{ data?: any[] }>(
        `${baseUrl}/markets/${encodeURIComponent(m.id)}/orderbook?p[s]=500`
      );
      const rawOrders = Array.isArray(obRes) ? obRes : obRes?.data || [];

      const organicLimits: L3LimitOrder[] = [];
      const mmLimits: L3LimitOrder[] = [];
      const conditionals: L3ConditionalOrder[] = [];

      let organicBidUsd = 0;
      let organicAskUsd = 0;
      let mmBidUsd = 0;
      let mmAskUsd = 0;
      let slTotalUsd = 0;
      let tpTotalUsd = 0;
      let slCount = 0;
      let tpCount = 0;

      for (const o of rawOrders) {
        if (!o?.id) continue;
        const accId = String(o.account_id || "");
        const accLower = accId.toLowerCase();
        const isMM = systemIds.has(accLower);
        const side: "Buy" | "Sell" = o.side === "Sell" ? "Sell" : "Buy";
        const createdAtMs = Number(o.created_at_ms || o.updated_at_ms || 0);

        if (o.conditional && typeof o.conditional === "object") {
          const trigPx = parseFloat(o.conditional.trigger_price || o.price || "0") || 0;
          if (trigPx <= 0) continue;
          const distPct = m.markPrice > 0 ? ((trigPx - m.markPrice) / m.markPrice) * 100 : 0;
          const { category, positionTarget } = classifyConditional(o);

          const qtyType = String(o.conditional.quantity_type || "");
          const condQty = parseFloat(o.conditional.quantity || "0") || 0;
          const remQty = parseFloat(o.remaining_quantity || o.quantity || "0") || 0;

          let positionPct: number | null = null;
          let estimatedQty = remQty;

          if (qtyType === "PercentageOfPositionAtTrigger" && condQty > 0) {
            positionPct = Math.min(100, condQty * 100);
            const livePos = livePosLookup[`${accLower}:${m.id}`];
            if (livePos && livePos.size > 0) {
              estimatedQty = livePos.size * condQty;
            }
          } else if (estimatedQty <= 0 && condQty > 0) {
            estimatedQty = condQty;
          }

          const estimatedUsd =
            estimatedQty > 0
              ? estimatedQty * trigPx
              : parseFloat(o.order_value || "0") || 0;

          if (category === "SL") {
            slCount += 1;
            slTotalUsd += estimatedUsd;
          } else if (category === "TP") {
            tpCount += 1;
            tpTotalUsd += estimatedUsd;
          }

          conditionals.push({
            id: String(o.id),
            clientOrderId: String(o.client_order_id || ""),
            accountId: accId,
            address: addressByAccount[accLower] || "",
            isMarketMaker: isMM,
            marketId: m.id,
            symbol: m.symbol,
            underlying: m.underlying,
            category,
            positionTarget,
            side,
            triggerCondition: String(o.conditional.trigger_condition || ""),
            triggerPrice: trigPx,
            distancePct: distPct,
            referencePrice: String(o.conditional.reference_price || "LastTrade"),
            quantityType: qtyType,
            positionPct,
            estimatedQty,
            estimatedUsd,
            reduceOnly: Boolean(o.reduce_only),
            orderType: String(o.type || "Market"),
            createdAtMs,
          });
        } else {
          const px = parseFloat(o.price || "0") || 0;
          const rem = parseFloat(o.remaining_quantity || o.quantity || "0") || 0;
          if (px <= 0 || rem <= 0) continue;
          const val = parseFloat(o.order_value || "0") || px * rem;
          const distPct = m.markPrice > 0 ? ((px - m.markPrice) / m.markPrice) * 100 : 0;

          const item: L3LimitOrder = {
            id: String(o.id),
            accountId: accId,
            address: addressByAccount[accLower] || "",
            isMarketMaker: isMM,
            marketId: m.id,
            symbol: m.symbol,
            underlying: m.underlying,
            side,
            price: px,
            distancePct: distPct,
            remainingQty: rem,
            orderValueUsd: val,
            reduceOnly: Boolean(o.reduce_only),
            postOnly: Boolean(o.post_only),
            tif: String(o.tif || "GTC"),
            createdAtMs,
          };

          if (isMM) {
            mmLimits.push(item);
            if (side === "Buy") mmBidUsd += val;
            else mmAskUsd += val;
          } else {
            organicLimits.push(item);
            if (side === "Buy") organicBidUsd += val;
            else organicAskUsd += val;
          }
        }
      }

      organicLimits.sort((a, b) => b.orderValueUsd - a.orderValueUsd);
      mmLimits.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));
      conditionals.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));

      const slList = conditionals.filter((c) => c.category === "SL");
      const tpList = conditionals.filter((c) => c.category === "TP");

      return {
        marketId: m.id,
        symbol: m.symbol,
        underlying: m.underlying,
        markPrice: m.markPrice,
        turnover24h: m.turnover24h,
        openInterestValue: m.openInterestValue,
        totalOrdersCount: rawOrders.length,
        organicLimitCount: organicLimits.length,
        mmLimitCount: mmLimits.length,
        conditionalCount: conditionals.length,
        slCount,
        tpCount,
        organicBidUsd,
        organicAskUsd,
        mmBidUsd,
        mmAskUsd,
        slTotalUsd,
        tpTotalUsd,
        nearestSl: slList[0] || null,
        nearestTp: tpList[0] || null,
        biggestOrganicWall: organicLimits[0] || null,
        organicLimits,
        mmLimits,
        conditionals,
      };
    })
  );

  // Global cross-market summary
  let totalOrganicLimits = 0;
  let totalMmLimits = 0;
  let totalConditionals = 0;
  let totalSlCount = 0;
  let totalTpCount = 0;
  let totalOrganicBidUsd = 0;
  let totalOrganicAskUsd = 0;
  let totalSlUsd = 0;
  let totalTpUsd = 0;

  const allConditionals: L3ConditionalOrder[] = [];
  const allOrganicWalls: L3LimitOrder[] = [];

  for (const m of marketResults) {
    totalOrganicLimits += m.organicLimitCount;
    totalMmLimits += m.mmLimitCount;
    totalConditionals += m.conditionalCount;
    totalSlCount += m.slCount;
    totalTpCount += m.tpCount;
    totalOrganicBidUsd += m.organicBidUsd;
    totalOrganicAskUsd += m.organicAskUsd;
    totalSlUsd += m.slTotalUsd;
    totalTpUsd += m.tpTotalUsd;
    allConditionals.push(...m.conditionals);
    allOrganicWalls.push(...m.organicLimits);
  }

  allConditionals.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));
  allOrganicWalls.sort((a, b) => b.orderValueUsd - a.orderValueUsd);

  return {
    network,
    updatedAtMs: Date.now(),
    summary: {
      marketsCount: marketResults.length,
      totalOrganicLimits,
      totalMmLimits,
      totalConditionals,
      totalSlCount,
      totalTpCount,
      totalOrganicBidUsd,
      totalOrganicAskUsd,
      totalSlUsd,
      totalTpUsd,
    },
    markets: marketResults,
    globalNearestTriggers: allConditionals.slice(0, 40),
    globalBiggestWalls: allOrganicWalls.slice(0, 40),
  };
}

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const force = request.nextUrl.searchParams.get("refresh") === "1";

  const cacheHeader = force
    ? "no-store"
    : "public, max-age=0, s-maxage=15, stale-while-revalidate=30";

  const cached = cacheByNetwork[network];
  if (!force && cached && Date.now() - cached.updatedAtMs < CACHE_TTL_MS) {
    return NextResponse.json(cached.payload, {
      status: 200,
      headers: { "Cache-Control": cacheHeader },
    });
  }

  try {
    const payload = await buildXRayPayload(network);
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
      { error: err?.message || "Failed to load L3 Orderbook X-Ray" },
      { status: 500 }
    );
  }
}
