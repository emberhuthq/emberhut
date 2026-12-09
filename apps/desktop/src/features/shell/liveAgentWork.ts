import { useMemo } from "react";
import type { AnchorThread, Issue, RoomRow, RunnerSession, TaskLiveEvent } from "@/api/types.ts";
import { applyTaskLiveOverlay } from "@/features/tasks/taskHierarchy.ts";
import { threadState } from "@/features/tasks/threadState.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

const EMPTY_ISSUES: readonly Issue[] = [];
const EMPTY_ROOMS: readonly RoomRow[] = [];
const EMPTY_SESSIONS: readonly RunnerSession[] = [];
const EMPTY_THREADS: readonly AnchorThread[] = [];

/** One piece of agent work running right now, wherever it lives. */
export interface LiveAgentWorkItem {
  id: string;
  /** The task it is, when it is one (a run on a device may have none). */
  taskId: number | null;
  /** The run on a device, when it is one with no task. */
  sessionId: string | null;
  /** The room it belongs to (never a thread room: the room the thread sits in). */
  roomId: number;
  roomName: string;
  title: string;
  planDone: number | null;
  planTotal: number | null;
  /** What it is doing now: the live line, else the active plan step. */
  step: string | null;
  since: string | null;
}

/** An assistant thread that belongs to a room: running, waiting or still to start. */
export interface RoomAgentThread {
  taskId: number;
  key: string;
  title: string;
  running: boolean;
  waiting: boolean;
  planDone: number | null;
  planTotal: number | null;
  step: string | null;
  updated: string;
  /** Just finished (ready for review, or done a moment ago): shown until cleared. */
  finished: boolean;
}

/** How long a finished thread stays on the island. */
export const FINISHED_SHOWN_MS = 30 * 60_000;

export interface LiveWorkInput {
  issues: readonly Issue[];
  sessions: readonly RunnerSession[];
  rooms: readonly RoomRow[];
  taskThreads?: readonly AnchorThread[] | null;
  taskLiveById?: Record<number, TaskLiveEvent>;
  mainName?: string;
}

function isOpen(issue: Pick<Issue, "status" | "section">): boolean {
  return issue.status !== "done" && issue.status !== "canceled" && issue.section !== "done" && issue.section !== "archived";
}

function isSessionRunning(session: Pick<RunnerSession, "status">): boolean {
  const s = session.status.toLowerCase();
  return s === "running" || s === "working" || s === "busy";
}

/** The room a thread room sits in, or the room itself when it is not a thread. */
function hostRoomId(roomId: number, roomsById: Map<number, RoomRow>): number {
  let id = roomId;
  for (let hops = 0; hops < 4; hops += 1) {
    const row = roomsById.get(id);
    if (!row || row.parent == null) return id;
    id = row.parent;
  }
  return id;
}

function mainRoomId(rooms: readonly RoomRow[]): number {
  return rooms.find((r) => r.id === 1)?.id ?? rooms.find((r) => !r.task && r.parent == null)?.id ?? 1;
}

/**
 * The room an assistant task belongs to: the room its thread sits in, else its project's room, else the main room.
 */
export function agentTaskRoomId(
  issue: Pick<Issue, "id" | "pid" | "threadRoom">,
  rooms: readonly RoomRow[],
  taskThreads?: readonly AnchorThread[] | null,
): number {
  const roomsById = new Map(rooms.map((r) => [r.id, r]));
  const threadRoom = issue.threadRoom ?? taskThreads?.find((t) => t.task === issue.id)?.room ?? rooms.find((r) => r.task === issue.id)?.id;
  // A thread room the state knows: the room it sits in. One it doesn't list says nothing about where it lives.
  if (threadRoom != null && roomsById.has(threadRoom)) return hostRoomId(threadRoom, roomsById);
  if (issue.pid != null) {
    const projectRoom = rooms.find((r) => !r.task && r.parent == null && r.project === issue.pid);
    if (projectRoom) return projectRoom.id;
  }
  return mainRoomId(rooms);
}

function roomName(roomId: number, rooms: readonly RoomRow[], mainName: string): string {
  return rooms.find((r) => r.id === roomId)?.name ?? (roomId === 1 ? mainName : `Room ${roomId}`);
}

/** Everything the assistant is running right now: live assistant tasks, then runs on devices no such task covers. */
export function collectLiveAgentWork(input: LiveWorkInput): LiveAgentWorkItem[] {
  const { sessions, rooms, taskThreads, taskLiveById = {}, mainName = "Main" } = input;
  const items: LiveAgentWorkItem[] = [];
  const covered = new Set<number>();
  const roomsById = new Map(rooms.map((r) => [r.id, r]));

  for (const raw of input.issues) {
    if (raw.owner !== "assistant") continue;
    const issue = applyTaskLiveOverlay(raw, taskLiveById[raw.id]);
    // One rule with the Task Thread: a run whose steps are all done is ready for review, not working.
    if (!isOpen(issue) || threadState(issue).state !== "running") continue;
    covered.add(issue.id);
    const roomId = agentTaskRoomId(issue, rooms, taskThreads);
    items.push({
      id: `task:${issue.id}`,
      taskId: issue.id,
      sessionId: null,
      roomId,
      roomName: roomName(roomId, rooms, mainName),
      title: issue.title,
      planDone: issue.plan && issue.plan.total > 0 ? issue.plan.done : null,
      planTotal: issue.plan && issue.plan.total > 0 ? issue.plan.total : null,
      step: issue.plan?.current?.title?.trim() || issue.live?.doing?.trim() || null,
      since: issue.live?.since ?? issue.live?.run?.started ?? null,
    });
  }

  const seenSessions = new Set<string>();
  for (const session of sessions) {
    if (seenSessions.has(session.id) || !isSessionRunning(session)) continue;
    seenSessions.add(session.id);
    if (session.tasks.some((t) => covered.has(t))) continue;
    const roomId = hostRoomId(session.room || mainRoomId(rooms), roomsById);
    const taskId = session.tasks[0] ?? null;
    items.push({
      id: `run:${session.id}`,
      taskId,
      sessionId: session.id,
      roomId,
      roomName: roomName(roomId, rooms, mainName),
      title: session.title,
      planDone: null,
      planTotal: null,
      step: session.doing?.trim() || session.statusLine?.trim() || null,
      since: session.since ?? null,
    });
  }

  return items;
}

