import { describe, expect, it } from "vitest";
import { checkLiteUrl, DEFAULT_OPENSECOND_LITE_URL, EMBER_LITE_MODEL, resolveLiteUrl } from "./lite";

describe("Ember Lite config", () => {
  it("defaults to the public Ember Lite endpoint and ember-lite model", () => {
    expect(DEFAULT_OPENSECOND_LITE_URL).toBe("https://lite.opensecond.ai/v1/chat/completions");
    expect(EMBER_LITE_MODEL).toBe("ember-lite");
    expect(resolveLiteUrl({})).toBe(DEFAULT_OPENSECOND_LITE_URL);
    expect(resolveLiteUrl({ publicUrl: "  ", liteUrl: "" })).toBe(DEFAULT_OPENSECOND_LITE_URL);
  });

  it("resolves overrides in priority order and skips invalid entries", () => {
    expect(
      resolveLiteUrl({
        publicUrl: "https://custom.example.com/v1/chat/completions",
        liteUrl: "https://other.example.com/v1/chat/completions",
      }),
    ).toBe("https://custom.example.com/v1/chat/completions");

    expect(
      resolveLiteUrl({
        liteUrl: "https://staging.example.com/v1/chat/completions",
        extraUrl: "https://fallback.example.com/v1/chat/completions",
      }),
    ).toBe("https://staging.example.com/v1/chat/completions");

    expect(resolveLiteUrl({ publicUrl: "not a url", extraUrl: "https://extra.example.com/v1/chat/completions" })).toBe(
      "https://extra.example.com/v1/chat/completions",
    );
  });

  it("validates OPENSECOND_LITE_URL strictly", () => {
    expect(checkLiteUrl(undefined)).toEqual({ ok: true, url: DEFAULT_OPENSECOND_LITE_URL });
    expect(checkLiteUrl("https://lite.example.com/v1/chat/completions")).toEqual({
      ok: true,
      url: "https://lite.example.com/v1/chat/completions",
    });
    expect(checkLiteUrl("http://127.0.0.1:8787/v1/chat/completions").ok).toBe(true);
    expect(checkLiteUrl("ftp://lite.example.com").ok).toBe(false);
    expect(checkLiteUrl("https://lite.example.com/bad url").ok).toBe(false);
  });
});
