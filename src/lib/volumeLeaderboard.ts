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

const CACHE_TTL_MS = 90_000;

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

  const rawEntries: Omit<
    TraderVolumeEntry,
    "rank" | "volumeSharePct" | "percentile"
  >[] = [];

  // Fetch fills for active accounts in concurrent batches of 35
  const batchSize = 35;
  for (let i = 0; i < candidateAccounts.length; i += batchSize) {
    const batch = candidateAccounts.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (acc) => {
        const fillsRes = await fetchJson<{ data?: any[] }>(
          `${baseUrl}/accounts/${encodeURIComponent(acc.id)}/fills?p[s]=1000`
        );
        const fills = Array.isArray(fillsRes)
          ? fillsRes
          : fillsRes?.data || [];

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
        };
      })
    );

    for (const item of batchResults) {
      if (item.totalVolume > 0 || item.equity > 0) {
        rawEntries.push(item);
      }
    }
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
      ...e,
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
