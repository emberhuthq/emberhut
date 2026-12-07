import { describe, expect, it } from "vitest";
import type { EmberhutState } from "@/api";
import { emberhutStatus } from "./status";

function baseState(overrides: Partial<EmberhutState> = {}): EmberhutState {
  return {
    on: true,
    busy: false,
    push: false,
    unread: false,
    pending: 0,
    checkins: [],
    did: [],
    chat: [],
    earlier: false,
    room: 1,
    ...overrides,
  };
}

describe("emberhutStatus", () => {
  it("reads 0-100 percentages from roomAccount for Claude", () => {
    const out = emberhutStatus(
      baseState({
        roomAccount: {
          provider: "claude",
          mode: "pinned",
          own: true,
          label: "Max 2",
          used5h: 82,
          used7d: 41,
          available: true,
        },
      }),
      false,
      false,
      { provider: "claude", model: "claude-opus-5-5", label: "Claude Opus 5.5", own: false, available: true },
    );
    expect(out).toEqual({ text: "Ready · 82% of 5-hour used", tone: "warning" });
  });

  it("suppresses quota warnings on non-usage providers such as Gemini", () => {
    const out = emberhutStatus(
      baseState({
        roomAccount: {
          provider: "gemini",
          mode: "providerManaged",
          own: false,
          label: "Google AI Ultra",
          used5h: 96,
          available: true,
          providerInfo: {
            kind: "gemini",
            label: "Google AI Ultra",
            status: "connected",
            supportsUsage: false,
          },
        },
      }),
      false,
      false,
      { provider: "gemini", model: "gemini-pro-orchestrator-neon", label: "Gemini Neon", own: true, available: true },
    );
    expect(out).toEqual({ text: "Ready", tone: "secondary" });
  });

  it("shows Ember Lite when running stateless fallback even while Home is asleep or unlinked", () => {
    expect(emberhutStatus(undefined, false, true, null, Date.now(), { active: true })).toEqual({
      text: "Ember Lite",
      tone: "secondary",
    });
  });
});
