import { RealNetwork, getNetworkConfig } from "@/lib/network";

// Fallback system account IDs (augmented dynamically from /api/v1/markets roles)
const DEFAULT_SYSTEM_ACCOUNT_IDS = [
  "0xfdb52e334f5445643b0778b67e6f3e3a68ab1e179e44c1e0d3b69c7c2d77a7ad",
  "0xaa1569e10df674de4387e4f884eef752f2bad659a20ddf9e165e7fe7e1dd02d2",
];

export interface TraderVolumeEntry {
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

export interface VolumeLeaderboardData {
  updatedAtMs: number;
  totalTraders: number;
  totalExchangeUserVolume: number;
  entries: TraderVolumeEntry[];
}

export interface PositionTurnoverSummary {
  totalVolume: number;
  closedTurnover: number;
  liveTurnover: number;
  totalFees: number;
  positionsCount: number;
  estimatedTotalPositions: number;
  isEstimated: boolean;
  activeDays: Set<string>;
}

const cachedByNetwork: Record<RealNetwork, VolumeLeaderboardData | null> = {
  mainnet: null,
  testnet: null,
};
const inflightByNetwork: Record<
  RealNetwork,
  Promise<VolumeLeaderboardData> | null
> = {
  mainnet: null,
  testnet: null,
};

const CACHE_TTL_MS = 120_000;

async function fetchJson<T = any>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Computes full-history USD traded turnover for accounts exceeding the 1,000-fill single-page limit.
 * Sums `traded_turnover` across paginated `/positions/historic` + `/positions/live`.
 * For ultra-HFT micro-bots exceeding `maxPages * 1000` positions, scales per-market average turnover
 * by the exact sequential on-chain position counter `(maxIndex + 1)`.
 */
export async function fetchFullPositionTurnover(
  baseUrl: string,
  accountId: string,
  maxPages = 6
): Promise<PositionTurnoverSummary> {
  const encId = encodeURIComponent(accountId);
  const livePromise = fetchJson<{ data?: any[] }>(
    `${baseUrl}/positions/live?f[account_ids]=${encId}&p[s]=1000`
  );

  const histPositions: any[] = [];
  let cursor: string | null = null;
  let truncated = false;
  const maxIndexByMarketPreview = new Map<string, number>();

  for (let page = 0; page < maxPages; page++) {
    const url: string = cursor
      ? `${baseUrl}/positions/historic?f[account_ids]=${encId}&p[s]=1000&p[c]=${encodeURIComponent(cursor)}`
      : `${baseUrl}/positions/historic?f[account_ids]=${encId}&p[s]=1000`;
    const res: {
      data?: any[];
      pagination?: { next_cursor?: string | null };
    } | null = await fetchJson(url);
    const batch = Array.isArray(res) ? res : res?.data || [];
    histPositions.push(...batch);

    for (const p of batch) {
      const mId = String(p.market_id || "unknown");
      const idx = Number(p.index);
      if (Number.isFinite(idx)) {
        const prev = maxIndexByMarketPreview.get(mId) ?? -1;
        if (idx > prev) maxIndexByMarketPreview.set(mId, idx);
      }
    }

    const next: string | null = res?.pagination?.next_cursor || null;
    if (!next || batch.length === 0) {
      cursor = null;
      break;
    }
    cursor = String(next);

    // If page 1 already proves this is an ultra-HFT bot with >10,000 positions, skip wasted sequential pages and scale directly from the 1,000-position sample
    if (page === 0) {
      let estTotal = 0;
      for (const maxIdx of maxIndexByMarketPreview.values()) {
        estTotal += maxIdx + 1;
      }
      if (estTotal > maxPages * 1000) {
        truncated = true;
        break;
      }
    }

    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  const liveRes = await livePromise;
  const livePositions = Array.isArray(liveRes) ? liveRes : liveRes?.data || [];

  let exactHistTurnover = 0;
  let liveTurnover = 0;
  let exactFees = 0;
  const activeDays = new Set<string>();

  const perMarket = new Map<
    string,
    { maxIndex: number; count: number; turnoverSum: number; feeSum: number }
  >();

  for (const p of histPositions) {
    const turn = parseFloat(p.traded_turnover || "0") || 0;
    const fee = Math.abs(
      parseFloat(p.realised_pnl_attribution?.trade_fee || "0") || 0
    );
    exactHistTurnover += turn;
    exactFees += fee;

    const mId = String(p.market_id || "unknown");
    const idx = Number(p.index);
    const bucket = perMarket.get(mId) || {
      maxIndex: -1,
      count: 0,
      turnoverSum: 0,
      feeSum: 0,
    };
    bucket.count += 1;
    bucket.turnoverSum += turn;
    bucket.feeSum += fee;
    if (Number.isFinite(idx) && idx > bucket.maxIndex) {
      bucket.maxIndex = idx;
    }
    perMarket.set(mId, bucket);

    const ts = Number(p.updated_at_ms || p.created_at_ms || 0);
    if (ts > 0) {
      const d = new Date(ts);
      if (!isNaN(d.getTime())) activeDays.add(d.toISOString().slice(0, 10));
    }
  }

  for (const p of livePositions) {
    const turn = parseFloat(p.traded_turnover || "0") || 0;
    const fee = Math.abs(
      parseFloat(p.realised_pnl_attribution?.trade_fee || "0") || 0
    );
    liveTurnover += turn;
    exactFees += fee;

    const ts = Number(p.updated_at_ms || p.created_at_ms || 0);
    if (ts > 0) {
      const d = new Date(ts);
      if (!isNaN(d.getTime())) activeDays.add(d.toISOString().slice(0, 10));
    }
  }

  let closedTurnover = exactHistTurnover;
  let totalFees = exactFees;
  let estimatedTotalPositions = histPositions.length;

  if (truncated && perMarket.size > 0) {
    let estClosed = 0;
    let estFees = 0;
    let estCount = 0;
    for (const bucket of perMarket.values()) {
      const totalForMarket = Math.max(bucket.count, bucket.maxIndex + 1);
      const scale = bucket.count > 0 ? totalForMarket / bucket.count : 1;
      estClosed += bucket.turnoverSum * scale;
      estFees += bucket.feeSum * scale;
      estCount += totalForMarket;
    }
    closedTurnover = Math.max(exactHistTurnover, estClosed);
    totalFees = Math.max(exactFees, estFees);
    estimatedTotalPositions = Math.max(histPositions.length, estCount);
  }

  return {
    totalVolume: closedTurnover + liveTurnover,
    closedTurnover,
    liveTurnover,
    totalFees,
    positionsCount: histPositions.length + livePositions.length,
    estimatedTotalPositions: estimatedTotalPositions + livePositions.length,
    isEstimated: truncated,
    activeDays,
  };
}

async function buildVolumeLeaderboard(
  network: RealNetwork
): Promise<VolumeLeaderboardData> {
  const baseUrl = getNetworkConfig(network).apiBase;

  const [accsRes, marketsRes] = await Promise.all([
    fetchJson<{ data?: any[] }>(`${baseUrl}/accounts?p[s]=1000`),
    fetchJson<{ data?: any[] }>(`${baseUrl}/markets?p[s]=100`),
  ]);

  const allAccounts = Array.isArray(accsRes) ? accsRes : accsRes?.data || [];
  const allMarkets = Array.isArray(marketsRes)
    ? marketsRes
    : marketsRes?.data || [];

  const systemIds = new Set<string>(DEFAULT_SYSTEM_ACCOUNT_IDS);
  for (const m of allMarkets) {
    if (Array.isArray(m.roles?.market_makers)) {
      for (const mm of m.roles.market_makers) {
        if (typeof mm === "string") systemIds.add(mm.toLowerCase());
      }
    }
    if (typeof m.roles?.designated_liquidator_account_id === "string") {
      systemIds.add(m.roles.designated_liquidator_account_id.toLowerCase());
    }
  }

  // Filter to active organic user accounts, prioritizing highest activity if network has >260 active accounts
  let candidateAccounts = allAccounts.filter((a) => {
    if (!a?.id || systemIds.has(String(a.id).toLowerCase())) return false;
    const eq = parseFloat(a.equity || "0") || 0;
    const rPnl = parseFloat(a.realised_pnl || "0") || 0;
    const uPnl = parseFloat(a.unrealised_pnl || "0") || 0;
    return eq > 0 || rPnl !== 0 || uPnl !== 0;
  });

  if (candidateAccounts.length > 260) {
    candidateAccounts = candidateAccounts
      .sort((a, b) => {
        const scoreA =
          Math.abs(parseFloat(a.realised_pnl || "0") || 0) * 5 +
          Math.abs(parseFloat(a.unrealised_pnl || "0") || 0) * 3 +
          (parseFloat(a.equity || "0") || 0);
        const scoreB =
          Math.abs(parseFloat(b.realised_pnl || "0") || 0) * 5 +
          Math.abs(parseFloat(b.unrealised_pnl || "0") || 0) * 3 +
          (parseFloat(b.equity || "0") || 0);
        return scoreB - scoreA;
      })
      .slice(0, 260);
  }

  type RawLeaderboardEntry = Omit<
    TraderVolumeEntry,
    "rank" | "volumeSharePct" | "percentile"
  > & {
    needsFullPositionScan: boolean;
    uniqueDays: Set<string>;
  };

  const rawEntries: RawLeaderboardEntry[] = [];

  // Pass 1: Fetch latest 1,000 fills per active account in concurrent batches of 60
  const batchSize = 60;
  for (let i = 0; i < candidateAccounts.length; i += batchSize) {
    const batch = candidateAccounts.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (acc) => {
        const fillsRes = await fetchJson<{
          data?: any[];
          pagination?: { next_cursor?: string | null };
        }>(`${baseUrl}/accounts/${encodeURIComponent(acc.id)}/fills?p[s]=1000`);
        const fills = Array.isArray(fillsRes)
          ? fillsRes
          : fillsRes?.data || [];
        const hasMoreFills = Boolean(
          fillsRes?.pagination?.next_cursor || fills.length >= 1000
        );

        let totalVolume = 0;
        let makerVolume = 0;
        let takerVolume = 0;
        let totalFees = 0;
        const uniqueDays = new Set<string>();

        for (const f of fills) {
          const filledVal = parseFloat(f.filled_value || "0");
          const price = parseFloat(f.price || "0");
          const qty = parseFloat(f.volume || f.quantity || f.size || "0");
          const vol =
            !isNaN(filledVal) && filledVal > 0 ? filledVal : price * qty;
          const fee = Math.abs(
            parseFloat(f.realised_pnl_attribution?.trade_fee || "0") || 0
          );
          const isMaker =
            typeof f.is_taker === "boolean"
              ? !f.is_taker
              : f.order_type === "Limit";

          if (vol > 0) {
            totalVolume += vol;
            if (isMaker) makerVolume += vol;
            else takerVolume += vol;
          }
          totalFees += fee;

          if (f.created_at_ms) {
            const d = new Date(Number(f.created_at_ms));
            if (!isNaN(d.getTime())) {
              uniqueDays.add(d.toISOString().slice(0, 10));
            }
          }
        }

        const equity = parseFloat(acc.equity || "0") || 0;
        const realisedPnl = parseFloat(acc.realised_pnl || "0") || 0;
        const unrealisedPnl = parseFloat(acc.unrealised_pnl || "0") || 0;

        return {
          accountId: acc.id,
          address: acc.address || "",
          totalVolume,
          makerVolume,
          takerVolume,
          makerRatio: totalVolume > 0 ? (makerVolume / totalVolume) * 100 : 0,
          fillsCount: fills.length,
          totalFees,
          equity,
          realisedPnl,
          unrealisedPnl,
          totalPnl: realisedPnl + unrealisedPnl,
          activeDays: uniqueDays.size,
          needsFullPositionScan: hasMoreFills,
          uniqueDays,
        };
      })
    );

    for (const item of batchResults) {
      if (item.totalVolume > 0 || item.equity > 0) {
        rawEntries.push(item);
      }
    }
  }

