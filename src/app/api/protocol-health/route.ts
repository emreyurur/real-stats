import { NextRequest, NextResponse } from "next/server";
import { RealNetwork, getNetworkConfig, parseNetwork } from "@/lib/network";

export interface ProtocolCooldownEntry {
  entrySeq: number;
  accountId: string;
  marketId: string;
  symbol: string;
  underlying: string;
  amount: number;
  drawnAtMs: number;
  expiresAtMs: number;
}

export interface MarketInsuranceRow {
  marketId: string;
  symbol: string;
  underlying: string;
  markPrice: number;
  openInterestValue: number;
  turnover24h: number;
  maxLeverage: number;
  marketMaxInsurance: number;
  marketInsuranceAvailable: number;
  marketCooldownTotal: number;
  marketCooldownCount: number;
  effectiveInsuranceAvailable: number;
  coveragePctOfOi: number;
}

export interface ContractUpgradeEntry {
  packageName: string;
  packageId: string;
  originalId: string;
  packageVersion: number;
  checkpointId: number;
  isLatest: boolean;
  isUpgrade: boolean;
}

export interface ProtocolHealthResponse {
  network: RealNetwork;
  updatedAtMs: number;
  health: {
    sequencerBlockHeight: number;
    sequencerBlockTimeMs: number;
    sequencerReceivedAtMs: number;
    sequencerLagMs: number;
    sequencerAgeMs: number;
    dexCheckpointId: number;
    dexCheckpointTimeMs: number;
    dexReceivedAtMs: number;
    dexLagMs: number;
    dexAgeMs: number;
    softwareVersion: string;
    revisionHash: string;
    heartbeatIntervalSecs: number;
    systemTimeMs: number;
    isHealthy: boolean;
  };
  exchange: {
    effectivePlatformMode: string;
    dexPlatformMode: string;
    sequencerPlatformMode: string;
    allowDeposits: boolean;
    allowWithdrawals: boolean;
    allowlistEnabled: boolean;
    effectiveTradingMode: string;
    baselineTradingMode: string;
    accountSoftRateLimit: number;
    accountHardRateLimit: number;
    globalHardRateLimit: number;
    protections: {
      maxSettlementBacklogAgeMs: number;
      maxSettlementEventLagMs: number;
      backlogRecoveryFraction: number;
      backlogRecoveryDurationMs: number;
      eventLagRecoveryFraction: number;
      eventLagRecoveryDurationMs: number;
    };
    updatedAtMs: number;
  };
  vaultSafeguards: {
    symbol: string;
    vaultId: string;
    currentTvl: number;
    maxTvl: number;
    tvlUtilizationPct: number;
    maxAccountBalance: number;
    minDepositAmount: number;
    minWithdrawalAmount: number;
    vaultCumulativeWithdrawalLimit: number;
    vaultCumulativeWithdrawalWindowMs: number;
    accountCumulativeWithdrawalLimit: number;
    vaultWithdrawalCountLimit: number;
    vaultWithdrawalCountWindowMs: number;
    cooldownWithdrawalTotal: number;
    cooldownWithdrawalCount: number;
    vaultWithdrawalCountDelayActive: boolean;
    vaultCumulativeWithdrawalDelayActive: boolean;
  };
  insurance: {
    sourceId: string;
    sourceAccountId: string;
    sourceAccountSharePct: number;
    cooldownPeriodMs: number;
    validationBufferPct: number;
    underlyingVaultEquityUsd: number;
    underlyingVaultBalanceUsd: number;
    underlyingVaultRealisedPnl: number;
    liquidatorAccountId: string;
    liquidatorAddress: string;
    liquidatorEquityUsd: number;
    liquidatorRealisedPnl: number;
    liquidatorUnrealisedPnl: number;
    liquidatorPositionNotional: number;
    dailyMaxCapUsd: number;
    dailyAvailableCapUsd: number;
    dailyDrawnUsd: number;
    dailyCooldownCount: number;
    capUtilizationPct: number;
    totalProtectionCapitalUsd: number;
    totalOpenInterestUsd: number;
    totalProtectionOiCoveragePct: number;
    dailyCapOiCoveragePct: number;
    perMarketCapUsd: number;
    cooldownEntries: ProtocolCooldownEntry[];
    marketInsurance: MarketInsuranceRow[];
  };
  contracts: {
    chainId: string;
    genesisDate: string;
    genesisCheckpoint: number;
    deployerAddress: string;
    rpcNetwork: string;
    totalPackages: number;
    upgradedPackagesCount: number;
    totalVersionsPublished: number;
    upgrades: ContractUpgradeEntry[];
  };
}

