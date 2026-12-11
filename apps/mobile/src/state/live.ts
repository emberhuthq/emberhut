import { createStore } from "zustand/vanilla";
import type {
  Live,
  LiveActivityGroup,
  LiveDelta,
  LivePlanEvent,
  LivePlanItem,
  LiveSnapshot,
  LiveStep,
  LiveStepEvent,
  LiveSubagent,
  LiveSubagentEvent,
  LiveThink,
  RoomContextUsage,
} from "@/api";

export interface LiveState {
  /** Each room's live line from its stream; null when OpenSecond isn't working there. */
  byRoom: Record<number, Live | null>;
  /** The room's stream is connected: its line is current, not the last poll's. */
  following: Record<number, boolean>;
  /** Monotonically bumped per room when `doing` changes text (keys crossfade transitions). */
  doingSeq: Record<number, number>;
  /** Optional current thinking section heading per room. */
  thinkingHeading: Record<number, string | null>;
  /** Message id most recently handed off atomically from a live turn to persisted chat. */
  handedOffId: Record<number, number | null>;
  /** Highest server turn id known to have ended per room. */
  lastEndedTurn: Record<number, number>;
  set: (room: number, live: Live | null) => void;
  setFollowing: (room: number, following: boolean) => void;
  applySnapshot: (room: number, snapshot: LiveSnapshot) => void;
  applyDelta: (room: number, delta: LiveDelta) => void;
  applyThink: (room: number, think: LiveThink) => void;
  applyStep: (room: number, step: LiveStepEvent) => void;
  applyPlan: (room: number, plan: LivePlanEvent) => void;
  applySubagent: (room: number, event: LiveSubagentEvent) => void;
  handOff: (room: number, turn: number | null | undefined, messageId: number) => boolean;
  endTurn: (room: number, turn: number) => void;
}

function emptyLive(turn: number): Live {
  return {
    text: "",
    doing: null,
    steps: [],
    thinking: null,
    thinkingHeading: null,
    plan: [],
    groups: [],
    subagents: [],
    startedAt: new Date().toISOString(),
    turn,
  };
}

function mergeTurnBase(prev: Live | null | undefined, turn: number): Live {
  return prev && (prev.turn === undefined || prev.turn === null || prev.turn === turn) ? prev : emptyLive(turn);
}