/** The open assistant threads that belong to a room, running ones first, newest next. */
/**
 * A room's live agent threads, for its island: running, waiting on you, or just finished — never the backlog of
 * unstarted or paused work. Running first, then waiting, then finished; newest first within each.
 */
export function collectRoomAgentThreads(roomId: number, input: LiveWorkInput, limit = 12, nowMs = Date.now()): RoomAgentThread[] {
  const { rooms, taskThreads, taskLiveById = {} } = input;
  const out: RoomAgentThread[] = [];
  for (const raw of input.issues) {
    if (raw.owner !== "assistant" || raw.parent) continue;
    const issue = applyTaskLiveOverlay(raw, taskLiveById[raw.id]);
    const { state, complete } = threadState(issue);
    const doneAt = Date.parse(issue.doneAt ?? issue.updated);
    const finished =
      (state === "ready" && complete) || (issue.status === "done" && Number.isFinite(doneAt) && nowMs - doneAt < FINISHED_SHOWN_MS);
    if (state !== "running" && state !== "waiting" && !finished) continue;
    if (agentTaskRoomId(issue, rooms, taskThreads) !== roomId) continue;
    const thread = taskThreads?.find((t) => t.task === issue.id);
    const planTotal = issue.plan?.total ?? thread?.planTotal ?? null;
    out.push({
      taskId: issue.id,
      key: issue.key,
      title: issue.title,
      running: state === "running",
      waiting: state === "waiting",
      finished,
      planDone: planTotal ? (issue.plan?.done ?? thread?.planDone ?? null) : null,
      planTotal: planTotal || null,
      step: issue.plan?.current?.title?.trim() || issue.live?.doing?.trim() || null,
      updated: issue.updated,
    });
  }
  const rank = (t: RoomAgentThread) => (t.running ? 0 : t.waiting ? 1 : 2);
  out.sort((a, b) => rank(a) - rank(b) || b.updated.localeCompare(a.updated));
  return out.slice(0, limit);
}

/** A step as the pill shows it: a leading "Running:" adds nothing next to "1 working". */
function pillStep(step: string | null | undefined): string {
  return (step ?? "").replace(/^\s*running:/i, "").trim();
}

/** The label the pill shows: "2 working", or "1 working · <step>" when there is one. */
export function livePillLabel(items: readonly LiveAgentWorkItem[], maxStep = 28): string {
  if (items.length === 0) return "";
  if (items.length === 1) {
    const step = pillStep(items[0]?.step);
    if (step) return `1 working · ${step.length > maxStep ? `${step.slice(0, maxStep - 1).trimEnd()}…` : step}`;
  }
  return `${items.length} working`;
}

function useLiveWorkInput(): LiveWorkInput {
  const issues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);
  const sessions = useWorkspace((s) => s.state?.sessions ?? EMPTY_SESSIONS);
  const mySessions = useWorkspace((s) => s.state?.mySessions ?? EMPTY_SESSIONS);
  const rooms = useWorkspace((s) => s.state?.rooms ?? EMPTY_ROOMS);
  const taskThreads = useWorkspace((s) => s.state?.taskThreads ?? EMPTY_THREADS);
  const taskLiveById = useWorkspace((s) => s.taskLiveById);
  const mainName = useWorkspace((s) => s.state?.emberName?.name?.trim() || "Main");
  return useMemo(
    () => ({ issues, sessions: [...sessions, ...mySessions], rooms, taskThreads, taskLiveById, mainName }),
    [issues, mainName, mySessions, rooms, sessions, taskLiveById, taskThreads],
  );
}

/** The agent work running right now, from the workspace state. */
export function useLiveAgentWork(): LiveAgentWorkItem[] {
  const input = useLiveWorkInput();
  return useMemo(() => collectLiveAgentWork(input), [input]);
}

/** A room's own assistant threads, from the workspace state. */
export function useRoomAgentThreads(roomId: number): RoomAgentThread[] {
  const input = useLiveWorkInput();
  return useMemo(() => collectRoomAgentThreads(roomId, input), [input, roomId]);
}

/**
 * The room the open page belongs to in the sidebar: an assistant's task thread (or a run on a device) lives in its room;
 * the person's own tasks live in Tasks (null).
 */
export function useNavRoom(): number | null {
  const route = useWorkspace((s) => s.route);
  const input = useLiveWorkInput();
  return useMemo(() => {
    if (route.kind === "task") {
      const issue = input.issues.find((i) => i.id === route.taskId);
      return issue && issue.owner !== "owner" ? agentTaskRoomId(issue, input.rooms, input.taskThreads) : null;
    }
    if (route.kind === "session") {
      const room = input.sessions.find((s) => s.id === route.sessionId)?.room;
      return room ? (input.rooms.find((r) => r.id === room)?.parent ?? room) : null;
    }
    return null;
  }, [input, route]);
}
