import type { RoomContextUsage } from "@/api/types.ts";

export type ContextSeverity = "normal" | "warning" | "danger";

/** Formats a token count compactly (`850`, `14.4k`, `120k`, `1.2M`). */
export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  const rounded = Math.round(tokens);
  if (rounded < 1_000) return String(rounded);
  if (rounded < 1_000_000) {
    const k = rounded / 1_000;
    if (k >= 999.95) return "1M";
    if (k >= 100) return `${Math.round(k)}k`;
    const fixed = k.toFixed(1);
    return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}k`;
  }
  const m = rounded / 1_000_000;
  const fixed = m >= 10 ? String(Math.round(m)) : m.toFixed(1);
  return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}M`;
}

/** Clamps context occupancy percentage into an integer `0..=100`. */
export function clampContextPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/** Semantic severity tier for context usage meters (`normal`, `warning`, `danger`). */
export function contextSeverity(percent: number): ContextSeverity {
  const pct = clampContextPercent(percent);
  if (pct >= 90) return "danger";
  if (pct >= 75) return "warning";
  return "normal";
}

/** Returns true when `usage` carries a valid positive context window worth displaying. */
export function hasDisplayableContext(usage: RoomContextUsage | null | undefined): usage is RoomContextUsage {
  return Boolean(
    usage &&
    typeof usage.usedTokens === "number" &&
    Number.isFinite(usage.usedTokens) &&
    typeof usage.maxTokens === "number" &&
    Number.isFinite(usage.maxTokens) &&
    usage.maxTokens > 0,
  );
}

/** Formats an optional compaction timestamp into a concise label (`just now`, `5m ago`, `2h ago`, or short date). */
export function formatCompactedLabel(compactedAt: string | null | undefined, nowMs: number = Date.now()): string | null {
  if (!compactedAt) return null;
  const parsedMs = Date.parse(compactedAt);
  if (Number.isNaN(parsedMs)) return compactedAt;
  const diffSec = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return compactedAt.slice(0, 10);
}
