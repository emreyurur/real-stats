import type { RealNetwork } from "@/lib/network";
import type { TrackedPosition } from "@/app/api/alerts/positions/route";

export interface FollowedTrader {
  accountId: string;
  address: string;
  label: string;
  network: RealNetwork;
  followedAtMs: number;
}

export interface AlertSettings {
  desktopEnabled: boolean;
  soundEnabled: boolean;
  discordWebhookUrl: string;
}

export type TraderAlertKind =
  | "OPENED"
  | "INCREASED"
  | "REDUCED"
  | "CLOSED"
  | "FLIPPED"
  | "TEST";

export interface TraderAlertEvent {
  id: string;
  kind: TraderAlertKind;
  network: RealNetwork;
  accountId: string;
  address: string;
  traderLabel: string;
  symbol: string;
  underlying: string;
  direction: "Long" | "Short";
  notionalValue: number;
  deltaNotional: number;
  entryPrice: number;
  markPrice: number;
  timestampMs: number;
  read: boolean;
}

const FOLLOW_STORAGE_KEY = "real_followed_traders_v1";
const SETTINGS_STORAGE_KEY = "real_alert_settings_v1";
const ALERT_LOG_STORAGE_KEY = "real_trader_alerts_log_v1";

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  desktopEnabled: false,
  soundEnabled: true,
  discordWebhookUrl: "",
};

export function loadFollowedTraders(): FollowedTrader[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(FOLLOW_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFollowedTraders(list: FollowedTrader[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(FOLLOW_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

export function loadAlertSettings(): AlertSettings {
  if (typeof window === "undefined") return DEFAULT_ALERT_SETTINGS;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_ALERT_SETTINGS;
    return { ...DEFAULT_ALERT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}

export function saveAlertSettings(settings: AlertSettings) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function loadAlertLog(): TraderAlertEvent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(ALERT_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

export function saveAlertLog(events: TraderAlertEvent[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ALERT_LOG_STORAGE_KEY, JSON.stringify(events.slice(0, 60)));
  } catch {
    // ignore
  }
}

export function shortAddr(h: string): string {
  if (!h) return "-";
  if (h.length <= 14) return h;
  return `${h.slice(0, 6)}...${h.slice(-4)}`;
}

function fmtUsd(v: number): string {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtPx(v: number): string {
  if (!v || v <= 0) return "-";
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (v >= 1) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 3 })}`;
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 5 })}`;
}

/** Synthesize crisp trading alert chime using native Web Audio API (zero external assets) */
export function playAlertChime(kind: TraderAlertKind, direction: "Long" | "Short") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      kind === "CLOSED"
        ? [523.25, 392.0] // C5 -> G4 soft close
        : direction === "Long"
        ? [587.33, 880.0] // D5 -> A5 bullish chime
        : [493.88, 369.99]; // B4 -> F#4 short alert

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.0001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.26);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // ignore autoplay restriction errors
  }
}

export function formatAlertHeadline(ev: TraderAlertEvent): string {
  const who = ev.traderLabel || shortAddr(ev.address || ev.accountId);
  if (ev.kind === "OPENED" || ev.kind === "TEST") {
    return `${who} opened ${ev.direction.toUpperCase()} ${ev.symbol} (${fmtUsd(ev.notionalValue)})`;
  }
  if (ev.kind === "FLIPPED") {
    return `${who} flipped to ${ev.direction.toUpperCase()} ${ev.symbol} (${fmtUsd(ev.notionalValue)})`;
  }
  if (ev.kind === "INCREASED") {
    return `${who} added +${fmtUsd(ev.deltaNotional)} to ${ev.direction.toUpperCase()} ${ev.symbol}`;
  }
  if (ev.kind === "REDUCED") {
    return `${who} trimmed ${fmtUsd(ev.deltaNotional)} from ${ev.direction.toUpperCase()} ${ev.symbol}`;
  }
  return `${who} closed ${ev.direction.toUpperCase()} ${ev.symbol} (${fmtUsd(ev.notionalValue)})`;
}

export function sendDesktopNotification(ev: TraderAlertEvent) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  try {
    const title = formatAlertHeadline(ev);
    const body =
      ev.kind === "CLOSED"
        ? `Mark ${fmtPx(ev.markPrice)} • ${ev.network.toUpperCase()}`
        : `Entry ${fmtPx(ev.entryPrice)} • Mark ${fmtPx(ev.markPrice)} • ${ev.network.toUpperCase()}`;
    new Notification(title, {
      body,
      icon: "/icon.svg",
      tag: ev.id,
    });
  } catch {
    // ignore browser notification failures
  }
}

