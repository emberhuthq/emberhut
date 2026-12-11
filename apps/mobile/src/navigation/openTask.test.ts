import { describe, expect, it, vi } from "vitest";
import { taskKey, type OpenSecondState } from "@/api";
import { openRoom, openTask, resolveThreadRoom, type RoomNavigator } from "./openTask";

describe("resolveThreadRoom", () => {
  const baseState = {
    issues: [{ id: 10, threadRoom: 20 }],
    taskThreads: [{ room: 30, task: 11, key: taskKey(11), title: "Indexed", status: "open", replies: 0 }],
  } as unknown as OpenSecondState;

  it("prefers an explicit thread room id, then issue.threadRoom, then state.taskThreads, else null", () => {
    expect(resolveThreadRoom(baseState, 10, 99)).toBe(99);
    expect(resolveThreadRoom(baseState, 10)).toBe(20);
    expect(resolveThreadRoom(baseState, 11)).toBe(30);
    expect(resolveThreadRoom(baseState, 404)).toBeNull();
    expect(resolveThreadRoom(undefined, 10)).toBeNull();
  });
});

describe("openRoom and openTask", () => {
  it("uses popTo when available on pushed stack screens", () => {
    const setRoom = vi.fn();
    const nav: RoomNavigator = {
      navigate: vi.fn(),
      popTo: vi.fn(),
    };
    openTask(nav, setRoom, 12, 44);
    expect(setRoom).toHaveBeenCalledWith(44);
    expect(nav.popTo).toHaveBeenCalledWith("Tabs", { screen: "Chat", params: { room: 44 } });
    expect(nav.navigate).not.toHaveBeenCalled();
  });

  it("falls back to navigate('Tabs', ...) when popTo is absent on tab navigators", () => {
    const setRoom = vi.fn();
    const nav: RoomNavigator = {
      navigate: vi.fn(),
    };
    openRoom(nav, setRoom, 55);
    expect(setRoom).toHaveBeenCalledWith(55);
    expect(nav.navigate).toHaveBeenCalledWith("Tabs", { screen: "Chat", params: { room: 55 } });
  });

  it("opens the Task screen when no thread room is known", () => {
    const setRoom = vi.fn();
    const nav: RoomNavigator = {
      navigate: vi.fn(),
      popTo: vi.fn(),
    };
    openTask(nav, setRoom, 18, null);
    expect(setRoom).not.toHaveBeenCalled();
    expect(nav.navigate).toHaveBeenCalledWith("Task", { id: 18 });
  });
});