export function createLiveStore() {
  return createStore<LiveState>()((set) => ({
    byRoom: {},
    following: {},
    doingSeq: {},
    thinkingHeading: {},
    handedOffId: {},
    lastEndedTurn: {},
    set: (room, live) =>
      set((s) => {
        const prev = s.byRoom[room] ?? null;
        if (sameLive(prev, live)) return s;
        const seq = s.doingSeq[room] ?? 1;
        const doingChanged = (prev?.doing ?? null) !== (live?.doing ?? null);
        const nextHeading =
          live === null ? null : live.thinkingHeading !== undefined ? (live.thinkingHeading ?? null) : (s.thinkingHeading[room] ?? null);
        return {
          byRoom: { ...s.byRoom, [room]: live },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
          thinkingHeading: { ...s.thinkingHeading, [room]: nextHeading },
        };
      }),
    setFollowing: (room, following) =>
      set((s) => ({
        following: { ...s.following, [room]: following },
        byRoom: following ? s.byRoom : { ...s.byRoom, [room]: null },
        thinkingHeading: following ? s.thinkingHeading : { ...s.thinkingHeading, [room]: null },
      })),
    applySnapshot: (room, snapshot) =>
      set((s) => {
        const prev = s.byRoom[room] ?? null;
        const raw = snapshot.live;
        const next: Live | null =
          raw === null
            ? null
            : prev && (raw.turn == null || prev.turn == null || prev.turn === raw.turn)
              ? {
                  ...raw,
                  text: raw.text.length >= prev.text.length ? raw.text : prev.text,
                  thinking:
                    (raw.thinking?.length ?? 0) >= (prev.thinking?.length ?? 0)
                      ? (raw.thinking ?? prev.thinking ?? null)
                      : (prev.thinking ?? null),
                  thinkingHeading: raw.thinkingHeading ?? prev.thinkingHeading ?? s.thinkingHeading[room] ?? null,
                  startedAt: raw.startedAt ?? prev.startedAt,
                  plan: raw.plan && raw.plan.length > 0 ? raw.plan : (prev.plan ?? []),
                  groups: raw.groups && raw.groups.length > 0 ? raw.groups : (prev.groups ?? []),
                  subagents: raw.subagents && raw.subagents.length > 0 ? raw.subagents : (prev.subagents ?? []),
                  context: raw.context !== undefined ? raw.context : (prev.context ?? null),
                }
              : raw;
        if (sameLive(prev, next)) return s;
        const seq = s.doingSeq[room] ?? 1;
        const doingChanged = (prev?.doing ?? null) !== (next?.doing ?? null);
        const nextHeading =
          next === null ? null : next.thinkingHeading !== undefined ? (next.thinkingHeading ?? null) : (s.thinkingHeading[room] ?? null);
        return {
          byRoom: { ...s.byRoom, [room]: next },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
          thinkingHeading: { ...s.thinkingHeading, [room]: nextHeading },
        };
      }),
    applyDelta: (room, delta) =>
      set((s) => {
        const base = mergeTurnBase(s.byRoom[room], delta.turn);
        const text = delta.start ? delta.text : `${base.text}${delta.text}`;
        const next: Live = { ...base, turn: delta.turn, text };
        return { byRoom: { ...s.byRoom, [room]: next } };
      }),
    applyThink: (room, think) =>
      set((s) => {
        const base = mergeTurnBase(s.byRoom[room], think.turn);
        const thinking = think.start ? think.text : `${base.thinking ?? ""}${think.text}`;
        const nextHeading = think.start ? (think.heading ?? null) : (think.heading ?? s.thinkingHeading[room] ?? null);
        const next: Live = { ...base, turn: think.turn, thinking, thinkingHeading: nextHeading };
        return {
          byRoom: { ...s.byRoom, [room]: next },
          thinkingHeading: { ...s.thinkingHeading, [room]: nextHeading },
        };
      }),
    applyStep: (room, step) =>
      set((s) => {
        const base = mergeTurnBase(s.byRoom[room], step.turn);
        const nextDoing = step.doing ?? null;
        const doingChanged = (base.doing ?? null) !== nextDoing;
        const seq = s.doingSeq[room] ?? 1;
        const next: Live = {
          ...base,
          turn: step.turn,
          doing: nextDoing,
          steps: step.steps ?? [],
          groups: step.groups ?? base.groups ?? [],
        };
        return {
          byRoom: { ...s.byRoom, [room]: next },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
        };
      }),
    applyPlan: (room, plan) =>
      set((s) => {
        const base = mergeTurnBase(s.byRoom[room], plan.turn);
        const next: Live = { ...base, turn: plan.turn, plan: plan.items };
        return { byRoom: { ...s.byRoom, [room]: next } };
      }),
    applySubagent: (room, event) =>
      set((s) => {
        const base = mergeTurnBase(s.byRoom[room], event.turn);
        const next: Live = { ...base, turn: event.turn, subagents: event.subagents };
        return { byRoom: { ...s.byRoom, [room]: next } };
      }),
    handOff: (room, turn, messageId) => {
      let handedOff = false;
      set((s) => {
        const current = s.byRoom[room] ?? null;
        const matchesTurn = turn !== undefined && turn !== null && current !== null && (current.turn == null || current.turn === turn);
        if (!matchesTurn) {
          return s;
        }
        handedOff = true;
        const prevEnded = s.lastEndedTurn[room];
        const nextEnded = prevEnded === undefined ? turn : Math.max(prevEnded, turn);
        return {
          byRoom: { ...s.byRoom, [room]: null },
          thinkingHeading: { ...s.thinkingHeading, [room]: null },
          handedOffId: { ...s.handedOffId, [room]: messageId },
          lastEndedTurn: nextEnded === prevEnded ? s.lastEndedTurn : { ...s.lastEndedTurn, [room]: nextEnded },
        };
      });
      return handedOff;
    },
    endTurn: (room, turn) =>
      set((s) => {
        const current = s.byRoom[room] ?? null;
        const newerTurnActive = current !== null && current.turn != null && current.turn > turn;
        const prevEnded = s.lastEndedTurn[room];
        const nextEnded = prevEnded === undefined ? turn : Math.max(prevEnded, turn);
        const endedChanged = nextEnded !== prevEnded;
        const clearsLive = !newerTurnActive && (current !== null || (s.thinkingHeading[room] ?? null) !== null);
        if (!endedChanged && !clearsLive) {
          return s;
        }
        return {
          ...(clearsLive
            ? {
                byRoom: { ...s.byRoom, [room]: null },
                thinkingHeading: { ...s.thinkingHeading, [room]: null },
              }
            : {}),
          ...(endedChanged ? { lastEndedTurn: { ...s.lastEndedTurn, [room]: nextEnded } } : {}),
        };
      }),
  }));
}

