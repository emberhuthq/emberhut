import { describe, expect, it } from "vitest";
import { ASSISTANT, taskKey, type Issue, type RunnerSession } from "@/api";
import {
  betweenName,
  betweenWords,
  cut,
  firstSentence,
  liveRowWords,
  QUOTE_MAX,
  runningLine,
  runWho,
  spanWords,
  spokenWords,
  stalledWords,
} from "./liveWords";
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
    const run = { machine: "runner-pc", place: "the Linux PC", thread: "r-1", title: "OpenSecond · Fix the build", worker: false };
    expect(runningLine(issue({ state: "running", alarm: false, run }))).toBe("Running · Fix the build on the Linux PC");
    expect(runningLine(issue({ state: "running", alarm: false, run: { ...run, worker: true, place: null } }))).toBe(
      "Running · OpenSecond's worker on runner-pc",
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
  { id: "r-1", title: "OpenSecond · Fix the build", status: "completed", updatedAt: "2026-11-25T10:00:00Z", tasks: [1] },
  { id: "r-0", title: "Older one", status: "completed", updatedAt: "2026-11-25T08:00:00Z", tasks: [1] },
  { id: "r-2", title: "Elsewhere", status: "completed", updatedAt: "2026-11-25T11:00:00Z", tasks: [2] },
] as unknown as RunnerSession[];

describe("between turns", () => {
  it("says what it waits on, and whose turn it was apart, muted", () => {
    const live = { state: "between", alarm: false, since: "2026-11-25T10:00:00Z", waitingOn: "the merge queue" };
    const words = betweenWords(issue(live), sessions);
    expect(words).toEqual({ state: "Waiting on the merge queue", quote: "Fix the build" });
    expect(spokenWords(words!)).toBe("Waiting on the merge queue · Fix the build");
    expect(betweenWords(issue({ ...live, blocked: true }), [])).toEqual({ state: "Blocked: the merge queue", quote: null });
    expect(betweenName({})).toBe("Between turns");
    expect(statusName(issue(live))).toBe("Waiting on the merge queue");
    expect(stateTone(issue(live))).toBe("working");
    expect(runningLine(issue(live))).toBeNull();
  });
});

describe("stalled", () => {
  const now = new Date("2026-11-25T10:40:00Z");
  it("reads as stuck: how long in its state, who said it and what apart", () => {
    const live = {
      state: "stalled",
      alarm: false,
      since: "2026-11-25T10:00:00Z",
      waitingOn: "the merge queue",
      last: { line: "Pushed it" },
    };
    expect(stalledWords(issue(live), sessions, now)).toEqual({
      state: "Stalled · 40 min",
      quote: "since Fix the build said: waiting on the merge queue",
    });
    expect(liveRowWords(issue(live), sessions, now)).toEqual(stalledWords(issue(live), sessions, now));
    expect(statusName(issue(live))).toBe("Stalled");
    expect([stateTone(issue(live)), stateTone(issue({ ...live, alarm: true }))]).toEqual(["warning", "danger"]);
  });

  it("leaves out what the server didn't send", () => {
    const bare = { state: "stalled", alarm: false, since: "2026-11-25T08:40:00Z" };
    expect(stalledWords(issue(bare), [], now)).toEqual({ state: "Stalled · 2 h", quote: null });
    expect(stalledWords(issue({ ...bare, last: { line: "Pushed it" } }), [], now)).toEqual({
      state: "Stalled · 2 h",
      quote: "since its last turn said: Pushed it",
    });
    expect(stalledWords(issue({ state: "stalled", alarm: false, waitingOn: "a review", blocked: true }), [], now)).toEqual({
      state: "Stalled",
      quote: "since its last turn said: blocked: a review",
    });
    expect(stalledWords(issue({ state: "stalled", alarm: false }), [], now)).toEqual({ state: "Stalled", quote: null });
    expect(stalledWords(issue({ state: "running", alarm: false }), [], now)).toBeNull();
  });

  it("with no STATUS line, quotes the first sentence only", () => {
    const line = "My advice: ship it. Three reviewers read it through and found nothing broken. The rest can wait.";
    const live = { state: "stalled", alarm: false, since: "2026-11-23T15:40:00Z", last: { line } };
    expect(stalledWords(issue(live), [], now)).toEqual({ state: "Stalled · 43 h", quote: "since its last turn said: My advice: ship it." });
  });

  it("cuts a long quote to its most characters", () => {
    const long = { state: "stalled", alarm: false, last: { line: "word ".repeat(60) } };
    const said = stalledWords(issue(long), [], now)!.quote!.replace("since its last turn said: ", "");
    expect(said.endsWith("…")).toBe(true);
    expect(Array.from(said).length).toBeLessThanOrEqual(QUOTE_MAX + 1);
    const status = { state: "stalled", alarm: false, waitingOn: "x".repeat(200) };
    expect(stalledWords(issue(status), [], now)!.quote!.endsWith("…")).toBe(true);
  });
});

describe("quoting", () => {
  it("ends a sentence at its stop before a space", () => {
    expect(firstSentence("Done. Then more.")).toBe("Done.");
    expect(firstSentence("Ready? Yes")).toBe("Ready?");
    expect(firstSentence("Shipped v0.1.0 to the store")).toBe("Shipped v0.1.0 to the store");
    expect(firstSentence("Wait... then go")).toBe("Wait...");
    expect(firstSentence("  One line only.  ")).toBe("One line only.");
    expect(firstSentence("")).toBe("");
  });

  it("cuts at N characters with an ellipsis", () => {
    expect(cut("Fix the build", 7)).toBe("Fix the…");
    expect(cut("Fix it", 6)).toBe("Fix it");
  });
});
