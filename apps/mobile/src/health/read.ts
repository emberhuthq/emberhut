import type { HealthDay, HealthRead } from "./sharing";

/** A read's JSON, as the reader gives it: the days, `days: null` when every read failed, or `locked`. */
export function readOf(text: string): HealthRead {
  const body = JSON.parse(text) as { locked?: boolean; days?: unknown };
  if (body.locked === true) return { kind: "locked" };
  if (!Array.isArray(body.days)) return { kind: "unreadable" };
  const days = body.days.filter(
    (day): day is HealthDay => typeof day === "object" && day !== null && typeof (day as { date?: unknown }).date === "string",
  );
  return { kind: "days", days };
}
