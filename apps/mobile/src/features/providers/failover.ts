/**
 * Failover history timeline: outcome labels & chip tones, filtering, day grouping, transition labels,
 * and exhaustion reset countdowns. Kept React-Native-free so Vitest runs in Node.
 */

import type { ContinuationOutcome, FailoverEventView } from "@/api";
import type { ChipTone } from "@/ui";
import { deviceLabel } from "./list";

export interface OutcomeLook {
  outcome: string;
  label: string;
  shortLabel: string;
  tone: ChipTone;
}

const OUTCOME_MAP: Record<string, Omit<OutcomeLook, "outcome">> = {
  relinked: { label: "Relinked transcript", shortLabel: "Relinked", tone: "done" },
  resumed_shared: { label: "Resumed shared", shortLabel: "Resumed", tone: "done" },
  started_afresh: { label: "Started afresh", shortLabel: "Fresh", tone: "warning" },
  exhausted: { label: "Pool exhausted", shortLabel: "Exhausted", tone: "danger" },
  manual_reset: { label: "Manual reset", shortLabel: "Reset", tone: "muted" },
};

/** Maps a wire `ContinuationOutcome` to a human label and semantic `ChipTone`. */
export function outcomeLook(outcome: ContinuationOutcome): OutcomeLook {
  const known = OUTCOME_MAP[outcome];
  if (known) return { outcome, ...known };
  const pretty = outcome.replace(/_/g, " ").trim() || "Unknown";
  return {
    outcome,
    label: pretty.charAt(0).toUpperCase() + pretty.slice(1),
    shortLabel: pretty,
    tone: "muted",
  };
}

export interface FailoverFilter {
  pool?: string;
  instance?: string;
  device?: string;
  outcome?: ContinuationOutcome;
}

/** Filters failover events client-side by pool, instance (`fromInstance` or `toInstance`), device, or outcome. */
export function filterFailoverEvents(events: readonly FailoverEventView[], filter: FailoverFilter = {}): FailoverEventView[] {
  const pool = filter.pool?.trim();
  const instance = filter.instance?.trim();
  const device = filter.device?.trim();
  const outcome = filter.outcome?.trim();
  return events.filter((event) => {
    if (pool && event.poolId !== pool) return false;
    if (instance && event.fromInstance !== instance && event.toInstance !== instance) return false;
    if (device && event.device !== device) return false;
    if (outcome && event.outcome !== outcome) return false;
    return true;
  });
}

export interface FailoverDayGroup {
  key: string;
  title: string;
  events: FailoverEventView[];
}

function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dayHeading(at: Date, now: Date): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(at)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** Groups events by calendar day in their original newest-first order. */
export function groupFailoverEvents(events: readonly FailoverEventView[], now = Date.now()): FailoverDayGroup[] {
  const nowDate = new Date(now);
  const groups: FailoverDayGroup[] = [];
  const byKey = new Map<string, FailoverDayGroup>();
  for (const event of events) {
    const ms = Date.parse(event.at);
    const key = Number.isNaN(ms) ? "unknown" : dayKey(new Date(ms));
    const title = Number.isNaN(ms) ? "Earlier" : dayHeading(new Date(ms), nowDate);
    let group = byKey.get(key);
    if (!group) {
      group = { key, title, events: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.events.push(event);
  }
  return groups;
}

export interface ExhaustionCountdown {
  expired: boolean;
  remainingMs: number;
  label: string;
}

/** Computes a human-readable countdown until `resumeAt` (for exhausted pools or limited members). */
export function exhaustionCountdown(resumeAt: string | null | undefined, now = Date.now()): ExhaustionCountdown | null {
  if (!resumeAt) return null;
  const target = Date.parse(resumeAt);
  if (Number.isNaN(target)) return null;
  const remainingMs = target - now;
  if (remainingMs <= 0) {
    return { expired: true, remainingMs: 0, label: "Cooldown ended" };
  }
  const totalSec = Math.ceil(remainingMs / 1000);
  if (totalSec < 60) {
    return { expired: false, remainingMs, label: `Resumes in ${totalSec}s` };
  }
  const totalMin = Math.ceil(remainingMs / 60_000);
  if (totalMin < 60) {
    return { expired: false, remainingMs, label: `Resumes in ${totalMin} min` };
  }
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return {
    expired: false,
    remainingMs,
    label: mins > 0 ? `Resumes in ${hours}h ${mins}m` : `Resumes in ${hours}h`,
  };
}

/** Convenience helper returning just the countdown string or null. */
export function exhaustionCountdownLabel(resumeAt: string | null | undefined, now = Date.now()): string | null {
  return exhaustionCountdown(resumeAt, now)?.label ?? null;
}

/** Formats `from` and optional `to` display names for a timeline row. */
export function failoverTransitionLabel(event: Pick<FailoverEventView, "fromInstance" | "fromLabel" | "toInstance" | "toLabel">): {
  from: string;
  to: string | null;
} {
  const from = event.fromLabel?.trim() || event.fromInstance;
  const to = event.toInstance ? event.toLabel?.trim() || event.toInstance : null;
  return { from, to };
}

/** Formats timestamp as short clock string (`14:05`). */
export function formatEventTime(at: string): string {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** Formats pool, device, and optional room/session context for a timeline event footer. */
export function failoverLocationLabel(
  event: Pick<FailoverEventView, "poolId" | "device" | "roomId" | "sessionId">,
  poolLabel?: string,
): string {
  const scope = event.roomId != null ? `Room #${event.roomId}` : event.sessionId ? `Session ${event.sessionId.slice(0, 12)}` : null;
  return [poolLabel || event.poolId, deviceLabel(event.device), scope].filter(Boolean).join(" · ");
}
