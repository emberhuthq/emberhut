import { describe, expect, it } from "vitest";
import { emberhutLink, isSsoCallbackUrl, SSO_REDIRECT_URL } from "./emberhutLink";

describe("emberhutLink", () => {
  it("reads the app's own links", () => {
    expect(emberhutLink("emberhut://task/3744")).toEqual({ screen: "Task", id: 3744 });
    expect(emberhutLink("emberhut://project/4")).toEqual({ screen: "Project", id: 4 });
    expect(emberhutLink("emberhut://session/r-ab%3A1")).toEqual({ screen: "Session", id: "r-ab:1" });
    expect(emberhutLink("emberhut://browser")).toEqual({ screen: "Browser" });
    expect(emberhutLink("emberhut://party")).toEqual({ screen: "Parties" });
    expect(emberhutLink("emberhut://party/7")).toEqual({ screen: "Party", id: 7 });
    expect(emberhutLink("emberhut://approvals")).toEqual({ screen: "Approvals" });
    expect(emberhutLink("emberhut://approval/12")).toEqual({ screen: "Approval", id: 12 });
    expect(emberhutLink("emberhut://diary")).toEqual({ screen: "Diary" });
    expect(emberhutLink("emberhut://note")).toEqual({ screen: "QuickNote" });
    expect(emberhutLink("emberhut://note?from=widget")).toEqual({ screen: "QuickNote" });
  });

  it("leaves other links to the system", () => {
    expect(emberhutLink("https://github.com/x")).toBeNull();
    expect(emberhutLink("other://task/1")).toBeNull();
    expect(emberhutLink("emberhut://task/")).toBeNull();
    expect(emberhutLink("emberhut://task/abc")).toBeNull();
    expect(emberhutLink("emberhut://party/x")).toBeNull();
    expect(emberhutLink("emberhut://approval")).toBeNull();
    expect(emberhutLink("emberhut://approvalsfoo")).toBeNull();
    expect(emberhutLink("emberhut://approvals/7")).toBeNull();
    expect(emberhutLink("emberhut://diary/3")).toBeNull();
    expect(emberhutLink("emberhut://notes")).toBeNull();
    expect(emberhutLink("emberhut://note/3")).toBeNull();
    expect(emberhutLink("emberhut://taskx/7")).toBeNull();
    expect(emberhutLink("emberhut://sso-callback?rotating_token_nonce=abc")).toBeNull();
    expect(emberhutLink("emberhut://pair?code=1234")).toBeNull();
    expect(emberhutLink("emberhut://approvals?from=slack")).toEqual({ screen: "Approvals" });
  });

  it("recognizes OAuth SSO callback links without matching pairing or screen links", () => {
    expect(SSO_REDIRECT_URL).toBe("emberhut://sso-callback");
    expect(isSsoCallbackUrl("emberhut://sso-callback")).toBe(true);
    expect(isSsoCallbackUrl("emberhut://sso-callback?rotating_token_nonce=abc#fragment")).toBe(true);
    expect(isSsoCallbackUrl("emberhut://sso-callback/done")).toBe(true);
    expect(isSsoCallbackUrl("emberhut://sso-callback-other")).toBe(false);
    expect(isSsoCallbackUrl("emberhut://pair?code=1234")).toBe(false);
    expect(isSsoCallbackUrl("emberhut://task/1")).toBe(false);
    expect(isSsoCallbackUrl("https://emberhut.com/pair#id=a&code=b")).toBe(false);
  });
});
