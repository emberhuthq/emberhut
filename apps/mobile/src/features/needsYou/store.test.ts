import { describe, expect, it, vi } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { taskKey } from "@/api";
import { createActionsStore, selectActionGone, selectActionSending, selectActionToast } from "@/state/actions";
import { createPrefsStore, selectNeedsGrouping, selectSetNeedsGrouping, selectSetTaskLocus, selectTaskLocus } from "@/state/prefs";
import { fakeApi, json } from "@/test/fakes";
import {
  createNeedsUiStore,
  EMPTY_RESOLVED_DECISIONS,
  selectDeckIndex,
  selectFocusedInitialTotal,
  selectFocusedProject,
  selectProjectDecisions,
  selectSelectedProject,
  selectSkippedKeys,
  selectViewMode,
  selectWeightFilter,
} from "./store";
import { selectPinnedBarHeight } from "./UndoToast";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  View: () => null,
  Pressable: () => null,
  ActivityIndicator: () => null,
  Animated: { Value: class {}, timing: () => ({ start: () => undefined, stop: () => undefined }), View: () => null },
  Easing: { linear: (v: number) => v },
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
  selectionAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("@/services", () => ({ actionsStore: { getState: () => ({}) } }));
vi.mock("@/theme", () => ({ useTheme: () => ({}) }));
vi.mock("@/ui", () => ({ Icon: () => null, Text: () => null }));

