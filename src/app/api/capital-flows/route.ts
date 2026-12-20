import { NextRequest, NextResponse } from "next/server";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";

export type AccountRole =
  | "Trader"
  | "Market Maker"
  | "Liquidator"
  | "Insurance Vault";

export interface DailyFlowPoint {
  date: string;
  inflow: number;
  outflow: number;
  netFlow: number;
  cumulativeNetFlow: number;
  depositCount: number;
  withdrawalCount: number;
}

export interface DailyUserPoint {
  date: string;
  newUsers: number;
  cumulativeUsers: number;
}

export interface FlowPeriodStats {
  inflow: number;
  outflow: number;
  netFlow: number;
  depositCount: number;
  withdrawalCount: number;
  newUsers: number;
  uniqueDepositors: number;
}

export interface CapitalWhaleEntry {
  accountId: string;
  address: string;
  role: AccountRole;
  isSystem: boolean;
  totalDeposited: number;
  totalWithdrawn: number;
  netFlow: number;
  depositCount: number;
  withdrawalCount: number;
  currentEquity: number;
  lastActivityMs: number;
}

export interface CapitalTransferItem {
  id: string;
  type: "deposit" | "withdrawal";
  accountId: string;
  address: string;
  role: AccountRole;
  isSystem: boolean;
  amount: number;
  txHash: string;
  timestampMs: number;
}

export interface CohortCapitalDataset {
  periods: {
    d1: FlowPeriodStats;
    d7: FlowPeriodStats;
    d30: FlowPeriodStats;
    all: FlowPeriodStats;
  };
  totalUsers: number;
  fundedUsers: number;
  dailyFlows: DailyFlowPoint[];
  dailyUsers: DailyUserPoint[];
  topDepositors: CapitalWhaleEntry[];
  topWithdrawers: CapitalWhaleEntry[];
  recentTransfers: CapitalTransferItem[];
}

export interface CapitalFlowsResponse {
  network: RealNetwork;
  updatedAtMs: number;
  assetSymbol: string;
  tvl: number;
  maxTvl: number;
  tvlUtilizationPct: number;
  truncatedDeposits: boolean;
  truncatedWithdrawals: boolean;
  all: CohortCapitalDataset;
  organic: CohortCapitalDataset;
}

const CACHE_TTL_MS = 45_000;
const cacheByNetwork = new Map<
  RealNetwork,
  { data: CapitalFlowsResponse; timestamp: number }
>();

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toUtcDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function enumerateDays(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return out;
  const maxDays = 400;
  let cur = start;
  let count = 0;
  while (cur <= end && count < maxDays) {
    out.push(toUtcDateKey(cur));
    cur += 86_400_000;
    count++;
  }
  return out;
}

