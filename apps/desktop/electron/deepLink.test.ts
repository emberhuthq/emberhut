import { describe, expect, it } from "vitest";
import { extractDeepLinkFromArgv, isOAuthCallbackDeepLink, normalizeDeepLinkUrl } from "./deepLink.ts";

describe("Electron deepLink argv and URL helpers", () => {
  it("normalizes quoted and whitespace-padded emberhut:// URLs", () => {
    expect(normalizeDeepLinkUrl("emberhut://plugins")).toBe("emberhut://plugins");
    expect(normalizeDeepLinkUrl('  "emberhut://plugin/whatsapp"  ')).toBe("emberhut://plugin/whatsapp");
    expect(normalizeDeepLinkUrl("'emberhut://connect?code=PAIR-1234'")).toBe("emberhut://connect?code=PAIR-1234");
    expect(normalizeDeepLinkUrl("https://emberhut.com/plugins")).toBeNull();
    expect(normalizeDeepLinkUrl(null)).toBeNull();
  });

  it("extracts deep links from cold-launch and second-instance argv arrays", () => {
    expect(extractDeepLinkFromArgv(["/usr/bin/emberhut", "--ozone-platform=wayland", "emberhut://plugin/whatsapp"])).toBe(
      "emberhut://plugin/whatsapp",
    );

    expect(
      extractDeepLinkFromArgv(["C:\\Program Files\\Emberhut\\Emberhut.exe", "--allow-file-access-from-files", '"emberhut://plugins"']),
    ).toBe("emberhut://plugins");

    expect(extractDeepLinkFromArgv(["/usr/bin/emberhut", "--connect"])).toBeNull();
  });

  it("identifies OAuth callback links separately from navigation deep links", () => {
    expect(isOAuthCallbackDeepLink("emberhut://oauth/callback?code=abc&state=xyz")).toBe(true);
    expect(isOAuthCallbackDeepLink("emberhut://plugin/whatsapp")).toBe(false);
    expect(isOAuthCallbackDeepLink("emberhut://connect?code=PAIR-99")).toBe(false);
  });
});
