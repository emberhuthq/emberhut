import { OWNER, type Day, type OpenSecondState, type Goal, type Issue, type Project, type RoomRow } from "@/api";
import { daysFromToday, deadlineText, parseDay, parseInstant, shortDate, weekday } from "@/format/time";
import type { GoalPalette } from "@/theme";

// Your own tasks, as the Tasks tab lists them: only the ones you do yourself (owner "owner"), never your ember's work,
// in four calm views: Today, Upcoming, Anytime and Done.

/** The Tasks tab's four views. */
export type PersonalView = "today" | "upcoming" | "anytime" | "done";

export const PERSONAL_VIEWS: readonly { value: PersonalView; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "upcoming", label: "Upcoming" },
  { value: "anytime", label: "Anytime" },
  { value: "done", label: "Done" },
];

/** The efforts a personal task can have. */
export const EFFORTS = ["S", "M", "L"] as const;
export type Effort = (typeof EFFORTS)[number];

export const isPersonal = (task: Pick<Issue, "owner">): boolean => task.owner === OWNER;

const isOpenStatus = (task: Issue): boolean => task.status === "todo" || task.status === "working" || task.status === "waiting";

/** The day a personal task is for: its deadline, else its due day, else when it should be decided. */
export function dayOf(task: Pick<Issue, "deadline" | "due" | "decideBy">): Day | null {
  return task.deadline ?? task.due ?? task.decideBy ?? null;
}

/** Today as a calendar day ("2026-12-08"), in the phone's own time zone. */
export function todayDay(now: Date = new Date()): Day {
  return dayAfter(0, now);
}

/** `days` from today as a calendar day: 1 tomorrow, 7 a week on. */
export function dayAfter(days: number, now: Date = new Date()): Day {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  return `${at.getFullYear()}-${mm}-${dd}`;
}

/** Your open top-level tasks, without the ones just acted on. */
export function openPersonalTasks(issues: readonly Issue[] | null | undefined, gone: ReadonlySet<number> = new Set()): Issue[] {
  return (issues ?? []).filter((t) => isPersonal(t) && t.parent == null && isOpenStatus(t) && !gone.has(t.id));
}

/** How many of your own tasks are open: the Tasks tab's count. */
export function openPersonalCount(state: Pick<OpenSecondState, "issues"> | undefined, gone?: ReadonlySet<number>): number {
  return openPersonalTasks(state?.issues, gone).length;
}

export interface UpcomingDay {
  day: Day;
  /** "Tomorrow", "Fri", "3 Jan". */
  label: string;
  tasks: Issue[];
}

export interface PersonalLists {
  /** Pinned for today, due today, or overdue: overdue first, then by priority. */
  today: Issue[];
  /** Future days, nearest first, each with its tasks. */
  upcoming: UpcomingDay[];
  /** Open with no day: the backlog. */
  anytime: Issue[];
}

const byPriority = (a: Issue, b: Issue): number => (a.priority || 9) - (b.priority || 9) || a.id - b.id;

/** Your open tasks sorted into Today, Upcoming (grouped by day) and Anytime. Each task lands in exactly one. */
export function personalLists(open: readonly Issue[], now: Date = new Date()): PersonalLists {
  const today: { task: Issue; days: number }[] = [];
  const later = new Map<Day, Issue[]>();
  const anytime: Issue[] = [];
  for (const task of open) {
    const date = parseDay(dayOf(task));
    const days = date ? daysFromToday(date, now) : null;
    if (task.today || (days !== null && days <= 0)) {
      today.push({ task, days: days ?? 0 });
    } else if (days !== null) {
      const day = dayAfter(days, now);
      later.set(day, [...(later.get(day) ?? []), task]);
    } else {
      anytime.push(task);
    }
  }
  return {
    today: today.sort((a, b) => a.days - b.days || byPriority(a.task, b.task)).map((t) => t.task),
    upcoming: [...later.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, tasks]) => ({ day, label: upcomingLabel(day, now), tasks: tasks.sort(byPriority) })),
    anytime: anytime.sort(byPriority),
  };
}

