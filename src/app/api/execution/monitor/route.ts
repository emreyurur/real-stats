import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { parseNetwork, getNetworkConfig } from "@/lib/network";
import {
  OrderbookLevel,
  DepthBand,
  SLIPPAGE_PRESET_SIZES,
  normalizeOrderbookSide,
  simulateOrderExecution,
  computeDepthBands,
  computeSafeMaxOrderUsd,
} from "@/lib/executionMath";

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

export interface MarketExecutionSummary {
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

export interface BasisHistoryPoint {
  timeMs: number;
  tradePrice: number;
  basisVsIndexBps: number;
  basisVsMarkBps: number;
  volumeUsd: number;
}

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const baseUrl = getNetworkConfig(network).apiBase;
  const requestedSymbol = (
    request.nextUrl.searchParams.get("symbol") || "BTC-USDT"
  ).toUpperCase();

  const serverNowMs = Date.now();

  const [marketsRes, tickersRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
  ]);

  const marketsList = Array.isArray(marketsRes)
    ? marketsRes
    : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes)
    ? tickersRes
    : tickersRes?.data || [];

  const marketConfigById = new Map<string, any>();
  for (const m of marketsList) {
    marketConfigById.set(m.id, m);
  }

  const tickerById = new Map<string, any>();
  for (const t of tickersList) {
    tickerById.set(t.market_id, t);
  }

  // Merge all unique market IDs
  const allMarketIds = Array.from(
    new Set([...marketConfigById.keys(), ...tickerById.keys()])
  );

  // Fetch L2 orderbook depth for ALL markets in parallel
  const depthResults = await Promise.all(
    allMarketIds.map(async (id) => {
      const depthRes = await fetchJson<{ data?: any }>(
        `${baseUrl}/markets/${encodeURIComponent(id)}/depth`
      );
      return { id, data: depthRes?.data || null };
    })
  );

  const depthById = new Map<string, any>();
  for (const item of depthResults) {
    if (item.data) depthById.set(item.id, item.data);
  }

  const normalizedBooksById = new Map<
    string,
    { bids: OrderbookLevel[]; asks: OrderbookLevel[]; depthBands: DepthBand[] }
  >();

  const summaries: MarketExecutionSummary[] = [];

  for (const id of allMarketIds) {
    const cfg = marketConfigById.get(id);
    const tk = tickerById.get(id);
    const dp = depthById.get(id);
    const known = KNOWN_MARKETS[id];

    const symbol =
      tk?.symbol || cfg?.symbol || known?.symbol || `MARKET-${id.slice(0, 6)}`;
    const underlying =
      cfg?.underlying || known?.underlying || symbol.split("-")[0];

    const markPrice =
      parseFloat(tk?.mark_price || cfg?.price || "0") || 0;
    const indexPrice =
      parseFloat(tk?.index_price || tk?.mark_price || cfg?.price || "0") ||
      markPrice;
    const lastTradedPrice =
      parseFloat(tk?.last_traded_price || "0") || markPrice;

    const rawBuys = Array.isArray(dp?.buys) ? dp.buys : [];
    const rawSells = Array.isArray(dp?.sells) ? dp.sells : [];

    // Preliminary best bid / ask for mid calculation
    const bidPrices = rawBuys
      .map((b: any) => parseFloat(b.price_level || "0"))
      .filter((p: number) => p > 0);
    const askPrices = rawSells
      .map((a: any) => parseFloat(a.price_level || "0"))
      .filter((p: number) => p > 0);

    const bestBid = bidPrices.length > 0 ? Math.max(...bidPrices) : 0;
    const bestAsk = askPrices.length > 0 ? Math.min(...askPrices) : 0;
    const midPrice =
      bestBid > 0 && bestAsk > 0
        ? (bestBid + bestAsk) / 2
        : bestBid || bestAsk || markPrice;

    const bids = normalizeOrderbookSide(rawBuys, "bid", midPrice);
    const asks = normalizeOrderbookSide(rawSells, "ask", midPrice);
    const depthBands = computeDepthBands(bids, asks, midPrice);

    normalizedBooksById.set(id, { bids, asks, depthBands });

    const spreadUsd =
      bestBid > 0 && bestAsk > 0 ? Math.max(0, bestAsk - bestBid) : 0;
    const spreadBps = midPrice > 0 ? (spreadUsd / midPrice) * 10_000 : 0;

    const midVsIndexBps =
      indexPrice > 0 && midPrice > 0
        ? ((midPrice - indexPrice) / indexPrice) * 10_000
        : 0;
    const midVsMarkBps =
      markPrice > 0 && midPrice > 0
        ? ((midPrice - markPrice) / markPrice) * 10_000
        : 0;
    const markVsIndexBps =
      indexPrice > 0 && markPrice > 0
        ? ((markPrice - indexPrice) / indexPrice) * 10_000
        : 0;

    const takerRateRaw = parseFloat(cfg?.fees?.taker_rates?.[0] || "0.00019");
    const makerRateRaw = parseFloat(cfg?.fees?.maker_rates?.[0] || "0");
    const takerFeeBps = (Number.isFinite(takerRateRaw) ? takerRateRaw : 0.00019) * 10_000;
    const makerFeeBps = (Number.isFinite(makerRateRaw) ? makerRateRaw : 0) * 10_000;

    const maxLeverage =
      parseFloat(cfg?.risk_engine?.max_leverage || "0") ||
      (parseFloat(tk?.imr || "0") > 0
        ? Math.round(1 / parseFloat(tk.imr))
        : 10);

    const makerShieldMs = parseInt(cfg?.order_rules?.maker_shield_ms || "200", 10) || 200;
    const tickSize = parseFloat(cfg?.order_rules?.tick_size || "0.01") || 0.01;

    const band25 = depthBands.find((b) => b.bps === 25) || {
      bidUsd: 0,
      askUsd: 0,
      totalUsd: 0,
      imbalancePct: 0,
    };
    const fullBand = depthBands[depthBands.length - 1] || {
      bidUsd: 0,
      askUsd: 0,
      totalUsd: 0,
      imbalancePct: 0,
    };

    const slippageGrid: MarketExecutionSummary["slippageGrid"] = {};
    for (const sizeUsd of SLIPPAGE_PRESET_SIZES) {
      const buySim = simulateOrderExecution({
        bids,
        asks,
        side: "buy",
        targetUsd: sizeUsd,
        midPrice,
        takerFeeBps,
        makerFeeBps,
        orderType: "market",
      });
      const sellSim = simulateOrderExecution({
        bids,
        asks,
        side: "sell",
        targetUsd: sizeUsd,
        midPrice,
        takerFeeBps,
        makerFeeBps,
        orderType: "market",
      });
      slippageGrid[sizeUsd] = {
        buyBps: buySim.slippageBps,
        sellBps: sellSim.slippageBps,
        buyFillPct: buySim.fillPct,
        sellFillPct: sellSim.fillPct,
        buyExhausted: buySim.exhausted,
        sellExhausted: sellSim.exhausted,
      };
    }

    const safeMaxBuy10BpsUsd = computeSafeMaxOrderUsd(asks, "buy", midPrice, 10);
    const safeMaxSell10BpsUsd = computeSafeMaxOrderUsd(bids, "sell", midPrice, 10);

    // Health Score (0-100)
    // Spread score (max 35): 0 bps -> 35, >=10 bps -> 0
    const spreadScore = Math.max(0, Math.min(35, 35 * (1 - spreadBps / 10)));
    // Depth ±25bps score (max 35): log scale up to $500k
    const depthScore = Math.max(
      0,
      Math.min(35, 35 * (Math.log10(Math.max(1, band25.totalUsd)) / Math.log10(500_000)))
    );
    // Symmetry score (max 15): 0% imbalance -> 15, 100% -> 0
    const symScore = Math.max(
      0,
      Math.min(15, 15 * (1 - Math.abs(band25.imbalancePct) / 100))
    );
    // Oracle alignment score (max 15): 0 bps -> 15, >= 25 bps -> 0
    const oracleScore = Math.max(
      0,
      Math.min(15, 15 * (1 - Math.abs(midVsIndexBps) / 25))
    );
    const healthScore = Math.round(spreadScore + depthScore + symScore + oracleScore);

    let status: MarketExecutionSummary["status"] = "HEALTHY";
    if (spreadBps >= 8) {
      status = "SPREAD_SPIKE";
    } else if (Math.abs(midVsIndexBps) >= 15) {
      status = "ORACLE_LAG";
    } else if (band25.totalUsd < 25_000 || bids.length < 5 || asks.length < 5) {
      status = "THIN_BOOK";
    }

    const tickerUpdatedAtMs = Number(tk?.updated_at_ms || serverNowMs);
    const depthUpdatedAtMs = Number(dp?.updated_at_ms || serverNowMs);
    const bookAgeMs = Math.max(0, Math.abs(tickerUpdatedAtMs - depthUpdatedAtMs));

    summaries.push({
      id,
      symbol,
      underlying,
      maxLeverage,
      takerFeeBps,
      makerFeeBps,
      makerShieldMs,
      tickSize,
      effectiveMode: tk?.effective_mode || "ContinuousTrading",
      turnover24h: parseFloat(tk?.turnover_24h || "0") || 0,
      openInterestValue: parseFloat(tk?.open_interest_value || "0") || 0,
      priceChange24h: (parseFloat(tk?.price_change_24h || "0") || 0) * 100,
      fundingRatePct: (parseFloat(tk?.perp_next_funding_rate || "0") || 0) * 100,
      markPrice,
      indexPrice,
      lastTradedPrice,
      bestBid,
      bestAsk,
      midPrice,
      spreadUsd,
      spreadBps,
      midVsIndexBps,
      midVsMarkBps,
      markVsIndexBps,
      tickerUpdatedAtMs,
      depthUpdatedAtMs,
      bookAgeMs,
      bidLevelsCount: bids.length,
      askLevelsCount: asks.length,
      totalBidUsd: fullBand.bidUsd,
      totalAskUsd: fullBand.askUsd,
      depth25BpsBidUsd: band25.bidUsd,
      depth25BpsAskUsd: band25.askUsd,
      depth25BpsTotalUsd: band25.totalUsd,
      imbalance25BpsPct: band25.imbalancePct,
      imbalanceFullPct: fullBand.imbalancePct,
      safeMaxBuy10BpsUsd,
      safeMaxSell10BpsUsd,
      healthScore,
      status,
      slippageGrid,
    });
  }

  // Sort markets by total orderbook depth + turnover so flagship pairs (BTC, ETH, XAUT, SOL, XRP, HYPE) lead naturally
  summaries.sort(
    (a, b) =>
      b.totalBidUsd +
      b.totalAskUsd +
      b.turnover24h * 0.2 -
      (a.totalBidUsd + a.totalAskUsd + a.turnover24h * 0.2)
  );

  const selectedSummary =
    summaries.find((m) => m.symbol.toUpperCase() === requestedSymbol) ||
    summaries.find((m) => m.symbol === "BTC-USDT") ||
    summaries[0] ||
    null;

  const basisHistory: BasisHistoryPoint[] = [];

  const selectedBook = selectedSummary
    ? normalizedBooksById.get(selectedSummary.id) || {
        bids: [],
        asks: [],
        depthBands: [],
      }
    : { bids: [], asks: [], depthBands: [] };

  return NextResponse.json(
    {
      timestampMs: serverNowMs,
      marketsCount: summaries.length,
      markets: summaries,
      selectedMarket: selectedSummary,
      orderbook: {
        bids: selectedBook.bids,
        asks: selectedBook.asks,
        depthBands: selectedBook.depthBands,
      },
      basisHistory,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=4, stale-while-revalidate=8",
      },
    }
  );
}