const CACHE_TTL_MS = 20_000;
const cacheByNetwork = new Map<
  RealNetwork,
  { data: ProtocolHealthResponse; timestamp: number }
>();

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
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

function resolveEffectiveTradingMode(
  gtm: any,
  nowMs: number
): { effective: string; baseline: string } {
  const baseline = String(gtm?.baseline_trading_mode || "Unknown");
  const periods = Array.isArray(gtm?.future_trading_periods)
    ? [...gtm.future_trading_periods].sort(
        (a, b) => toNum(a.period_start_at_ms) - toNum(b.period_start_at_ms)
      )
    : [];

  let effective = baseline;
  for (const p of periods) {
    if (toNum(p.period_start_at_ms) <= nowMs && p.trading_mode) {
      effective = String(p.trading_mode);
    }
  }
  return { effective, baseline };
}

function humanizePackageName(raw: string): string {
  return raw
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function GET(req: NextRequest) {
  const network = parseNetwork(req.nextUrl.searchParams.get("net"));
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  const cached = cacheByNetwork.get(network);
  if (!forceRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(cached.data, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=20, stale-while-revalidate=40",
      },
    });
  }

  try {
    const netCfg = getNetworkConfig(network);
    const apiBase = netCfg.apiBase;
    const origin = apiBase.replace(/\/api\/v1\/?$/, "");

    // Phase 1: Core telemetry & protocol metadata in parallel
    const [
      healthRes,
      exchangeRes,
      insuranceSourcesRes,
      assetsRes,
      marketsRes,
      tickersRes,
      contractsLatestRes,
      packageHistoryRes,
    ] = await Promise.all([
      fetchJsonSafe(`${origin}/health`),
      fetchJsonSafe(`${apiBase}/exchange`),
      fetchJsonSafe(`${apiBase}/insurance-sources`),
      fetchJsonSafe(`${apiBase}/assets`),
      fetchJsonSafe(`${apiBase}/markets?p[s]=100`),
      fetchJsonSafe(`${apiBase}/markets/tickers?p[s]=100`),
      fetchJsonSafe(`${apiBase}/contracts/latest`),
      fetchJsonSafe(`${apiBase}/contracts/package-history`),
    ]);

    const healthRaw = healthRes?.data || {};
    const exchangeRaw = exchangeRes?.data || {};
    const insuranceSources = Array.isArray(insuranceSourcesRes?.data)
      ? insuranceSourcesRes.data
      : [];
    const primaryInsurance = insuranceSources[0] || {};
    const assetsList = Array.isArray(assetsRes?.data) ? assetsRes.data : [];
    const primaryAsset = assetsList[0] || {};
    const marketsList = Array.isArray(marketsRes?.data) ? marketsRes.data : [];
    const tickersList = Array.isArray(tickersRes?.data) ? tickersRes.data : [];
    const contractsLatest = contractsLatestRes?.data || {};
    const packageHistoryRaw = Array.isArray(packageHistoryRes?.data)
      ? packageHistoryRes.data
      : [];

    const sourceId = String(primaryInsurance.id || "");
    const sourceAccountId = String(primaryInsurance.insurance_source_account_id || "");

    // Extract designated backstop liquidator from markets roles
    const liquidatorAccountId = String(
      marketsList.find((m: any) => m?.roles?.designated_liquidator_account_id)?.roles
        ?.designated_liquidator_account_id || ""
    );

    // Phase 2: Underlying accounts, cooldown entries, and per-market insurance caps
    const [
      sourceAccountRes,
      liquidatorAccountRes,
      cooldownRes,
      perMarketInsuranceArr,
    ] = await Promise.all([
      sourceAccountId
        ? fetchJsonSafe(`${apiBase}/accounts/${sourceAccountId}`)
        : Promise.resolve(null),
      liquidatorAccountId
        ? fetchJsonSafe(`${apiBase}/accounts/${liquidatorAccountId}`)
        : Promise.resolve(null),
      sourceId
        ? fetchJsonSafe(`${apiBase}/insurance-sources/${sourceId}/cooldown`)
        : Promise.resolve(null),
      Promise.all(
        marketsList.map((m: any) =>
          fetchJsonSafe(`${apiBase}/markets/${m.id}/insurance`, 8000).then((r) => ({
            marketId: String(m.id),
            data: r?.data || null,
          }))
        )
      ),
    ]);

    const sourceAccount = sourceAccountRes?.data || {};
    const liquidatorAccount = liquidatorAccountRes?.data || {};
    const cooldownRaw = Array.isArray(cooldownRes?.data) ? cooldownRes.data : [];

    // Health metrics
    const systemTimeMs = toNum(healthRaw.system_time_ms, Date.now());
    const seqBlock = healthRaw?.sequencer?.last_completed_block || {};
    const dexCp = healthRaw?.dex?.checkpoints || {};
    const seqTimeMs = toNum(seqBlock.time_ms);
    const seqRecvMs = toNum(seqBlock.received_at_ms);
    const dexTimeMs = toNum(dexCp.last_checkpoint_time_ms);
    const dexRecvMs = toNum(dexCp.last_received_at_ms);

    const sequencerLagMs = Math.max(0, seqRecvMs - seqTimeMs);
    const dexLagMs = Math.max(0, dexRecvMs - dexTimeMs);
    const sequencerAgeMs = seqTimeMs > 0 ? Math.max(0, systemTimeMs - seqTimeMs) : 0;
    const dexAgeMs = dexTimeMs > 0 ? Math.max(0, systemTimeMs - dexTimeMs) : 0;

    // Exchange config & trading mode
    const platformStatus = exchangeRaw.platform_status || {};
    const effectivePlatformMode = String(
      platformStatus.effective_platform_mode || "Unknown"
    );
    const tradingModeInfo = resolveEffectiveTradingMode(
      exchangeRaw.global_trading_mode,
      systemTimeMs
    );

    const protectionsRaw = exchangeRaw.platform_protections || {};

    // Vault safeguards (USDT0 / STABLE)
    const currentTvl = toNum(primaryAsset.current_tvl);
    const maxTvl = toNum(primaryAsset.max_tvl);
    const tvlUtilizationPct = maxTvl > 0 ? Math.min(100, (currentTvl / maxTvl) * 100) : 0;

    // Market ticker & per-market insurance join
    const tickerByMarketId = new Map<string, any>();
    for (const t of tickersList) {
      if (t?.market_id) tickerByMarketId.set(String(t.market_id), t);
    }

    const insuranceByMarketId = new Map<string, any>();
    for (const row of perMarketInsuranceArr) {
      if (row?.data) insuranceByMarketId.set(row.marketId, row.data);
    }

    const marketMetaById = new Map<
      string,
      { symbol: string; underlying: string; maxLeverage: number }
    >();

    let totalOpenInterestUsd = 0;
    const marketInsurance: MarketInsuranceRow[] = marketsList
      .map((m: any) => {
        const id = String(m.id || "");
        const symbol = String(m.symbol || m.name || id.slice(0, 8));
        const underlying = String(
          m.underlying_asset || symbol.split("-")[0] || "UNKNOWN"
        ).toUpperCase();
        const ticker = tickerByMarketId.get(id) || {};
        const ins = insuranceByMarketId.get(id) || {};
        const oi = toNum(ticker.open_interest_value);
        const turnover24h = toNum(ticker.turnover_24h);
        const markPrice = toNum(ticker.mark_price || ticker.last_traded_price);
        const initialMarginFrac = toNum(
          m?.risk_params?.initial_margin_fraction || m?.initial_margin_fraction
        );
        const maxLeverage =
          initialMarginFrac > 0 ? Math.round(1 / initialMarginFrac) : 20;

        marketMetaById.set(id, { symbol, underlying, maxLeverage });
        totalOpenInterestUsd += oi;

        const marketMaxInsurance = toNum(ins.market_max_insurance);
        const marketInsuranceAvailable = toNum(ins.market_insurance_available);
        const marketCooldownTotal = toNum(ins.market_cooldown_total);
        const marketCooldownCount = toNum(ins.market_cooldown_count);
        const effectiveInsuranceAvailable = toNum(
          ins.insurance_available,
          marketInsuranceAvailable
        );

        return {
          marketId: id,
          symbol,
          underlying,
          markPrice,
          openInterestValue: oi,
          turnover24h,
          maxLeverage,
          marketMaxInsurance,
          marketInsuranceAvailable,
          marketCooldownTotal,
          marketCooldownCount,
          effectiveInsuranceAvailable,
          coveragePctOfOi: oi > 0 ? (effectiveInsuranceAvailable / oi) * 100 : 100,
        };
      })
      .sort(
        (a: MarketInsuranceRow, b: MarketInsuranceRow) =>
          b.openInterestValue - a.openInterestValue
      );

    // 3-Layer Insurance Stack math
    const underlyingVaultEquityUsd = toNum(sourceAccount.equity);
    const underlyingVaultBalanceUsd = toNum(
      sourceAccount?.settled_balances?.[0]?.balance,
      underlyingVaultEquityUsd
    );
    const underlyingVaultRealisedPnl = toNum(sourceAccount.realised_pnl);

    const liquidatorEquityUsd = toNum(liquidatorAccount.equity);
    const liquidatorRealisedPnl = toNum(liquidatorAccount.realised_pnl);
    const liquidatorUnrealisedPnl = toNum(liquidatorAccount.unrealised_pnl);
    const liquidatorPositionNotional = toNum(liquidatorAccount.position_mark_notional);

    const dailyMaxCapUsd = toNum(primaryInsurance.max_balance);
    const dailyAvailableCapUsd = toNum(primaryInsurance.available_balance);
    const dailyDrawnUsd = toNum(primaryInsurance.cooldown_total);
    const dailyCooldownCount = toNum(primaryInsurance.cooldown_count);
    const cooldownPeriodMs = toNum(primaryInsurance.cooldown_period_ms, 86_400_000);
    const capUtilizationPct =
      dailyMaxCapUsd > 0 ? Math.min(100, (dailyDrawnUsd / dailyMaxCapUsd) * 100) : 0;

    const totalProtectionCapitalUsd = underlyingVaultEquityUsd + liquidatorEquityUsd;
    const totalProtectionOiCoveragePct =
      totalOpenInterestUsd > 0
        ? (totalProtectionCapitalUsd / totalOpenInterestUsd) * 100
        : 100;
    const dailyCapOiCoveragePct =
      totalOpenInterestUsd > 0
        ? (dailyAvailableCapUsd / totalOpenInterestUsd) * 100
        : 100;

    const perMarketCapUsd =
      marketInsurance.length > 0
        ? marketInsurance[0].marketInsuranceAvailable +
          marketInsurance[0].marketCooldownTotal
        : 0;

    const cooldownEntries: ProtocolCooldownEntry[] = cooldownRaw
      .filter((c: any) => toNum(c.amount) > 0)
      .map((c: any) => {
        const mId = String(c.market_id || "");
        const meta = marketMetaById.get(mId);
        const drawnAtMs = toNum(c.drawn_at_ms);
        return {
          entrySeq: toNum(c.entry_seq),
          accountId: String(c.account_id || ""),
          marketId: mId,
          symbol: meta?.symbol || `${mId.slice(0, 6)}...`,
          underlying: meta?.underlying || "PERP",
          amount: toNum(c.amount),
          drawnAtMs,
          expiresAtMs: drawnAtMs + cooldownPeriodMs,
        };
      })
      .sort((a: ProtocolCooldownEntry, b: ProtocolCooldownEntry) => b.drawnAtMs - a.drawnAtMs)
      .slice(0, 40);

    // Smart contract package name join & upgrade history
    const nameById = new Map<string, string>();
    const latestPackageIds = new Set<string>();
    const latestMap = contractsLatest?.latest_packages || {};
    const origMap = contractsLatest?.packages || {};

    for (const [k, v] of Object.entries(origMap)) {
      if (typeof v === "string") nameById.set(v.toLowerCase(), k);
    }
    for (const [k, v] of Object.entries(latestMap)) {
      if (typeof v === "string") {
        nameById.set(v.toLowerCase(), k);
        latestPackageIds.add(v.toLowerCase());
      }
    }

    // Track max version per original_id to detect latest & upgraded packages
    const maxVersionByOrig = new Map<string, number>();
    for (const item of packageHistoryRaw) {
      const orig = String(item?.original_id || "").toLowerCase();
      const ver = toNum(item?.package_version, 1);
      if (orig) {
        maxVersionByOrig.set(orig, Math.max(maxVersionByOrig.get(orig) || 0, ver));
      }
    }

    const upgrades: ContractUpgradeEntry[] = packageHistoryRaw
      .filter((item: any) => item && (item.package_id || item.original_id))
      .map((item: any) => {
        const pkgId = String(item.package_id || item.original_id || "");
        const origId = String(item.original_id || pkgId);
        const rawName =
          nameById.get(pkgId.toLowerCase()) ||
          nameById.get(origId.toLowerCase()) ||
          `module_${origId.slice(2, 8)}`;
        const version = toNum(item.package_version, 1);
        const maxVer = maxVersionByOrig.get(origId.toLowerCase()) || version;
        const isLatest =
          latestPackageIds.has(pkgId.toLowerCase()) || version === maxVer;
        return {
          packageName: humanizePackageName(rawName),
          packageId: pkgId,
          originalId: origId,
          packageVersion: version,
          checkpointId: toNum(item.checkpoint_id),
          isLatest,
          isUpgrade: version > 1,
        };
      })
      .sort((a: ContractUpgradeEntry, b: ContractUpgradeEntry) => {
        if (b.checkpointId !== a.checkpointId) return b.checkpointId - a.checkpointId;
        return b.packageVersion - a.packageVersion;
      });

    const upgradedPackagesCount = Array.from(maxVersionByOrig.values()).filter(
      (v) => v > 1
    ).length;

    const response: ProtocolHealthResponse = {
      network,
      updatedAtMs: Date.now(),
      health: {
        sequencerBlockHeight: toNum(seqBlock.height),
        sequencerBlockTimeMs: seqTimeMs,
        sequencerReceivedAtMs: seqRecvMs,
        sequencerLagMs,
        sequencerAgeMs,
        dexCheckpointId: toNum(dexCp.last_checkpoint_id),
        dexCheckpointTimeMs: dexTimeMs,
        dexReceivedAtMs: dexRecvMs,
        dexLagMs,
        dexAgeMs,
        softwareVersion: String(healthRaw?.software?.version || "Unknown"),
        revisionHash: String(healthRaw?.software?.revision_hash || ""),
        heartbeatIntervalSecs: toNum(healthRaw?.stream?.heartbeat_interval_secs, 1),
        systemTimeMs,
        isHealthy:
          effectivePlatformMode === "Online" &&
          sequencerAgeMs < 30_000 &&
          dexAgeMs < 30_000,
      },
      exchange: {
        effectivePlatformMode,
        dexPlatformMode: String(platformStatus.dex_platform_mode || "Unknown"),
        sequencerPlatformMode: String(
          platformStatus.sequencer_platform_mode || "Unknown"
        ),
        allowDeposits: Boolean(platformStatus.allow_deposits),
        allowWithdrawals: Boolean(platformStatus.allow_withdrawals),
        allowlistEnabled: Boolean(exchangeRaw.allowlist_enabled),
        effectiveTradingMode: tradingModeInfo.effective,
        baselineTradingMode: tradingModeInfo.baseline,
        accountSoftRateLimit: toNum(exchangeRaw.account_soft_rate_limit),
        accountHardRateLimit: toNum(exchangeRaw.account_hard_rate_limit),
        globalHardRateLimit: toNum(exchangeRaw.global_hard_rate_limit),
        protections: {
          maxSettlementBacklogAgeMs: toNum(protectionsRaw.max_settlement_backlog_age_ms),
          maxSettlementEventLagMs: toNum(protectionsRaw.max_settlement_event_lag_ms),
          backlogRecoveryFraction: toNum(
            protectionsRaw.settlement_backlog_recovery_fraction
          ),
          backlogRecoveryDurationMs: toNum(
            protectionsRaw.settlement_backlog_recovery_duration_ms
          ),
          eventLagRecoveryFraction: toNum(
            protectionsRaw.settlement_event_lag_recovery_fraction
          ),
          eventLagRecoveryDurationMs: toNum(
            protectionsRaw.settlement_event_lag_recovery_duration_ms
          ),
        },
        updatedAtMs: toNum(exchangeRaw.updated_at_ms),
      },
      vaultSafeguards: {
        symbol: String(primaryAsset.symbol || "USDT0"),
        vaultId: String(primaryAsset.vault_id || ""),
        currentTvl,
        maxTvl,
        tvlUtilizationPct,
        maxAccountBalance: toNum(primaryAsset.max_account_balance),
        minDepositAmount: toNum(primaryAsset.min_deposit_amount),
        minWithdrawalAmount: toNum(primaryAsset.min_withdrawal_amount),
        vaultCumulativeWithdrawalLimit: toNum(
          primaryAsset.vault_cumulative_withdrawal_limit
        ),
        vaultCumulativeWithdrawalWindowMs: toNum(
          primaryAsset.vault_cumulative_withdrawal_limit_window_ms
        ),
        accountCumulativeWithdrawalLimit: toNum(
          primaryAsset.account_cumulative_withdrawal_limit
        ),
        vaultWithdrawalCountLimit: toNum(primaryAsset.vault_withdrawal_count_limit),
        vaultWithdrawalCountWindowMs: toNum(
          primaryAsset.vault_withdrawal_count_window_ms
        ),
        cooldownWithdrawalTotal: toNum(primaryAsset.cooldown_withdrawal_total),
        cooldownWithdrawalCount: toNum(primaryAsset.cooldown_withdrawal_count),
        vaultWithdrawalCountDelayActive: Boolean(
          primaryAsset.vault_withdrawal_count_delay_active
        ),
        vaultCumulativeWithdrawalDelayActive: Boolean(
          primaryAsset.vault_cumulative_withdrawal_delay_active
        ),
      },
      insurance: {
        sourceId,
        sourceAccountId,
        sourceAccountSharePct: toNum(primaryInsurance.insurance_source_account_share) * 100,
        cooldownPeriodMs,
        validationBufferPct: toNum(primaryInsurance.validation_buffer) * 100,
        underlyingVaultEquityUsd,
        underlyingVaultBalanceUsd,
        underlyingVaultRealisedPnl,
        liquidatorAccountId,
        liquidatorAddress: String(liquidatorAccount.address || ""),
        liquidatorEquityUsd,
        liquidatorRealisedPnl,
        liquidatorUnrealisedPnl,
        liquidatorPositionNotional,
        dailyMaxCapUsd,
        dailyAvailableCapUsd,
        dailyDrawnUsd,
        dailyCooldownCount,
        capUtilizationPct,
        totalProtectionCapitalUsd,
        totalOpenInterestUsd,
        totalProtectionOiCoveragePct,
        dailyCapOiCoveragePct,
        perMarketCapUsd,
        cooldownEntries,
        marketInsurance,
      },
      contracts: {
        chainId: String(contractsLatest?.metadata?.chain_id || ""),
        genesisDate: String(contractsLatest?.metadata?.date || ""),
        genesisCheckpoint: toNum(contractsLatest?.metadata?.checkpoint_sequence),
        deployerAddress: String(contractsLatest?.deployer?.address || ""),
        rpcNetwork: String(contractsLatest?.metadata?.rpc_network || ""),
        totalPackages: Object.keys(latestMap).length || maxVersionByOrig.size,
        upgradedPackagesCount,
        totalVersionsPublished: upgrades.length,
        upgrades,
      },
    };

    cacheByNetwork.set(network, { data: response, timestamp: Date.now() });

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": forceRefresh
          ? "no-store"
          : "public, max-age=0, s-maxage=20, stale-while-revalidate=40",
      },
    });
  } catch (err: any) {
    console.error("Protocol health API error:", err);
    return NextResponse.json(
      { error: "Failed to load protocol health telemetry" },
      { status: 500 }
    );
  }
}
