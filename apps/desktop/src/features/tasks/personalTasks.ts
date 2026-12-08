import type { Issue, Project, RoomRow } from "@/api/types.ts";

/** The four calm lenses over the person's own list. */
export type PersonalView = "today" | "upcoming" | "anytime" | "done";

export type Effort = "S" | "M" | "L";

export const EFFORTS: readonly Effort[] = ["S", "M", "L"];

/** How a deadline pill reads: warm only when it is due today or already late. */
export type DeadlineTone = "overdue" | "today" | "upcoming";

export interface UpcomingGroup {
  day: string;
  tasks: Issue[];
}

export interface PersonalBuckets {
  today: Issue[];
  upcoming: UpcomingGroup[];
  anytime: Issue[];
  done: Issue[];
}

/** A task in Tasks is always the person's own; work for the assistant lives in its Room. */
export function isPersonalTask(issue: Pick<Issue, "owner">): boolean {
  return issue.owner === "owner";
}

export function isClosedTask(issue: Pick<Issue, "status" | "section">): boolean {
  return issue.status === "done" || issue.status === "canceled" || issue.section === "done" || issue.section === "archived";
}

/** The open personal tasks: the number the sidebar's Tasks row shows. */
export function openPersonalTasks<T extends Pick<Issue, "owner" | "status" | "section">>(issues: readonly T[]): T[] {
  return issues.filter((i) => isPersonalTask(i) && !isClosedTask(i));
}

/** The day a task is pinned to: its deadline, else its due day, else its decide-by day. */
export function taskDay(issue: Pick<Issue, "deadline" | "due" | "decideBy">): string | null {
  return issue.deadline ?? issue.due ?? issue.decideBy ?? null;
}

export function deadlineTone(day: string, today: string): DeadlineTone {
  if (day < today) return "overdue";
  if (day === today) return "today";
  return "upcoming";
}

/** The S / M / L effort a size names, or null when it names none. */
export function effortOf(size: string | null | undefined): Effort | null {
  const s = size?.trim().toUpperCase();
  if (!s) return null;
  if (s === "S" || s === "XS" || s === "SMALL") return "S";
  if (s === "M" || s === "MEDIUM") return "M";
  if (s === "L" || s === "XL" || s === "LARGE") return "L";
  return null;
}

function byPriorityThenTitle(a: Issue, b: Issue): number {
  return a.priority - b.priority || a.title.localeCompare(b.title);
}

/**
 * Sorts the person's tasks into Today (pinned, due today or late), Upcoming (a later day, grouped by day), Anytime
 * (open, no day) and Done (newest first). Anything not the person's own is left out.
 */
export function bucketPersonalTasks(issues: readonly Issue[], today: string): PersonalBuckets {
  const todayList: Issue[] = [];
  const upcomingByDay = new Map<string, Issue[]>();
  const anytime: Issue[] = [];
  const done: Issue[] = [];

  for (const issue of issues) {
    if (!isPersonalTask(issue) || issue.parent) continue;
    if (isClosedTask(issue)) {
      if (issue.section !== "archived" && issue.status !== "canceled") done.push(issue);
      continue;
    }
    const day = taskDay(issue);
    if (issue.today || (day && day <= today)) {
      todayList.push(issue);
    } else if (day) {
      const list = upcomingByDay.get(day);
      if (list) list.push(issue);
      else upcomingByDay.set(day, [issue]);
    } else {
      anytime.push(issue);
    }
  }

  // Late first, then today's, each by priority.
  todayList.sort((a, b) => {
    const da = taskDay(a) ?? today;
    const db = taskDay(b) ?? today;
    return da.localeCompare(db) || byPriorityThenTitle(a, b);
  });
  anytime.sort(byPriorityThenTitle);
  done.sort((a, b) => (b.doneAt ?? b.updated).localeCompare(a.doneAt ?? a.updated));
  const upcoming = [...upcomingByDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, tasks]) => ({ day, tasks: tasks.sort(byPriorityThenTitle) }));

  return { today: todayList, upcoming, anytime, done };
}

