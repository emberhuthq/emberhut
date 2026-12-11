import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Issue, type RunInfo, type RunnerSession } from "@/api";
import { noOneOnIt, runPhase, runRows, runSheet, runTimes, sessionsLine, unlistedSessions, workerAtWork } from "./runList";

const now = new Date("2026-11-28T12:00:00Z");

function issue(fields: Partial<Issue> = {}): Issue {
  return {
    id: 1,
    key: taskKey(1),
    title: "Task 1",
    owner: ASSISTANT,
    status: "working",
    priority: 0,
    today: false,
    updated: "",
    ...fields,
  };
}

function run(fields: Partial<RunInfo> = {}): RunInfo {
  return {
    id: 1,
    kind: "worker",
    machine: "worker",
    thread: "worker-1-1",
    title: null,
    asked: null,
    answer: null,
    status: null,
    requested: null,
    started: null,
    ended: null,
    outcome: null,
    ...fields,
  };
}

function session(id: string, fields: Partial<RunnerSession> = {}): RunnerSession {
  return {
    id,
    machine: "m1",
    place: "the PC",
    title: id,
    project: "",
    status: "completed",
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
    tasks: [1],
    room: 1,
    ...fields,
  };
}

const stalled = issue({ live: { state: "stalled", alarm: false } });

// The case the list is for: a task whose work was a worker's, one finished and one imported run the server closed.
const runs = [
  run({
    id: 31,
    asked: "Name the report",
    answer: "Named it.",
    started: "2026-11-27T09:00:00Z",
    ended: "2026-11-27T09:20:00Z",
    outcome: "completed",
    account: "Example account",
    live: false,
    session: "w-1",
  }),
  run({
    id: 30,
    asked: "Make episode 1",
    answer: "My advice: post it.",
    started: "2026-11-26T08:00:00Z",
    ended: "2026-11-26T10:00:00Z",
    outcome: "lost",
    live: false,
    session: null,
    imported: true,
  }),
];

describe("a task's runs under Sessions", () => {
  it("lists every past run with its state, account and times, and what opening it shows", () => {
    const rows = runRows(stalled, runs, [], now);
    expect(rows.map((r) => [r.phase, r.who, r.opens.kind, r.movable])).toEqual([
      ["finished", "OpenSecond's worker", "session", false],
      ["lost", "OpenSecond's worker", "sheet", false],
    ]);
    expect(rows[0]!.line).toMatch(/^Finished · Example account · .+ → .+ · 20 min$/);
    expect(rows[1]!.line).toMatch(/· imported$/);
    expect(sessionsLine(rows, now)).toBe("2 · last finished yesterday");
  });

  it("says a running one is running, and keeps Move to task… on a runner's session", () => {
    const rows = runRows(
      stalled,
      [run({ id: 5, kind: "thread", thread: "r-1", live: true, session: "r-1", started: "2026-11-28T11:50:00Z" })],
      [],
      now,
    );
    expect(rows[0]!.phase).toBe("running");
    expect(rows[0]!.movable).toBe(true);
    expect(sessionsLine(rows, now)).toBe("1 · 1 running");
  });

  it("reads how each ended", () => {
    expect(runPhase(run({ ended: "2026-11-27T09:00:00Z", outcome: "stopped" }), stalled)).toBe("stopped");
    expect(runPhase(run({ ended: "2026-11-27T09:00:00Z", outcome: "failed" }), stalled)).toBe("failed");
    expect(runPhase(run({ ended: "2026-11-27T09:00:00Z" }), stalled)).toBe("finished");
    expect(runPhase(run({ started: "2026-11-26T08:00:00Z" }), stalled)).toBe("lost");
    expect(runTimes(run({ started: "2026-11-26T08:00:00Z" }), "lost", now)).toMatch(/no end heard$/);
  });

  it("still reads an older server's open run as running", () => {
    const task = issue({ live: { state: "running", alarm: false, run: { machine: "runner", thread: "r-1", worker: false } } });
    expect(runPhase(run({ kind: "thread", thread: "r-1", started: "2026-11-28T11:00:00Z" }), task)).toBe("running");
  });

  it("opens an older server's turn in the session the page lists, and lists the sessions no run names", () => {
    const listed = [session("r-1"), session("r-9")];
    const rows = runRows(stalled, [run({ id: 2, kind: "thread", thread: "r-1", ended: "2026-11-28T10:00:00Z" })], listed, now);
    expect(rows[0]!.opens).toEqual({ kind: "session", id: "r-1" });
    expect(rows[0]!.who).toBe("r-1 on the PC");
    expect(unlistedSessions(rows, listed).map((s) => s.id)).toEqual(["r-9"]);
  });

  it("shows a run with no transcript as its sheet", () => {
    const sheet = runSheet(runs[1]!, stalled, [], now);
    expect(sheet.title).toBe("OpenSecond's worker · Lost");
    expect(sheet.facts).toMatch(/^Lost · .+ → .+ · 2 h$/);
    expect([sheet.outcome, sheet.asked, sheet.answer]).toEqual(["lost", "Make episode 1", "My advice: post it."]);
    expect(sheet.why).toMatch(/from an import/);
  });
});

describe("the head", () => {
  it("names a live worker run as the session at work", () => {
    const task = issue({
      live: {
        state: "running",
        alarm: false,
        run: { machine: "worker", thread: "worker-1-2", worker: true, started: "2026-11-28T11:55:00Z", session: "w-1" },
      },
    });
    expect(workerAtWork(task, [], now)).toEqual({ session: "w-1", line: "OpenSecond's worker · started 5 min ago" });
    expect(workerAtWork(stalled, runs, now)).toBeNull();
  });

  it("says no one is on an open task with nothing behind it", () => {
    expect(noOneOnIt(stalled)).toBe(true);
    expect(noOneOnIt(issue({ status: "done", live: { state: "stalled", alarm: false } }))).toBe(false);
    expect(noOneOnIt(issue({ live: { state: "running", alarm: false } }))).toBe(false);
  });
});
