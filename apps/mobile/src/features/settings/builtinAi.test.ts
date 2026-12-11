import { describe, expect, it } from "vitest";
import {
  builtinAiChoices,
  builtinAiSubtitle,
  builtinAiTitle,
  canPick,
  customComplete,
  draftFrom,
  hintLine,
  keyLine,
  testLine,
  updateFor,
} from "./builtinAi";

describe("Built-in AI & Privacy's choices", () => {
  it("offers the four, Ember Lite first and tagged Default, in the card's words", () => {
    expect(builtinAiTitle).toBe("Built-in AI & Privacy");
    expect(builtinAiSubtitle).toBe("Choose how OpenSecond's built-in services (Focus, Memory, Guided Setup) run.");
    expect(builtinAiChoices.map((c) => [c.mode, c.label])).toEqual([
      ["ember_lite", "Ember Lite"],
      ["local", "Local on this device"],
      ["custom", "Your own model"],
      ["off", "Manual only (Off)"],
    ]);
    expect(builtinAiChoices.filter((c) => c.tag).map((c) => [c.mode, c.tag])).toEqual([["ember_lite", "Default"]]);
    expect(builtinAiChoices[0]?.line).toBe("Included, stateless, zero retention — works out of the box.");
    expect(builtinAiChoices[3]?.line).toBe("No background AI calls. Focus follows task plans and pins only.");
  });

  it("never says hut", () => {
    const words = [builtinAiTitle, builtinAiSubtitle, ...builtinAiChoices.flatMap((c) => [c.label, c.line, c.tag ?? ""])];
    for (const word of words) expect(word).not.toMatch(/\bhuts?\b/i);
  });

  it("sends the mode alone for every choice but a model of your own", () => {
    const draft = { url: "https://example.com/v1", model: "m", key: "k" };
    expect(updateFor("ember_lite", draft)).toEqual({ mode: "ember_lite" });
    expect(updateFor("local", draft)).toEqual({ mode: "local" });
    expect(updateFor("off")).toEqual({ mode: "off" });
  });

  it("sends a model of your own with its address, its name, and a key only when one was typed", () => {
    expect(updateFor("custom", { url: " https://example.com/v1 ", model: " m ", key: " k " })).toEqual({
      mode: "custom",
      customUrl: "https://example.com/v1",
      customModel: "m",
      customKey: "k",
    });
    // An empty key box keeps the saved key.
    expect(updateFor("custom", { url: "https://example.com/v1", model: "m", key: "" })).toEqual({
      mode: "custom",
      customUrl: "https://example.com/v1",
      customModel: "m",
    });
  });

  it("waits for the form before switching to a model of your own", () => {
    const empty = draftFrom(undefined);
    expect(canPick("custom", empty)).toBe(false);
    expect(canPick("ember_lite", empty)).toBe(true);
    expect(customComplete({ url: "example.com", model: "m", key: "" })).toBe(false);
    const saved = draftFrom({ customUrl: "http://10.0.0.5:8080/v1", customModel: "small" });
    expect(saved).toEqual({ url: "http://10.0.0.5:8080/v1", model: "small", key: "" });
    expect(canPick("custom", saved)).toBe(true);
  });

  it("says whether a key is saved, never the key", () => {
    expect(keyLine({ customKeySaved: true })).toMatch(/A key is saved/);
    expect(keyLine({ customKeySaved: false })).toMatch(/Optional/);
  });
});

describe("Built-in AI & Privacy's test and hint", () => {
  it("shows the server's sentence, green when it worked and red when not", () => {
    expect(testLine({ ok: true, mode: "ember_lite", message: "Ember Lite read a sample message in 840 ms.", latencyMs: 840 })).toEqual({
      text: "Ember Lite read a sample message in 840 ms.",
      tone: "done",
    });
    expect(testLine({ ok: false, mode: "custom", message: "The address didn't answer." })).toEqual({
      text: "The address didn't answer.",
      tone: "danger",
    });
    expect(testLine({ ok: false, mode: "custom", message: " " }).text).toBe("It didn't work.");
  });

  it("shows the hint only when the server gives one", () => {
    expect(hintLine({ hint: "Sign in to use Ember Lite" })).toBe("Sign in to use Ember Lite");
    expect(hintLine({ hint: null })).toBeNull();
    expect(hintLine({ hint: "  " })).toBeNull();
    expect(hintLine({})).toBeNull();
  });
});
