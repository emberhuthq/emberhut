import { ASSISTANT, type AnchorThread, type EmberhutState, type Issue, type RoomRow, type RunnerSession } from "@/api";
import { parseInstant, span } from "@/format/time";

// What your ember is working on right now, across every room: the running work behind the header's live pill. Only work
// that is running counts; at rest there is nothing, and the pill is gone.

export interface LiveWorkItem {
  /** Stable across refreshes: "task:12" or "session:r-ab". */
  key: string;
  kind: "task" | "session";
  /** The task it is, or the task a run works on. */
  task: number | null;
  /** A run with no task: its session, for its transcript. */
  session: string | null;
  title: string;
  /** The room it belongs to (a task thread's parent room, never the thread itself), when known. */
  room: number | null;
  roomName: string | null;
  /** The thread to jump into, when the task has one. */
  threadRoom: number | null;
  planDone: number | null;
  planTotal: number | null;
  /** What it is doing now: the plan's current step, else the run's own line. */
  step: string | null;
  since: Date | null;
}

const isOpen = (t: Issue): boolean => t.status === "todo" || t.status === "working" || t.status === "waiting";

/** An assistant task with a run going on it now. */
export function isRunningAgentTask(task: Issue): boolean {
  return task.owner === ASSISTANT && isOpen(task) && (task.live?.state === "running" || task.section === "running");
}

/** A room as the user knows it: a task thread's parent room, else the room itself. */
function homeRoom(id: number | null | undefined, rooms: readonly RoomRow[]): RoomRow | null {
  if (id == null) return null;
  const room = rooms.find((r) => r.id === id);
  if (!room) return null;
  if (room.parent != null) return rooms.find((r) => r.id === room.parent) ?? room;
  return room;
}

function threadOf(task: Issue, threads: readonly AnchorThread[], rooms: readonly RoomRow[]): number | null {
  return task.threadRoom ?? threads.find((t) => t.task === task.id)?.room ?? rooms.find((r) => r.task === task.id)?.id ?? null;
}

function projectRoom(task: Issue, rooms: readonly RoomRow[]): number | null {
  if (task.pid == null) return null;
  return rooms.find((r) => r.project === task.pid && r.task == null)?.id ?? null;
}

function sessionsOf(state: EmberhutState): RunnerSession[] {
  const seen = new Set<string>();
  const out: RunnerSession[] = [];
  for (const s of [...(state.sessions ?? []), ...(state.mySessions ?? [])]) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

/**
 * Every piece of agent work running now: your ember's running tasks, then runs on your devices that no running task
 * already covers. Your own tasks never count, nor anything waiting, queued or finished.
 */
export function liveWork(state: EmberhutState | undefined): LiveWorkItem[] {
  if (!state) return [];
  const rooms = state.rooms ?? [];
  const threads = state.taskThreads ?? [];
  const items: LiveWorkItem[] = [];
  const covered = new Set<number>();
  for (const task of state.issues ?? []) {
    if (!isRunningAgentTask(task)) continue;
    covered.add(task.id);
    const thread = threadOf(task, threads, rooms);
    const room = homeRoom(thread ?? projectRoom(task, rooms), rooms);
    const plan = task.plan && task.plan.total > 0 ? task.plan : null;
    items.push({
      key: `task:${task.id}`,
      kind: "task",
      task: task.id,
      session: null,
      title: task.title,
      room: room?.id ?? null,
      roomName: room?.name ?? null,
      threadRoom: thread,
      planDone: plan?.done ?? null,
      planTotal: plan?.total ?? null,
      step: plan?.current?.title ?? task.live?.run?.title ?? null,
      since: parseInstant(task.live?.run?.started ?? task.live?.since ?? null),
    });
  }
  for (const s of sessionsOf(state)) {
    if (s.status !== "running") continue;
    if (s.tasks.some((id) => covered.has(id))) continue;
    const room = homeRoom(s.room, rooms);
    items.push({
      key: `session:${s.id}`,
      kind: "session",
      task: s.tasks[0] ?? null,
      session: s.id,
      title: s.title,
      room: room?.id ?? null,
      roomName: room?.name ?? null,
      threadRoom: null,
      planDone: null,
      planTotal: null,
      step: s.doing ?? s.statusLine ?? null,
      since: parseInstant(s.since),
    });
  }
  return items;
}

/** `text` cut to `most` characters with an ellipsis. */
export function truncate(text: string, most: number): string {
  const clean = text.trim();
  return clean.length <= most ? clean : `${clean.slice(0, Math.max(most - 1, 1)).trimEnd()}…`;
}

/** The pill's words: none at rest; "1 working · <step>" for one; "3 working" for more. */
export function liveWorkLabel(items: readonly LiveWorkItem[], stepChars = 22): string | null {
  if (items.length === 0) return null;
  const only = items.length === 1 ? items[0] : undefined;
  // A leading "Running:" adds nothing next to "1 working".
  const step = only?.step?.replace(/^\s*running:/i, "").trim();
  if (step) return `1 working · ${truncate(step, stepChars)}`;
  return `${items.length} working`;
}

/** A row's second line: "Main · 3/7 · Writing the tests · 12 min". */
export function liveWorkLine(item: LiveWorkItem, now: Date = new Date()): string {
  const parts: string[] = [];
  if (item.planTotal) parts.push(`${item.planDone ?? 0}/${item.planTotal}`);
  if (item.step) parts.push(item.step);
  if (item.since) parts.push(span(item.since, now));
  return parts.join(" · ");
}
