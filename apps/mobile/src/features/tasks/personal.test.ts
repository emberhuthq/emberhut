import { describe, expect, it } from "vitest";
import { ASSISTANT, OWNER, taskKey, type Goal, type Issue, type Project, type RoomRow } from "@/api";
import {
  dayAfter,
  deadlinePill,
  defaultHandoffRoom,
  donePersonal,
  effortOf,
  handoffMessage,
  handoffRooms,
  inProject,
  openPersonalCount,
  openPersonalTasks,
  personalLists,
  projectDot,
  projectsOf,
  todayDay,
} from "./personal";

const now = new Date(2026, 11, 9, 10, 0); // Wed 9 Dec 2026, local time

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return { id, key: taskKey(id), title: `Task ${id}`, owner: OWNER, status: "todo", priority: 2, today: false, updated: "", ...fields };
}

function room(id: number, fields: Partial<RoomRow> = {}): RoomRow {
  return { id, name: `Room ${id}`, unread: 0, needs: 0, busy: false, active: true, ...fields };
}

function project(id: number, fields: Partial<Project> = {}): Project {
  return {
    id,
    name: `Project ${id}`,
    priority: 0,
    kind: "deliverable",
    hard: false,
    status: "active",
    open: 0,
    doneWeek: 0,
    hoursLeft: 0,
    ...fields,
  };
}

describe("personal tasks", () => {
  it("keeps only your own open top-level tasks: never your ember's work", () => {
    const issues = [
      issue(1),
      issue(2, { owner: ASSISTANT, status: "working", live: { state: "running", alarm: false } }),
      issue(3, { status: "done" }),
      issue(4, { parent: 1 }),
      issue(5, { status: "waiting" }),
      issue(6),
    ];
    expect(openPersonalTasks(issues, new Set([6])).map((t) => t.id)).toEqual([1, 5]);
    expect(openPersonalCount({ issues })).toBe(3);
  });

  it("buckets into Today (pinned, due, late), Upcoming by day and Anytime, each task once", () => {
    const open = [
      issue(1, { today: true }),
      issue(2, { deadline: "2026-12-09" }),
      issue(3, { deadline: "2026-12-01" }),
      issue(4, { deadline: "2026-12-10" }),
      issue(5, { due: "2026-12-10", priority: 1 }),
      issue(6, { deadline: "2026-12-20" }),
      issue(7),
    ];
    const lists = personalLists(open, now);
    expect(lists.today.map((t) => t.id)).toEqual([3, 1, 2]);
    expect(lists.upcoming.map((d) => [d.day, d.label, d.tasks.map((t) => t.id)])).toEqual([
      ["2026-12-10", "Tomorrow", [5, 4]],
      ["2026-12-20", "20 Dec", [6]],
    ]);
    expect(lists.anytime.map((t) => t.id)).toEqual([7]);
  });

  it("lists done tasks of yours, newest first", () => {
    const done = donePersonal([
      issue(1, { status: "done", doneAt: "2026-12-01T10:00:00Z" }),
      issue(2, { status: "done", doneAt: "2026-12-08T10:00:00Z" }),
      issue(3, { status: "done", owner: ASSISTANT, doneAt: "2026-12-09T10:00:00Z" }),
      issue(4),
    ]);
    expect(done.map((t) => t.id)).toEqual([2, 1]);
  });

  it("filters Anytime by project, and offers only the projects in use", () => {
    const tasks = [issue(1, { pid: 2 }), issue(2), issue(3, { pid: 2 })];
    expect(inProject(tasks, "all").map((t) => t.id)).toEqual([1, 2, 3]);
    expect(inProject(tasks, 2).map((t) => t.id)).toEqual([1, 3]);
    expect(inProject(tasks, null).map((t) => t.id)).toEqual([2]);
    expect(projectsOf(tasks, [project(1), project(2)]).map((p) => p.id)).toEqual([2]);
  });

  it("warms the deadline pill only when due today or late", () => {
    expect(deadlinePill(issue(1, { deadline: "2026-12-09" }), now)).toEqual({ label: "Today", tone: "warm" });
    expect(deadlinePill(issue(2, { deadline: "2026-12-07" }), now)).toEqual({ label: "2d late", tone: "warm" });
    expect(deadlinePill(issue(3, { deadline: "2026-12-10" }), now)).toEqual({ label: "Tomorrow", tone: "quiet" });
    expect(deadlinePill(issue(4, { today: true }), now)).toEqual({ label: "Today", tone: "warm" });
    expect(deadlinePill(issue(5), now)).toBeNull();
    expect(deadlinePill(issue(6, { status: "done", deadline: "2026-12-01" }), now)).toBeNull();
  });

  it("reads effort as S, M or L", () => {
    expect(effortOf({ size: "s" })).toBe("S");
    expect(effortOf({ size: "M" })).toBe("M");
    expect(effortOf({ size: "XL" })).toBe("L");
    expect(effortOf({ size: null })).toBeNull();
    expect(effortOf({ size: "huge" })).toBeNull();
  });

  it("builds calendar days in local time", () => {
    expect(todayDay(now)).toBe("2026-12-09");
    expect(dayAfter(1, now)).toBe("2026-12-10");
    expect(dayAfter(23, now)).toBe("2027-01-01");
  });

  it("hands off to the project's own room, else Main, never into a thread", () => {
    const rooms = [
      room(1, { name: "Main" }),
      room(7, { project: 3 }),
      room(9, { project: 3, task: 40, parent: 7 }),
      room(8, { status: "archived" }),
    ];
    expect(defaultHandoffRoom({ pid: 3 }, rooms, 1)).toBe(7);
    expect(defaultHandoffRoom({ pid: 4 }, rooms, 1)).toBe(1);
    expect(defaultHandoffRoom({ pid: null }, rooms, 1)).toBe(1);
    expect(handoffRooms(rooms, 1).map((r) => r.id)).toEqual([1, 7]);
  });

  it("writes the hand-off message with the note, or the brief when there is none", () => {
    const task = issue(12, { title: "Book the dentist", body: "Any weekday morning." });
    expect(handoffMessage(task, "  Prefer Thursday ", "Nova")).toBe(
      `Nova, please take this one off my list: “Book the dentist” (${taskKey(12)}).\n\nPrefer Thursday`,
    );
    expect(handoffMessage(task, "", "Nova")).toContain("Any weekday morning.");
  });

  it("colours a project's dot by its goal's rank, gray without one", () => {
    const palette = { ranks: ["#111111", "#222222"], none: "#999999" };
    const goals = [{ id: 5, title: "Health", why: "", rank: 2 }] as Goal[];
    expect(projectDot({ goal: 5 }, goals, palette)).toBe("#222222");
    expect(projectDot({ goal: null }, goals, palette)).toBe("#999999");
    expect(projectDot(undefined, goals, palette)).toBe("#999999");
  });
});
