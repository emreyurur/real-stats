import { NextRequest, NextResponse } from "next/server";
import { KNOWN_MARKETS } from "@/lib/tokens";
import { getNetworkConfig, parseNetwork } from "@/lib/network";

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

export interface TrackedPosition {
  key: string; // accountId:marketId
  accountId: string;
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
  updatedAtMs: number;
}

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const accountsParam = (request.nextUrl.searchParams.get("accounts") || "").trim();
  if (!accountsParam) {
    return NextResponse.json(
      { network, updatedAtMs: Date.now(), positions: [], resolvedMap: {} },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawInputs = accountsParam
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 25);

  const baseUrl = getNetworkConfig(network).apiBase;

  const [marketsRes, tickersRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];

  const marketMap: Record<string, { symbol: string; underlying: string; markPrice: number }> = {};
  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketMap[m.id] = { symbol, underlying, markPrice: parseFloat(m.price || "0") || 0 };
  }
  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol = t.symbol || marketMap[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying = marketMap[id]?.underlying || known?.underlying || symbol.split("-")[0];
    marketMap[id] = {
      symbol,
      underlying,
      markPrice: parseFloat(t.mark_price || t.last_traded_price || "0") || marketMap[id]?.markPrice || 0,
    };
  }

  // Resolve any wallet addresses to account IDs if needed
  const resolvedAccountIds: string[] = [];
  const resolvedMap: Record<string, { accountId: string; address: string }> = {};

  await Promise.all(
    rawInputs.map(async (input) => {
      const direct = await fetchJson<{ data?: any }>(
        `${baseUrl}/accounts/${encodeURIComponent(input)}`
      );
      const dObj = direct?.data || direct;
      if (dObj && typeof dObj === "object" && dObj.id) {
        resolvedAccountIds.push(dObj.id);
        resolvedMap[input.toLowerCase()] = {
          accountId: dObj.id,
          address: dObj.address || "",
        };
        return;
      }

      const byAddr = await fetchJson<{ data?: any[] }>(
        `${baseUrl}/accounts?f[address]=${encodeURIComponent(input)}`
      );
      const list = Array.isArray(byAddr) ? byAddr : byAddr?.data || [];
      if (list.length > 0 && list[0]?.id) {
        resolvedAccountIds.push(list[0].id);
        resolvedMap[input.toLowerCase()] = {
          accountId: list[0].id,
          address: list[0].address || input,
        };
      }
    })
  );

  const uniqueAccIds = Array.from(new Set(resolvedAccountIds));
  if (uniqueAccIds.length === 0) {
    return NextResponse.json(
      { network, updatedAtMs: Date.now(), positions: [], resolvedMap },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const posRes = await fetchJson<{ data?: any[] }>(
    `${baseUrl}/positions/live?f[account_ids]=${encodeURIComponent(
      uniqueAccIds.join(",")
    )}&p[s]=500`
  );
  const rawPos = Array.isArray(posRes) ? posRes : posRes?.data || [];

  const positions: TrackedPosition[] = rawPos
    .map((p) => {
      const mInfo = marketMap[p.market_id] || KNOWN_MARKETS[p.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
      const size = parseFloat(p.size || "0") || 0;
      const markPrice =
        parseFloat(p.live_values?.mark_price || "0") || mInfo.markPrice || 0;
      const notionalValue =
        parseFloat(p.live_values?.notional_value || "0") || size * markPrice;
      return {
        key: `${String(p.account_id).toLowerCase()}:${p.market_id}`,
        accountId: String(p.account_id),
        marketId: String(p.market_id),
        symbol: mInfo.symbol,
        underlying: mInfo.underlying,
        direction: (p.direction === "Short" ? "Short" : "Long") as "Long" | "Short",
        size,
        notionalValue,
        entryPrice: parseFloat(p.average_entry_price || "0") || 0,
        markPrice,
        liqPrice: parseFloat(p.live_values?.estimated_liquidation_price || "0") || 0,
        unrealisedPnl: parseFloat(p.live_values?.unrealised_pnl || "0") || 0,
        marginMode: String(p.current_margin_mode || "Cross"),
        updatedAtMs: Number(p.updated_at_ms || p.created_at_ms || Date.now()),
      };
    })
    .filter((p) => p.size > 0 && p.notionalValue > 0);

  return NextResponse.json(
    {
      network,
      updatedAtMs: Date.now(),
      positions,
      resolvedMap,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
