import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type OpenSecondState, type Issue, type Plan, type PlanStep, type RunInfo, type RunnerSession } from "@/api";
import { planRows } from "./plan";
import {
  activityFeed,
  countLine,
  currentPath,
  foldChecklist,
  listedCount,
  localSection,
  nextSteps,
  planCounts,
  planGroups,
  planLists,
  planSegments,
  quietMinutes,
  quietText,
  sectionLists,
  sectionOf,
  underLine,
  soFar,
  stepResults,
  summarySegments,
  taskRowKey,
} from "./planView";

const now = new Date("2026-11-28T12:00:00Z");

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return { id, key: taskKey(id), title: `Task ${id}`, owner: ASSISTANT, status: "todo", priority: 0, today: false, updated: "", ...fields };
}

function step(id: number, state: string, fields: Partial<PlanStep> = {}): PlanStep {
  return { id, title: `Step ${id}`, state, updated: "2026-11-28T11:00:00Z", ...fields };
}

function session(id: string, fields: Partial<RunnerSession> = {}): RunnerSession {
  return {
    id,
    machine: "m1",
    place: "the PC",
    title: id,
    project: "",
    status: "running",
    updatedAt: "2026-11-28T11:00:00Z",
    doing: null,
    account: null,
    accountName: null,
    cwd: null,
    branch: null,
    ask: null,
    last: null,
    statusLine: null,
    since: null,
    direct: false,
    model: null,
    effort: null,
    question: null,
    tasks: [],
    room: 1,
    ...fields,
  };
}

const running = { state: "running", alarm: false };

describe("the Tasks list's sections", () => {
  const ids = (lists: ReturnType<typeof planLists>) =>
    Object.fromEntries(lists.sections.filter((s) => s.tasks.length > 0).map((s) => [s.key, s.tasks.map((t) => t.id)]));

  it("puts each task in the one section the server says, in the list's order", () => {
    const state = {
      room: 1,
      issues: [
        issue(1, { section: "not_started" }),
        issue(2, { status: "working", live: running, section: "running" }),
        issue(3, { status: "waiting", section: "needs_you" }),
        issue(4, { status: "working", live: running, plan: { done: 1, total: 4, blocker: "No key" }, section: "blocked" }),
        issue(5, { section: "waiting_others" }),
        issue(6, { section: "idle" }),
      ],
    } as OpenSecondState;
    const lists = planLists(state, new Set());
    expect(lists.sections.map((s) => s.key)).toEqual(["needs_you", "blocked", "running", "waiting_others", "idle", "not_started"]);
    expect(ids(lists)).toEqual({ needs_you: [3], blocked: [4], running: [2], waiting_others: [5], idle: [6], not_started: [1] });
    expect(listedCount(lists)).toBe(6);
  });

  it("shows a task at work under Running even with a blocked plan, by the local rule on an older server", () => {
    const state = {
      room: 1,
      issues: [
        issue(1, { status: "waiting", live: running }),
        issue(2, { status: "working", live: running, plan: { done: 1, total: 4, blocker: "No key" } }),
        issue(3, { status: "working", live: running }),
        issue(4, { status: "working", live: { state: "stalled", alarm: false }, plan: { done: 1, total: 4, blocker: "No key" } }),
        issue(5, { plan: { done: 0, total: 0 } }),
        issue(6, { live: { state: "scheduled", alarm: false } }),
        issue(7, { live: { state: "stalled", alarm: false, last: { line: "ran" } } }),
      ],
    } as OpenSecondState;
    expect(ids(planLists(state, new Set()))).toEqual({
      needs_you: [1],
      blocked: [4],
      running: [2, 3],
      waiting_others: [6],
      idle: [7],
      not_started: [5],
    });
  });

  it("shows a subtask at work under Running, its parent named, and leaves the rest under their parent", () => {
    const state = {
      room: 1,
      projects: [{ id: 9, name: "Paused", status: "paused" }],
      issues: [
        issue(1, { title: "The relay", status: "working", section: "waiting_others" }),
        issue(2, { parent: 1, status: "working", live: running, section: "running" }),
        issue(3, { parent: 1, section: "not_started" }),
        issue(4, { status: "working", live: running, section: "running" }),
        issue(5, { parent: 8, status: "working", live: running }),
        issue(6, { parent: 1, pid: 9, status: "working", live: running, section: "running" }),
      ],
    } as OpenSecondState;
    expect(ids(planLists(state, new Set()))).toEqual({ running: [4, 2, 5], waiting_others: [1] });
    expect(ids(planLists(state, new Set([2])))).toEqual({ running: [4, 5], waiting_others: [1] });
    expect(underLine(state.issues![1]!, state)).toBe(`Under ${state.issues![0]!.key} The relay`);
    expect(underLine(state.issues![4]!, state)).toBe(`Under ${state.issues![4]!.key.replace(/\d+$/, "")}8`);
    expect(underLine(state.issues![0]!, state)).toBeNull();
  });

  it("keeps the server's word over the local rule, leaves done ones out of the board and reads a newer word by the local rule", () => {
    expect(sectionOf(issue(1, { status: "working", live: running, section: "blocked" }))).toBe("blocked");
    expect(sectionOf(issue(2, { section: "done" }))).toBe("done");
    expect(sectionOf(issue(3, { status: "working", live: running, section: "sleeping" }))).toBe("running");
    expect(localSection(issue(4, { status: "canceled" }))).toBe("archived");
    expect(sectionLists([issue(5, { section: "archived" })]).sections.every((s) => s.tasks.length === 0)).toBe(true);
    expect(sectionLists([issue(5, { section: "archived" })], true).sections.at(-1)).toEqual({
      key: "archived",
      tasks: [issue(5, { section: "archived" })],
    });
  });
});

