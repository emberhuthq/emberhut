import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Issue } from "@/api";
import { runningLine, runWho, spanWords } from "./liveWords";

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
