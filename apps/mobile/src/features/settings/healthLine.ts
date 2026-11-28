import { relative } from "@/format/time";

/** What the Share Health row says under its title. */
export function healthLine(on: boolean, sending: boolean, sentAt: number | null, error: string | null, now = new Date()): string {
  if (!on) return "Off: daily steps, sleep, heart and workouts stay on this phone";
  if (error) return error;
  if (sentAt !== null) return `On: last sent ${relative(new Date(sentAt), now)}`;
  return sending ? "Sending…" : "On: sends once Health has data";
}
