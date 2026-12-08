import { describe, expect, it } from "vitest";
import { ASSISTANT, OWNER, taskKey, type AnchorThread, type EmberhutState, type Issue, type RoomRow } from "@/api";
import { roomIslandTone, roomThreadStep, roomThreads, roomThreadsLine } from "./roomThreads";

const now = new Date("2026-12-09T12:00:00Z");

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return {
    id,
    key: taskKey(id),
    title: `Task ${id}`,
    owner: ASSISTANT,
    status: "todo",
    priority: 2,
    today: false,
    updated: "2026-12-09T11:00:00Z",
    ...fields,
  };
}

function room(id: number, fields: Partial<RoomRow> = {}): RoomRow {
  return { id, name: `Room ${id}`, unread: 0, needs: 0, busy: false, active: true, ...fields };
}

function thread(task: number, roomId: number, fields: Partial<AnchorThread> = {}): AnchorThread {
  return {
    room: roomId,
    task,
    key: taskKey(task),
    title: `Thread ${task}`,
    status: "todo",
    replies: 0,
    lastAt: "2026-12-09T11:00:00Z",
    ...fields,
  };
}

describe("a room's agent threads", () => {
  it("is empty for a room with none, so the island hides", () => {
    expect(roomThreads(undefined, 1, now)).toEqual([]);
    expect(roomThreads({ rooms: [room(1)], issues: [], taskThreads: [] } as unknown as EmberhutState, 1, now)).toEqual([]);
  });

  it("keeps this room's threads, running first, recent finished ones, never other rooms' or your own tasks", () => {
    const state = {
      rooms: [room(5), room(31, { parent: 5, task: 20 }), room(32, { parent: 5, task: 21 }), room(40, { parent: 6, task: 22 })],
      issues: [
        issue(20, {
          status: "working",
          live: { state: "running", alarm: false },
          plan: { done: 2, total: 5, current: { id: 1, title: "Write the intro", state: "doing" } },
        }),
        issue(21, { status: "done", updated: "2026-12-09T08:00:00Z" }),
        issue(22, { status: "working" }),
        issue(23, { owner: OWNER, threadRoom: 33 }),
        issue(24, { threadRoom: 34, status: "done", updated: "2026-12-01T08:00:00Z" }),
        issue(25, { threadRoom: 5, status: "waiting" }),
      ],
      taskThreads: [thread(20, 31), thread(21, 32, { status: "done" }), thread(22, 40), thread(23, 5)],
    } as unknown as EmberhutState;
    const threads = roomThreads(state, 5, now);
    expect(threads.map((t) => t.task)).toEqual([20, 25, 21]);
    expect(threads[0]).toMatchObject({ running: true, planDone: 2, planTotal: 5, threadRoom: 31 });
    expect(threads[1]).toMatchObject({ running: false, threadRoom: null });
    expect(roomThreadsLine(threads)).toBe("1 working · 3 threads");
    expect(roomThreadsLine(threads.slice(1, 2))).toBe("1 thread");
    expect(roomThreadStep(threads[0]!)).toBe("2/5 · Write the intro");
    expect(roomThreadStep(threads[1]!)).toBe("Waiting on you");
    expect(roomThreadStep(threads[2]!)).toBe("Done");
    // A thread waiting on you turns the island amber, even while another runs.
    expect(roomIslandTone(threads)).toBe("waiting");
    expect(roomIslandTone(threads.slice(0, 1))).toBe("working");
    expect(roomIslandTone(threads.slice(2))).toBe("idle");
  });
});