async function fetchJsonSafe(url: string, timeoutMs = 12_000): Promise<any> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchPaginated(
  baseUrl: string,
  maxPages = 4
): Promise<{ items: any[]; truncated: boolean }> {
  const items: any[] = [];
  let cursor: string | null = null;
  let truncated = false;

  for (let page = 0; page < maxPages; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const url = cursor
      ? `${baseUrl}${sep}p[s]=1000&p[c]=${encodeURIComponent(cursor)}`
      : `${baseUrl}${sep}p[s]=1000`;

    const json = await fetchJsonSafe(url, 14_000);
    const batch = Array.isArray(json?.data) ? json.data : [];
    items.push(...batch);

    const next = json?.pagination?.next_cursor || null;
    if (!next || batch.length === 0) {
      cursor = null;
      break;
    }
    cursor = String(next);
    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return { items, truncated };
}

interface NormalizedDeposit {
  id: string;
  accountId: string;
  amount: number;
  txHash: string;
  timestampMs: number;
}

interface NormalizedWithdrawal {
  id: string;
  accountId: string;
  amount: number;
  txHash: string;
  timestampMs: number;
}

interface NormalizedAccount {
  id: string;
  address: string;
  createdAtMs: number;
  equity: number;
  role: AccountRole;
  isSystem: boolean;
}

function buildCohortDataset(
  deposits: NormalizedDeposit[],
  withdrawals: NormalizedWithdrawal[],
  accounts: NormalizedAccount[],
  accountById: Map<string, NormalizedAccount>,
  systemIds: Set<string>,
  organicOnly: boolean,
  nowMs: number
): CohortCapitalDataset {
  const filteredDeposits = organicOnly
    ? deposits.filter((d) => !systemIds.has(d.accountId))
    : deposits;
  const filteredWithdrawals = organicOnly
    ? withdrawals.filter((w) => !systemIds.has(w.accountId))
    : withdrawals;
  const filteredAccounts = organicOnly
    ? accounts.filter((a) => !a.isSystem)
    : accounts;

  // Period stats helper
  const cutoffs = {
    d1: nowMs - 86_400_000,
    d7: nowMs - 7 * 86_400_000,
    d30: nowMs - 30 * 86_400_000,
    all: 0,
  };

  const makePeriod = (cutoff: number): FlowPeriodStats => {
    let inflow = 0;
    let outflow = 0;
    let depositCount = 0;
    let withdrawalCount = 0;
    const depositors = new Set<string>();

    for (const d of filteredDeposits) {
      if (d.timestampMs >= cutoff) {
        inflow += d.amount;
        depositCount++;
        depositors.add(d.accountId);
      }
    }
    for (const w of filteredWithdrawals) {
      if (w.timestampMs >= cutoff) {
        outflow += w.amount;
        withdrawalCount++;
      }
    }
    let newUsers = 0;
    for (const a of filteredAccounts) {
      if (a.createdAtMs >= cutoff) newUsers++;
    }

    return {
      inflow,
      outflow,
      netFlow: inflow - outflow,
      depositCount,
      withdrawalCount,
      newUsers,
      uniqueDepositors: depositors.size,
    };
  };

  const periods = {
    d1: makePeriod(cutoffs.d1),
    d7: makePeriod(cutoffs.d7),
    d30: makePeriod(cutoffs.d30),
    all: makePeriod(cutoffs.all),
  };

  // Daily capital flows aggregation
  const flowByDay = new Map<
    string,
    { inflow: number; outflow: number; depositCount: number; withdrawalCount: number }
  >();
  let minFlowDate = "";
  const todayKey = toUtcDateKey(nowMs);

  for (const d of filteredDeposits) {
    if (!d.timestampMs) continue;
    const key = toUtcDateKey(d.timestampMs);
    if (!minFlowDate || key < minFlowDate) minFlowDate = key;
    const bucket = flowByDay.get(key) || {
      inflow: 0,
      outflow: 0,
      depositCount: 0,
      withdrawalCount: 0,
    };
    bucket.inflow += d.amount;
    bucket.depositCount++;
    flowByDay.set(key, bucket);
  }

  for (const w of filteredWithdrawals) {
    if (!w.timestampMs) continue;
    const key = toUtcDateKey(w.timestampMs);
    if (!minFlowDate || key < minFlowDate) minFlowDate = key;
    const bucket = flowByDay.get(key) || {
      inflow: 0,
      outflow: 0,
      depositCount: 0,
      withdrawalCount: 0,
    };
    bucket.outflow += w.amount;
    bucket.withdrawalCount++;
    flowByDay.set(key, bucket);
  }

  const flowDays = minFlowDate ? enumerateDays(minFlowDate, todayKey) : [];
  let runningNet = 0;
  const dailyFlows: DailyFlowPoint[] = flowDays.map((date) => {
    const b = flowByDay.get(date) || {
      inflow: 0,
      outflow: 0,
      depositCount: 0,
      withdrawalCount: 0,
    };
    const netFlow = b.inflow - b.outflow;
    runningNet += netFlow;
    return {
      date,
      inflow: b.inflow,
      outflow: b.outflow,
      netFlow,
      cumulativeNetFlow: runningNet,
      depositCount: b.depositCount,
      withdrawalCount: b.withdrawalCount,
    };
  });

  // Daily new users growth aggregation
  const usersByDay = new Map<string, number>();
  let minUserDate = "";
  for (const a of filteredAccounts) {
    if (!a.createdAtMs) continue;
    const key = toUtcDateKey(a.createdAtMs);
    if (!minUserDate || key < minUserDate) minUserDate = key;
    usersByDay.set(key, (usersByDay.get(key) || 0) + 1);
  }

  const userDays = minUserDate ? enumerateDays(minUserDate, todayKey) : [];
  let runningUsers = 0;
  const dailyUsers: DailyUserPoint[] = userDays.map((date) => {
    const n = usersByDay.get(date) || 0;
    runningUsers += n;
    return {
      date,
      newUsers: n,
      cumulativeUsers: runningUsers,
    };
  });

  // Per-account whale leaderboards
  const whaleMap = new Map<string, CapitalWhaleEntry>();
  const ensureWhale = (accountId: string): CapitalWhaleEntry => {
    const existing = whaleMap.get(accountId);
    if (existing) return existing;
    const acct = accountById.get(accountId);
    const created: CapitalWhaleEntry = {
      accountId,
      address: acct?.address || "",
      role: acct?.role || "Trader",
      isSystem: acct?.isSystem || false,
      totalDeposited: 0,
      totalWithdrawn: 0,
      netFlow: 0,
      depositCount: 0,
      withdrawalCount: 0,
      currentEquity: acct?.equity || 0,
      lastActivityMs: 0,
    };
    whaleMap.set(accountId, created);
    return created;
  };

  for (const d of filteredDeposits) {
    const row = ensureWhale(d.accountId);
    row.totalDeposited += d.amount;
    row.depositCount++;
    if (d.timestampMs > row.lastActivityMs) row.lastActivityMs = d.timestampMs;
  }

  for (const w of filteredWithdrawals) {
    const row = ensureWhale(w.accountId);
    row.totalWithdrawn += w.amount;
    row.withdrawalCount++;
    if (w.timestampMs > row.lastActivityMs) row.lastActivityMs = w.timestampMs;
  }

  const whales = Array.from(whaleMap.values()).map((w) => ({
    ...w,
    netFlow: w.totalDeposited - w.totalWithdrawn,
  }));

  const topDepositors = [...whales]
    .filter((w) => w.totalDeposited > 0)
    .sort((a, b) => b.netFlow - a.netFlow || b.totalDeposited - a.totalDeposited)
    .slice(0, 25);

  const topWithdrawers = [...whales]
    .filter((w) => w.totalWithdrawn > 0)
    .sort((a, b) => b.totalWithdrawn - a.totalWithdrawn)
    .slice(0, 25);

  // Recent large transfers combined feed
  const combinedTransfers: CapitalTransferItem[] = [
    ...filteredDeposits.map((d) => {
      const acct = accountById.get(d.accountId);
      return {
        id: `dep-${d.id}`,
        type: "deposit" as const,
        accountId: d.accountId,
        address: acct?.address || "",
        role: acct?.role || ("Trader" as AccountRole),
        isSystem: acct?.isSystem || false,
        amount: d.amount,
        txHash: d.txHash,
        timestampMs: d.timestampMs,
      };
    }),
    ...filteredWithdrawals.map((w) => {
      const acct = accountById.get(w.accountId);
      return {
        id: `wd-${w.id}`,
        type: "withdrawal" as const,
        accountId: w.accountId,
        address: acct?.address || "",
        role: acct?.role || ("Trader" as AccountRole),
        isSystem: acct?.isSystem || false,
        amount: w.amount,
        txHash: w.txHash,
        timestampMs: w.timestampMs,
      };
    }),
  ]
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, 60);

  const fundedUsers = filteredAccounts.filter((a) => {
    if (a.equity > 1) return true;
    const w = whaleMap.get(a.id);
    return Boolean(w && w.totalDeposited > 0);
  }).length;

  return {
    periods,
    totalUsers: filteredAccounts.length,
    fundedUsers,
    dailyFlows,
    dailyUsers,
    topDepositors,
    topWithdrawers,
    recentTransfers: combinedTransfers,
  };
}

