import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";

const CACHE_TTL_MS = 45_000;

export type VenueKey =
  | "hyperliquid"
  | "lighter"
  | "okx"
  | "binance"
  | "bybit"
  | "dydx"
  | "aster";

export interface VenueMeta {
  key: VenueKey;
  label: string;
  shortLabel: string;
  kind: "DEX" | "CEX";
  online: boolean;
  marketsMatched: number;
}

export interface ArbOpportunity {
  venue: VenueKey;
  venueLabel: string;
  realApr: number;
  venueApr: number;
  spreadApr: number; // positive = Short REAL / Long Venue; negative = Long REAL / Short Venue
  absSpreadApr: number;
  strategy: string; // e.g. "Long REAL / Short Binance"
  realSide: "Long" | "Short";
  venueSide: "Long" | "Short";
}

export interface HistoricFundingPoint {
  ts: number;
  rate1hPct: number;
  aprPct: number;
  premiumBps: number;
}

export interface MarketFundingRow {
  marketId: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  openInterestValue: number;
  turnover24h: number;
  nextFundingTimeMs: number;
  realRate1hPct: number; // e.g. 0.0010 (%)
  realApr: number; // annualized %
  real24hAvgApr: number;
  realWindowAvgApr: number;
  realWindowHours: number;
  venues: Record<VenueKey, number | null>; // annualized APR %
  bestArb: ArbOpportunity | null;
  allArbs: ArbOpportunity[];
  cheaperLongVsHl: boolean;
  history: HistoricFundingPoint[];
}

interface CacheEntry {
  updatedAtMs: number;
  payload: any;
}

const cacheByNetwork: Record<RealNetwork, CacheEntry | null> = {
  mainnet: null,
  testnet: null,
};