describe("the Tasks list's groups with sessions", () => {
  const lists = sectionLists([issue(1, { section: "running" }), issue(2, { section: "not_started" })]);

  it("puts a running session with no task under Running, the rest under Sessions with no task", () => {
    const groups = planGroups(lists, [session("r-run"), session("r-done", { status: "completed" })]);
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id), g.sessions.map((s) => s.id)])).toEqual([
      ["running", [1], ["r-run"]],
      ["not_started", [2], []],
      ["sessions", [], ["r-done"]],
    ]);
  });

  it("leaves Sessions with no task out while every session has a task, and any other empty group", () => {
    expect(planGroups(lists, []).map((g) => g.key)).toEqual(["running", "not_started"]);
    expect(planGroups(lists, [session("r-run")]).map((g) => g.key)).toEqual(["running", "not_started"]);
    expect(planGroups(sectionLists([]), [])).toEqual([]);
  });
});

describe("the segmented bar", () => {
  it("draws a row's steps from its summary: done, then where it is, then the rest", () => {
    expect(summarySegments({ done: 2, total: 5, current: { id: 3, title: "x", state: "doing" } })).toEqual([
      "done",
      "done",
      "doing",
      "todo",
      "todo",
    ]);
    expect(summarySegments({ done: 2, total: 5, current: { id: 3, title: "x", state: "doing" } }, false)).toEqual([
      "done",
      "done",
      "todo",
      "todo",
      "todo",
    ]);
    expect(summarySegments({ done: 1, total: 3, blocker: "No key" }, false)).toEqual(["done", "blocked", "todo"]);
    expect(summarySegments({ done: 0, total: 0 })).toBeNull();
    expect(summarySegments({ done: 3, total: 13 })).toBeNull();
  });

  it("draws the page's from its steps, sub-steps in place of theirs, skipped ones left out", () => {
    const plan: Plan = {
      steps: [
        step(1, "done"),
        step(2, "doing"),
        step(3, "done", { parent: 2 }),
        step(4, "doing", { parent: 2 }),
        step(5, "skipped"),
        step(6, "blocked"),
      ],
      summary: { done: 2, total: 4 },
    };
    expect(planSegments(plan)).toEqual(["done", "done", "doing", "blocked"]);
    expect(planSegments(plan, false)).toEqual(["done", "done", "todo", "blocked"]);
    expect(countLine(plan)).toBe("2 of 4 done · 1 blocked · 1 skipped");
  });

  it("counts leaf substeps rather than parent containers in multi-phase plans", () => {
    const nested: Plan = {
      steps: [
        step(1, "doing"),
        step(2, "done", { parent: 1 }),
        step(3, "done", { parent: 1 }),
        step(4, "done", { parent: 1 }),
        step(5, "done", { parent: 1 }),
        step(6, "doing", { parent: 1 }),
        step(7, "todo", { parent: 1 }),
        step(8, "todo"),
        step(9, "todo", { parent: 8 }),
        step(10, "todo", { parent: 8 }),
        step(11, "todo", { parent: 8 }),
      ],
      // Stale top-level summary intentionally differs to verify leaf counting from steps.
      summary: { done: 0, total: 2 },
    };
    expect(planCounts(nested)).toEqual({ done: 4, total: 9, blocked: 0, skipped: 0 });
    expect(countLine(nested)).toBe("4 of 9 done");
    expect(planCounts({ steps: [], summary: { done: 4, total: 9 } })).toEqual({ done: 4, total: 9, blocked: 0, skipped: 0 });
  });
});

