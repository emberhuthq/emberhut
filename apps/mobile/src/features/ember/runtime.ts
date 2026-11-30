import type { ModelBadge, ProviderAccountInfo, RoomAccountBadge, RoomAccountPage, TargetBadge } from "@/api";

export type RuntimeTone = "normal" | "warning" | "danger";

export interface RuntimeSummary {
  targetLabel: string;
  modelLabel: string;
  accountLabel?: string;
  own: boolean;
  tone: RuntimeTone;
  offline: boolean;
  limited: boolean;
  showMeters: boolean;
  used5h?: number;
  used7d?: number;
  accessibilityLabel: string;
}

export function isOfflineTarget(target: TargetBadge | null | undefined): boolean {
  return Boolean(target?.machine && !target.online);
}

export function accountSupportsUsage(account: RoomAccountBadge | null | undefined): boolean {
  if (!account) return false;
  return account.provider === "claude" && (account.providerInfo?.supportsUsage ?? true);
}

export function isAccountLimited(account: RoomAccountBadge | null | undefined, now = Date.now()): boolean {
  if (!account?.limitedUntil) return false;
  const at = Date.parse(account.limitedUntil);
  return !Number.isNaN(at) && at > now;
}

export function meterFillColor(used: number | null | undefined): "success" | "warning" | "danger" {
  const pct = used ?? 0;
  if (pct > 90) return "danger";
  if (pct > 70) return "warning";
  return "success";
}

export function formatResetTime(ts: string | null | undefined, now = Date.now()): string {
  if (!ts) return "";
  const at = Date.parse(ts);
  if (Number.isNaN(at) || at <= now) return "";
  const date = new Date(at);
  const nowDate = new Date(now);
  const sameDay =
    date.getFullYear() === nowDate.getFullYear() && date.getMonth() === nowDate.getMonth() && date.getDate() === nowDate.getDate();
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  if (sameDay) return `resets ${time}`;
  const weekday = date.toLocaleDateString("en-US", { weekday: "short" });
  return `resets ${weekday} ${time}`;
}

export function formatLimitedUntil(ts: string | null | undefined, now = Date.now()): string | null {
  if (!ts) return null;
  const at = Date.parse(ts);
  if (Number.isNaN(at) || at <= now) return null;
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return `out until ${time}`;
}

export function summarizeRuntime(
  model: ModelBadge | null | undefined,
  target: TargetBadge | null | undefined,
  account: RoomAccountBadge | null | undefined,
  now = Date.now(),
): RuntimeSummary | null {
  if (!model && !target && !account) return null;
  const offline = isOfflineTarget(target);
  const limited = accountSupportsUsage(account) && isAccountLimited(account, now);
  const showMeters =
    accountSupportsUsage(account) &&
    (!model || model.provider === "claude") &&
    (account?.used5h != null || account?.used7d != null || limited);

  const used5h = showMeters ? (account?.used5h ?? undefined) : undefined;
  const used7d = showMeters ? (account?.used7d ?? undefined) : undefined;
  const danger = limited || (used5h !== undefined && used5h > 90) || (used7d !== undefined && used7d > 90);
  const warning =
    offline ||
    model?.available === false ||
    (account !== null && account !== undefined && !account.available) ||
    (used5h !== undefined && used5h >= 75);

  const tone: RuntimeTone = danger ? "danger" : warning ? "warning" : "normal";
  const targetLabel = target?.label ?? "Server";
  const modelLabel = model?.label ?? account?.label ?? "Default model";
  const own = Boolean(model?.own || target?.own || account?.own);

  const parts = [
    offline ? `${targetLabel} (offline)` : targetLabel,
    model?.available === false ? `${modelLabel} (unavailable)` : modelLabel,
  ];
  if (account) {
    if (showMeters) {
      parts.push(
        limited ? `${account.label}, limited` : `${account.label}, 5h ${Math.round(used5h ?? 0)}%, 7d ${Math.round(used7d ?? 0)}%`,
      );
    } else {
      parts.push(account.providerInfo?.label ?? account.label);
    }
  }
  if (own) parts.push("room override");

  return {
    targetLabel,
    modelLabel,
    accountLabel: account?.label,
    own,
    tone,
    offline,
    limited,
    showMeters,
    used5h,
    used7d,
    accessibilityLabel: parts.join(" · "),
  };
}

export function resolveProviderInfo(page: RoomAccountPage): ProviderAccountInfo {
  if (page.providerInfo) return page.providerInfo;
  if (page.current.providerInfo) return page.current.providerInfo;
  return {
    kind: page.provider,
    label: page.defaultLabel,
    status: "connected",
    supportsUsage: false,
  };
}
