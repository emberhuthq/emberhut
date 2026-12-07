import type { EmberhutState, ModelBadge, RoomAccountBadge } from "@/api";

export interface EmberhutStatus {
  text: string;
  tone: "secondary" | "warning" | "danger";
}

const percent = (x: number) => `${Math.round(x * 100)}%`;

function supportsUsage(badge: RoomAccountBadge): boolean {
  return badge.provider === "claude" && (badge.providerInfo?.supportsUsage ?? true);
}

/**
 * "Ready", "Working…", "Paused", "Ember Lite", with running jobs and a quota warning once 80% of a window is used.
 * Reads `state.roomAccount` when available (0..100 percentages) and suppresses quota text for non-Claude or
 * non-usage providers such as Gemini ACP.
 */
export function emberhutStatus(
  state: EmberhutState | undefined,
  working: boolean,
  offline: boolean,
  model?: ModelBadge | null,
  now = Date.now(),
  lite?: { active: boolean },
): EmberhutStatus {
  if (lite?.active) return { text: "Ember Lite", tone: "secondary" };
  if (state === undefined) return { text: "Connecting…", tone: "secondary" };
  if (offline) return { text: "Offline", tone: "warning" };
  const jobs = (state.tasks ?? []).filter((t) => t.status === "running").length;
  const base = (!state.on ? "Paused" : working ? "Working…" : "Ready") + (jobs > 0 ? ` · ${jobs} job${jobs === 1 ? "" : "s"}` : "");

  const roomAccount = state.roomAccount;
  if (roomAccount) {
    if (!supportsUsage(roomAccount) || (model && model.provider !== "claude")) {
      return { text: base, tone: "secondary" };
    }
    const until = roomAccount.limitedUntil ? Date.parse(roomAccount.limitedUntil) : NaN;
    if (!Number.isNaN(until) && until > now) {
      const time = new Date(until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      return { text: `Out of quota until ${time}`, tone: "danger" };
    }
    const windows = (
      [
        ["5-hour", roomAccount.used5h != null ? roomAccount.used5h / 100 : 0],
        ["weekly", roomAccount.used7d != null ? roomAccount.used7d / 100 : 0],
      ] as const
    ).filter(([, used]) => used >= 0.8);
    const worst = windows.reduce<(typeof windows)[number] | null>((a, w) => (a === null || w[1] > a[1] ? w : a), null);
    if (worst) return { text: `${base} · ${percent(worst[1])} of ${worst[0]} used`, tone: worst[1] >= 0.95 ? "danger" : "warning" };
    return { text: base, tone: "secondary" };
  }

  if (model && model.provider !== "claude") return { text: base, tone: "secondary" };
  const account = state.account;
  const until = account?.limitedUntil ? Date.parse(account.limitedUntil) : NaN;
  if (!Number.isNaN(until) && until > now) {
    const time = new Date(until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return { text: `Out of quota until ${time}`, tone: "danger" };
  }
  const windows = (
    [
      ["5-hour", account?.used5h ?? 0],
      ["weekly", account?.used7d ?? 0],
    ] as const
  ).filter(([, used]) => used >= 0.8);
  const worst = windows.reduce<(typeof windows)[number] | null>((a, w) => (a === null || w[1] > a[1] ? w : a), null);
  if (worst) return { text: `${base} · ${percent(worst[1])} of ${worst[0]} used`, tone: worst[1] >= 0.95 ? "danger" : "warning" };
  return { text: base, tone: "secondary" };
}