async function fetchJsonTimeout<T = any>(
  url: string,
  init?: RequestInit,
  timeoutMs = 5000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeCoin(symbol: string): string {
  // Handle "BTC-USDT", "BTC-USDT-HL", etc.
  return symbol.split("-")[0].toUpperCase();
}

function lookupCoinRate(
  map: Record<string, number>,
  coin: string
): number | null {
  if (typeof map[coin] === "number" && Number.isFinite(map[coin])) return map[coin];
  if (coin === "XAUT" && typeof map["PAXG"] === "number") return map["PAXG"];
  if (coin === "PAXG" && typeof map["XAUT"] === "number") return map["XAUT"];
  return null;
}

async function fetchExternalVenues(coins: string[]) {
  const uniqueCoins = Array.from(new Set(coins.map((c) => c.toUpperCase())));

  const [hlRaw, lighterRaw, dydxRaw, asterPremRaw, asterInfoRaw, okxResults] =
    await Promise.all([
      fetchJsonTimeout<any>(
        "https://api.hyperliquid.xyz/info",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "metaAndAssetCtxs" }),
        },
        5500
      ),
      fetchJsonTimeout<{ funding_rates?: any[] }>(
        "https://mainnet.zklighter.elliot.ai/api/v1/funding-rates",
        undefined,
        5500
      ),
      fetchJsonTimeout<{ markets?: Record<string, any> }>(
        "https://indexer.dydx.trade/v4/perpetualMarkets",
        undefined,
        5500
      ),
      fetchJsonTimeout<any[]>(
        "https://fapi.asterdex.com/fapi/v1/premiumIndex",
        undefined,
        5000
      ),
      fetchJsonTimeout<any[]>(
        "https://fapi.asterdex.com/fapi/v1/fundingInfo",
        undefined,
        5000
      ),
      Promise.all(
        uniqueCoins.map(async (coin) => {
          const okxCoin = coin === "XAUT" ? "XAUT" : coin;
          const res = await fetchJsonTimeout<{ data?: any[] }>(
            `https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(
              `${okxCoin}-USDT-SWAP`
            )}`,
            undefined,
            4500
          );
          const item = res?.data?.[0];
          if (!item) return { coin, apr: null as number | null };
          const rate = parseFloat(item.fundingRate || "0");
          const nextT = Number(item.nextFundingTime || 0);
          const currT = Number(item.fundingTime || 0);
          const intervalH =
            nextT > currT && (nextT - currT) / 3_600_000 >= 1
              ? (nextT - currT) / 3_600_000
              : 8;
          const apr = Number.isFinite(rate)
            ? rate * (24 / intervalH) * 365 * 100
            : null;
          return { coin, apr };
        })
      ),
    ]);

  const maps: Record<VenueKey, Record<string, number>> = {
    hyperliquid: {},
    lighter: {},
    okx: {},
    binance: {},
    bybit: {},
    dydx: {},
    aster: {},
  };

  // 1. Hyperliquid (1-hour rate -> * 24 * 365 * 100)
  if (Array.isArray(hlRaw) && hlRaw.length >= 2) {
    const universe = hlRaw[0]?.universe || [];
    const ctxs = hlRaw[1] || [];
    universe.forEach((u: any, idx: number) => {
      const ctx = ctxs[idx];
      if (!u?.name || !ctx) return;
      const r1h = parseFloat(ctx.funding || "0");
      if (Number.isFinite(r1h)) {
        maps.hyperliquid[String(u.name).toUpperCase()] = r1h * 24 * 365 * 100;
      }
    });
  }

  // 2. Lighter API (provides 8h-normalized rates for lighter, binance, bybit, hyperliquid with zero US geo-block)
  if (Array.isArray(lighterRaw?.funding_rates)) {
    for (const item of lighterRaw.funding_rates) {
      const ex = String(item?.exchange || "").toLowerCase();
      const sym = String(item?.symbol || "").toUpperCase();
      const r8h = Number(item?.rate);
      if (!sym || !Number.isFinite(r8h)) continue;
      const apr = r8h * 3 * 365 * 100;
      if (ex === "lighter") maps.lighter[sym] = apr;
      else if (ex === "binance") maps.binance[sym] = apr;
      else if (ex === "bybit") maps.bybit[sym] = apr;
      else if (ex === "hyperliquid" && maps.hyperliquid[sym] === undefined) {
        maps.hyperliquid[sym] = apr;
      }
    }
  }

  // 3. OKX (direct public endpoint with exact per-coin interval)
  for (const r of okxResults) {
    if (r.apr !== null && Number.isFinite(r.apr)) {
      maps.okx[r.coin] = r.apr;
    }
  }

  // 4. dYdX v4 (1-hour rate -> * 24 * 365 * 100)
  if (dydxRaw?.markets && typeof dydxRaw.markets === "object") {
    for (const [ticker, m] of Object.entries(dydxRaw.markets)) {
      if (!ticker.endsWith("-USD")) continue;
      const coin = ticker.slice(0, -4).toUpperCase();
      const r1h = parseFloat((m as any)?.nextFundingRate || "0");
      if (Number.isFinite(r1h)) {
        maps.dydx[coin] = r1h * 24 * 365 * 100;
      }
    }
  }

  // 5. Aster (Binance-compatible fapi with exact per-coin fundingIntervalHours)
  if (Array.isArray(asterPremRaw)) {
    const intervalBySym: Record<string, number> = {};
    if (Array.isArray(asterInfoRaw)) {
      for (const bi of asterInfoRaw) {
        if (bi?.symbol) {
          intervalBySym[String(bi.symbol).toUpperCase()] = Number(
            bi.fundingIntervalHours || 8
          );
        }
      }
    }
    for (const item of asterPremRaw) {
      const sym = String(item?.symbol || "").toUpperCase();
      if (!sym.endsWith("USDT")) continue;
      const coin = sym.slice(0, -4);
      const r = parseFloat(item.lastFundingRate || "0");
      const intervalH = intervalBySym[sym] || 8;
      if (Number.isFinite(r)) {
        maps.aster[coin] = r * (24 / intervalH) * 365 * 100;
      }
    }
  }

  return maps;
}