export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("net"));
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  const cached = cacheByNetwork.get(network);
  if (!forceRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(cached.data, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=45, stale-while-revalidate=90",
      },
    });
  }

  try {
    const apiBase = getNetworkConfig(network).apiBase;

    const [
      depositsPage,
      withdrawalsPage,
      accountsPage,
      assetsRes,
      marketsRes,
      insuranceRes,
    ] = await Promise.all([
      fetchPaginated(`${apiBase}/deposits`, 4),
      fetchPaginated(`${apiBase}/withdrawals`, 4),
      fetchPaginated(`${apiBase}/accounts`, 4),
      fetchJsonSafe(`${apiBase}/assets`),
      fetchJsonSafe(`${apiBase}/markets?p[s]=100`),
      fetchJsonSafe(`${apiBase}/insurance-sources`),
    ]);

    const primaryAsset = Array.isArray(assetsRes?.data) ? assetsRes.data[0] : {};
    const marketsList = Array.isArray(marketsRes?.data) ? marketsRes.data : [];
    const insuranceList = Array.isArray(insuranceRes?.data) ? insuranceRes.data : [];

    // Identify Market Makers, Liquidators & Insurance Vault accounts
    const roleByAccountId = new Map<string, AccountRole>();
    for (const m of marketsList) {
      const mms = Array.isArray(m?.roles?.market_makers) ? m.roles.market_makers : [];
      for (const mm of mms) {
        if (typeof mm === "string") roleByAccountId.set(mm, "Market Maker");
      }
      const liq = m?.roles?.designated_liquidator_account_id;
      if (typeof liq === "string") roleByAccountId.set(liq, "Liquidator");
    }
    for (const ins of insuranceList) {
      const insAcc = ins?.insurance_source_account_id;
      if (typeof insAcc === "string") roleByAccountId.set(insAcc, "Insurance Vault");
    }

    const systemIds = new Set<string>(roleByAccountId.keys());

    // Normalize accounts
    const accountById = new Map<string, NormalizedAccount>();
    const accounts: NormalizedAccount[] = [];
    for (const a of accountsPage.items) {
      const id = String(a?.id || "");
      if (!id) continue;
      const role = roleByAccountId.get(id) || "Trader";
      const isSystem = systemIds.has(id);
      const norm: NormalizedAccount = {
        id,
        address: String(a?.address || ""),
        createdAtMs: toNum(a?.created_at_ms || a?.registered_at_ms),
        equity: toNum(a?.equity),
        role,
        isSystem,
      };
      accountById.set(id, norm);
      accounts.push(norm);
    }

    // Normalize deposits
    const deposits: NormalizedDeposit[] = [];
    for (const d of depositsPage.items) {
      const amount = toNum(d?.amount);
      if (amount <= 0) continue;
      deposits.push({
        id: String(d?.id || `${d?.account_id}-${d?.deposited_at_ms}`),
        accountId: String(d?.account_id || ""),
        amount,
        txHash: String(d?.settlement_tx_hash || ""),
        timestampMs: toNum(d?.deposited_at_ms),
      });
    }

    // Normalize completed withdrawals ONLY (exclude Expired / Failed)
    const withdrawals: NormalizedWithdrawal[] = [];
    for (const w of withdrawalsPage.items) {
      const status = String(w?.status || "");
      const amount = toNum(w?.amount_withdrawn);
      if (status !== "Completed" || amount <= 0) continue;
      withdrawals.push({
        id: `${w?.account_id || "wd"}-${w?.nonce ?? w?.completed_at_ms ?? Math.random()}`,
        accountId: String(w?.account_id || ""),
        amount,
        txHash: String(w?.completion_tx_hash || w?.request_tx_hash || ""),
        timestampMs: toNum(w?.completed_at_ms || w?.initiated_at_ms),
      });
    }

    const nowMs = Date.now();
    const allDataset = buildCohortDataset(
      deposits,
      withdrawals,
      accounts,
      accountById,
      systemIds,
      false,
      nowMs
    );
    const organicDataset = buildCohortDataset(
      deposits,
      withdrawals,
      accounts,
      accountById,
      systemIds,
      true,
      nowMs
    );

    const tvl = toNum(primaryAsset?.current_tvl);
    const maxTvl = toNum(primaryAsset?.max_tvl);

    const response: CapitalFlowsResponse = {
      network,
      updatedAtMs: nowMs,
      assetSymbol: String(primaryAsset?.symbol || "USDT0"),
      tvl,
      maxTvl,
      tvlUtilizationPct: maxTvl > 0 ? Math.min(100, (tvl / maxTvl) * 100) : 0,
      truncatedDeposits: depositsPage.truncated,
      truncatedWithdrawals: withdrawalsPage.truncated,
      all: allDataset,
      organic: organicDataset,
    };

    cacheByNetwork.set(network, { data: response, timestamp: nowMs });

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": forceRefresh
          ? "no-store"
          : "public, max-age=0, s-maxage=45, stale-while-revalidate=90",
      },
    });
  } catch (err: any) {
    console.error("Capital flows API error:", err);
    return NextResponse.json(
      { error: "Failed to load capital flows and growth metrics" },
      { status: 500 }
    );
  }
}
