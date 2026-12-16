"use client";

import React, { useEffect, useState } from "react";
import { getTokenMeta } from "@/lib/tokens";
import { RealNetwork, getNetworkConfig } from "@/lib/network";
import type { TrackedPosition } from "@/app/api/alerts/positions/route";
import {
  AlertSettings,
  FollowedTrader,
  TraderAlertEvent,
  formatAlertHeadline,
  shortAddr,
} from "@/lib/traderFollowStore";

function formatUSD(v: number): string {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function formatSignedUSD(v: number): string {
  const str = Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (v > 0) return `+$${str}`;
  if (v < 0) return `-$${str}`;
  return `$${str}`;
}

function formatPrice(v: number): string {
  if (!v || v <= 0) return "-";
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (v >= 1) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 3 })}`;
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 5 })}`;
}

function timeAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function kindBadge(ev: TraderAlertEvent): { text: string; cls: string } {
  if (ev.kind === "CLOSED") {
    return {
      text: "CLOSED",
      cls: "bg-[#1C1F30] text-[#B0B4C7] border border-[#2C314A]",
    };
  }
  if (ev.kind === "TEST") {
    return {
      text: "TEST ALERT",
      cls: "bg-[#356BF8]/20 text-[#7CA4FF] border border-[#356BF8]/40",
    };
  }
  if (ev.direction === "Long") {
    return {
      text: `${ev.kind} LONG`,
      cls: "bg-[#25E58D]/15 text-[#25E58D] border border-[#25E58D]/35",
    };
  }
  return {
    text: `${ev.kind} SHORT`,
    cls: "bg-[#FF2B54]/15 text-[#FF5B79] border border-[#FF2B54]/35",
  };
}

interface FollowingAlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  network: RealNetwork;
  followedTraders: FollowedTrader[];
  livePositions: TrackedPosition[];
  alerts: TraderAlertEvent[];
  toasts: TraderAlertEvent[];
  onDismissToast: (id: string) => void;
  settings: AlertSettings;
  onUpdateSettings: (next: Partial<AlertSettings>) => void;
  onAddManualTrader: (walletOrId: string, label: string) => Promise<{ ok: boolean; error?: string }>;
  onUnfollow: (accountId: string) => void;
  onMarkAllRead: () => void;
  onClearAlerts: () => void;
  onSendTestAlert: () => Promise<{ ok: boolean; webhookMsg?: string }>;
  onInspectAccount: (query: string) => void;
}

