import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Issue, type RunnerSession } from "@/api";
import { betweenLine, betweenName, liveRowLine, runningLine, runWho, spanWords, stalledLine } from "./liveWords";
import { stateTone, statusName } from "./model";

const issue = (live: Issue["live"]): Issue => ({
  id: 1,
  key: taskKey(1),
  title: "Task",
  owner: ASSISTANT,
  status: "working",
  priority: 0,
  today: false,
  updated: "",
  live,
});

describe("which one runs", () => {
  it("names the session, or the worker, and where", () => {
    const run = { machine: "runner-pc", place: "the Linux PC", thread: "r-1", title: "Emberhut · Fix the build", worker: false };
    expect(runningLine(issue({ state: "running", alarm: false, run }))).toBe("Running · Fix the build on the Linux PC");
    expect(runningLine(issue({ state: "running", alarm: false, run: { ...run, worker: true, place: null } }))).toBe(
      "Running · Emberhut's worker on runner-pc",
    );
    expect(runWho({ title: null, worker: false })).toBe("a session");
  });

  it("says nothing unless a turn runs now", () => {
    expect(runningLine(issue({ state: "queued", alarm: false, run: { machine: "m", thread: "t", worker: true } }))).toBeNull();
    expect(runningLine(issue({ state: "running", alarm: false, runner: "browser" }))).toBeNull();
    expect(runningLine(issue(null))).toBeNull();
  });
});

describe("spans", () => {
  it("read in minutes, hours, then days", () => {
    expect(spanWords(40 * 60_000)).toBe("40 min");
    expect(spanWords(3 * 3600_000 + 5)).toBe("3 h");
    expect(spanWords(50 * 3600_000)).toBe("2 d");
    expect(spanWords(-5)).toBe("0 min");
  });
});

const sessions = [
  { id: "r-1", title: "Emberhut · Fix the build", status: "completed", updatedAt: "2026-11-25T10:00:00Z", tasks: [1] },
  { id: "r-0", title: "Older one", status: "completed", updatedAt: "2026-11-25T08:00:00Z", tasks: [1] },
  { id: "r-2", title: "Elsewhere", status: "completed", updatedAt: "2026-11-25T11:00:00Z", tasks: [2] },
] as unknown as RunnerSession[];

describe("between turns", () => {
  it("says what it waits on, and whose turn it was", () => {
    const live = { state: "between", alarm: false, since: "2026-11-25T10:00:00Z", waitingOn: "the merge queue" };
    expect(betweenLine(issue(live), sessions)).toBe("Waiting on the merge queue · Fix the build");
    expect(betweenLine(issue({ ...live, blocked: true }), [])).toBe("Blocked: the merge queue");
    expect(betweenName({})).toBe("Between turns");
    expect(statusName(issue(live))).toBe("Waiting on the merge queue");
    expect(stateTone(issue(live))).toBe("working");
    expect(runningLine(issue(live))).toBeNull();
  });
});

describe("stalled", () => {
  const now = new Date("2026-11-25T10:40:00Z");
  it("reads as stuck: how long, who said it and what", () => {
    const live = { state: "stalled", alarm: false, since: "2026-11-25T10:00:00Z", waitingOn: "the merge queue" };
    expect(stalledLine(issue(live), sessions, now)).toBe("Stalled · 40 min since Fix the build said: waiting on the merge queue");
    expect(liveRowLine(issue(live), sessions, now)).toBe(stalledLine(issue(live), sessions, now));
    expect(statusName(issue(live))).toBe("Stalled");
    expect([stateTone(issue(live)), stateTone(issue({ ...live, alarm: true }))]).toEqual(["warning", "danger"]);
  });

  it("leaves out what the server didn't send", () => {
    const bare = { state: "stalled", alarm: false, since: "2026-11-25T08:40:00Z" };
    expect(stalledLine(issue(bare), [], now)).toBe("Stalled · 2 h");
    expect(stalledLine(issue({ ...bare, last: { line: "Pushed it" } }), [], now)).toBe("Stalled · 2 h since its last turn said: Pushed it");
    expect(stalledLine(issue({ state: "stalled", alarm: false }), [], now)).toBe("Stalled");
    expect(stalledLine(issue({ state: "running", alarm: false }), [], now)).toBeNull();
  });
});
