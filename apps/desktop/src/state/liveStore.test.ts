import { describe, expect, it } from "vitest";
import { createLiveStore, isRoomWorking, reconcilePolledState } from "./liveStore.ts";

describe("Authoritative SSE v3 LiveTurn handoff", () => {
  it("accumulates live deltas/steps/plan and clears streaming bubble atomically on handoff", () => {
    const store = createLiveStore();
    store.getState().setFollowing(1, true);
    store.getState().applyStep(1, { turn: 9, seq: 1, doing: "Reading config", steps: [] });
    store.getState().applyDelta(1, { turn: 9, seq: 2, start: true, text: "Hello " });
    store.getState().applyDelta(1, { turn: 9, seq: 3, text: "world" });
    store.getState().applyPlan(1, {
      turn: 9,
      seq: 4,
      items: [{ id: "s1", title: "Audit", status: "in_progress" }],
    });

    expect(store.getState().byRoom[1]?.text).toBe("Hello world");
    expect(store.getState().byRoom[1]?.plan).toHaveLength(1);
    expect(isRoomWorking(store.getState(), 1, { here: true })).toBe(true);

    const handedOff = store.getState().handOff(1, 9, 555);
    expect(handedOff).toBe(true);
    expect(store.getState().byRoom[1]).toBeNull();
    expect(store.getState().handedOffId[1]).toBe(555);
    expect(store.getState().lastEndedTurn[1]).toBe(9);
    expect(isRoomWorking(store.getState(), 1, { here: true, busy: true, live: { text: "stale", doing: "Reading", turn: 9 } })).toBe(false);
  });

  it("strips stale polled live and busy flags after turn handoff", () => {
    const store = createLiveStore();
    store.getState().setFollowing(1, true);
    store.getState().applyDelta(1, { turn: 12, seq: 1, text: "Done" });
    store.getState().handOff(1, 12, 800);

    const polled = reconcilePolledState(store.getState(), 1, {
      room: 1,
      busy: true,
      live: { text: "Done", doing: "Finishing", turn: 12 },
    });
    expect(polled.live).toBeNull();
    expect(polled.busy).toBe(false);
  });

  it("ignores older turn_end events when a newer turn is already active", () => {
    const store = createLiveStore();
    store.getState().applyDelta(1, { turn: 15, seq: 1, text: "Next turn" });
    store.getState().endTurn(1, 14);
    expect(store.getState().byRoom[1]?.turn).toBe(15);
    expect(store.getState().lastEndedTurn[1]).toBe(14);
  });
});