export default function FollowingAlertsDrawer({
  open,
  onClose,
  network,
  followedTraders,
  livePositions,
  alerts,
  toasts,
  onDismissToast,
  settings,
  onUpdateSettings,
  onAddManualTrader,
  onUnfollow,
  onMarkAllRead,
  onClearAlerts,
  onSendTestAlert,
  onInspectAccount,
}: FollowingAlertsDrawerProps) {
  const netCfg = getNetworkConfig(network);
  const [tab, setTab] = useState<"feed" | "following" | "settings">("following");
  const [manualInput, setManualInput] = useState("");
  const [manualLabel, setManualLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>("default");
  const [notifHint, setNotifHint] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifPermission("unsupported");
      return;
    }
    const syncPerm = () => {
      const p = Notification.permission;
      setNotifPermission(p);
      if (p === "granted") {
        setNotifHint(null);
      }
    };
    syncPerm();

    let permStatus: PermissionStatus | null = null;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "notifications" as PermissionName })
        .then((status) => {
          permStatus = status;
          status.onchange = () => {
            const p = Notification.permission;
            setNotifPermission(p);
            if (p === "granted") {
              setNotifHint(null);
              onUpdateSettings({ desktopEnabled: true });
            } else if (p === "denied") {
              onUpdateSettings({ desktopEnabled: false });
            }
          };
        })
        .catch(() => {});
    }

    window.addEventListener("focus", syncPerm);
    return () => {
      window.removeEventListener("focus", syncPerm);
      if (permStatus) permStatus.onchange = null;
    };
  }, [open, onUpdateSettings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const netFollowed = followedTraders.filter((t) => t.network === network);
  const netAlerts = alerts.filter((a) => a.network === network);
  const unreadCount = netAlerts.filter((a) => !a.read).length;

  const handleToggleDesktop = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifHint("This browser does not support desktop push notifications.");
      return;
    }
    if (settings.desktopEnabled) {
      onUpdateSettings({ desktopEnabled: false });
      setNotifHint(null);
      return;
    }
    if (Notification.permission === "granted") {
      setNotifPermission("granted");
      setNotifHint(null);
      onUpdateSettings({ desktopEnabled: true });
      return;
    }
    if (Notification.permission === "denied") {
      setNotifPermission("denied");
      setNotifHint(
        'Notifications are blocked by your browser. Click the bell/lock icon in the address bar → set Notifications to "Allow".'
      );
      return;
    }

    setNotifHint(
      'Check your browser prompt or click the bell icon in the address bar and choose "Allow" — this toggle will switch ON automatically.'
    );
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      if (perm === "granted") {
        setNotifHint(null);
        onUpdateSettings({ desktopEnabled: true });
      } else if (perm === "denied") {
        setNotifHint(
          'Notifications were blocked. Click the bell/site-settings icon in the address bar and set Notifications to "Allow".'
        );
      } else {
        setNotifHint(
          'Browser used a quiet prompt. Click the bell icon in the address bar and choose "Allow" for this site.'
        );
      }
    } catch {
      setNotifHint(
        'Could not open notification prompt. Enable Notifications via the icon in your browser address bar.'
      );
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    setAdding(true);
    setAddError(null);
    const res = await onAddManualTrader(manualInput.trim(), manualLabel.trim());
    setAdding(false);
    if (!res.ok) {
      setAddError(res.error || "Account not found on this network");
    } else {
      setManualInput("");
      setManualLabel("");
    }
  };

  const handleTest = async () => {
    setTestStatus("Sending...");
    const res = await onSendTestAlert();
    setTestStatus(
      res.webhookMsg ? `Alert fired (${res.webhookMsg})` : "Test alert fired!"
    );
    setTimeout(() => setTestStatus(null), 4000);
  };

  return (
    <>
      {/* Live Floating Alert Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 md:bottom-5 right-3.5 sm:right-5 z-[60] flex flex-col gap-2.5 w-[330px] max-w-[calc(100vw-28px)] pointer-events-none">
          {toasts.slice(0, 3).map((ev) => {
            const badge = kindBadge(ev);
            const meta = getTokenMeta(ev.underlying);
            return (
              <div
                key={ev.id}
                className="pointer-events-auto bg-[#0D101D]/96 backdrop-blur-md border border-[#2C3352] shadow-2xl rounded-xl p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${badge.cls}`}
                  >
                    {badge.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDismissToast(ev.id)}
                    className="text-[#676A7C] hover:text-white text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
                <div className="flex items-start gap-2.5">
                  <img
                    src={meta.logo}
                    alt={meta.symbol}
                    className="w-6 h-6 rounded-full shrink-0 mt-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white leading-snug">
                      {formatAlertHeadline(ev)}
                    </p>
                    <p className="text-[11px] text-[#8B8D9C] mono mt-0.5">
                      Entry {formatPrice(ev.entryPrice)} • Mark {formatPrice(ev.markPrice)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-[#1C2034] text-[11px]">
                  <span className="text-[#676A7C] mono">
                    {netCfg.shortLabel} Live Alert
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onDismissToast(ev.id);
                      onInspectAccount(ev.address || ev.accountId);
                    }}
                    className="text-[#68CDFF] hover:underline font-semibold cursor-pointer"
                  >
                    Inspect Portfolio
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Slide-Over Following & Alerts Hub Drawer */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Trader Following & Live Alerts"
        >
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onClose}
          />
          <div className="relative z-10 w-[410px] max-w-[94vw] h-full bg-[#080912] border-l border-[#1E2236] shadow-2xl flex flex-col">
            {/* Drawer Header */}
            <div className="px-4 py-3.5 border-b border-[#1A1E2E] flex items-center justify-between gap-2 shrink-0">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Trader Alerts & Following</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#141828] border border-[#252B44] text-[10px] text-[#8B8D9C] mono">
                    {netCfg.shortLabel}
                  </span>
                </h2>
                <p className="text-[11px] text-[#8B8D9C] mt-0.5">
                  Instant alerts when followed traders open, scale, flip or close positions
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close alerts hub"
                className="w-8 h-8 rounded-lg bg-[#111423] hover:bg-[#1B2036] border border-[#242942] text-[#8B8D9C] hover:text-white flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Sub-Tabs */}
            <div className="px-4 border-b border-[#1A1E2E] flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setTab("following")}
                className={`px-3 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
                  tab === "following"
                    ? "border-[#356BF8] text-white"
                    : "border-transparent text-[#8B8D9C] hover:text-white"
                }`}
              >
                Following ({netFollowed.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("feed");
                  onMarkAllRead();
                }}
                className={`px-3 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                  tab === "feed"
                    ? "border-[#25E58D] text-white"
                    : "border-transparent text-[#8B8D9C] hover:text-white"
                }`}
              >
                <span>Live Feed ({netAlerts.length})</span>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#25E58D]/20 text-[#25E58D] text-[10px] mono font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab("settings")}
                className={`px-3 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
                  tab === "settings"
                    ? "border-[#F6B51E] text-white"
                    : "border-transparent text-[#8B8D9C] hover:text-white"
                }`}
              >
                Alert Channels
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* TAB 1: Following List */}
              {tab === "following" && (
                <>
                  {/* Quick Follow Form */}
                  <form
                    onSubmit={handleManualSubmit}
                    className="bg-[#0D101B] border border-[#202438] rounded-xl p-3 space-y-2"
                  >
                    <div className="text-[11px] font-semibold text-[#DFE0E7]">
                      Follow Any {netCfg.shortLabel} Trader
                    </div>
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="Wallet address or Account ID (0x...)"
                      className="w-full bg-[#070810] border border-[#23273A] focus:border-[#356BF8] rounded-lg px-3 py-2 text-xs text-white mono focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={manualLabel}
                        onChange={(e) => setManualLabel(e.target.value)}
                        placeholder="Optional label (e.g. Top #1 Whale)"
                        className="flex-1 min-w-0 bg-[#070810] border border-[#23273A] focus:border-[#356BF8] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={adding || !manualInput.trim()}
                        className="px-3.5 py-1.5 rounded-lg bg-[#F4F4F7] hover:bg-white text-[#05060C] text-xs font-bold transition cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {adding ? "Adding..." : "Follow"}
                      </button>
                    </div>
                    {addError && (
                      <p className="text-[11px] text-[#FF5B79]">{addError}</p>
                    )}
                  </form>

                  {/* Followed Traders List */}
                  {netFollowed.length === 0 ? (
                    <div className="bg-[#0C0D16] border border-[#1E2233] rounded-xl p-6 text-center space-y-2">
                      <p className="text-xs font-semibold text-white">
                        Not following any traders on {netCfg.shortLabel} yet
                      </p>
                      <p className="text-[11px] text-[#8B8D9C]">
                        Click <strong className="text-white">Follow</strong> next to any Top 20 trader in Smart Money, Exchange Stats, or Portfolio to get real-time alerts whenever they open or close a position.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {netFollowed.map((trader) => {
                        const tPositions = livePositions.filter(
                          (p) =>
                            p.accountId.toLowerCase() ===
                            trader.accountId.toLowerCase()
                        );
                        return (
                          <div
                            key={trader.accountId}
                            className="bg-[#0C0E18] border border-[#202438] rounded-xl p-3.5 space-y-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">
                                  {trader.label || shortAddr(trader.address || trader.accountId)}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onInspectAccount(trader.address || trader.accountId);
                                  }}
                                  className="text-[11px] mono text-[#68CDFF] hover:underline cursor-pointer"
                                >
                                  {shortAddr(trader.address || trader.accountId)}
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => onUnfollow(trader.accountId)}
                                className="px-2 py-1 rounded-md bg-[#181B2B] hover:bg-[#FF2B54]/15 text-[#8B8D9C] hover:text-[#FF5B79] text-[10px] font-semibold transition cursor-pointer shrink-0"
                              >
                                Unfollow
                              </button>
                            </div>

                            {tPositions.length === 0 ? (
                              <div className="text-[11px] text-[#676A7C] mono">
                                Currently flat • Watching live for new opens
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {tPositions.map((pos) => {
                                  const meta = getTokenMeta(pos.underlying);
                                  const isLong = pos.direction === "Long";
                                  const pnlPos = pos.unrealisedPnl >= 0;
                                  return (
                                    <div
                                      key={pos.key}
                                      className="bg-[#080912] border border-[#1B1F32] rounded-lg p-2.5 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <img
                                            src={meta.logo}
                                            alt={meta.symbol}
                                            className="w-4 h-4 rounded-full shrink-0"
                                          />
                                          <span className="text-[11px] font-bold text-white truncate">
                                            {pos.symbol}
                                          </span>
                                          <span
                                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold mono ${
                                              isLong
                                                ? "bg-[#25E58D]/15 text-[#25E58D]"
                                                : "bg-[#FF2B54]/15 text-[#FF5B79]"
                                            }`}
                                          >
                                            {pos.direction.toUpperCase()}
                                          </span>
                                          <span className="text-[11px] mono font-semibold text-[#DFE0E7]">
                                            {formatUSD(pos.notionalValue)}
                                          </span>
                                        </div>
                                        <span
                                          className={`text-[11px] mono font-bold shrink-0 ${
                                            pnlPos ? "text-[#25E58D]" : "text-[#FF5B79]"
                                          }`}
                                        >
                                          {formatSignedUSD(pos.unrealisedPnl)}
                                        </span>
                                      </div>

                                      <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-[#151827] text-[10px] mono">
                                        <div>
                                          <span className="text-[#676A7C] block">Entry</span>
                                          <span className="text-[#DFE0E7] font-medium">
                                            {formatPrice(pos.entryPrice)}
                                          </span>
                                        </div>
                                        <div>
                                          <span className="text-[#676A7C] block">Mark</span>
                                          <span className="text-[#DFE0E7] font-medium">
                                            {formatPrice(pos.markPrice)}
                                          </span>
                                        </div>
                                        <div className="text-right">
                                          <span className="text-[#676A7C] block">Liq Price</span>
                                          <span className="text-[#F6B51E] font-semibold">
                                            {pos.liqPrice > 0
                                              ? formatPrice(pos.liqPrice)
                                              : "—"}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* TAB 2: Live Alert Feed */}
              {tab === "feed" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8B8D9C]">
                      Direct live feed watches followed wallets automatically
                    </span>
                    {netAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearAlerts}
                        className="text-[#8B8D9C] hover:text-white cursor-pointer"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {netAlerts.length === 0 ? (
                    <div className="bg-[#0C0D16] border border-[#1E2233] rounded-xl p-6 text-center space-y-2.5">
                      <p className="text-xs font-semibold text-white">
                        No position alerts triggered yet
                      </p>
                      <p className="text-[11px] text-[#8B8D9C]">
                        As soon as any followed trader opens, scales, flips, or closes a position, it appears here instantly.
                      </p>
                      <button
                        type="button"
                        onClick={handleTest}
                        className="px-3 py-1.5 rounded-lg bg-[#181C2E] hover:bg-[#232944] border border-[#2D3554] text-xs font-semibold text-white cursor-pointer"
                      >
                        Send Test Alert
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {netAlerts.map((ev) => {
                        const badge = kindBadge(ev);
                        return (
                          <div
                            key={ev.id}
                            className="bg-[#0C0E18] border border-[#1E2234] rounded-xl p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold mono ${badge.cls}`}
                              >
                                {badge.text}
                              </span>
                              <span className="text-[10px] text-[#676A7C] mono">
                                {timeAgo(ev.timestampMs)}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-white">
                              {formatAlertHeadline(ev)}
                            </p>
                            <div className="flex items-center justify-between text-[11px] mono text-[#8B8D9C]">
                              <span>
                                Entry {formatPrice(ev.entryPrice)} • Mark{" "}
                                {formatPrice(ev.markPrice)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onInspectAccount(ev.address || ev.accountId);
                                }}
                                className="text-[#68CDFF] hover:underline cursor-pointer"
                              >
                                Portfolio
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Notification Channels & Test Alert */}
              {tab === "settings" && (
                <div className="space-y-3.5">
                  {/* Browser Desktop Notifications */}
                  <div className="bg-[#0C0E18] border border-[#202438] rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Browser Desktop Push
                        </div>
                        <p className="text-[11px] text-[#8B8D9C] mt-0.5">
                          OS notification even when tab is in background (Permission:{" "}
                          <span className="mono text-[#DFE0E7]">{notifPermission}</span>)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleToggleDesktop}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer shrink-0 ${
                          settings.desktopEnabled
                            ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                            : "bg-[#151828] text-[#8B8D9C] border-[#262B42]"
                        }`}
                      >
                        {settings.desktopEnabled ? "ON" : "OFF"}
                      </button>
                    </div>
                    {notifHint && (
                      <p className="text-[11px] text-[#FFD268] bg-[#F6B51E]/10 border border-[#F6B51E]/25 rounded-lg px-2.5 py-1.5 leading-relaxed">
                        {notifHint}
                      </p>
                    )}
                  </div>

                  {/* Sound Chime */}
                  <div className="bg-[#0C0E18] border border-[#202438] rounded-xl p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Audio Alert Chime
                      </div>
                      <p className="text-[11px] text-[#8B8D9C] mt-0.5">
                        Distinct tone for Long opens, Short opens & closes
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ soundEnabled: !settings.soundEnabled })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer shrink-0 ${
                        settings.soundEnabled
                          ? "bg-[#25E58D]/15 text-[#25E58D] border-[#25E58D]/35"
                          : "bg-[#151828] text-[#8B8D9C] border-[#262B42]"
                      }`}
                    >
                      {settings.soundEnabled ? "ON" : "OFF"}
                    </button>
                  </div>

                  {/* Optional Discord Webhook */}
                  <div className="bg-[#0C0E18] border border-[#202438] rounded-xl p-3.5 space-y-2">
                    <div className="text-xs font-semibold text-white">
                      Discord Webhook Relay (Optional)
                    </div>
                    <p className="text-[11px] text-[#8B8D9C]">
                      Paste your Discord channel webhook URL to receive rich embed cards whenever a followed trader opens or closes a position.
                    </p>
                    <input
                      type="url"
                      value={settings.discordWebhookUrl}
                      onChange={(e) =>
                        onUpdateSettings({ discordWebhookUrl: e.target.value })
                      }
                      placeholder="https://discord.com/api/webhooks/..."
                      className="w-full bg-[#070810] border border-[#24283D] focus:border-[#356BF8] rounded-lg px-3 py-2 text-xs text-white mono focus:outline-none"
                    />
                  </div>

                  {/* Send Test Alert Button */}
                  <div className="bg-[#0D111E] border border-[#263052] rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        Verify Notification Pipeline
                      </span>
                      <button
                        type="button"
                        onClick={handleTest}
                        className="px-3 py-1.5 rounded-lg bg-[#F4F4F7] hover:bg-white text-[#05060C] text-xs font-bold transition cursor-pointer"
                      >
                        Send Test Alert
                      </button>
                    </div>
                    <p className="text-[11px] text-[#8B8D9C]">
                      Fires a simulated followed-trader position open toast, audio chime, browser push (if enabled), and Discord webhook embed.
                    </p>
                    {testStatus && (
                      <p className="text-[11px] font-semibold text-[#25E58D] mono">
                        {testStatus}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