export async function dispatchDiscordWebhook(
  webhookUrl: string,
  ev: TraderAlertEvent
): Promise<{ ok: boolean; error?: string }> {
  if (!webhookUrl.trim()) return { ok: false, error: "Empty webhook URL" };
  try {
    const color =
      ev.kind === "CLOSED"
        ? 0x8b8d9c
        : ev.direction === "Long"
        ? 0x25e58d
        : 0xff2b54;
    const baseAppUrl =
      typeof window !== "undefined" ? window.location.origin : "https://real-stats-eta.vercel.app";
    const walletParam = encodeURIComponent(ev.address || ev.accountId);
    const profileUrl = `${baseAppUrl}/?wallet=${walletParam}${
      ev.network === "testnet" ? "&net=testnet" : ""
    }`;

    const res = await fetch("/api/alerts/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhookUrl: webhookUrl.trim(),
        title: formatAlertHeadline(ev),
        description: `Tracked wallet \`${shortAddr(ev.address || ev.accountId)}\` on **REAL ${
          ev.network === "testnet" ? "Testnet" : "Mainnet"
        }**.`,
        url: profileUrl,
        color,
        fields: [
          { name: "Action", value: ev.kind, inline: true },
          { name: "Market", value: ev.symbol, inline: true },
          { name: "Side", value: ev.direction.toUpperCase(), inline: true },
          { name: "Notional", value: fmtUsd(ev.notionalValue), inline: true },
          { name: "Entry Price", value: fmtPx(ev.entryPrice), inline: true },
          { name: "Mark Price", value: fmtPx(ev.markPrice), inline: true },
        ],
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, error: data?.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Network error" };
  }
}

/** Compare previous vs current positions map for followed traders and emit structured alert events */
export function diffTrackedPositions(
  prevMap: Map<string, TrackedPosition>,
  nextList: TrackedPosition[],
  followedByAccId: Map<string, FollowedTrader>,
  network: RealNetwork
): TraderAlertEvent[] {
  const nextMap = new Map<string, TrackedPosition>();
  for (const p of nextList) {
    nextMap.set(p.key, p);
  }

  const events: TraderAlertEvent[] = [];
  const now = Date.now();

  // Check opens, flips, increases, reductions
  for (const [key, curr] of nextMap.entries()) {
    const trader = followedByAccId.get(curr.accountId.toLowerCase());
    if (!trader) continue;
    const prev = prevMap.get(key);

    if (!prev) {
      events.push({
        id: `${key}:open:${now}`,
        kind: "OPENED",
        network,
        accountId: curr.accountId,
        address: trader.address,
        traderLabel: trader.label,
        symbol: curr.symbol,
        underlying: curr.underlying,
        direction: curr.direction,
        notionalValue: curr.notionalValue,
        deltaNotional: curr.notionalValue,
        entryPrice: curr.entryPrice,
        markPrice: curr.markPrice,
        timestampMs: now,
        read: false,
      });
    } else if (prev.direction !== curr.direction) {
      events.push({
        id: `${key}:flip:${now}`,
        kind: "FLIPPED",
        network,
        accountId: curr.accountId,
        address: trader.address,
        traderLabel: trader.label,
        symbol: curr.symbol,
        underlying: curr.underlying,
        direction: curr.direction,
        notionalValue: curr.notionalValue,
        deltaNotional: curr.notionalValue,
        entryPrice: curr.entryPrice,
        markPrice: curr.markPrice,
        timestampMs: now,
        read: false,
      });
    } else {
      const sizeChangeRatio = prev.size > 0 ? (curr.size - prev.size) / prev.size : 0;
      const notionalDelta = Math.abs(curr.size - prev.size) * curr.markPrice;
      if (sizeChangeRatio >= 0.08 && notionalDelta >= 50) {
        events.push({
          id: `${key}:inc:${now}`,
          kind: "INCREASED",
          network,
          accountId: curr.accountId,
          address: trader.address,
          traderLabel: trader.label,
          symbol: curr.symbol,
          underlying: curr.underlying,
          direction: curr.direction,
          notionalValue: curr.notionalValue,
          deltaNotional: notionalDelta,
          entryPrice: curr.entryPrice,
          markPrice: curr.markPrice,
          timestampMs: now,
          read: false,
        });
      } else if (sizeChangeRatio <= -0.08 && notionalDelta >= 50) {
        events.push({
          id: `${key}:red:${now}`,
          kind: "REDUCED",
          network,
          accountId: curr.accountId,
          address: trader.address,
          traderLabel: trader.label,
          symbol: curr.symbol,
          underlying: curr.underlying,
          direction: curr.direction,
          notionalValue: curr.notionalValue,
          deltaNotional: notionalDelta,
          entryPrice: curr.entryPrice,
          markPrice: curr.markPrice,
          timestampMs: now,
          read: false,
        });
      }
    }
  }

  // Check closed positions
  for (const [key, prev] of prevMap.entries()) {
    if (nextMap.has(key)) continue;
    const trader = followedByAccId.get(prev.accountId.toLowerCase());
    if (!trader) continue;
    events.push({
      id: `${key}:close:${now}`,
      kind: "CLOSED",
      network,
      accountId: prev.accountId,
      address: trader.address,
      traderLabel: trader.label,
      symbol: prev.symbol,
      underlying: prev.underlying,
      direction: prev.direction,
      notionalValue: prev.notionalValue,
      deltaNotional: prev.notionalValue,
      entryPrice: prev.entryPrice,
      markPrice: prev.markPrice,
      timestampMs: now,
      read: false,
    });
  }

  return events;
}
