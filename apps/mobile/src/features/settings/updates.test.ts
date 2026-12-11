import { describe, expect, it } from "vitest";
import { productStage, storeLink, versionLine } from "./updates";

describe("where the phone's updates come from", () => {
  it("opens TestFlight on iOS, with its web page to fall back on", () => {
    expect(storeLink("ios")).toEqual({
      title: "Updates come through TestFlight",
      url: "itms-beta://",
      fallback: "https://testflight.apple.com/",
    });
  });

  it("opens the app's Play listing on Android", () => {
    const link = storeLink("android");
    expect(link.title).toBe("Updates come through Google Play");
    expect(link.url).toBe("market://details?id=ai.opensecond.mobile");
    expect(link.fallback).toBe("https://play.google.com/store/apps/details?id=ai.opensecond.mobile");
  });

  it("says the version with the product's stage, and the build", () => {
    expect(productStage).toBe("Alpha");
    expect(versionLine("0.1.0", "6")).toBe("0.1.0 · Alpha (build 6)");
    expect(versionLine("0.1.0", 6)).toBe("0.1.0 · Alpha (build 6)");
    expect(versionLine("0.1.0", null)).toBe("0.1.0 · Alpha");
    expect(versionLine("0.1.0", null, null)).toBe("0.1.0");
    expect(versionLine(undefined, undefined, null)).toBe("?");
  });
});