function sameSteps(a: readonly LiveStep[] | undefined, b: readonly LiveStep[] | undefined): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    const sa = listA[i]!;
    const sb = listB[i]!;
    if (
      sa.id !== sb.id ||
      sa.kind !== sb.kind ||
      sa.label !== sb.label ||
      sa.status !== sb.status ||
      sa.detail?.command !== sb.detail?.command ||
      sa.detail?.exit !== sb.detail?.exit ||
      (sa.detail?.files?.length ?? 0) !== (sb.detail?.files?.length ?? 0)
    ) {
      return false;
    }
  }
  return true;
}

function samePlan(a: readonly LivePlanItem[] | undefined, b: readonly LivePlanItem[] | undefined): boolean {
  const la = a ?? [];
  const lb = b ?? [];
  if (la.length !== lb.length) return false;
  return la.every(
    (item, i) =>
      item.id === lb[i]?.id &&
      item.title === lb[i]?.title &&
      item.status === lb[i]?.status &&
      (item.activeLabel ?? null) === (lb[i]?.activeLabel ?? null),
  );
}

function sameGroups(a: readonly LiveActivityGroup[] | undefined, b: readonly LiveActivityGroup[] | undefined): boolean {
  const la = a ?? [];
  const lb = b ?? [];
  if (la.length !== lb.length) return false;
  return la.every(
    (g, i) =>
      g.id === lb[i]?.id &&
      g.kind === lb[i]?.kind &&
      g.summary === lb[i]?.summary &&
      g.status === lb[i]?.status &&
      g.count === lb[i]?.count,
  );
}

function sameSubagents(a: readonly LiveSubagent[] | undefined, b: readonly LiveSubagent[] | undefined): boolean {
  const la = a ?? [];
  const lb = b ?? [];
  if (la.length !== lb.length) return false;
  return la.every(
    (s, i) =>
      s.id === lb[i]?.id &&
      s.status === lb[i]?.status &&
      (s.currentStep ?? null) === (lb[i]?.currentStep ?? null) &&
      (s.toolCount ?? 0) === (lb[i]?.toolCount ?? 0) &&
      (s.conversationId ?? null) === (lb[i]?.conversationId ?? null) &&
      (s.model ?? null) === (lb[i]?.model ?? null) &&
      (s.recentSteps?.length ?? 0) === (lb[i]?.recentSteps?.length ?? 0),
  );
}

