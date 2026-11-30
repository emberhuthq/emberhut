import { createStore } from "zustand/vanilla";
import type { Live, LiveDelta, LiveSnapshot, LiveStep, LiveStepEvent, LiveThink } from "@/api";

export interface LiveState {
  /** Each room's live line from its stream; null when Emberhut isn't working there. */
  byRoom: Record<number, Live | null>;
  /** The room's stream is connected: its line is current, not the last poll's. */
  following: Record<number, boolean>;
  /** Monotonically bumped per room when `doing` changes text (keys crossfade transitions). */
  doingSeq: Record<number, number>;
  /** Optional current thinking section heading per room. */
  thinkingHeading: Record<number, string | null>;
  /** Message id most recently handed off atomically from a live turn to persisted chat. */
  handedOffId: Record<number, number | null>;
  set: (room: number, live: Live | null) => void;
  setFollowing: (room: number, following: boolean) => void;
  applySnapshot: (room: number, snapshot: LiveSnapshot) => void;
  applyDelta: (room: number, delta: LiveDelta) => void;
  applyThink: (room: number, think: LiveThink) => void;
  applyStep: (room: number, step: LiveStepEvent) => void;
  handOff: (room: number, turn: number | null | undefined, messageId: number) => void;
  endTurn: (room: number, turn: number) => void;
}

function emptyLive(turn: number): Live {
  return {
    text: "",
    doing: null,
    steps: [],
    thinking: null,
    startedAt: new Date().toISOString(),
    turn,
  };
}

export function createLiveStore() {
  return createStore<LiveState>()((set) => ({
    byRoom: {},
    following: {},
    doingSeq: {},
    thinkingHeading: {},
    handedOffId: {},
    set: (room, live) =>
      set((s) => {
        const prev = s.byRoom[room] ?? null;
        if (sameLive(prev, live)) return s;
        const seq = s.doingSeq[room] ?? 1;
        const doingChanged = (prev?.doing ?? null) !== (live?.doing ?? null);
        return {
          byRoom: { ...s.byRoom, [room]: live },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
          thinkingHeading: live === null ? { ...s.thinkingHeading, [room]: null } : s.thinkingHeading,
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
        const next = snapshot.live;
        if (sameLive(prev, next)) return s;
        const seq = s.doingSeq[room] ?? 1;
        const doingChanged = (prev?.doing ?? null) !== (next?.doing ?? null);
        return {
          byRoom: { ...s.byRoom, [room]: next },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
          thinkingHeading: next === null ? { ...s.thinkingHeading, [room]: null } : s.thinkingHeading,
        };
      }),
    applyDelta: (room, delta) =>
      set((s) => {
        const prev = s.byRoom[room];
        const base = prev && (prev.turn === undefined || prev.turn === null || prev.turn === delta.turn) ? prev : emptyLive(delta.turn);
        const text = delta.start ? delta.text : `${base.text}${delta.text}`;
        const next: Live = { ...base, turn: delta.turn, text };
        return { byRoom: { ...s.byRoom, [room]: next } };
      }),
    applyThink: (room, think) =>
      set((s) => {
        const prev = s.byRoom[room];
        const base = prev && (prev.turn === undefined || prev.turn === null || prev.turn === think.turn) ? prev : emptyLive(think.turn);
        const thinking = think.start ? think.text : `${base.thinking ?? ""}${think.text}`;
        const next: Live = { ...base, turn: think.turn, thinking };
        const nextHeading = think.start ? (think.heading ?? null) : (think.heading ?? s.thinkingHeading[room] ?? null);
        return {
          byRoom: { ...s.byRoom, [room]: next },
          thinkingHeading: { ...s.thinkingHeading, [room]: nextHeading },
        };
      }),
    applyStep: (room, step) =>
      set((s) => {
        const prev = s.byRoom[room];
        const base = prev && (prev.turn === undefined || prev.turn === null || prev.turn === step.turn) ? prev : emptyLive(step.turn);
        const nextDoing = step.doing ?? null;
        const doingChanged = (base.doing ?? null) !== nextDoing;
        const seq = s.doingSeq[room] ?? 1;
        const next: Live = {
          ...base,
          turn: step.turn,
          doing: nextDoing,
          steps: step.steps ?? [],
        };
        return {
          byRoom: { ...s.byRoom, [room]: next },
          doingSeq: doingChanged ? { ...s.doingSeq, [room]: seq + 1 } : s.doingSeq,
        };
      }),
    handOff: (room, turn, messageId) =>
      set((s) => {
        const current = s.byRoom[room] ?? null;
        const matchesTurn = turn !== undefined && turn !== null && current !== null && (current.turn == null || current.turn === turn);
        if (!matchesTurn) {
          return s;
        }
        return {
          byRoom: { ...s.byRoom, [room]: null },
          thinkingHeading: { ...s.thinkingHeading, [room]: null },
          handedOffId: { ...s.handedOffId, [room]: messageId },
        };
      }),
    endTurn: (room, turn) =>
      set((s) => {
        const current = s.byRoom[room] ?? null;
        if (current === null || (current.turn != null && current.turn !== turn)) return s;
        return {
          byRoom: { ...s.byRoom, [room]: null },
          thinkingHeading: { ...s.thinkingHeading, [room]: null },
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

export function sameLive(a: Live | null, b: Live | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.text === b.text &&
    a.doing === b.doing &&
    (a.thinking ?? null) === (b.thinking ?? null) &&
    (a.startedAt ?? null) === (b.startedAt ?? null) &&
    (a.turn ?? null) === (b.turn ?? null) &&
    sameSteps(a.steps, b.steps)
  );
}

/** What Emberhut is doing in a room: the stream's line while connected, the last state's otherwise. */
export function liveLine(s: LiveState, room: number, polled: Live | null | undefined): Live | null {
  return s.following[room] ? (s.byRoom[room] ?? null) : (polled ?? null);
}
