import { describe, expect, it } from "vitest";
import type { ProviderDescriptor, TasksModel } from "@/api";
import { runsOn, taskModelLine, taskModelRows, tasksModelChange, tasksModelRows, withTasksModels } from "./tasksModel";

const model: TasksModel = {
  default: null,
  label: "Each runner's default",
  options: [
    { provider: "claude", model: "claude-opus-5-5", label: "Claude Opus 5.5", accounts: [], available: true },
    { provider: "gemini", model: "gemini-pro-orchestrator-neon", label: "Gemini Neon", accounts: [], available: true },
  ],
};

describe("the tasks' model", () => {
  it("offers each runner's default first, checked while none is chosen", () => {
    const rows = tasksModelRows(model);
    expect(rows.map((r) => r.label)).toEqual(["Each runner's default", "Claude Opus 5.5", "Gemini Neon"]);
    expect(rows[0]?.checked).toBe(true);
    expect(rows[2]?.detail).toContain("ACP agent");
    expect(tasksModelChange(rows[2]!)).toEqual({ choice: { provider: "gemini", model: "gemini-pro-orchestrator-neon" } });
    expect(tasksModelChange(rows[0]!)).toBeNull();
  });

  it("marks the chosen default", () => {
    const neon = { ...model, default: { provider: "gemini" as const, model: "gemini-pro-orchestrator-neon" }, label: "Gemini Neon" };
    const rows = tasksModelRows(neon);
    expect(rows.filter((r) => r.checked).map((r) => r.label)).toEqual(["Gemini Neon"]);
    expect(tasksModelChange(rows[0]!)).toEqual({ choice: null });
  });

  it("names a task's own model, else the default", () => {
    expect(taskModelLine(model, null)).toBe("Default · Each runner's default");
    expect(taskModelLine(model, "gemini-pro-orchestrator-neon")).toBe("Gemini Neon");
    expect(taskModelLine(undefined, "claude-next")).toBe("claude-next");
    const rows = taskModelRows(model, "claude-opus-5-5");
    expect(rows.find((r) => r.checked)?.label).toBe("Claude Opus 5.5");
    expect(rows[0]?.label).toBe("Use default (Each runner's default)");
  });

  it("adds the tasks' models a session list lacks", () => {
    const list = withTasksModels([{ id: "claude-opus-5-5", name: "Opus 5.5" }], model);
    expect(list.map((m) => m.id)).toEqual(["claude-opus-5-5", "gemini-pro-orchestrator-neon"]);
  });

  it("says where a model runs from the providers' descriptors, else the option's provider", () => {
    const descriptors: ProviderDescriptor[] = [
      { driver: "claude", label: "Claude Code", multiInstance: true },
      { driver: "acp", label: "ACP agent", multiInstance: false, modelPrefixes: ["gemini-"] },
    ];
    const acp = "On the runner's ACP agent, no Claude account";
    const claude = "On Claude Code, on the runner's accounts";
    expect(runsOn("gemini-4-neon", descriptors)).toBe(acp);
    expect(runsOn("claude-opus-5-5", descriptors)).toBe(claude);
    // Not read yet: the server's option says.
    expect(runsOn("gemini-4-neon", undefined, "gemini")).toBe(acp);
    expect(runsOn("claude-opus-5-5", undefined, "claude")).toBe(claude);
    expect(tasksModelRows(model, descriptors)[2]?.detail).toBe(acp);
    expect(taskModelRows(model, null, descriptors)[1]?.detail).toBe(claude);
  });
});
