import { describe, expect, it } from "vitest";
import type { PickerPage, ProviderPreferences } from "@/api";
import { demoProviders } from "@/features/providers/fixtures";
import { RUNNER_DEFAULT_LABEL, taskModelLine, taskModelOptions } from "./taskModelChoices";

const picker: PickerPage = {
  instances: [
    {
      id: "personal",
      driver: "claude",
      device: "Home (PC)",
      label: "Personal Claude",
      initials: "PC",
      auth: "authenticated",
      available: true,
      models: [
        { id: "claude-opus-5-5", name: "Claude Opus 5.5", shortName: "Opus 5.5", isDefault: true },
        { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", shortName: "Sonnet 5.5", isDefault: false },
      ],
      modes: [{ mode: "auto", label: "Auto", allowed: true }],
    },
    {
      id: "acp",
      driver: "acp",
      device: "Home (PC)",
      label: "Gemini (agy)",
      initials: "AG",
      auth: "authenticated",
      available: true,
      models: [{ id: "gemini-4-neon", name: "Gemini Neon", shortName: "Neon", isDefault: true }],
      modes: [{ mode: "auto", label: "Auto", allowed: true }],
    },
  ],
  favorites: [],
  hiddenModels: [{ instanceId: "personal", model: "claude-sonnet-5-5" }],
  ceiling: "auto",
};

const prefs: ProviderPreferences = {
  favorites: [],
  defaultTasks: { instanceId: "acp", model: "gemini-4-neon", options: [] },
};

describe("task model choices from unified picker & preferences", () => {
  it("formats task model summary lines from preferences and task override", () => {
    expect(taskModelLine(picker, undefined, null)).toBe(`Default · ${RUNNER_DEFAULT_LABEL}`);
    expect(taskModelLine(picker, prefs, null)).toBe("Default · Gemini Neon");
    expect(taskModelLine(picker, prefs, "claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(taskModelLine(picker, prefs, "custom-model")).toBe("custom-model");
  });

  it("builds task model rows honoring hiddenModels and defaultTasks", () => {
    const rows = taskModelOptions(picker, prefs, demoProviders, null);
    expect(rows.map((r) => [r.model, r.checked])).toEqual([
      ["", true],
      ["claude-opus-5-5", false],
      ["gemini-4-neon", false],
    ]);
    expect(rows[0]?.label).toBe("Use default (Gemini Neon)");
    expect(rows[1]?.detail).toBe("Personal Claude · Claude Code");
    expect(rows[2]?.detail).toBe("Gemini (agy) · ACP agent");
  });
});
