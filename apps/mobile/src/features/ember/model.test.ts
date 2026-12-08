import { describe, expect, it } from "vitest";
import type { EmberModel, ModelBadge } from "@/api";
import { changeFor, defaultRows, modelChip, modelLine, ownRooms, roomRows } from "./model";

const opus = { provider: "claude", model: "claude-opus-5-5" } as const;
const sonnet = { provider: "claude", model: "claude-sonnet-5-5" } as const;
const neon = { provider: "gemini", model: "gemini-pro-orchestrator-neon" } as const;
const model: EmberModel = {
  default: { ...opus, account: "first" },
  label: "Claude Opus 5.5",
  options: [
    { ...opus, label: "Claude Opus 5.5", accounts: ["first", "second"], available: true },
    { ...sonnet, label: "Claude Sonnet 5.5", accounts: [], available: true },
    { ...neon, label: "Gemini Neon", accounts: ["A plan"], available: false, why: "Its plan's limit was reached" },
  ],
  rooms: [
    { room: 1, name: "Main", current: opus, label: "Claude Opus 5.5" },
    { room: 2, name: "Garden", own: sonnet, current: sonnet, label: "Claude Sonnet 5.5" },
  ],
};
const badge = (over: Partial<ModelBadge>): ModelBadge => ({ ...opus, label: "Claude Opus 5.5", own: false, available: true, ...over });

describe("the header's model chip", () => {
  it("says the model, quiet for the default", () => {
    expect(modelChip(badge({}))).toEqual({
      label: "Claude Opus 5.5",
      tone: "muted",
      icon: undefined,
      accessibilityLabel: "Model: Claude Opus 5.5, the default",
    });
  });

  it("marks a room's own choice", () => {
    expect(modelChip(badge({ ...neon, label: "Gemini Neon", own: true }))).toMatchObject({
      label: "Gemini Neon",
      tone: "own",
      icon: "pin",
      accessibilityLabel: "Model: Gemini Neon, this room's own",
    });
  });

  it("warns when the model can't answer now, own or not", () => {
    expect(modelChip(badge({ available: false }))).toMatchObject({ tone: "warning", icon: "alert-circle" });
    expect(modelChip(badge({ own: true, available: false }))?.accessibilityLabel).toBe(
      "Model: Claude Opus 5.5, this room's own, can't answer now",
    );
  });

  it("is not there for a server without models", () => {
    expect(modelChip(undefined)).toBeNull();
    expect(modelChip(null)).toBeNull();
  });
});

describe("a room's model picker", () => {
  it("offers the default first, then every option, the default checked in a room without its own", () => {
    const rows = roomRows(model, 1);
    expect(rows.map((r) => [r.label, r.checked, r.disabled])).toEqual([
      ["Use default (Claude Opus 5.5)", true, false],
      ["Claude Opus 5.5", false, false],
      ["Claude Sonnet 5.5", false, false],
      ["Gemini Neon", false, true],
    ]);
    expect(rows[1]?.detail).toBe("On first, then second");
    expect(rows[3]?.detail).toBe("Its plan's limit was reached");
  });

  it("checks the room's own, and treats a room the server doesn't list yet as on the default", () => {
    expect(
      roomRows(model, 2)
        .filter((r) => r.checked)
        .map((r) => r.label),
    ).toEqual(["Claude Sonnet 5.5"]);
    expect(roomRows(model, 99)[0]?.checked).toBe(true);
  });

  it("sends the room's choice, null for the default, and nothing for the one in use or one that can't answer", () => {
    const [useDefault, opusRow, sonnetRow, neonRow] = roomRows(model, 2);
    expect(changeFor(opusRow!, 2)).toEqual({ room: 2, choice: opus });
    expect(changeFor(useDefault!, 2)).toEqual({ room: 2, choice: null });
    expect(changeFor(sonnetRow!, 2)).toBeNull();
    expect(changeFor(neonRow!, 2)).toBeNull();
  });

  it("greys out models unavailable on the room's chosen target with the target's reason", () => {
    const rows = roomRows(model, 1, [{ model: "claude-sonnet-5-5", why: "The workstation's runner has no ACP agent" }]);
    const sonnetRow = rows.find((r) => r.label === "Claude Sonnet 5.5");
    expect(sonnetRow?.disabled).toBe(true);
    expect(sonnetRow?.detail).toBe("The workstation's runner has no ACP agent");
    expect(sonnetRow?.setup).toBeUndefined();
  });

  it("offers to set up a model Ember can install on the device, with the plain reason under it", () => {
    const missing = {
      model: "gemini-pro-orchestrator-neon",
      why: "Gemini isn't set up on Workstation yet",
      missingEngine: "acp" as const,
      machine: "ws",
      deviceLabel: "Workstation",
      canAutoSetup: true,
    };
    const neonRow = roomRows(model, 1, [missing]).find((r) => r.label === "Gemini Neon");
    expect(neonRow).toMatchObject({ disabled: true, detail: "Gemini isn't set up on Workstation yet", setup: missing });
    const manual = roomRows(model, 1, [{ ...missing, canAutoSetup: false }]).find((r) => r.label === "Gemini Neon");
    expect(manual?.setup).toBeUndefined();
  });
});

describe("the default's picker", () => {
  it("checks the default whatever account it is on, and sends a new default without a room", () => {
    const rows = defaultRows(model);
    expect(rows.map((r) => r.checked)).toEqual([true, false, false]);
    expect(changeFor(rows[1]!)).toEqual({ choice: sonnet });
    expect(changeFor(rows[0]!)).toBeNull();
  });

  it("lists the rooms with their own, and says so in Settings' line", () => {
    expect(ownRooms(model).map((r) => r.name)).toEqual(["Garden"]);
    expect(modelLine({ label: "Claude Opus 5.5", own: 0 })).toBe("Claude Opus 5.5 in every room");
    expect(modelLine({ label: "Claude Opus 5.5", own: 1 })).toBe("Claude Opus 5.5 · 1 room its own");
    expect(modelLine({ label: "Claude Opus 5.5", own: 3 })).toBe("Claude Opus 5.5 · 3 rooms their own");
  });
});
