import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { parseNetwork, getNetworkConfig } from "@/lib/network";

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

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const baseUrl = getNetworkConfig(network).apiBase;
  const requestedSymbol =
    request.nextUrl.searchParams.get("symbol") || "ETH-USDT";
  const rangePctParam = parseFloat(
    request.nextUrl.searchParams.get("range") || "15"
  );
  const rangePct =
    !isNaN(rangePctParam) && rangePctParam >= 2 && rangePctParam <= 80
      ? rangePctParam
      : 15;

  const [marketsRes, tickersRes, livePosRes, liqsRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/positions/live?p[s]=1000`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/liquidations?p[s]=40`),
  ]);

  const marketsList = Array.isArray(marketsRes)
    ? marketsRes
    : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes)
    ? tickersRes
    : tickersRes?.data || [];
  const livePosList = Array.isArray(livePosRes)
    ? livePosRes
    : livePosRes?.data || [];
  const liqsList = Array.isArray(liqsRes) ? liqsRes : liqsRes?.data || [];

  const marketMeta: Record<
    string,
    {
      id: string;
      symbol: string;
      underlying: string;
      markPrice: number;
      priceChange24h: number;
      turnover24h: number;
      openInterestValue: number;
      maxLeverage: number;
    }
  > = {};

  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketMeta[m.id] = {
      id: m.id,
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
      priceChange24h: 0,
      turnover24h: 0,
      openInterestValue: 0,
      maxLeverage: parseFloat(m.risk_engine?.max_leverage || "20") || 20,
    };
  }

  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol =
      t.symbol || marketMeta[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying =
      marketMeta[id]?.underlying || known?.underlying || symbol.split("-")[0];
    marketMeta[id] = {
      id,
      symbol,
      underlying,
      markPrice:
        parseFloat(t.mark_price || t.last_traded_price || "0") ||
        marketMeta[id]?.markPrice ||
        0,
      priceChange24h: (parseFloat(t.price_change_24h || "0") || 0) * 100,
      turnover24h: parseFloat(t.turnover_24h || "0") || 0,
      openInterestValue: parseFloat(t.open_interest_value || "0") || 0,
      maxLeverage: marketMeta[id]?.maxLeverage || 20,
    };
  }

  const allMarkets = Object.values(marketMeta);
  const selectedMarket =
    allMarkets.find(
      (m) => m.symbol.toUpperCase() === requestedSymbol.toUpperCase()
    ) ||
    allMarkets.find((m) => m.symbol === "ETH-USDT") ||
    allMarkets[0];

  const selectedMarketId = selectedMarket?.id || "";
  const markPrice = selectedMarket?.markPrice || 1;

  // Fetch recent trades for the selected market to plot the real price curve on the 2D Heatmap
  const tradesRes = selectedMarketId
    ? await fetchJson<{ data?: any[] }>(
        `${baseUrl}/trades?f[market_ids]=${encodeURIComponent(
          selectedMarketId
        )}&p[s]=250`
      )
    : null;
  const rawTrades = Array.isArray(tradesRes)
    ? tradesRes
    : tradesRes?.data || [];

  const priceHistory = rawTrades
    .map((t) => ({
      timeMs: Number(t.created_at_ms || 0),
      price: parseFloat(t.price || "0") || 0,
      volume: parseFloat(t.volume || "0") || 0,
    }))
    .filter((pt) => pt.timeMs > 0 && pt.price > 0)
    .reverse();

  // Process ALL live positions across all markets for Sniper Radar, and selected market for Heatmap
  const allSniperPositions: Array<{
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
  }> = [];

  const marketSummaryStats: Record<
    string,
    {
      symbol: string;
      underlying: string;
      markPrice: number;
      longLiqVolume: number;
      shortLiqVolume: number;
      atRiskVolume5Pct: number;
      positionsCount: number;
    }
  > = {};

  for (const m of allMarkets) {
    marketSummaryStats[m.id] = {
      symbol: m.symbol,
      underlying: m.underlying,
      markPrice: m.markPrice,
      longLiqVolume: 0,
      shortLiqVolume: 0,
      atRiskVolume5Pct: 0,
      positionsCount: 0,
    };
  }

  for (const p of livePosList) {
    const mInfo = marketMeta[p.market_id] || KNOWN_MARKETS[p.market_id];
    if (!mInfo) continue;

    const mPrice =
      parseFloat(p.live_values?.mark_price || "0") ||
      (marketMeta[p.market_id]?.markPrice ?? 0);
    const liqPrice =
      parseFloat(p.live_values?.estimated_liquidation_price || "0") || 0;
    const size = parseFloat(p.size || "0") || 0;
    const notional =
      parseFloat(p.live_values?.notional_value || "0") || size * mPrice;
    const margin =
      parseFloat(p.live_values?.margin_allocated_contracts || "0") || 0;

    if (notional <= 0 || mPrice <= 0) continue;

    const effLev = margin > 0 ? notional / margin : 5;
    const leverageTier: "5x" | "10x" | "15x" | "20x+" =
      effLev >= 16
        ? "20x+"
        : effLev >= 11
        ? "15x"
        : effLev >= 6
        ? "10x"
        : "5x";

    const direction: "Long" | "Short" =
      p.direction === "Short" ? "Short" : "Long";

    // Filter out positions with liqPrice <= 0 or astronomical (>10x markPrice) for realistic liquidation mapping
    if (liqPrice > 0 && liqPrice < mPrice * 5) {
      const distancePct = (Math.abs(mPrice - liqPrice) / mPrice) * 100;
      const signedDistancePct = ((liqPrice - mPrice) / mPrice) * 100;

      if (marketSummaryStats[p.market_id]) {
        marketSummaryStats[p.market_id].positionsCount += 1;
        if (direction === "Long") {
          marketSummaryStats[p.market_id].longLiqVolume += notional;
        } else {
          marketSummaryStats[p.market_id].shortLiqVolume += notional;
        }
        if (distancePct <= 5) {
          marketSummaryStats[p.market_id].atRiskVolume5Pct += notional;
        }
      }

      allSniperPositions.push({
        accountId: p.account_id,
        marketId: p.market_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction,
        size,
        notionalValue: notional,
        marginAllocated: margin,
        effectiveLeverage: effLev,
        leverageTier,
        entryPrice: parseFloat(p.average_entry_price || "0") || 0,
        markPrice: mPrice,
        liqPrice,
        distancePct,
        signedDistancePct,
        unrealisedPnl: parseFloat(p.live_values?.unrealised_pnl || "0") || 0,
        marginMode: p.current_margin_mode || "Cross",
      });
    }
  }

  // Sort Sniper positions by closest to liquidation first!
  allSniperPositions.sort((a, b) => a.distancePct - b.distancePct);

  // Selected market positions for the Coinglass Liquidation Map & 2D Heatmap
  const selectedMarketPositions = allSniperPositions.filter(
    (p) => p.marketId === selectedMarketId
  );

  // Build 60 price buckets around markPrice: [markPrice * (1 - rangePct/100), markPrice * (1 + rangePct/100)]
  const minPrice = markPrice * (1 - rangePct / 100);
  const maxPrice = markPrice * (1 + rangePct / 100);
  const bucketCount = 60;
  const step = (maxPrice - minPrice) / bucketCount;

  const buckets = Array.from({ length: bucketCount }, (_, i) => {
    const pLow = minPrice + i * step;
    const pHigh = pLow + step;
    const pMid = (pLow + pHigh) / 2;
    return {
      price: pMid,
      priceLow: pLow,
      priceHigh: pHigh,
      pctFromMark: ((pMid - markPrice) / markPrice) * 100,
      longVol: 0,
      shortVol: 0,
      lev5x: 0,
      lev10x: 0,
      lev15x: 0,
      lev20x: 0,
      totalClusterVol: 0,
      cumulativeLongLiq: 0,
      cumulativeShortLiq: 0,
      accountsCount: 0,
    };
  });

  for (const pos of selectedMarketPositions) {
    if (pos.liqPrice < minPrice || pos.liqPrice > maxPrice) continue;
    const idx = Math.min(
      bucketCount - 1,
      Math.max(0, Math.floor((pos.liqPrice - minPrice) / step))
    );
    const b = buckets[idx];
    if (pos.direction === "Long") {
      b.longVol += pos.notionalValue;
    } else {
      b.shortVol += pos.notionalValue;
    }
    if (pos.leverageTier === "20x+") b.lev20x += pos.notionalValue;
    else if (pos.leverageTier === "15x") b.lev15x += pos.notionalValue;
    else if (pos.leverageTier === "10x") b.lev10x += pos.notionalValue;
    else b.lev5x += pos.notionalValue;

    b.totalClusterVol += pos.notionalValue;
    b.accountsCount += 1;
  }

  // Compute Cumulative Long Liquidations (for prices below markPrice: if price drops to bucket.price, all Longs with liqPrice >= bucket.price & liqPrice <= markPrice get liquidated)
  // And Cumulative Short Liquidations (for prices above markPrice: if price rises to bucket.price, all Shorts with liqPrice <= bucket.price & liqPrice >= markPrice get liquidated)
  for (const b of buckets) {
    if (b.price <= markPrice) {
      b.cumulativeLongLiq = selectedMarketPositions
        .filter(
          (p) =>
            p.direction === "Long" &&
            p.liqPrice <= markPrice &&
            p.liqPrice >= b.priceLow
        )
        .reduce((sum, p) => sum + p.notionalValue, 0);
    }
    if (b.price >= markPrice) {
      b.cumulativeShortLiq = selectedMarketPositions
        .filter(
          (p) =>
            p.direction === "Short" &&
            p.liqPrice >= markPrice &&
            p.liqPrice <= b.priceHigh
        )
        .reduce((sum, p) => sum + p.notionalValue, 0);
    }
  }

  // Find biggest Long & Short liquidation magnet clusters on this market
  let topLongMagnet = { price: 0, volume: 0, distancePct: 0 };
  let topShortMagnet = { price: 0, volume: 0, distancePct: 0 };

  for (const b of buckets) {
    if (b.longVol > topLongMagnet.volume) {
      topLongMagnet = {
        price: b.price,
        volume: b.longVol,
        distancePct: Math.abs(b.pctFromMark),
      };
    }
    if (b.shortVol > topShortMagnet.volume) {
      topShortMagnet = {
        price: b.price,
        volume: b.shortVol,
        distancePct: Math.abs(b.pctFromMark),
      };
    }
  }

  const totalLongLiqInRange = buckets.reduce((s, b) => s + b.longVol, 0);
  const totalShortLiqInRange = buckets.reduce((s, b) => s + b.shortVol, 0);

  return NextResponse.json({
    selectedMarket: {
      ...selectedMarket,
      totalLongLiqInRange,
      totalShortLiqInRange,
      topLongMagnet,
      topShortMagnet,
      positionsInMarket: selectedMarketPositions.length,
    },
    rangePct,
    buckets,
    priceHistory,
    sniperPositions: allSniperPositions,
    marketSummaries: Object.values(marketSummaryStats).sort(
      (a, b) =>
        b.longLiqVolume + b.shortLiqVolume - (a.longLiqVolume + a.shortLiqVolume)
    ),
    recentLiquidations: liqsList.slice(0, 15).map((liq) => {
      const firstPos = liq.positions?.[0] || {};
      const mInfo = marketMeta[firstPos.market_id] ||
        KNOWN_MARKETS[firstPos.market_id] || {
          symbol: "UNKNOWN",
          underlying: "USDT",
          markPrice: 0,
        };
      const size = parseFloat(firstPos.liquidated_position_size || "0") || 0;
      return {
        id: liq.liquidation_id,
        accountId: liq.account_id,
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        size,
        estValue: size * (mInfo.markPrice || 0),
        status: firstPos.status || "Liquidated",
        createdAtMs: liq.created_at_ms,
      };
    }),
  },
  {
    headers: {
      "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=60",
    },
  });
}