describe("where the plan is", () => {
  const plan: Plan = {
    steps: [
      step(1, "done"),
      step(2, "doing", { title: "Build the Windows installer" }),
      step(3, "done", { parent: 2 }),
      step(4, "doing", { parent: 2, title: "Sign the installer" }),
      step(5, "todo", { parent: 2 }),
      step(6, "skipped"),
      step(7, "todo"),
      step(8, "todo"),
    ],
    summary: { done: 2, total: 5, current: { id: 4, title: "Sign the installer", state: "doing" } },
  };

  it("names the current step with its step", () => {
    expect(currentPath(plan)).toBe("Build the Windows installer › Sign the installer");
  });

  it("names the next steps still to do", () => {
    expect(nextSteps(plan).map((s) => s.id)).toEqual([5, 7]);
  });

  it("gives only an active running step a duration", () => {
    const staleStarted = "2026-11-24T00:25:00Z";
    expect(soFar(step(4, "doing", { started: "2026-11-28T11:52:00Z" }), now)).toBe("8m so far");
    expect(soFar(step(4, "doing", { started: staleStarted }), now, false)).toBeNull();
    expect(soFar(step(4, "done", { started: "2026-11-28T11:52:00Z" }), now)).toBeNull();
    expect(soFar(step(4, "doing"), now)).toBeNull();
  });

  it("lists what the steps produced", () => {
    expect(stepResults({ ...plan, steps: [step(1, "done", { link: " https://example.com/pull/7 " }), step(2, "todo")] })).toEqual([
      { step: expect.objectContaining({ id: 1 }), link: "https://example.com/pull/7" },
    ]);
  });
});

describe("a quiet running task", () => {
  const task = issue(1, {
    status: "working",
    live: {
      state: "running",
      alarm: false,
      since: "2026-11-28T11:00:00Z",
      run: { machine: "m", thread: "r-1", worker: false, started: "2026-11-28T11:00:00Z" },
    },
    plan: { done: 1, total: 3, updated: "2026-11-28T11:35:00Z" },
  });

  it("is quiet after 20 minutes with neither its plan nor its session moving", () => {
    expect(quietMinutes(task, [session("r-1", { updatedAt: "2026-11-28T11:30:00Z" })], now)).toBe(25);
    expect(quietMinutes(task, [session("r-1", { updatedAt: "2026-11-28T11:50:00Z" })], now)).toBeNull();
    expect(quietMinutes(task, [session("r-2", { tasks: [1], updatedAt: "2026-11-28T11:45:00Z" })], now)).toBeNull();
    expect(quietMinutes({ ...task, live: { state: "queued", alarm: false } }, [], now)).toBeNull();
  });

  it("isn't quiet with no run open on it", () => {
    expect(quietMinutes({ ...task, live: { ...task.live!, run: null } }, [], now)).toBeNull();
  });

  it("says how long", () => {
    expect(quietText(25)).toBe("25m");
    expect(quietText(65)).toBe("1h 05m");
  });
});

describe("the checklist folded around the current step", () => {
  const long = (states: string[], current: number): PlanRow[] =>
    planRows({
      steps: states.map((s, i) => step(i + 1, s)),
      summary: { done: 0, total: states.length, current: { id: current, title: "", state: "doing" } },
    });
  type PlanRow = ReturnType<typeof planRows>[number];
  const shape = (rows: PlanRow[]) => foldChecklist(rows).map((e) => (e.kind === "fold" ? e.label : e.row.step.id));

  it("leaves a short plan as it is", () => {
    expect(shape(long(["done", "doing", "todo"], 2))).toEqual([1, 2, 3]);
  });

  it("shows the last done step, the current one and the next two, the rest folded", () => {
    const states = [...Array<string>(11).fill("done"), "doing", "todo", "todo", "todo", "todo", "todo", "todo"];
    expect(shape(long(states, 12))).toEqual(["10 done", 11, 12, 13, 14, "4 more"]);
  });

  it("never folds a blocked step away", () => {
    const states = ["done", "done", "done", "done", "doing", "todo", "todo", "todo", "blocked", "todo"];
    expect(shape(long(states, 5))).toEqual(["3 done", 4, 5, 6, 7, "1 more", 9, "1 more"]);
  });

  it("opens whole", () => {
    expect(foldChecklist(long(Array<string>(10).fill("todo"), 1), true)).toHaveLength(10);
  });

  it("keeps a shown sub-step's step above it", () => {
    const rows = planRows({
      steps: [
        ...Array.from({ length: 8 }, (_, i) => step(i + 1, "done")),
        step(9, "doing"),
        step(10, "done", { parent: 9 }),
        step(11, "doing", { parent: 9 }),
        step(12, "todo"),
      ],
      summary: { done: 9, total: 11, current: { id: 11, title: "", state: "doing" } },
    });
    expect(shape(rows)).toEqual(["8 done", 9, 10, 11, 12]);
  });
});

