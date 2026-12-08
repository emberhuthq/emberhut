import { ASSISTANT, type EmberhutState, type TaskStatus } from "@/api";
import { parseInstant } from "@/format/time";

// A room's own agent threads: what your ember works on in this room, for the "Active in this room" strip at its top.

export interface RoomThread {
  task: number;
  key: string;
  title: string;
  status: TaskStatus;
  /** Running now. */
  running: boolean;
  planDone: number | null;
  planTotal: number | null;
  /** The thread room to open, when the task has one. */
  threadRoom: number | null;
  lastAt: Date | null;
}

/** How long a finished thread stays in the strip. */
export const RECENT_MS = 24 * 3_600_000;

const isOpen = (status: TaskStatus): boolean => status === "todo" || status === "working" || status === "waiting";

/**
 * The agent threads of `room`: its anchored task threads and your ember's tasks whose thread lives under it, open ones and
 * those finished in the last day. Running first, then open, then the most recent. Empty: the strip hides.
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
    const running = issue ? issue.live?.state === "running" || issue.section === "running" : t.status === "working" && Boolean(t.live);
    out.set(t.task, {
      task: t.task,
      key: t.key,
      title: issue?.title ?? t.title,
      status: issue?.status ?? t.status,
      running,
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
      running: issue.live?.state === "running" || issue.section === "running",
      planDone: issue.plan?.total ? issue.plan.done : null,
      planTotal: issue.plan?.total ? issue.plan.total : null,
      threadRoom: issue.threadRoom === room ? null : (issue.threadRoom ?? null),
      lastAt: parseInstant(issue.updated),
    });
  }
  const recent = (t: RoomThread) => isOpen(t.status) || (t.lastAt !== null && now.getTime() - t.lastAt.getTime() <= RECENT_MS);
  const rank = (t: RoomThread) => (t.running ? 0 : isOpen(t.status) ? 1 : 2);
  return [...out.values()]
    .filter((t) => t.status !== "canceled" && recent(t))
    .sort((a, b) => rank(a) - rank(b) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
}

/** The strip's heading line: "2 working · 3 threads". */
export function roomThreadsLine(threads: readonly RoomThread[]): string {
  const running = threads.filter((t) => t.running).length;
  const count = `${threads.length} ${threads.length === 1 ? "thread" : "threads"}`;
  return running > 0 ? `${running} working · ${count}` : count;
}
