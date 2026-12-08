import { describe, expect, it } from "vitest";
import { ASSISTANT, OWNER, type Issue, type Plan, type PlanStep } from "@/api";
import {
  composerPlaceholder,
  elapsedWords,
  isSystemMoment,
  journeyStops,
  resultCallouts,
  resultText,
  ringFraction,
  stepMeta,
  threadPrimary,
  threadState,
  threadStateLabel,
} from "./threadState";

type T = Pick<Issue, "status" | "live" | "plan" | "decision">;
const running = { state: "running", alarm: false };

function step(id: number, state: string): PlanStep {
  return { id, title: `Step ${id}`, state, updated: "2026-12-09T10:00:00Z" };
}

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

describe("the journey track", () => {
  const plan = (states: string[]): Plan => ({ steps: states.map((s, i) => step(i + 1, s)), summary: { done: 0, total: states.length } });

  it("runs from Start through each step to the deliverable, the live marker on the step at work", () => {
    const stops = journeyStops(plan(["done", "done", "doing", "todo", "todo"]), "running");
    expect(stops.map((s) => s.mark)).toEqual(["done", "done", "done", "now", "todo", "todo", "todo"]);
    expect(stops[0]!.label).toBe("Start");
    expect(stops.at(-1)!.label).toBe("Deliverable");
  });

  it("folds the middle of a long plan, keeping the live step in sight", () => {
    const stops = journeyStops(plan(["done", "done", "done", "done", "done", "doing", "todo", "todo", "todo", "todo"]), "running");
    expect(stops.length).toBeLessThan(12);
    expect(stops.some((s) => s.folded)).toBe(true);
    expect(stops.filter((s) => s.mark === "now")).toHaveLength(1);
  });

  it("marks the deliverable reached once done", () => {
    expect(journeyStops(plan(["done", "done"]), "done").at(-1)!.mark).toBe("done");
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
