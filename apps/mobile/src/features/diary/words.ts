/**
 * How the diary words its days and times, as the desktop app does: `Today`, `Yesterday`, a weekday within the week,
 * `Wednesday 18 November` this year, `3 March 2025` before; a note's time as `7:15 AM`. Days and times are on this
 * phone's clock; a synced note keeps the day the server filed it under. Everything takes `now`, so it is tested without
 * a clock.
 */

import type { Day, Note } from "@/api";
import { daysFromToday, parseDay, parseInstant } from "@/format/time";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const two = (n: number) => String(n).padStart(2, "0");

/** `at`'s day on this phone, as the wire writes days: "2026-11-24". */
export function dayOf(at: Date): Day {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** A day's title in the diary. */
export function dayTitle(day: Day, now: Date = new Date()): string {
  const date = parseDay(day);
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const back = -daysFromToday(date, now);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  const weekday = weekdays[date.getDay()] ?? "";
  if (back > 1 && back < 6) return weekday;
  const month = months[date.getMonth()] ?? "";
  if (date.getFullYear() === now.getFullYear()) return `${weekday} ${date.getDate()} ${month}`;
  return `${date.getDate()} ${month} ${date.getFullYear()}`;
}

/** A note's time on this phone's clock: `7:15 AM`; empty when the server sent no time it can read. */
export function noteTime(note: Pick<Note, "at">): string {
  const at = parseInstant(note.at);
  if (at === null) return "";
  const hours = at.getHours();
  return `${hours % 12 === 0 ? 12 : hours % 12}:${two(at.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

/** A count as the app writes one: "20,000". */
export function count(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** What the editor says of a text `over` characters longer than the server takes, `most` being the most it takes. */
export function tooLong(over: number, most: number): string {
  const words = over === 1 ? "1 character" : `${count(over)} characters`;
  return `Too long to save: take out ${words} (a note holds ${count(most)} at most).`;
}

/** How close to the limit a note may come before the editor says how much room is left. */
export const NEAR_LIMIT = 1_000;

/** What the editor says of a text `length` units long, `most` being the most a note holds: null while far from it. */
export function roomLeft(length: number, most: number): string | null {
  const left = most - length;
  if (left < 0 || left > NEAR_LIMIT) return null;
  return left === 1 ? "1 character left" : `${count(left)} characters left`;
}

/** The problem shown when the server refused a note for good. */
export const notSaved = (why: string) => `A note wasn't saved: ${why}`;

/** Said beside a note the server refused, with why. */
export const refusedMark = (why: string) => `Not saved: ${why}. Change it to try again.`;

/** Said when the server is on older code, without the diary: nothing written is lost. */
export const olderServerText = "OpenSecond's server is on older code: the diary comes with its next update. Your notes wait on this phone.";

/** The diary with no notes, as the desktop app says it; `ember` is what the assistant is called. */
export const emptyText = (ember: string) =>
  `Write a quick note any time: a thought, what happened, an idea, a to-do. ${ember} reads them and adds a few lines each evening.`;

/** One line for a screen reader: a note's time, its words, whether it is sent, and why the server refused it. */
export function spokenNote(note: Pick<Note, "at" | "text">, unsent: boolean, refused: string | null): string {
  return [noteTime(note), note.text, unsent ? "not sent yet" : "", refused ? refusedMark(refused) : ""]
    .filter((part) => part !== "")
    .join(", ");
}
