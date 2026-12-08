import { ASSISTANT, type EmberhutState, type TaskStatus } from "@/api";
import { parseInstant } from "@/format/time";
import { planComplete, threadState } from "@/features/tasks/threadState";

// A room's live agent work, for the island floating at its top: what runs now, what waits on you, and what has just
// finished. Never the backlog: a thread that is not started or paused stays off the island.

export interface RoomThread {
  task: number;
  key: string;
  title: string;
  status: TaskStatus;
  /** Running now. */
  running: boolean;
  /** Waiting on you. */
  waiting: boolean;
  /** Just finished: ready for your review, or done in the last half hour. */
  finished: boolean;
  /** What it is on now: the plan's current step, else its run's title. */
  step: string | null;
  planDone: number | null;
  planTotal: number | null;
  /** The thread room to open, when the task has one. */
  threadRoom: number | null;
  lastAt: Date | null;
}

/** How long a thread marked done stays on the island. */
export const FINISHED_MS = 30 * 60_000;

/**
 * The live agent threads of `room` (its anchored task threads and your ember's tasks whose thread lives under it): running
 * ones first, then those waiting on you, then the just finished, newest first in each. Empty: the island hides.
 */
export function roomThreads(state: EmberhutState | undefined, room: number, now: Date = new Date()): RoomThread[] {
  if (!state) return [];
  const rooms = state.rooms ?? [];
  const issues = new Map((state.issues ?? []).map((t) => [t.id, t]));
  const inRoom = (id: number | null | undefined): boolean => {
    if (id == null) return false;
    if (id === room) return true;
    return rooms.find((r) => r.id === id)?.parent === room;
  };
  const out = new Map<number, RoomThread>();
  for (const t of state.taskThreads ?? []) {
    if (!inRoom(t.room)) continue;
    const issue = issues.get(t.task);
    if (issue && issue.owner !== ASSISTANT) continue;
    const state = issue ? threadState(issue) : null;
    const status = issue?.status ?? t.status;
    out.set(t.task, {
      task: t.task,
      key: t.key,
      title: issue?.title ?? t.title,
      status,
      running: state ? state === "running" : t.status === "working" && t.live === "running",
      waiting: status === "waiting",
      finished: issue ? state === "ready" && planComplete(issue) : Boolean(t.planTotal) && (t.planDone ?? 0) >= (t.planTotal ?? 0),
      step: issue?.plan?.current?.title?.trim() || issue?.live?.run?.title?.trim() || null,
      planDone: issue?.plan?.total ? issue.plan.done : (t.planDone ?? null),
      planTotal: issue?.plan?.total ? issue.plan.total : (t.planTotal ?? null),
      threadRoom: t.room === room ? null : t.room,
      lastAt: parseInstant(t.lastAt ?? issue?.updated ?? null),
    });
  }
  for (const issue of issues.values()) {
    if (issue.owner !== ASSISTANT || out.has(issue.id) || !inRoom(issue.threadRoom)) continue;
    out.set(issue.id, {
      task: issue.id,
      key: issue.key,
      title: issue.title,
      status: issue.status,
      running: threadState(issue) === "running",
      waiting: issue.status === "waiting",
      finished: threadState(issue) === "ready" && planComplete(issue),
      step: issue.plan?.current?.title?.trim() || issue.live?.run?.title?.trim() || null,
      planDone: issue.plan?.total ? issue.plan.done : null,
      planTotal: issue.plan?.total ? issue.plan.total : null,
      threadRoom: issue.threadRoom === room ? null : (issue.threadRoom ?? null),
      lastAt: parseInstant(issue.updated),
    });
  }
  const doneLately = (t: RoomThread) => t.status === "done" && t.lastAt !== null && now.getTime() - t.lastAt.getTime() <= FINISHED_MS;
  const rank = (t: RoomThread) => (t.running ? 0 : t.waiting ? 1 : 2);
  return [...out.values()]
    .map((t) => (doneLately(t) ? { ...t, finished: true } : t.status === "done" ? { ...t, finished: false } : t))
    .filter((t) => t.status !== "canceled" && (t.running || t.waiting || t.finished))
    .sort((a, b) => rank(a) - rank(b) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
}

/** The island's summary line: "2 working · 3 threads". */
export function roomThreadsLine(threads: readonly RoomThread[]): string {
  const running = threads.filter((t) => t.running).length;
  const count = `${threads.length} ${threads.length === 1 ? "thread" : "threads"}`;
  return running > 0 ? `${running} working · ${count}` : count;
}

/** A thread's line on the island: "3/7 · Write component tests", "2/4 · Waiting on you". */
export function roomThreadStep(t: RoomThread): string {
  const plan = t.planTotal ? `${t.planDone ?? 0}/${t.planTotal}` : null;
  const words = t.waiting ? "Waiting on you" : t.running ? (t.step ?? "Working") : t.status === "done" ? "Done" : "Ready for review";
  return plan ? `${plan} · ${words}` : words;
}

/** The island's dot: amber when a thread waits on you, indigo while one runs, else quiet. */
export function roomIslandTone(threads: readonly RoomThread[]): "waiting" | "working" | "idle" {
  if (threads.some((t) => t.waiting)) return "waiting";
  if (threads.some((t) => t.running)) return "working";
  return "idle";
}

/** A live thread's key on the island: `r:<id>` while it runs, `w:<id>` while it waits on you. Finished ones have none. */
export function liveKey(t: RoomThread): string | null {
  return t.running ? `r:${t.task}` : t.waiting ? `w:${t.task}` : null;
}

/** The live keys of a room's threads. */
export function liveKeys(threads: readonly RoomThread[]): string[] {
  return threads.map(liveKey).filter((k): k is string => k !== null);
}
