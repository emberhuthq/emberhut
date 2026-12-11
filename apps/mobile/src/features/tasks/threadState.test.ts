import { describe, expect, it } from "vitest";
import { ASSISTANT, OWNER, type Issue } from "@/api";
import {
  composerPlaceholder,
  conversation,
  elapsedWords,
  isLogArtifact,
  isSystemMoment,
  resultCallouts,
  resultText,
  ringFraction,
  stepMeta,
  threadPrimary,
  threadState,
  threadStateLabel,
  splitOutputs,
} from "./threadState";

type T = Pick<Issue, "status" | "live" | "plan" | "decision">;
const running = { state: "running", alarm: false };

describe("a task thread's one state", () => {
  it("never calls a run with every step done running: it's ready for review", () => {
    const finished: T = { status: "working", live: running, plan: { done: 5, total: 5 } };
    expect(threadState(finished)).toBe("ready");
    expect(threadStateLabel(finished)).toBe("Ready for review");
    expect(threadPrimary(finished)).toBe("markDone");
  });

  it("runs only while live, open and with steps left; Stop is offered only then", () => {
    const live: T = { status: "working", live: running, plan: { done: 3, total: 5 } };
    expect(threadState(live)).toBe("running");
    expect(threadStateLabel(live)).toBe("Working");
    expect(threadPrimary(live)).toBe("stop");
    const idle: T = { status: "todo", live: { state: "todo", alarm: false }, plan: { done: 1, total: 5 } };
    expect(threadState(idle)).toBe("ready");
    expect(threadStateLabel(idle)).toBe("Not running");
    expect(threadPrimary(idle)).not.toBe("stop");
  });

  it("reads waiting, done and failed before anything else", () => {
    expect(threadState({ status: "waiting", live: running, plan: null })).toBe("waiting");
    expect(threadPrimary({ status: "waiting", live: null, plan: null, decision: { question: "Ship?", options: ["Ship"] } })).toBe("decide");
    expect(threadState({ status: "done", live: running, plan: { done: 2, total: 5 } })).toBe("done");
    expect(threadPrimary({ status: "done", live: null, plan: null })).toBe("reopen");
    expect(threadState({ status: "working", live: { state: "failed", alarm: true }, plan: null })).toBe("failed");
    expect(threadStateLabel({ status: "working", live: { state: "crashed", alarm: true }, plan: null })).toBe("Failed");
  });
});

describe("the progress ring's arc", () => {
  it("fills done of total, keeps a sliver while alive, and is full once done", () => {
    expect(ringFraction(2, 5, "running")).toBeCloseTo(0.4);
    expect(ringFraction(0, 5, "running")).toBeCloseTo(0.12);
    expect(ringFraction(0, 5, "waiting")).toBeCloseTo(0.12);
    expect(ringFraction(0, 5, "idle")).toBe(0);
    expect(ringFraction(1, 4, "done")).toBe(1);
  });
});

describe("the result and the trace", () => {
  it("takes the assistant's latest word as the result, skipping the system's bookkeeping", () => {
    const history = [
      { at: "1", who: ASSISTANT, text: "Created by the assistant" },
      { at: "2", who: ASSISTANT, text: "Draft is ready.\n- [confirm] the launch date\n- links checked" },
      { at: "3", who: ASSISTANT, text: "Plan set: 5 steps" },
      { at: "4", who: ASSISTANT, text: "Ticked step 5" },
      { at: "5", who: OWNER, text: "Thanks" },
    ];
    const text = resultText({ last: null }, history);
    expect(text).toContain("Draft is ready.");
    expect(resultCallouts(text)).toEqual(["the launch date"]);
    expect(isSystemMoment({ text: "Plan set: 5 steps" })).toBe(true);
    expect(isSystemMoment({ text: "Draft is ready." })).toBe(false);
    expect(resultText({ last: "Shipped it" }, [])).toBe("Shipped it");
  });

  it("speaks plainly in the composer and the hero's meta line", () => {
    expect(composerPlaceholder("running")).toBe("Steer this task...");
    expect(composerPlaceholder("ready")).toBe("Ask for a revision or follow up...");
    expect(composerPlaceholder("done")).toBe("Ask for a revision or follow up...");
    const now = new Date("2026-12-09T12:00:00Z");
    expect(elapsedWords(new Date("2026-12-09T11:46:00Z"), now)).toBe("14m");
    expect(stepMeta(2, 5, "14m", "running")).toBe("Step 3 of 5 · 14m elapsed");
  });
});

describe("the conversation and the outputs, apart from the bookkeeping", () => {
  const history = [
    { at: "1", who: ASSISTANT, text: "Created by the assistant" },
    { at: "2", who: ASSISTANT, text: "Requested by the owner: their message at 07:40 in Launch." },
    { at: "3", who: ASSISTANT, text: "A worker started on it" },
    { at: "4", who: "worker", text: "All four handles are free." },
    { at: "5", who: OWNER, text: "Which one is shortest?" },
    { at: "6", who: "worker", text: "I'd take @opensecond." },
    { at: "7", who: ASSISTANT, text: "Re-checked: still needs you" },
  ];

  it("keeps lifecycle lines out of the conversation and out of the result", () => {
    expect(isSystemMoment({ text: "Requested by the owner: their message" })).toBe(true);
    expect(isSystemMoment({ text: "A worker started on it" })).toBe(true);
    expect(isSystemMoment({ text: "Re-checked: still needs you" })).toBe(true);
    const result = resultText({ last: null }, history);
    expect(result).toBe("I'd take @opensecond.");
    expect(conversation(history, result).map((m) => m.text)).toEqual(["All four handles are free.", "Which one is shortest?"]);
  });

  it("puts an HTML deliverable first and keeps browser logs out of the outputs", () => {
    expect(isLogArtifact({ name: "AB-12.md", caption: null })).toBe(true);
    expect(isLogArtifact({ name: "notes.md", caption: "Browser log" })).toBe(true);
    expect(isLogArtifact({ name: "beta-invite.md", caption: "The invite" })).toBe(false);
    const split = splitOutputs([
      { id: 1, kind: "image", name: "avatar.png", url: "/a/1", at: "" },
      { id: 2, kind: "md", name: "task-906.md", caption: "Browser log", url: "/a/2", at: "" },
      { id: 3, kind: "html", name: "report.html", url: "/a/3", at: "" },
    ]);
    expect(split.outputs.map((a) => a.id)).toEqual([3]);
    expect(split.media.map((a) => a.id)).toEqual([1]);
    expect(split.logs.map((a) => a.id)).toEqual([2]);
  });
});