  // Pass 2: For accounts that hit the 1,000-fill page cap, compute full-history volume from positions/historic + live
  const cappedEntries = rawEntries.filter((e) => e.needsFullPositionScan);
  const posBatchSize = 24;
  for (let i = 0; i < cappedEntries.length; i += posBatchSize) {
    const batch = cappedEntries.slice(i, i + posBatchSize);
    await Promise.all(
      batch.map(async (entry) => {
        const posSummary = await fetchFullPositionTurnover(
          baseUrl,
          entry.accountId,
          6
        );
        if (posSummary.totalVolume > entry.totalVolume) {
          const ratio = entry.makerRatio / 100;
          entry.totalVolume = posSummary.totalVolume;
          entry.makerVolume = posSummary.totalVolume * ratio;
          entry.takerVolume = posSummary.totalVolume * (1 - ratio);
        }
        if (posSummary.totalFees > entry.totalFees) {
          entry.totalFees = posSummary.totalFees;
        }
        for (const day of posSummary.activeDays) {
          entry.uniqueDays.add(day);
        }
        entry.activeDays = entry.uniqueDays.size;
      })
    );
  }

  rawEntries.sort((a, b) => b.totalVolume - a.totalVolume);

  const totalExchangeUserVolume = rawEntries.reduce(
    (sum, e) => sum + e.totalVolume,
    0
  );
  const totalTraders = rawEntries.length;