export function bucketCount(buckets: PersonalBuckets, view: PersonalView): number {
  if (view === "upcoming") return buckets.upcoming.reduce((n, g) => n + g.tasks.length, 0);
  return buckets[view].length;
}

/** A heading for an Upcoming day: Tomorrow, a weekday this week, else the date. */
export function upcomingDayLabel(day: string, today: string): string {
  const a = Date.parse(`${day}T12:00:00Z`);
  const b = Date.parse(`${today}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return day;
  const delta = Math.round((a - b) / 86_400_000);
  const date = new Date(a);
  if (delta === 1) return "Tomorrow";
  if (delta > 1 && delta < 7) return date.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The project a task belongs to, by its id first and its name second. */
export function projectOf(issue: Pick<Issue, "pid" | "project">, projects: readonly Project[]): Project | null {
  if (issue.pid != null) {
    const byId = projects.find((p) => p.id === issue.pid);
    if (byId) return byId;
  }
  if (issue.project) return projects.find((p) => p.name === issue.project) ?? null;
  return null;
}

/** The Rooms work can be handed to: the main room and the plain rooms (not threads, not archived). */
export function handoffRooms(rooms: readonly RoomRow[]): RoomRow[] {
  return rooms.filter((r) => !r.task && r.parent == null && r.status !== "archived");
}

/** Where a hand-off goes by default: the room of the task's project, else the main room. */
export function defaultHandoffRoom(issue: Pick<Issue, "pid">, rooms: readonly RoomRow[]): number {
  const candidates = handoffRooms(rooms);
  if (issue.pid != null) {
    const projectRoom = candidates.find((r) => r.project === issue.pid);
    if (projectRoom) return projectRoom.id;
  }
  return candidates.find((r) => r.id === 1)?.id ?? candidates[0]?.id ?? 1;
}

/** The message the room receives when the person hands a task over. */
export function handoffMessage(issue: Pick<Issue, "key" | "title" | "body">, note: string, emberName: string): string {
  const lines = [`${emberName}, please take this one over from my list: **${issue.title}** (${issue.key}).`];
  const cleanNote = note.trim();
  if (cleanNote) lines.push("", cleanNote);
  else if (issue.body?.trim()) lines.push("", issue.body.trim());
  return lines.join("\n");
}

/** An ISO day moved by whole days. */
export function addDays(day: string, days: number): string {
  const ts = Date.parse(`${day}T12:00:00Z`);
  if (!Number.isFinite(ts)) return day;
  return new Date(ts + days * 86_400_000).toISOString().slice(0, 10);
}

/** The Monday after a day (a week out when the day is a Monday). */
export function nextMonday(day: string): string {
  const ts = Date.parse(`${day}T12:00:00Z`);
  if (!Number.isFinite(ts)) return day;
  const weekday = new Date(ts).getUTCDay();
  return addDays(day, (8 - weekday) % 7 || 7);
}

export type DateChoice = "today" | "tomorrow" | "next_week" | "none";

export function dayForChoice(choice: DateChoice, today: string): string | null {
  switch (choice) {
    case "today":
      return today;
    case "tomorrow":
      return addDays(today, 1);
    case "next_week":
      return nextMonday(today);
    default:
      return null;
  }
}

/** A deadline pill's words: Today, Tomorrow, Yesterday, "3d late", a weekday this week, else the short date. */
export function deadlineLabel(day: string, today: string): string {
  const a = Date.parse(`${day}T12:00:00Z`);
  const b = Date.parse(`${today}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return day;
  const delta = Math.round((a - b) / 86_400_000);
  if (delta === 0) return "Today";
  if (delta === 1) return "Tomorrow";
  if (delta === -1) return "Yesterday";
  if (delta < -1) return `${-delta}d late`;
  const date = new Date(a);
  if (delta < 7) return date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