function upcomingLabel(day: Day, now: Date): string {
  const date = parseDay(day);
  if (!date) return day;
  const days = daysFromToday(date, now);
  if (days === 1) return "Tomorrow";
  return days < 7 ? `${weekday(date)} · ${shortDate(date)}` : shortDate(date);
}

/** Your finished tasks, the newest first. */
export function donePersonal(tasks: readonly Issue[] | null | undefined): Issue[] {
  const doneAt = (t: Issue) => parseInstant(t.doneAt ?? t.updated)?.getTime() ?? 0;
  return (tasks ?? []).filter((t) => isPersonal(t) && t.status === "done").sort((a, b) => doneAt(b) - doneAt(a));
}

/** Only the tasks in `project` ("all": every one; null: the ones in no project). */
export function inProject(tasks: readonly Issue[], project: number | null | "all"): Issue[] {
  return project === "all" ? [...tasks] : tasks.filter((t) => (t.pid ?? null) === project);
}

/** The projects your open tasks are in, in the state's order: the Anytime filter's choices. */
export function projectsOf(tasks: readonly Issue[], projects: readonly Project[] | null | undefined): Project[] {
  const used = new Set(tasks.flatMap((t) => (t.pid != null ? [t.pid] : [])));
  return (projects ?? []).filter((p) => used.has(p.id));
}

export type DeadlineTone = "warm" | "quiet";

export interface DeadlinePill {
  label: string;
  /** Warm only when it is due today or already late; otherwise quiet. */
  tone: DeadlineTone;
}

/** A task's compact deadline pill: "Today", "2d late", "Tomorrow", "Fri"; none without a day or once it's done. */
export function deadlinePill(task: Issue, now: Date = new Date()): DeadlinePill | null {
  if (task.status === "done") return null;
  const date = parseDay(dayOf(task));
  if (!date) return task.today ? { label: "Today", tone: "warm" } : null;
  const days = daysFromToday(date, now);
  return { label: deadlineText(date, now), tone: days <= 0 ? "warm" : "quiet" };
}

/** A task's effort as one letter (S, M, L), or none: XL reads as L. */
export function effortOf(task: Pick<Issue, "size">): Effort | null {
  const size = task.size?.trim().toUpperCase();
  if (!size) return null;
  if (size === "XL") return "L";
  return (EFFORTS as readonly string[]).includes(size) ? (size as Effort) : null;
}

/** The room a task goes to when you hand it off: its project's own room, else Main. */
export function defaultHandoffRoom(task: Pick<Issue, "pid">, rooms: readonly RoomRow[] | null | undefined, main: number): number {
  if (task.pid != null) {
    const room = (rooms ?? []).find((r) => r.project === task.pid && r.task == null);
    if (room) return room.id;
  }
  return main;
}

/** The rooms a task can be handed off to: Main first, then the other open rooms, never a task's own thread. */
export function handoffRooms(rooms: readonly RoomRow[] | null | undefined, main: number): RoomRow[] {
  const open = (rooms ?? []).filter((r) => r.task == null && r.parent == null && r.status !== "archived");
  return [...open.filter((r) => r.id === main), ...open.filter((r) => r.id !== main)];
}

/** What you send into the room when you hand a task off: what it is and, when you wrote one, your note. */
export function handoffMessage(task: Pick<Issue, "key" | "title" | "body">, note: string, ember: string): string {
  const lines = [`${ember}, please take this one off my list: “${task.title}” (${task.key}).`];
  const clean = note.trim();
  if (clean) lines.push("", clean);
  else if (task.body?.trim()) lines.push("", task.body.trim());
  return lines.join("\n");
}

/** A project's dot: its goal's colour by the goal's rank, gray when it serves no goal. */
export function projectDot(
  project: Pick<Project, "goal"> | undefined,
  goals: readonly Goal[] | null | undefined,
  palette: GoalPalette,
): string {
  const goal = project?.goal != null ? (goals ?? []).find((g) => g.id === project.goal) : undefined;
  if (!goal || palette.ranks.length === 0) return palette.none;
  return palette.ranks[(Math.max(goal.rank, 1) - 1) % palette.ranks.length] ?? palette.none;
}
