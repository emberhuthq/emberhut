import { describe, expect, it } from "vitest";
import type { LiveStep } from "@/api";
import { stepMark, stepSpoken, stepsWord, trailCount } from "./liveSteps";
import { stepDetailSubline } from "./trace";

const step = (status: string, label = "Reading main.rs"): LiveStep => ({ id: label, kind: "tool", label, status });

describe("the working line's trail", () => {
  it("counts its steps once one has ended", () => {
    expect(trailCount([])).toBeNull();
    expect(trailCount([step("running")])).toBeNull();
    expect(trailCount([step("done"), step("running")])).toBe(2);
    expect(trailCount([step("failed")])).toBe(1);
    expect(stepsWord(1)).toBe("1 step");
    expect(stepsWord(3)).toBe("3 steps");
  });

  it("marks each step, a word it doesn't know as running", () => {
    expect([step("done"), step("failed"), step("running"), step("queued")].map(stepMark)).toEqual(["done", "failed", "running", "running"]);
    expect(stepSpoken(step("failed", "Running: make"))).toBe("Running: make, failed");
    expect(stepDetailSubline({ files: [{ path: "src/app.rs", edited: false }] })).toBe("src/app.rs");
  });
});
