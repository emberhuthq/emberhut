import { describe, expect, it } from "vitest";
import type { FocusExtractionStatusView } from "@/api";
import { canPick, customComplete, draftFrom, focusBadge, keyLine, modeLabel, modeOptions, readingMode, testLine, updateFor } from "./focus";

const status = (over: Partial<FocusExtractionStatusView>): FocusExtractionStatusView => ({
  mode: "auto_lite",
  configuredMode: "auto_lite",
  label: "Auto · Ember Lite",
  perceiveReady: false,
  structuredConfigured: false,
  abstainedTurns: 0,
  ...over,
});

describe("Focus's mode switcher", () => {
  it("offers the four ways, by their plain names", () => {
    expect(modeOptions.map((o) => o.label)).toEqual(["Auto · Ember Lite", "Local · Perceive", "Custom model", "Tasks & Manual"]);
    expect(modeLabel("perceive_local")).toBe("Local · Perceive");
  });

  it("sends the mode alone for every way but a custom model", () => {
    const draft = { url: "https://example.com/v1", model: "m", key: "k" };
    expect(updateFor("auto_lite", draft)).toEqual({ mode: "auto_lite" });
    expect(updateFor("perceive_local", draft)).toEqual({ mode: "perceive_local" });
    expect(updateFor("manual_and_tasks_only")).toEqual({ mode: "manual_and_tasks_only" });
  });

  it("sends a custom model with its address, its name, and a key only when one was typed", () => {
    expect(updateFor("custom_endpoint", { url: " https://example.com/v1 ", model: " m ", key: " k " })).toEqual({
      mode: "custom_endpoint",
      customUrl: "https://example.com/v1",
      customModel: "m",
      customKey: "k",
    });
    // An empty key box keeps the saved key.
    expect(updateFor("custom_endpoint", { url: "https://example.com/v1", model: "m", key: "" })).toEqual({
      mode: "custom_endpoint",
      customUrl: "https://example.com/v1",
      customModel: "m",
    });
  });

  it("waits for the custom model's form before switching to it", () => {
    const empty = draftFrom(undefined);
    expect(canPick("custom_endpoint", empty)).toBe(false);
    expect(canPick("auto_lite", empty)).toBe(true);
    expect(customComplete({ url: "example.com", model: "m", key: "" })).toBe(false);
    const saved = draftFrom({ customUrl: "http://10.0.0.5:8080/v1", customModel: "small" });
    expect(saved).toEqual({ url: "http://10.0.0.5:8080/v1", model: "small", key: "" });
    expect(canPick("custom_endpoint", saved)).toBe(true);
  });

  it("says whether a key is saved, never the key", () => {
    expect(keyLine({ customKeySaved: true })).toMatch(/A key is saved/);
    expect(keyLine({ customKeySaved: false })).toMatch(/Optional/);
  });
});

describe("Focus's status badge", () => {
  it("shows what reads messages now", () => {
    expect(focusBadge(status({}))).toEqual({ label: "Auto · Ember Lite", tone: "done", hint: null });
    expect(focusBadge(status({ mode: "manual_and_tasks_only", configuredMode: "manual_and_tasks_only", label: "Tasks & Manual" }))).toEqual(
      {
        label: "Tasks & Manual",
        tone: "muted",
        hint: null,
      },
    );
  });

  it("warns, with the server's plain hint, when what was picked isn't running", () => {
    const hint = "Sign in to enable automatic Focus with Ember Lite";
    expect(focusBadge(status({ mode: "manual_and_tasks_only", label: "Tasks & Manual", hint }))).toEqual({
      label: "Tasks & Manual",
      tone: "warning",
      hint,
    });
  });

  it("reads an older server's names", () => {
    expect(readingMode("llm_structured")).toBe("custom_endpoint");
    expect(focusBadge(status({ mode: "llm_structured", configuredMode: undefined, label: "" })).label).toBe("Custom model");
  });
});

describe("Focus's test", () => {
  it("shows the server's sentence, in the tone of how it went", () => {
    expect(testLine({ ok: true, mode: "auto_lite", message: "Ember Lite read a sample message in 840 ms.", latencyMs: 840 })).toEqual({
      text: "Ember Lite read a sample message in 840 ms.",
      tone: "done",
    });
    expect(testLine({ ok: false, mode: "custom_endpoint", message: "The address didn't answer." })).toEqual({
      text: "The address didn't answer.",
      tone: "danger",
    });
    expect(testLine({ ok: false, mode: "custom_endpoint", message: " " }).text).toBe("It didn't work.");
  });
});