function memoryStorage(): StateStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("NeedsYou UI store & Project Focus Mode lifecycle", () => {
  it("tracks focus entry, skipped deck ordering, resolved decisions, undo reconciliation, and exit", () => {
    const store = createNeedsUiStore();

    store.getState().enterProjectFocus("1", 3);
    expect(store.getState().focusedProject).toBe("1");
    expect(store.getState().selectedProject).toBe("1");
    expect(store.getState().focusedInitialTotal).toBe(3);

    store.getState().skipItem("task:t10");
    expect(store.getState().skippedKeys).toEqual(["task:t10"]);

    store.getState().recordResolved("1", {
      itemKey: "task:t11",
      taskId: 11,
      keyLabel: taskKey(11),
      headline: "Approve deploy",
      outcome: "Approved",
      gate: "approve",
    });
    expect(selectProjectDecisions(store.getState(), "1")).toHaveLength(1);

    // Undo removes the recorded decision cleanly.
    store.getState().unrecordResolvedByTask(11);
    expect(selectProjectDecisions(store.getState(), "1")).toBe(EMPTY_RESOLVED_DECISIONS);

    store.getState().exitProjectFocus();
    expect(store.getState().focusedProject).toBeNull();
    expect(store.getState().selectedProject).toBe("all");
  });

  it("defaults viewMode to deck, switches cleanly to list, and resets back to deck", () => {
    const store = createNeedsUiStore();
    expect(store.getState().viewMode).toBe("deck");
    store.getState().setViewMode("list");
    expect(store.getState().viewMode).toBe("list");
    store.getState().reset();
    expect(store.getState().viewMode).toBe("deck");
  });

  it("integrates with actionsStore onUndo to clean up resolved closure records", () => {
    vi.useFakeTimers();
    try {
      const { server, api } = fakeApi();
      server.on("POST", "/api/settings", () => json(200, { ok: true }));
      const uiStore = createNeedsUiStore();
      const actions = createActionsStore(api, {
        onUndo: (taskId) => uiStore.getState().unrecordResolvedByTask(taskId),
      });

      uiStore.getState().enterProjectFocus("1", 2);
      actions.getState().decide(15, "Approve");
      uiStore.getState().recordResolved("1", {
        itemKey: "task:t15",
        taskId: 15,
        keyLabel: taskKey(15),
        headline: "Send confirmation",
        outcome: "Approved",
        gate: "approve",
      });
      expect(selectProjectDecisions(uiStore.getState(), "1")).toHaveLength(1);

      actions.getState().undo();
      expect(selectProjectDecisions(uiStore.getState(), "1")).toBe(EMPTY_RESOLVED_DECISIONS);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("React 19 / Zustand Object.is selector stability regressions", () => {
  it("returns strictly identical references across repeated reads of unchanged NeedsUiStore state", () => {
    const store = createNeedsUiStore();
    const s0 = store.getState();

    expect(Object.is(selectSelectedProject(s0), selectSelectedProject(s0))).toBe(true);
    expect(Object.is(selectFocusedProject(s0), selectFocusedProject(s0))).toBe(true);
    expect(Object.is(selectFocusedInitialTotal(s0), selectFocusedInitialTotal(s0))).toBe(true);
    expect(Object.is(selectWeightFilter(s0), selectWeightFilter(s0))).toBe(true);
    expect(Object.is(selectViewMode(s0), selectViewMode(s0))).toBe(true);
    expect(Object.is(selectDeckIndex(s0), selectDeckIndex(s0))).toBe(true);
    expect(Object.is(selectSkippedKeys(s0), selectSkippedKeys(s0))).toBe(true);
    expect(Object.is(selectProjectDecisions(s0, null), selectProjectDecisions(s0, null))).toBe(true);
    expect(Object.is(selectProjectDecisions(s0, "99"), selectProjectDecisions(s0, "99"))).toBe(true);
    expect(Object.is(selectProjectDecisions(s0, "99"), EMPTY_RESOLVED_DECISIONS)).toBe(true);

    // Unrelated updates must preserve Object.is stability on untouched slices.
    store.getState().recordResolved("1", {
      itemKey: "task:t1",
      taskId: 1,
      keyLabel: taskKey(1),
      headline: "Confirm slot",
      outcome: "Approved",
      gate: "approve",
    });
    const s1 = store.getState();
    expect(Object.is(selectProjectDecisions(s1, "1"), selectProjectDecisions(s1, "1"))).toBe(true);
    expect(Object.is(selectProjectDecisions(s1, "2"), EMPTY_RESOLVED_DECISIONS)).toBe(true);

    store.getState().setDeckIndex(2);
    const s2 = store.getState();
    expect(Object.is(selectProjectDecisions(s1, "1"), selectProjectDecisions(s2, "1"))).toBe(true);
    expect(Object.is(selectSkippedKeys(s1), selectSkippedKeys(s2))).toBe(true);
    expect(Object.is(selectViewMode(s1), selectViewMode(s2))).toBe(true);

    store.getState().setViewMode("list");
    const s3 = store.getState();
    expect(Object.is(selectViewMode(s3), selectViewMode(s3))).toBe(true);
    expect(Object.is(selectSkippedKeys(s2), selectSkippedKeys(s3))).toBe(true);
  });

  it("returns strictly identical references for actionsStore, prefsStore, and UndoToast pinned selectors", () => {
    const { api } = fakeApi();
    const actions = createActionsStore(api);
    const a0 = actions.getState();
    expect(Object.is(selectActionToast(a0), selectActionToast(a0))).toBe(true);
    expect(Object.is(selectActionGone(a0), selectActionGone(a0))).toBe(true);
    expect(Object.is(selectActionSending(a0), selectActionSending(a0))).toBe(true);

    const prefs = createPrefsStore(memoryStorage());
    const p0 = prefs.getState();
    expect(Object.is(selectNeedsGrouping(p0), selectNeedsGrouping(p0))).toBe(true);
    expect(Object.is(selectSetNeedsGrouping(p0), selectSetNeedsGrouping(p0))).toBe(true);
    expect(Object.is(selectTaskLocus(p0), selectTaskLocus(p0))).toBe(true);
    expect(Object.is(selectSetTaskLocus(p0), selectSetTaskLocus(p0))).toBe(true);

    prefs.getState().setTaskLocus("agent");
    const p1 = prefs.getState();
    expect(Object.is(selectSetTaskLocus(p0), selectSetTaskLocus(p1))).toBe(true);
    expect(Object.is(selectSetNeedsGrouping(p0), selectSetNeedsGrouping(p1))).toBe(true);

    const barState = { bars: new Map<string, number>([["bar-1", 84]]) };
    expect(Object.is(selectPinnedBarHeight(barState), selectPinnedBarHeight(barState))).toBe(true);
  });
});
