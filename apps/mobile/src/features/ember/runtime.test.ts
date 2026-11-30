import { describe, expect, it } from "vitest";
import { formatResetTime, meterFillColor, summarizeRuntime } from "./runtime";

describe("room runtime helpers", () => {
  it("shows stacked meters and warning/danger tones for Claude rooms", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    const summary = summarizeRuntime(
      { provider: "claude", model: "claude-opus-5-5", label: "Claude Opus 5.5", own: false, available: true },
      { label: "Server", online: true, own: false },
      {
        provider: "claude",
        mode: "pinned",
        own: true,
        accountId: "max-2",
        label: "Max 2",
        used5h: 82,
        used7d: 41,
        available: true,
      },
      now,
    );
    expect(summary).not.toBeNull();
    expect(summary?.showMeters).toBe(true);
    expect(summary?.own).toBe(true);
    expect(summary?.tone).toBe("warning");
    expect(summary?.used5h).toBe(82);
    expect(summary?.used7d).toBe(41);
    expect(meterFillColor(82)).toBe("warning");
    expect(meterFillColor(95)).toBe("danger");
    expect(meterFillColor(28)).toBe("success");
  });

  it("never exposes usage bars for Gemini ACP or non-usage providers", () => {
    const summary = summarizeRuntime(
      { provider: "gemini", model: "gemini-pro-orchestrator-neon", label: "Gemini Neon", own: true, available: true },
      { label: "Server", online: true, own: false },
      {
        provider: "gemini",
        mode: "providerManaged",
        own: false,
        label: "Google AI Ultra",
        used5h: 92,
        used7d: 88,
        available: true,
        providerInfo: {
          kind: "gemini",
          label: "Google AI Ultra",
          plan: "Google AI Ultra",
          authMode: "CLI session",
          status: "connected",
          supportsUsage: false,
        },
      },
    );
    expect(summary?.showMeters).toBe(false);
    expect(summary?.used5h).toBeUndefined();
    expect(summary?.used7d).toBeUndefined();
    expect(summary?.accessibilityLabel).not.toContain("92%");
    expect(summary?.accessibilityLabel).toContain("Google AI Ultra");
  });

  it("formats future reset timestamps and flags offline pinned huts", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    const offline = summarizeRuntime(
      { provider: "claude", model: "claude-opus-5-5", label: "Claude Opus 5.5", own: false, available: true },
      { label: "Workstation · api", machine: "workstation", folder: "~/api", online: false, own: true },
      undefined,
      now,
    );
    expect(offline?.offline).toBe(true);
    expect(offline?.tone).toBe("warning");
    expect(formatResetTime("2026-11-30T14:30:00Z", now)).toMatch(/^resets /);
    expect(formatResetTime("2026-11-30T10:00:00Z", now)).toBe("");
  });
});