describe("the activity feed", () => {
  const run = (id: number, fields: Partial<RunInfo>): RunInfo => ({
    id,
    kind: "thread",
    machine: "m",
    thread: "r-1",
    title: null,
    asked: null,
    answer: null,
    status: null,
    requested: null,
    started: null,
    ended: null,
    outcome: null,
    ...fields,
  });
  const runs = [run(1, { started: "2026-11-28T10:00:00Z", ended: "2026-11-28T10:30:00Z", answer: "Built it" })];
  const history = [
    { at: "2026-11-28T10:30:00Z", who: "worker", text: "Built it · STATUS: done" },
    { at: "2026-11-28T10:20:00Z", who: "worker", text: "Ticked: Build the Mac app" },
    { at: "2026-11-28T09:00:00Z", who: "owner", text: "Created" },
  ];
  const artifacts = [{ id: 3, kind: "link", name: "PR", url: "https://example.com/pull/7", at: "2026-11-28T10:25:00Z" }];

  it("puts turns, history and files in one feed, newest first, a turn's own history line left out", () => {
    expect(activityFeed(runs, [], history, artifacts).map((f) => f.kind)).toEqual(["file", "moment", "turn", "moment"]);
  });

  it("filters by turns, plan events or files", () => {
    expect(activityFeed(runs, [], history, artifacts, "turns").map((f) => f.kind)).toEqual(["turn"]);
    expect(activityFeed(runs, [], history, artifacts, "plan").map((f) => (f.kind === "moment" ? f.moment.text : ""))).toEqual([
      "Ticked: Build the Mac app",
    ]);
    expect(activityFeed(runs, [], history, artifacts, "files").map((f) => f.kind)).toEqual(["file"]);
  });

  it("reads plan events by how the server's plan lines start, not by a word in any line", () => {
    const lines = [
      "Started: Choose one",
      "Reopened: Run the tests",
      "Plan set: 9 steps, 2 done",
      "Plan estimate: about 2 hours",
      "Added step: Notarize",
      "Blocked: Sign the build — needs the certificate",
      "Let's plan the next step together",
      "Created",
    ].map((text, i) => ({ at: `2026-11-28T10:0${i}:00Z`, who: "assistant", text }));
    expect(activityFeed([], [], lines, [], "plan").map((f) => (f.kind === "moment" ? f.moment.text : ""))).toEqual([
      "Blocked: Sign the build — needs the certificate",
      "Added step: Notarize",
      "Plan estimate: about 2 hours",
      "Plan set: 9 steps, 2 done",
      "Reopened: Run the tests",
      "Started: Choose one",
    ]);
  });

  it("keeps the turn lines from an older server's history when it sends no runs", () => {
    expect(activityFeed([], [], history, []).filter((f) => f.kind === "moment")).toHaveLength(3);
  });
});

describe("a row's key", () => {
  const task = issue(1, {
    status: "working",
    live: running,
    plan: { done: 1, total: 3, current: { id: 2, title: "Build", state: "doing" } },
  });

  it("is the same while what the row shows is the same", () => {
    expect(taskRowKey({ ...task, updated: "later", body: "changed" })).toBe(taskRowKey(task));
  });

  it("changes with the title, the state, the ticks, the step or the blocker", () => {
    const key = taskRowKey(task);
    expect(taskRowKey({ ...task, title: "Other" })).not.toBe(key);
    expect(taskRowKey({ ...task, live: { state: "queued", alarm: false } })).not.toBe(key);
    expect(taskRowKey({ ...task, plan: { ...task.plan!, done: 2 } })).not.toBe(key);
    expect(taskRowKey({ ...task, plan: { ...task.plan!, current: { id: 3, title: "Sign", state: "doing" } } })).not.toBe(key);
    expect(taskRowKey({ ...task, plan: { ...task.plan!, blocker: "No key" } })).not.toBe(key);
    expect(taskRowKey({ ...task, status: "waiting", action: "Pick one" })).not.toBe(key);
  });
});

describe("the Task Thread feed (ADR 0038)", () => {
  it("rolls each subtask up into its parent's feed where it last moved, only under All", () => {
    const sub = issue(7, { updated: "2026-11-28T11:00:00Z" });
    const history = [{ at: "2026-11-28T10:00:00Z", who: "assistant", text: "Plan written" }];
    expect(activityFeed([], [], history, [], "all", [sub]).map((f) => f.kind)).toEqual(["subtask", "moment"]);
    expect(activityFeed([], [], history, [], "turns", [sub])).toEqual([]);
  });
});