  const entries: TraderVolumeEntry[] = rawEntries.map((e, idx) => {
    const rank = idx + 1;
    const volumeSharePct =
      totalExchangeUserVolume > 0
        ? (e.totalVolume / totalExchangeUserVolume) * 100
        : 0;
    const percentile =
      totalTraders > 0 ? (rank / totalTraders) * 100 : 100;

    return {
      accountId: e.accountId,
      address: e.address,
      totalVolume: e.totalVolume,
      makerVolume: e.makerVolume,
      takerVolume: e.takerVolume,
      makerRatio: e.makerRatio,
      fillsCount: e.fillsCount,
      totalFees: e.totalFees,
      equity: e.equity,
      realisedPnl: e.realisedPnl,
      unrealisedPnl: e.unrealisedPnl,
      totalPnl: e.totalPnl,
      activeDays: e.activeDays,
      rank,
      volumeSharePct,
      percentile,
    };
  });

  const data: VolumeLeaderboardData = {
    updatedAtMs: Date.now(),
    totalTraders,
    totalExchangeUserVolume,
    entries,
  };

  cachedByNetwork[network] = data;
  return data;
}

export async function getGlobalVolumeLeaderboard(
  network: RealNetwork = "mainnet"
): Promise<VolumeLeaderboardData> {
  const now = Date.now();
  const cached = cachedByNetwork[network];
  if (cached && now - cached.updatedAtMs < CACHE_TTL_MS) {
    return cached;
  }
  if (cached && !inflightByNetwork[network]) {
    inflightByNetwork[network] = buildVolumeLeaderboard(network).finally(() => {
      inflightByNetwork[network] = null;
    });
    return cached;
  }
  if (!inflightByNetwork[network]) {
    inflightByNetwork[network] = buildVolumeLeaderboard(network).finally(() => {
      inflightByNetwork[network] = null;
    });
  }
  return inflightByNetwork[network]!;
}
