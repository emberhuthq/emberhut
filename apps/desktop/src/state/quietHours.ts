const QUIET_HOURS_KEY = "opensecond.quietHours.v1";

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
}

export const DEFAULT_QUIET_HOURS: QuietHoursConfig = {
  enabled: true,
  start: "22:30",
  end: "07:30",
};

function parseMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** Loads persisted Quiet Hours configuration with safe fallback. */
export function loadQuietHours(): QuietHoursConfig {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_QUIET_HOURS };
    const raw = localStorage.getItem(QUIET_HOURS_KEY);
    if (!raw) return { ...DEFAULT_QUIET_HOURS };
    const parsed = JSON.parse(raw) as Partial<QuietHoursConfig>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_QUIET_HOURS.enabled,
      start: parseMinutes(parsed.start ?? "") !== null ? parsed.start! : DEFAULT_QUIET_HOURS.start,
      end: parseMinutes(parsed.end ?? "") !== null ? parsed.end! : DEFAULT_QUIET_HOURS.end,
    };
  } catch {
    return { ...DEFAULT_QUIET_HOURS };
  }
}

/** Persists Quiet Hours configuration and broadcasts an in-window storage notification. */
export function saveQuietHours(next: QuietHoursConfig): QuietHoursConfig {
  const normalized: QuietHoursConfig = {
    enabled: Boolean(next.enabled),
    start: parseMinutes(next.start) !== null ? next.start : DEFAULT_QUIET_HOURS.start,
    end: parseMinutes(next.end) !== null ? next.end : DEFAULT_QUIET_HOURS.end,
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(QUIET_HOURS_KEY, JSON.stringify(normalized));
      window.dispatchEvent(new CustomEvent("opensecond:quiet-hours-changed", { detail: normalized }));
    }
  } catch {
    // Non-fatal storage error
  }
  return normalized;
}

/** Returns true when `now` falls inside the active Quiet Hours schedule. */
export function isWithinQuietHours(now = new Date(), config: QuietHoursConfig = loadQuietHours()): boolean {
  if (!config.enabled) return false;
  const startMin = parseMinutes(config.start);
  const endMin = parseMinutes(config.end);
  if (startMin === null || endMin === null || startMin === endMin) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight span (e.g. 22:30 -> 07:30)
  return currentMin >= startMin || currentMin < endMin;
}