function sameContext(a: RoomContextUsage | null | undefined, b: RoomContextUsage | null | undefined): boolean {
  if ((a ?? null) === (b ?? null)) return true;
  if (!a || !b) return false;
  return (
    a.usedTokens === b.usedTokens &&
    a.maxTokens === b.maxTokens &&
    a.percent === b.percent &&
    (a.inputTokens ?? null) === (b.inputTokens ?? null) &&
    (a.cacheReadTokens ?? null) === (b.cacheReadTokens ?? null) &&
    (a.cacheWriteTokens ?? null) === (b.cacheWriteTokens ?? null) &&
    (a.model ?? null) === (b.model ?? null) &&
    a.estimated === b.estimated &&
    (a.compactedAt ?? null) === (b.compactedAt ?? null) &&
    a.updatedAt === b.updatedAt
  );
}

export function sameLive(a: Live | null, b: Live | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.text === b.text &&
    a.doing === b.doing &&
    (a.thinking ?? null) === (b.thinking ?? null) &&
    (a.thinkingHeading ?? null) === (b.thinkingHeading ?? null) &&
    (a.startedAt ?? null) === (b.startedAt ?? null) &&
    (a.turn ?? null) === (b.turn ?? null) &&
    sameContext(a.context, b.context) &&
    sameSteps(a.steps, b.steps) &&
    samePlan(a.plan, b.plan) &&
    sameGroups(a.groups, b.groups) &&
    sameSubagents(a.subagents, b.subagents)
  );
}

/** Whether a polled `live` snapshot belongs to a turn already finished on the stream. */
export function isStalePolledLive(s: LiveState, room: number, polled: Live | null | undefined): boolean {
  const ended = s.lastEndedTurn[room];
  if (ended === undefined || polled?.turn == null) return false;
  return polled.turn <= ended;
}

/** What OpenSecond is doing in a room: the stream's line while connected, the last state's otherwise. */
export function liveLine(s: LiveState, room: number, polled: Live | null | undefined): Live | null {
  if (s.following[room]) return s.byRoom[room] ?? null;
  if (polled == null || isStalePolledLive(s, room, polled)) return null;
  return polled;
}

/** Whether the room is actively working: live stream wins while connected, else non-stale polled state or running thread. */
export function isRoomWorking(
  s: LiveState,
  room: number,
  polled: { here: boolean; live?: Live | null; busy?: boolean; threadRunning?: boolean },
): boolean {
  const live = liveLine(s, room, polled.here ? polled.live : null);
  if (live !== null) return true;
  if (polled.threadRunning === true) return true;
  if (!polled.here || s.following[room] === true) return false;
  if (isStalePolledLive(s, room, polled.live)) return false;
  return polled.busy === true;
}

type PolledRoomLiveState = {
  room?: number | null;
  live?: Live | null;
  busy?: boolean;
  thread?: { running?: boolean } | null;
};

/** Strips cached `live` and non-thread `busy` from a room's cached `/api/state` entry on handoff or turn end. */
export function clearPolledRoomLive<T extends PolledRoomLiveState>(room: number, state: T | undefined): T | undefined {
  if (!state || (state.room != null && state.room !== room)) return state;
  const threadRunning = state.thread?.running === true;
  const hadLive = state.live !== undefined && state.live !== null;
  if (!hadLive && Boolean(state.busy) === threadRunning) return state;
  return { ...state, live: null, busy: threadRunning };
}

/** Drops stale `live` / `busy` from a newly fetched `/api/state` when SSE is idle or the turn already ended. */
export function reconcilePolledState<T extends PolledRoomLiveState>(s: LiveState, room: number, state: T): T {
  if (state.room != null && state.room !== room) return state;
  const liveIdleWhileFollowing = s.following[room] === true && (s.byRoom[room] ?? null) === null;
  const staleTurn = isStalePolledLive(s, room, state.live);
  if (!liveIdleWhileFollowing && !staleTurn) return state;
  return clearPolledRoomLive(room, state) ?? state;
}
