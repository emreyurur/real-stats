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
}

export async function GET(request: NextRequest) {
  const network = parseNetwork(request.nextUrl.searchParams.get("net"));
  const baseUrl = getNetworkConfig(network).apiBase;

  const [
    marketsRes,
    tickersRes,
    tradesRes,
    depositsRes,
    withdrawalsRes,
    liquidationsRes,
    accountsRes,
  ] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets/tickers?p[s]=100`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/trades?p[s]=200`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/deposits?p[s]=60`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/withdrawals?p[s]=60`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/liquidations?p[s]=50`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/accounts?p[s]=300`),
  ]);

  const marketsList = Array.isArray(marketsRes) ? marketsRes : marketsRes?.data || [];
  const tickersList = Array.isArray(tickersRes) ? tickersRes : tickersRes?.data || [];
  const tradesList = Array.isArray(tradesRes) ? tradesRes : tradesRes?.data || [];
  const depositsList = Array.isArray(depositsRes) ? depositsRes : depositsRes?.data || [];
  const withdrawalsList = Array.isArray(withdrawalsRes)
    ? withdrawalsRes
    : withdrawalsRes?.data || [];
  const liquidationsList = Array.isArray(liquidationsRes)
    ? liquidationsRes
    : liquidationsRes?.data || [];
  const accountsList = Array.isArray(accountsRes) ? accountsRes : accountsRes?.data || [];

  const marketMakerSet = new Set<string>([
    "0xfdb52e334f5445643b0778b67e6f3e3a68ab1e179e44c1e0d3b69c7c2d77a7ad",
    "0xaa1569e10df674de4387e4f884eef752f2bad659a20ddf9e165e7fe7e1dd02d2",
  ]);

  const marketsMap: Record<
    string,
    { id: string; symbol: string; underlying: string; markPrice: number }
  > = {};

  for (const m of marketsList) {
    const known = KNOWN_MARKETS[m.id];
    const symbol = m.symbol || known?.symbol || "UNKNOWN";
    const underlying = m.underlying || known?.underlying || symbol.split("-")[0];
    marketsMap[m.id] = {
      id: m.id,
      symbol,
      underlying,
      markPrice: parseFloat(m.price || "0") || 0,
    };
    if (Array.isArray(m.roles?.market_makers)) {
      for (const mm of m.roles.market_makers) {
        if (typeof mm === "string") marketMakerSet.add(mm.toLowerCase());
      }
    }
    if (typeof m.roles?.designated_liquidator_account_id === "string") {
      marketMakerSet.add(m.roles.designated_liquidator_account_id.toLowerCase());
    }
  }

  for (const t of tickersList) {
    const id = t.market_id;
    const known = KNOWN_MARKETS[id];
    const symbol = t.symbol || marketsMap[id]?.symbol || known?.symbol || "UNKNOWN";
    const underlying =
      marketsMap[id]?.underlying || known?.underlying || symbol.split("-")[0];
    marketsMap[id] = {
      id,
      symbol,
      underlying,
      markPrice:
        parseFloat(t.mark_price || t.last_traded_price || "0") ||
        marketsMap[id]?.markPrice ||
        0,
    };
  }

  const accountAddressMap: Record<string, string> = {};
  for (const acc of accountsList) {
    if (acc?.id && acc?.address) {
      accountAddressMap[acc.id.toLowerCase()] = acc.address;
    }
  }

  const events: WhaleTapeEvent[] = [];

  // 1. Trades
  for (const tr of tradesList) {
    const mInfo = marketsMap[tr.market_id] ||
      KNOWN_MARKETS[tr.market_id] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
      };
    const price = parseFloat(tr.price || "0") || 0;
    const size = parseFloat(tr.volume || "0") || 0;
    const notionalUsd = price * size;
    const side: "Buy" | "Sell" =
      String(tr.side || "").toLowerCase() === "buy" ? "Buy" : "Sell";

    const buyerId = String(tr.buyer_account_id || "");
    const sellerId = String(tr.seller_account_id || "");
    // Aggressor is buyer on Buy, seller on Sell
    const primaryAccountId = side === "Buy" ? buyerId : sellerId;
    const counterpartyAccountId = side === "Buy" ? sellerId : buyerId;

    const buyerMm = marketMakerSet.has(buyerId.toLowerCase());
    const sellerMm = marketMakerSet.has(sellerId.toLowerCase());

    events.push({
      id: `trade:${tr.market_id}:${tr.id}`,
      type: "trade",
      timeMs: Number(tr.created_at_ms || 0),
      marketId: tr.market_id,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      side,
      price,
      size,
      notionalUsd,
      primaryAccountId,
      primaryAddress: accountAddressMap[primaryAccountId.toLowerCase()],
      counterpartyAccountId,
      counterpartyAddress: accountAddressMap[counterpartyAccountId.toLowerCase()],
      isMmToMm: buyerMm && sellerMm,
      isPrimaryMm: side === "Buy" ? buyerMm : sellerMm,
      txHash: tr.settlement_tx_hash || undefined,
      source: "rest",
    });
  }

  // 2. Deposits
  for (const dep of depositsList) {
    const amount = parseFloat(dep.amount || "0") || 0;
    const accId = String(dep.account_id || "");
    events.push({
      id: `deposit:${dep.id}`,
      type: "deposit",
      timeMs: Number(dep.deposited_at_ms || 0),
      symbol: "USDT0",
      underlying: "USDT0",
      side: "Deposit",
      price: 1,
      size: amount,
      notionalUsd: amount,
      primaryAccountId: accId,
      primaryAddress: accountAddressMap[accId.toLowerCase()],
      isPrimaryMm: marketMakerSet.has(accId.toLowerCase()),
      txHash: dep.settlement_tx_hash || dep.tx_digest || undefined,
      status: "Confirmed",
      source: "rest",
    });
  }

  // 3. Withdrawals
  for (const wd of withdrawalsList) {
    const amount =
      parseFloat(wd.amount_withdrawn || wd.amount_requested || "0") || 0;
    const accId = String(wd.account_id || "");
    events.push({
      id: `withdrawal:${accId}:${wd.nonce}`,
      type: "withdrawal",
      timeMs: Number(wd.completed_at_ms || wd.initiated_at_ms || 0),
      symbol: "USDT0",
      underlying: "USDT0",
      side: "Withdraw",
      price: 1,
      size: amount,
      notionalUsd: amount,
      primaryAccountId: accId,
      primaryAddress:
        accountAddressMap[accId.toLowerCase()] || wd.recipient || undefined,
      isPrimaryMm: marketMakerSet.has(accId.toLowerCase()),
      txHash: wd.completion_tx_hash || wd.request_tx_hash || undefined,
      status: wd.status || "Completed",
      source: "rest",
    });
  }

  // 4. Liquidations
  for (const liq of liquidationsList) {
    const marketId = liq.market_id || liq.positions?.[0]?.market_id || "";
    const mInfo = marketsMap[marketId] ||
      KNOWN_MARKETS[marketId] || {
        symbol: "UNKNOWN",
        underlying: "USDT",
        markPrice: 0,
      };
    const size =
      parseFloat(
        liq.outcome_detail?.size ||
          liq.position_before?.size ||
          liq.positions?.[0]?.liquidated_position_size ||
          "0"
      ) || 0;
    const price =
      parseFloat(liq.outcome_detail?.price || liq.mark_price || "0") ||
      ("markPrice" in mInfo ? mInfo.markPrice : 0) ||
      0;
    const notionalUsd = size * price;
    const dirRaw = String(liq.position_before?.direction || "").toLowerCase();
    const side: "Long" | "Short" = dirRaw === "short" ? "Short" : "Long";
    const accId = String(liq.account_id || "");

    events.push({
      id: `liq:${liq.liquidation_id}`,
      type: "liquidation",
      timeMs: Number(liq.created_at_ms || 0),
      marketId,
      symbol: mInfo.symbol,
      underlying: mInfo.underlying,
      side,
      price,
      size,
      notionalUsd,
      primaryAccountId: accId,
      primaryAddress: accountAddressMap[accId.toLowerCase()],
      isPrimaryMm: marketMakerSet.has(accId.toLowerCase()),
      outcome: liq.outcome_detail?.reason
        ? `${liq.outcome} (${liq.outcome_detail.reason})`
        : liq.outcome || "Liquidated",
      marginGroup: liq.margin_group || undefined,
      source: "rest",
    });
  }

  // Deduplicate and sort newest first
  const deduped = new Map<string, WhaleTapeEvent>();
  for (const ev of events) {
    if (!deduped.has(ev.id)) {
      deduped.set(ev.id, ev);
    }
  }
  const sortedEvents = Array.from(deduped.values())
    .sort((a, b) => b.timeMs - a.timeMs)
    .slice(0, 350);

  return NextResponse.json(
    {
      timestampMs: Date.now(),
      markets: Object.values(marketsMap),
      marketMakerIds: Array.from(marketMakerSet),
      accountAddressMap,
      events: sortedEvents,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=12, stale-while-revalidate=24",
      },
    }
  );
}
