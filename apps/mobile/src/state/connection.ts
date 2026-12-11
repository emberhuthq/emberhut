import { createStore } from "zustand/vanilla";

/** A blip (the server busy a second or two) shows nothing; only this long of failing says OpenSecond can't be reached. */
export const quietMs = 5_000;

export interface ConnectionState {
  /** When polls started failing; null while they succeed. */
  failingSince: number | null;
  lastFailure: number | null;
  reason: string | null;
  /** Currently active transport route kind for primary server requests. */
  routeKind: "direct" | "relay" | null;
  noteSuccess: () => void;
  noteFailure: (reason: string, now?: number) => void;
  setRouteKind: (routeKind: "direct" | "relay" | null) => void;
}

export function createConnectionStore() {
  return createStore<ConnectionState>()((set, get) => ({
    failingSince: null,
    lastFailure: null,
    reason: null,
    routeKind: null,
    noteSuccess() {
      if (get().failingSince !== null) set({ failingSince: null, lastFailure: null, reason: null });
    },
    noteFailure(reason, now = Date.now()) {
      set((s) => ({ failingSince: s.failingSince ?? now, lastFailure: now, reason }));
    },
    setRouteKind(routeKind) {
      if (get().routeKind !== routeKind) set({ routeKind });
    },
  }));
}

/** The line to show, once polls have failed for `quietMs`. */
export const offlineReason = (s: ConnectionState): string | null =>
  s.failingSince !== null && s.lastFailure !== null && s.lastFailure - s.failingSince >= quietMs ? s.reason : null;
