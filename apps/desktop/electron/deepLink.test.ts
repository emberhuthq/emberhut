import { describe, expect, it } from "vitest";
import { extractDeepLinkFromArgv, isOAuthCallbackDeepLink, normalizeDeepLinkUrl } from "./deepLink.ts";

describe("Electron deepLink argv and URL helpers", () => {
  it("normalizes quoted and whitespace-padded opensecond:// URLs", () => {
    expect(normalizeDeepLinkUrl("opensecond://plugins")).toBe("opensecond://plugins");
    expect(normalizeDeepLinkUrl('  "opensecond://plugin/whatsapp"  ')).toBe("opensecond://plugin/whatsapp");
    expect(normalizeDeepLinkUrl("'opensecond://connect?code=PAIR-1234'")).toBe("opensecond://connect?code=PAIR-1234");
    expect(normalizeDeepLinkUrl("https://opensecond.ai/plugins")).toBeNull();
    expect(normalizeDeepLinkUrl(null)).toBeNull();
  });

  it("extracts deep links from cold-launch and second-instance argv arrays", () => {
    expect(extractDeepLinkFromArgv(["/usr/bin/opensecond", "--ozone-platform=wayland", "opensecond://plugin/whatsapp"])).toBe(
      "opensecond://plugin/whatsapp",
    );

    expect(
      extractDeepLinkFromArgv([
        "C:\\Program Files\\OpenSecond\\OpenSecond.exe",
        "--allow-file-access-from-files",
        '"opensecond://plugins"',
      ]),
    ).toBe("opensecond://plugins");

    expect(extractDeepLinkFromArgv(["/usr/bin/opensecond", "--connect"])).toBeNull();
  });

  it("identifies OAuth callback links separately from navigation deep links", () => {
    expect(isOAuthCallbackDeepLink("opensecond://oauth/callback?code=abc&state=xyz")).toBe(true);
    expect(isOAuthCallbackDeepLink("opensecond://plugin/whatsapp")).toBe(false);
    expect(isOAuthCallbackDeepLink("opensecond://connect?code=PAIR-99")).toBe(false);
  });
});