const VENUE_DEFINITIONS: {
  key: VenueKey;
  label: string;
  shortLabel: string;
  kind: "DEX" | "CEX";
}[] = [
  { key: "hyperliquid", label: "Hyperliquid", shortLabel: "HL", kind: "DEX" },
  { key: "lighter", label: "Lighter", shortLabel: "Lighter", kind: "DEX" },
  { key: "okx", label: "OKX", shortLabel: "OKX", kind: "CEX" },
  { key: "binance", label: "Binance", shortLabel: "Binance", kind: "CEX" },
  { key: "bybit", label: "Bybit", shortLabel: "Bybit", kind: "CEX" },
  { key: "dydx", label: "dYdX v4", shortLabel: "dYdX", kind: "DEX" },
  { key: "aster", label: "Aster", shortLabel: "Aster", kind: "DEX" },
];

async function buildFundingArbPayload(network: RealNetwork) {
  const baseUrl = getNetworkConfig(network).apiBase;

  const [marketsRes, tickersRes, histRes] = await Promise.all([
    fetchJsonTimeout<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`, undefined, 8000),
    fetchJsonTimeout<{ data?: any[] }>(
      `${baseUrl}/markets/tickers?p[s]=100`,
      undefined,
      8000
    ),
    fetchJsonTimeout<{ data?: any[] }>(
      `${baseUrl}/funding-rates/historic?p[s]=1000`,
      undefined,
      8000
    ),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];
  const histList = Array.isArray(histRes) ? histRes : histRes?.data || [];

  const metaById: Record<string, { symbol: string; underlying: string; markPrice: number }> = {};
  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || normalizeCoin(symbol);
    metaById[m.id] = {
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
    };
  }

  const coinsToFetch = tickersList.map((t) => {
    const sym = t.symbol || metaById[t.market_id]?.symbol || "BTC-USDT";
    return normalizeCoin(sym);
  });

  const externalMaps = await fetchExternalVenues(coinsToFetch);

  // Group REAL historic funding rates by market_id
  const histByMarket: Record<string, HistoricFundingPoint[]> = {};
  for (const h of histList) {
    const mId = h.market_id;
    if (!mId) continue;
    const rate1h = parseFloat(h.funding_rate || "0") || 0;
    const prem = parseFloat(h.premium_average || "0") || 0;
    const ts = Number(h.settled_at_ms || h.created_at_ms || 0);
    if (!ts) continue;
    if (!histByMarket[mId]) histByMarket[mId] = [];
    histByMarket[mId].push({
      ts,
      rate1hPct: rate1h * 100,
      aprPct: rate1h * 24 * 365 * 100,
      premiumBps: prem * 10_000,
    });
  }
  for (const arr of Object.values(histByMarket)) {
    arr.sort((a, b) => a.ts - b.ts);
  }

  const now = Date.now();
  const cutoff24h = now - 24 * 3600 * 1000;

  const venueMatchCounts: Record<VenueKey, number> = {
    hyperliquid: 0,
    lighter: 0,
    okx: 0,
    binance: 0,
    bybit: 0,
    dydx: 0,
    aster: 0,
  };

  const rows: MarketFundingRow[] = tickersList.map((t) => {
    const mId = t.market_id;
    const known = KNOWN_MARKETS[mId];
    const symbol = t.symbol || metaById[mId]?.symbol || known?.symbol || "UNKNOWN";
    const underlying = metaById[mId]?.underlying || known?.underlying || normalizeCoin(symbol);
    const baseCoin = normalizeCoin(symbol);

    const markPrice =
      parseFloat(t.mark_price || t.last_traded_price || "0") ||
      metaById[mId]?.markPrice ||
      0;
    const realRate1h = parseFloat(t.perp_next_funding_rate || "0") || 0;
    const realApr = realRate1h * 24 * 365 * 100;

    const history = histByMarket[mId] || [];
    const last24hPts = history.filter((pt) => pt.ts >= cutoff24h);
    const real24hAvgApr =
      last24hPts.length > 0
        ? last24hPts.reduce((s, pt) => s + pt.aprPct, 0) / last24hPts.length
        : realApr;
    const realWindowAvgApr =
      history.length > 0
        ? history.reduce((s, pt) => s + pt.aprPct, 0) / history.length
        : realApr;
    const realWindowHours =
      history.length >= 2
        ? Math.max(1, Math.round((history[history.length - 1].ts - history[0].ts) / 3_600_000))
        : history.length;

    const venues: Record<VenueKey, number | null> = {
      hyperliquid: lookupCoinRate(externalMaps.hyperliquid, baseCoin),
      lighter: lookupCoinRate(externalMaps.lighter, baseCoin),
      okx: lookupCoinRate(externalMaps.okx, baseCoin),
      binance: lookupCoinRate(externalMaps.binance, baseCoin),
      bybit: lookupCoinRate(externalMaps.bybit, baseCoin),
      dydx: lookupCoinRate(externalMaps.dydx, baseCoin),
      aster: lookupCoinRate(externalMaps.aster, baseCoin),
    };

    const allArbs: ArbOpportunity[] = [];
    for (const def of VENUE_DEFINITIONS) {
      const vApr = venues[def.key];
      if (vApr === null) continue;
      venueMatchCounts[def.key] += 1;
      const spreadApr = realApr - vApr;
      const absSpreadApr = Math.abs(spreadApr);
      const realSide: "Long" | "Short" = spreadApr >= 0 ? "Short" : "Long";
      const venueSide: "Long" | "Short" = spreadApr >= 0 ? "Long" : "Short";
      allArbs.push({
        venue: def.key,
        venueLabel: def.label,
        realApr,
        venueApr: vApr,
        spreadApr,
        absSpreadApr,
        strategy: `${realSide} REAL / ${venueSide} ${def.label}`,
        realSide,
        venueSide,
      });
    }

    allArbs.sort((a, b) => b.absSpreadApr - a.absSpreadApr);

    return {
      marketId: mId,
      symbol,
      underlying,
      markPrice,
      openInterestValue: parseFloat(t.open_interest_value || "0") || 0,
      turnover24h: parseFloat(t.turnover_24h || "0") || 0,
      nextFundingTimeMs: Number(t.perp_next_funding_time_ms || 0),
      realRate1hPct: realRate1h * 100,
      realApr,
      real24hAvgApr,
      realWindowAvgApr,
      realWindowHours,
      venues,
      bestArb: allArbs[0] || null,
      allArbs,
      cheaperLongVsHl:
        venues.hyperliquid !== null ? realApr < venues.hyperliquid : false,
      history,
    };
  });

  rows.sort(
    (a, b) =>
      (b.bestArb?.absSpreadApr || 0) - (a.bestArb?.absSpreadApr || 0) ||
      b.turnover24h - a.turnover24h
  );

  // Build top global arbitrage opportunities across all markets & venues
  const topOpportunities = rows
    .flatMap((r) =>
      r.allArbs.map((arb) => ({
        marketId: r.marketId,
        symbol: r.symbol,
        underlying: r.underlying,
        markPrice: r.markPrice,
        openInterestValue: r.openInterestValue,
        ...arb,
      }))
    )
    .sort((a, b) => b.absSpreadApr - a.absSpreadApr)
    .slice(0, 24);

  const venuesMeta: VenueMeta[] = VENUE_DEFINITIONS.map((def) => ({
    ...def,
    online: venueMatchCounts[def.key] > 0,
    marketsMatched: venueMatchCounts[def.key],
  }));

  const cheaperLongCount = rows.filter((r) => r.cheaperLongVsHl).length;
  const negativeFundingRealCount = rows.filter((r) => r.realApr < 0).length;
  const avgRealApr =
    rows.length > 0 ? rows.reduce((s, r) => s + r.realApr, 0) / rows.length : 0;

  return {
    network,
    updatedAtMs: now,
    venuesMeta,
    summary: {
      marketsCount: rows.length,
      onlineVenuesCount: venuesMeta.filter((v) => v.online).length + 1, // +1 for REAL
      bestOpportunity: topOpportunities[0] || null,
      cheaperLongVsHlCount: cheaperLongCount,
      negativeFundingRealCount,
      avgRealApr,
    },
    markets: rows,
    topOpportunities,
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
    const payload = await buildFundingArbPayload(network);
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
      { error: err?.message || "Failed to load Funding Rate Arbitrage telemetry" },
      { status: 500 }
    );
  }
}
