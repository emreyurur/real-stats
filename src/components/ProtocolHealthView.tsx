"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import { getTokenMeta } from "@/lib/tokens";
import { SmartMoneySkeleton } from "@/components/NetworkSkeletons";
import type { ProtocolHealthResponse } from "@/app/api/protocol-health/route";

function formatUSD(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return "$0.00";
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000_000) return `$${(val / 1_000_000_000_000).toFixed(2)}T`;
  if (abs >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatSignedUSD(val: number, decimals = 2): string {
  const eps = 0.5 / Math.pow(10, decimals);
  if (Math.abs(val) < eps) return `$${(0).toFixed(decimals)}`;
  const str = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${val > 0 ? "+" : "-"}$${str}`;
}

function formatPrice(val: number): string {
  if (!val || !Number.isFinite(val)) return "$0";
  if (val >= 1000) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (val >= 1) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 3 })}`;
  return `$${val.toFixed(5)}`;
}

function formatDurationMs(ms: number): string {
  if (!ms || ms <= 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(secs < 10 ? 1 : 0)}s`;
  const mins = secs / 60;
  if (mins < 60) return `${Math.round(mins)}m`;
  const hrs = mins / 60;
  if (hrs < 48) return `${hrs.toFixed(hrs % 1 === 0 ? 0 : 1)}h`;
  return `${(hrs / 24).toFixed(1)}d`;
}

function shortAddr(addr: string, start = 6, end = 4): string {
  if (!addr) return "N/A";
  if (addr.length <= start + end + 3) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

function timeAgo(ms: number): string {
  if (!ms) return "N/A";
  const diff = Math.max(0, Date.now() - ms);
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function timeRemaining(expiresAtMs: number): string {
  const diff = expiresAtMs - Date.now();
  if (diff <= 0) return "Releasing";
  const mins = Math.floor(diff / 60_000);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs > 0) return `${hrs}h ${remMins}m left`;
  return `${remMins}m left`;
}

function lagBadgeTone(ms: number): string {
  if (ms <= 1200) return "text-[#25E58D] bg-[#25E58D]/10 border-[#25E58D]/25";
  if (ms <= 3500) return "text-[#FFD268] bg-[#F6B51E]/10 border-[#F6B51E]/25";
  return "text-[#FF5B79] bg-[#FF2B54]/10 border-[#FF2B54]/25";
}

function TokenIcon({ symbol, size = 18 }: { symbol: string; size?: number }) {
  const meta = getTokenMeta(symbol);
  return (
    <img
      src={meta.logo}
      alt={meta.symbol}
      width={size}
      height={size}
      className="rounded-full shrink-0 object-cover bg-[#131522] ring-1 ring-white/10"
      style={{ width: size, height: size }}
    />
  );
}

export default function ProtocolHealthView({
  network = "mainnet",
  onSelectWallet,
}: {
  network?: RealNetwork;
  onSelectWallet?: (wallet: string) => void;
}) {
  const netCfg = getNetworkConfig(network);
  const [data, setData] = useState<ProtocolHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contractFilter, setContractFilter] = useState<"upgrades" | "all">("upgrades");

  const loadData = useCallback(
    async (force = false) => {
      try {
        if (force) setRefreshing(true);
        else setLoading((prev) => prev || !data);
        setError(null);
        const res = await fetch(
          `/api/protocol-health?net=${network}${force ? "&refresh=1" : ""}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: ProtocolHealthResponse = await res.json();
        setData(json);
      } catch (err: any) {
        setError(err?.message || "Failed to load protocol health data");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [network]
  );

  useEffect(() => {
    setData(null);
    setLoading(true);
    loadData(false);

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadData(false);
    }, 25_000);

    const onVisible = () => {
      if (!document.hidden) loadData(false);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadData]);

  const filteredContracts = useMemo(() => {
    if (!data?.contracts?.upgrades) return [];
    if (contractFilter === "upgrades") {
      const onlyUpgrades = data.contracts.upgrades.filter((u) => u.isUpgrade);
      return onlyUpgrades.length > 0 ? onlyUpgrades : data.contracts.upgrades.slice(0, 15);
    }
    return data.contracts.upgrades;
  }, [data, contractFilter]);

  if (loading && !data) {
    return <SmartMoneySkeleton />;
  }

  if (error && !data) {
    return (
      <div className="bg-[#0C0D16] border border-[#FF2B54]/30 rounded-xl p-6 text-center space-y-3">
        <div className="text-sm font-semibold text-[#FF5B79]">
          Failed to load Protocol Health telemetry
        </div>
        <p className="text-xs text-[#8B8D9C]">{error}</p>
        <button
          type="button"
          onClick={() => loadData(true)}
          className="px-4 py-2 rounded-lg bg-[#191C2B] hover:bg-[#23273D] border border-[#2C314A] text-xs font-semibold text-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { health, exchange, vaultSafeguards, insurance, contracts } = data;
  const explorerObj = (id: string) => `${netCfg.explorerUrl}/object/${id}`;
  const isOnline = exchange.effectivePlatformMode === "Online";
  const isContinuous = exchange.effectiveTradingMode === "ContinuousTrading";
  const safeguardsClear =
    !vaultSafeguards.vaultWithdrawalCountDelayActive &&
    !vaultSafeguards.vaultCumulativeWithdrawalDelayActive;

  return (
    <div className="space-y-5">
      {/* Top Status & Telemetry Header */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[#F4F4F7] tracking-tight">
                Protocol Health, Sequencer &amp; 3-Layer Insurance
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  isOnline
                    ? "bg-[#25E58D]/12 text-[#25E58D] border-[#25E58D]/30"
                    : "bg-[#FF2B54]/12 text-[#FF5B79] border-[#FF2B54]/30"
                }`}
              >
                {exchange.effectivePlatformMode}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  isContinuous
                    ? "bg-[#356BF8]/12 text-[#80A4FF] border-[#356BF8]/30"
                    : "bg-[#F6B51E]/12 text-[#FFD268] border-[#F6B51E]/30"
                }`}
              >
                {exchange.effectiveTradingMode}
              </span>
            </div>
            <p className="text-xs text-[#8B8D9C]">
              Live {netCfg.label} node telemetry, settlement latency, multi-layer bad-debt protection stack, vault safeguards and on-chain package upgrades.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="px-2.5 py-1.5 rounded-lg bg-[#10121E] border border-[#222638] text-[11px] mono text-[#DFE0E7] flex items-center gap-2">
              <span className="text-[#676A7C]">Node</span>
              <span className="font-bold text-white">v{health.softwareVersion}</span>
              {health.revisionHash && (
                <span className="text-[#6E7286] hidden sm:inline">
                  {health.revisionHash}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              title="Refresh protocol telemetry"
              aria-label="Refresh protocol telemetry"
              className="w-8 h-8 rounded-lg bg-[#141726] hover:bg-[#1E2236] border border-[#282D44] flex items-center justify-center text-[#DFE0E7] hover:text-white transition cursor-pointer disabled:opacity-50 shrink-0"
            >
              <svg
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <polyline points="21 3 21 9 15 9" />
              </svg>
            </button>
          </div>
        </div>
      </section>

      {/* 4 Top Infrastructure & Coverage KPIs */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* Sequencer Block Height */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              Sequencer Block
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold mono border ${lagBadgeTone(
                health.sequencerLagMs
              )}`}
            >
              {health.sequencerLagMs} ms lag
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#F4F4F7] mono tracking-tight">
            #{health.sequencerBlockHeight.toLocaleString("en-US")}
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#6E7286] mono">
            <span>Age: {formatDurationMs(health.sequencerAgeMs)}</span>
            <span>Heartbeat: {health.heartbeatIntervalSecs}s</span>
          </div>
        </div>

        {/* DEX Settlement Checkpoint */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              DEX Checkpoint
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold mono border ${lagBadgeTone(
                health.dexLagMs
              )}`}
            >
              {health.dexLagMs} ms lag
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#F4F4F7] mono tracking-tight">
            #{health.dexCheckpointId.toLocaleString("en-US")}
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#6E7286] mono">
            <span>Age: {formatDurationMs(health.dexAgeMs)}</span>
            <span>Chain: {contracts.chainId || "IOTA Move"}</span>
          </div>
        </div>

        {/* Total 3-Layer Protection Capital */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              Total Safety Reserve
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold mono bg-[#25E58D]/10 text-[#25E58D] border border-[#25E58D]/25">
              {insurance.totalProtectionOiCoveragePct.toFixed(2)}% of OI
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#25E58D] mono tracking-tight">
            {formatUSD(insurance.totalProtectionCapitalUsd)}
          </div>
          <div className="flex items-center justify-between text-[11px] text-[#6E7286] mono">
            <span>Vault: {formatUSD(insurance.underlyingVaultEquityUsd, 0)}</span>
            <span>Backstop: {formatUSD(insurance.liquidatorEquityUsd, 0)}</span>
          </div>
        </div>

        {/* Vault TVL & Safeguards */}
        <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8B8D9C]">
              {vaultSafeguards.symbol} Vault Cap
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border ${
                safeguardsClear
                  ? "bg-[#25E58D]/10 text-[#25E58D] border-[#25E58D]/25"
                  : "bg-[#F6B51E]/10 text-[#FFD268] border-[#F6B51E]/25"
              }`}
            >
              {safeguardsClear ? "Safeguards Clear" : "Delay Active"}
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-[#F4F4F7] mono tracking-tight">
            {formatUSD(vaultSafeguards.currentTvl)}
          </div>
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-full bg-[#181B2A] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#356BF8]"
                style={{
                  width: `${Math.max(2, Math.min(100, vaultSafeguards.tvlUtilizationPct))}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[10.5px] text-[#6E7286] mono">
              <span>Cap: {formatUSD(vaultSafeguards.maxTvl, 0)}</span>
              <span>{vaultSafeguards.tvlUtilizationPct.toFixed(1)}% full</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Layer Protection Stack */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1A1D2C] pb-3.5">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#F4F4F7]">
              3-Layer Bad-Debt &amp; Liquidation Protection Architecture
            </h3>
            <p className="text-xs text-[#8B8D9C] mt-0.5">
              How REAL absorbs insolvent liquidations before Auto-Deleveraging (ADL) is ever triggered.
            </p>
          </div>
          <div className="text-[11px] mono text-[#8B8D9C] shrink-0">
            Total Open Interest:{" "}
            <span className="text-white font-bold">
              {formatUSD(insurance.totalOpenInterestUsd)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {/* Layer 1: Backstop Liquidator */}
          <div className="bg-[#10121E] border border-[#22263A] rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-[#356BF8]/15 text-[#80A4FF] border border-[#356BF8]/30 text-[10px] font-bold uppercase tracking-wider">
                  Layer 1 · First Responder
                </span>
                <span className="text-[10.5px] mono text-[#6E7286]">
                  Active Margin Absorber
                </span>
              </div>
              <h4 className="text-sm font-bold text-white">
                Designated Backstop Liquidator
              </h4>
              <p className="text-[11.5px] text-[#8B8D9C] leading-relaxed">
                Dedicated on-chain liquidator account that takes over underwater positions when orderbook liquidity is thin.
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#1C2032]">
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] text-[#8B8D9C]">Liquidator Equity</span>
                <span className="text-lg font-bold text-[#F4F4F7] mono">
                  {formatUSD(insurance.liquidatorEquityUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">Realised PnL</span>
                <span
                  className={
                    insurance.liquidatorRealisedPnl >= 0
                      ? "text-[#25E58D] font-semibold"
                      : "text-[#FF5B79] font-semibold"
                  }
                >
                  {formatSignedUSD(insurance.liquidatorRealisedPnl)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">Active Inventory</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(insurance.liquidatorPositionNotional)}
                </span>
              </div>
              {insurance.liquidatorAccountId && (
                <div className="flex items-center justify-between text-[11px] mono pt-1">
                  <span className="text-[#6E7286]">Account ID</span>
                  {onSelectWallet ? (
                    <button
                      type="button"
                      onClick={() => onSelectWallet(insurance.liquidatorAccountId)}
                      className="text-[#80A4FF] hover:text-white underline decoration-[#356BF8]/50 cursor-pointer"
                    >
                      {shortAddr(insurance.liquidatorAccountId, 8, 6)}
                    </button>
                  ) : (
                    <span className="text-[#DFE0E7]">
                      {shortAddr(insurance.liquidatorAccountId, 8, 6)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Layer 2: Underlying Insurance Vault */}
          <div className="bg-[#10121E] border border-[#22263A] rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-[#25E58D]/12 text-[#25E58D] border border-[#25E58D]/30 text-[10px] font-bold uppercase tracking-wider">
                  Layer 2 · Core Reserve
                </span>
                <span className="text-[10.5px] mono text-[#6E7286]">
                  {insurance.sourceAccountSharePct.toFixed(0)}% Daily Share
                </span>
              </div>
              <h4 className="text-sm font-bold text-white">
                Underlying Insurance Vault
              </h4>
              <p className="text-[11.5px] text-[#8B8D9C] leading-relaxed">
                Full on-chain reserve backing the protocol insurance source. Only a controlled rolling share is exposed per 24h window.
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#1C2032]">
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] text-[#8B8D9C]">Vault Equity</span>
                <span className="text-lg font-bold text-[#25E58D] mono">
                  {formatUSD(insurance.underlyingVaultEquityUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">Settled Balance</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(insurance.underlyingVaultBalanceUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">Validation Buffer</span>
                <span className="text-[#DFE0E7]">
                  {insurance.validationBufferPct.toFixed(1)}%
                </span>
              </div>
              {insurance.sourceAccountId && (
                <div className="flex items-center justify-between text-[11px] mono pt-1">
                  <span className="text-[#6E7286]">Vault Account</span>
                  {onSelectWallet ? (
                    <button
                      type="button"
                      onClick={() => onSelectWallet(insurance.sourceAccountId)}
                      className="text-[#25E58D] hover:text-white underline decoration-[#25E58D]/40 cursor-pointer"
                    >
                      {shortAddr(insurance.sourceAccountId, 8, 6)}
                    </button>
                  ) : (
                    <span className="text-[#DFE0E7]">
                      {shortAddr(insurance.sourceAccountId, 8, 6)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Layer 3: 24h Circuit Breaker Cap */}
          <div className="bg-[#10121E] border border-[#22263A] rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-[#F6B51E]/12 text-[#FFD268] border border-[#F6B51E]/30 text-[10px] font-bold uppercase tracking-wider">
                  Layer 3 · Circuit Breaker
                </span>
                <span className="text-[10.5px] mono text-[#6E7286]">
                  {formatDurationMs(insurance.cooldownPeriodMs)} Window
                </span>
              </div>
              <h4 className="text-sm font-bold text-white">
                Rolling 24h Drawdown Cap
              </h4>
              <p className="text-[11.5px] text-[#8B8D9C] leading-relaxed">
                Caps maximum insurance payout per 24h globally and per single market to prevent one volatile pair from draining the vault.
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#1C2032]">
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] text-[#8B8D9C]">24h Available Cap</span>
                <span className="text-lg font-bold text-[#FFD268] mono">
                  {formatUSD(insurance.dailyAvailableCapUsd)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#1B1E2E] overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    insurance.capUtilizationPct > 70
                      ? "bg-[#FF5B79]"
                      : insurance.capUtilizationPct > 30
                      ? "bg-[#F6B51E]"
                      : "bg-[#25E58D]"
                  }`}
                  style={{
                    width: `${Math.max(
                      insurance.dailyDrawnUsd > 0 ? 4 : 0,
                      Math.min(100, insurance.capUtilizationPct)
                    )}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">
                  Max Global: {formatUSD(insurance.dailyMaxCapUsd)}
                </span>
                <span className="text-[#DFE0E7]">
                  Per Market: {formatUSD(insurance.perMarketCapUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] mono">
                <span className="text-[#6E7286]">24h Drawn / Cooldowns</span>
                <span
                  className={
                    insurance.dailyDrawnUsd > 0
                      ? "text-[#FFD268] font-semibold"
                      : "text-[#25E58D] font-semibold"
                  }
                >
                  {formatUSD(insurance.dailyDrawnUsd)} ({insurance.dailyCooldownCount})
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Active Cooldown Queue */}
        <div className="bg-[#090A12] border border-[#1B1E2E] rounded-xl p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#F4F4F7]">
                Active 24h Insurance Cooldown Queue
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141726] border border-[#23283F] text-[10px] mono text-[#8B8D9C]">
                {insurance.cooldownEntries.length} non-zero draws
              </span>
            </div>
            <span className="text-[11px] mono text-[#6E7286]">
              Drawn amount replenishes automatically after{" "}
              {formatDurationMs(insurance.cooldownPeriodMs)}
            </span>
          </div>

          {insurance.cooldownEntries.length === 0 ? (
            <div className="py-3 px-3 rounded-lg bg-[#0E101B] border border-[#1C2033] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#25E58D] font-semibold">
                100% Cap Available · Zero bad-debt insurance draws in the active 24h window.
              </span>
              <span className="text-[11px] mono text-[#6E7286]">
                Full {formatUSD(insurance.dailyAvailableCapUsd)} ready
              </span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1A1D2C] text-[10px] uppercase tracking-wider text-[#676A7C]">
                    <th className="py-2 pr-3 font-semibold">Seq</th>
                    <th className="py-2 pr-3 font-semibold">Market</th>
                    <th className="py-2 pr-3 font-semibold">Account</th>
                    <th className="py-2 pr-3 font-semibold text-right">Amount Drawn</th>
                    <th className="py-2 pr-3 font-semibold text-right">Drawn</th>
                    <th className="py-2 font-semibold text-right">Cooldown Release</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#141724] mono">
                  {insurance.cooldownEntries.slice(0, 10).map((entry) => (
                    <tr key={entry.entrySeq} className="hover:bg-[#111320]/60">
                      <td className="py-2 pr-3 text-[#6E7286]">#{entry.entrySeq}</td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-1.5 font-sans font-semibold text-[#F4F4F7]">
                          <TokenIcon symbol={entry.underlying} size={16} />
                          <span>{entry.symbol}</span>
                        </div>
                      </td>
                      <td className="py-2 pr-3">
                        {onSelectWallet ? (
                          <button
                            type="button"
                            onClick={() => onSelectWallet(entry.accountId)}
                            className="text-[#80A4FF] hover:text-white cursor-pointer"
                          >
                            {shortAddr(entry.accountId, 8, 5)}
                          </button>
                        ) : (
                          <span className="text-[#DFE0E7]">
                            {shortAddr(entry.accountId, 8, 5)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right text-[#FFD268] font-semibold">
                        {formatUSD(entry.amount)}
                      </td>
                      <td className="py-2 pr-3 text-right text-[#8B8D9C]">
                        {timeAgo(entry.drawnAtMs)}
                      </td>
                      <td className="py-2 text-right text-[#DFE0E7]">
                        {timeRemaining(entry.expiresAtMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Per-Market Insurance & Risk Matrix */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#1A1D2C] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#F4F4F7]">
              Per-Market Insurance Limits &amp; OI Risk Matrix
            </h3>
            <p className="text-[11.5px] text-[#8B8D9C] mt-0.5">
              Live per-market insurance cap, active cooldown usage and Open Interest across all {insurance.marketInsurance.length} {netCfg.shortLabel} perpetual markets.
            </p>
          </div>
          <span className="px-2 py-1 rounded-lg bg-[#121524] border border-[#22273D] text-[10.5px] mono text-[#8B8D9C]">
            Live from /markets/{"{id}"}/insurance
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1A1D2C] bg-[#090A12] text-[10px] uppercase tracking-wider text-[#676A7C]">
                <th className="py-2.5 pl-4 pr-3 font-semibold">Market</th>
                <th className="py-2.5 px-3 font-semibold text-right">Mark Price</th>
                <th className="py-2.5 px-3 font-semibold text-right">Open Interest</th>
                <th className="py-2.5 px-3 font-semibold text-right">24h Volume</th>
                <th className="py-2.5 px-3 font-semibold text-right">Max Lev</th>
                <th className="py-2.5 px-3 font-semibold text-right">Per-Market Cap</th>
                <th className="py-2.5 px-3 font-semibold text-right">24h Drawn</th>
                <th className="py-2.5 pl-3 pr-4 font-semibold text-right">Cap / OI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151826] mono">
              {insurance.marketInsurance.map((m) => (
                <tr key={m.marketId} className="hover:bg-[#111322]/70 transition">
                  <td className="py-2.5 pl-4 pr-3 font-sans">
                    <div className="flex items-center gap-2">
                      <TokenIcon symbol={m.underlying} size={20} />
                      <span className="font-bold text-[#F4F4F7]">{m.symbol}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#DFE0E7]">
                    {formatPrice(m.markPrice)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-white">
                    {formatUSD(m.openInterestValue)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#8B8D9C]">
                    {formatUSD(m.turnover24h)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span className="px-1.5 py-0.5 rounded bg-[#141726] border border-[#242940] text-[#DFE0E7] text-[10.5px]">
                      {m.maxLeverage}x
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-[#25E58D] font-semibold">
                    {formatUSD(m.effectiveInsuranceAvailable)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {m.marketCooldownTotal > 0 ? (
                      <span className="text-[#FFD268] font-semibold">
                        {formatUSD(m.marketCooldownTotal)} ({m.marketCooldownCount})
                      </span>
                    ) : (
                      <span className="text-[#565A6E]">$0.00</span>
                    )}
                  </td>
                  <td className="py-2.5 pl-3 pr-4 text-right text-[#8B8D9C]">
                    {m.openInterestValue > 0
                      ? `${m.coveragePctOfOi.toFixed(2)}%`
                      : "No OI"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Split: Platform Controls & Rate Limits (left) + Smart Contract Upgrades (right) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Platform Modes, Rate Limits & Vault Safeguards */}
        <div className="xl:col-span-5 space-y-4">
          {/* Platform Controls & Rate Limits */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#1A1D2C] pb-2.5">
              <h3 className="text-sm font-bold text-[#F4F4F7]">
                Platform Mode &amp; Rate Limits
              </h3>
              <span className="text-[10.5px] mono text-[#6E7286]">
                Updated {timeAgo(exchange.updatedAtMs)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="bg-[#10121E] border border-[#1E2234] rounded-lg p-2.5">
                <div className="text-[10px] uppercase text-[#6E7286]">DEX Engine</div>
                <div className="font-bold text-[#25E58D] mt-0.5 mono">
                  {exchange.dexPlatformMode}
                </div>
              </div>
              <div className="bg-[#10121E] border border-[#1E2234] rounded-lg p-2.5">
                <div className="text-[10px] uppercase text-[#6E7286]">Sequencer</div>
                <div className="font-bold text-[#25E58D] mt-0.5 mono">
                  {exchange.sequencerPlatformMode}
                </div>
              </div>
              <div className="bg-[#10121E] border border-[#1E2234] rounded-lg p-2.5">
                <div className="text-[10px] uppercase text-[#6E7286]">
                  Deposits / Withdrawals
                </div>
                <div className="font-bold text-[#F4F4F7] mt-0.5 mono">
                  {exchange.allowDeposits ? "Open" : "Paused"} /{" "}
                  {exchange.allowWithdrawals ? "Open" : "Paused"}
                </div>
              </div>
              <div className="bg-[#10121E] border border-[#1E2234] rounded-lg p-2.5">
                <div className="text-[10px] uppercase text-[#6E7286]">Access Policy</div>
                <div className="font-bold text-[#DFE0E7] mt-0.5 mono">
                  {exchange.allowlistEnabled ? "Allowlist Gated" : "Permissionless"}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-1 text-xs mono">
              <div className="text-[10.5px] font-sans font-semibold uppercase tracking-wider text-[#676A7C]">
                API &amp; Settlement Protections
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Account Soft / Hard Limit</span>
                <span className="text-white font-semibold">
                  {exchange.accountSoftRateLimit.toLocaleString("en-US")} /{" "}
                  {exchange.accountHardRateLimit.toLocaleString("en-US")}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Global Hard Rate Limit</span>
                <span className="text-white font-semibold">
                  {exchange.globalHardRateLimit.toLocaleString("en-US")}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Max Settlement Backlog Age</span>
                <span className="text-[#DFE0E7]">
                  {formatDurationMs(exchange.protections.maxSettlementBacklogAgeMs)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-[#8B8D9C]">Max Settlement Event Lag</span>
                <span className="text-[#DFE0E7]">
                  {formatDurationMs(exchange.protections.maxSettlementEventLagMs)}
                </span>
              </div>
            </div>
          </div>

          {/* Vault Withdrawal Safeguards */}
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between border-b border-[#1A1D2C] pb-2.5">
              <h3 className="text-sm font-bold text-[#F4F4F7]">
                {vaultSafeguards.symbol} Vault Safeguards
              </h3>
              <span className="text-[10.5px] mono text-[#25E58D]">
                {safeguardsClear ? "Normal" : "Delay Triggered"}
              </span>
            </div>
            <div className="space-y-1.5 text-xs mono">
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Max Account Balance</span>
                <span className="text-white font-semibold">
                  {formatUSD(vaultSafeguards.maxAccountBalance)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Min Deposit / Withdrawal</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(vaultSafeguards.minDepositAmount)} /{" "}
                  {formatUSD(vaultSafeguards.minWithdrawalAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Vault Rolling Withdrawal Cap</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(vaultSafeguards.vaultCumulativeWithdrawalLimit)} /{" "}
                  {formatDurationMs(vaultSafeguards.vaultCumulativeWithdrawalWindowMs)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[#161926]">
                <span className="text-[#8B8D9C]">Account Rolling Cap</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(vaultSafeguards.accountCumulativeWithdrawalLimit)}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-[#8B8D9C]">Current Window Outflow</span>
                <span className="text-[#DFE0E7]">
                  {formatUSD(vaultSafeguards.cooldownWithdrawalTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* On-Chain Smart Contract Upgrade History */}
        <div className="xl:col-span-7 bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[#1A1D2C] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-[#F4F4F7]">
                  On-Chain Move Package Upgrade History
                </h3>
                <span className="px-1.5 py-0.5 rounded bg-[#141726] border border-[#242940] text-[10px] mono text-[#8B8D9C]">
                  {contracts.totalPackages} modules · {contracts.upgradedPackagesCount} upgraded
                </span>
              </div>
              <p className="text-[11.5px] text-[#8B8D9C] mt-0.5">
                Genesis checkpoint #{contracts.genesisCheckpoint.toLocaleString("en-US")}
                {contracts.genesisDate
                  ? ` (${new Date(contracts.genesisDate).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })})`
                  : ""}
              </p>
            </div>

            <div className="inline-flex bg-[#090A12] p-0.5 rounded-lg border border-[#202334] self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={() => setContractFilter("upgrades")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  contractFilter === "upgrades"
                    ? "bg-[#191D30] text-white"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                Upgrades ({contracts.upgrades.filter((u) => u.isUpgrade).length})
              </button>
              <button
                type="button"
                onClick={() => setContractFilter("all")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  contractFilter === "all"
                    ? "bg-[#191D30] text-white"
                    : "text-[#6E7286] hover:text-[#DFE0E7]"
                }`}
              >
                All Versions ({contracts.totalVersionsPublished})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#090A12] z-10">
                <tr className="border-b border-[#1A1D2C] text-[10px] uppercase tracking-wider text-[#676A7C]">
                  <th className="py-2.5 pl-4 pr-3 font-semibold">Module</th>
                  <th className="py-2.5 px-3 font-semibold">Version</th>
                  <th className="py-2.5 px-3 font-semibold">Package ID</th>
                  <th className="py-2.5 pl-3 pr-4 font-semibold text-right">Checkpoint</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151826] mono">
                {filteredContracts.map((c, idx) => (
                  <tr
                    key={`${c.packageId}-${c.packageVersion}-${idx}`}
                    className="hover:bg-[#111322]/70 transition"
                  >
                    <td className="py-2.5 pl-4 pr-3 font-sans">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#F4F4F7]">
                          {c.packageName}
                        </span>
                        {c.isLatest && (
                          <span className="px-1.5 py-0.2 rounded bg-[#25E58D]/12 text-[#25E58D] border border-[#25E58D]/25 text-[9.5px] font-bold uppercase">
                            Latest
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                          c.isUpgrade
                            ? "bg-[#356BF8]/15 text-[#80A4FF] border border-[#356BF8]/30"
                            : "bg-[#141726] text-[#8B8D9C] border border-[#23283F]"
                        }`}
                      >
                        v{c.packageVersion}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <a
                        href={explorerObj(c.packageId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#80A4FF] hover:text-white transition"
                        title={c.packageId}
                      >
                        {shortAddr(c.packageId, 10, 6)}
                      </a>
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right text-[#8B8D9C]">
                      {c.checkpointId > 0
                        ? `#${c.checkpointId.toLocaleString("en-US")}`
                        : "Genesis"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
