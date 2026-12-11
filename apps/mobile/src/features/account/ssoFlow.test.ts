import { describe, expect, it, vi } from "vitest";
import { parsePairingLink } from "@/connect/pairingLink";
import { opensecondLink, isSsoCallbackUrl, SSO_REDIRECT_URL } from "@/navigation/opensecondLink";
import {
  createSsoCoordinator,
  isCancelledSsoError,
  runSsoFlow,
  SOCIAL_PROVIDERS,
  type SocialStrategy,
  type SsoFlowResult,
  type StartSsoFlow,
} from "./ssoFlow";

describe("social SSO providers and deep-link routing", () => {
  it("lists Apple first per HIG, followed by Google and GitHub", () => {
    expect(SOCIAL_PROVIDERS.map((p) => p.strategy)).toEqual(["oauth_apple", "oauth_google", "oauth_github"]);
    expect(SOCIAL_PROVIDERS.map((p) => p.label)).toEqual(["Continue with Apple", "Continue with Google", "Continue with GitHub"]);
  });

  it("uses opensecond://sso-callback without colliding with app or pairing deep links", () => {
    expect(SSO_REDIRECT_URL).toBe("opensecond://sso-callback");
    const callbackUrl = "opensecond://sso-callback?rotating_token_nonce=abc#state=xyz";
    expect(isSsoCallbackUrl(callbackUrl)).toBe(true);
    expect(opensecondLink(callbackUrl)).toBeNull();
    expect(parsePairingLink(callbackUrl)).toEqual({ ok: false, error: { kind: "notAPairingLink" } });

    expect(isSsoCallbackUrl("opensecond://pair?code=1234")).toBe(false);
    expect(isSsoCallbackUrl("opensecond://task/42")).toBe(false);
  });
});

describe("runSsoFlow", () => {
  it.each<SocialStrategy>(["oauth_apple", "oauth_google", "oauth_github"])(
    "completes %s and calls setActive with the created session",
    async (strategy) => {
      const setActive = vi.fn(async () => undefined);
      const startSSOFlow = vi.fn<StartSsoFlow>(async () => ({
        createdSessionId: `sess_${strategy}`,
        authSessionResult: { type: "success", url: `${SSO_REDIRECT_URL}?rotating_token_nonce=n` },
        setActive,
      }));

      const outcome = await runSsoFlow(startSSOFlow, strategy);

      expect(outcome).toEqual({ kind: "signedIn" });
      expect(startSSOFlow).toHaveBeenCalledWith({ strategy, redirectUrl: SSO_REDIRECT_URL });
      expect(setActive).toHaveBeenCalledWith({ session: `sess_${strategy}` });
    },
  );

  it("handles user cancellation silently without calling setActive", async () => {
    const setActive = vi.fn(async () => undefined);
    for (const type of ["cancel", "dismiss"] as const) {
      const startSSOFlow = vi.fn<StartSsoFlow>(async () => ({
        createdSessionId: null,
        authSessionResult: { type },
        setActive,
      }));
      expect(await runSsoFlow(startSSOFlow, "oauth_apple")).toEqual({ kind: "cancelled" });
    }

    const cancelledError: StartSsoFlow = async () => {
      throw { code: "ERR_CANCELED", message: "User canceled" };
    };
    expect(isCancelledSsoError({ code: "ERR_CANCELED", message: "User canceled" })).toBe(true);
    expect(await runSsoFlow(cancelledError, "oauth_google")).toEqual({ kind: "cancelled" });
    expect(setActive).not.toHaveBeenCalled();
  });

  it("completes a transferable sign-in by transferring to sign-up and activating the session", async () => {
    const setActive = vi.fn(async () => undefined);
    const signUpCreate = vi.fn(async () => ({ status: "complete", createdSessionId: "sess_transfer" }));
    const startSSOFlow = vi.fn<StartSsoFlow>(async () => ({
      createdSessionId: null,
      authSessionResult: { type: "success", url: SSO_REDIRECT_URL },
      setActive,
      signIn: { firstFactorVerification: { status: "transferable" } },
      signUp: { status: "missing_requirements", create: signUpCreate },
    }));

    const outcome = await runSsoFlow(startSSOFlow, "oauth_github");
    expect(outcome).toEqual({ kind: "signedIn" });
    expect(signUpCreate).toHaveBeenCalledWith({ transfer: true });
    expect(setActive).toHaveBeenCalledWith({ session: "sess_transfer" });
  });

  it("reports missing_requirements, second-factor steps, unloaded Clerk, and thrown errors cleanly", async () => {
    const missingReq: StartSsoFlow = async () => ({
      createdSessionId: null,
      authSessionResult: { type: "success", url: SSO_REDIRECT_URL },
      signUp: { status: "missing_requirements", missingFields: ["username"] },
    });
    expect(await runSsoFlow(missingReq, "oauth_google")).toEqual({
      kind: "error",
      message:
        "Creating this account needs one more step that the app doesn't offer. Finish creating it on the web, or continue with an emailed code.",
    });

    const needsSecondFactor: StartSsoFlow = async () => ({
      createdSessionId: null,
      authSessionResult: { type: "success", url: SSO_REDIRECT_URL },
      signIn: { status: "needs_second_factor" },
    });
    expect(await runSsoFlow(needsSecondFactor, "oauth_apple")).toEqual({
      kind: "error",
      message: "This account asks for a second verification step that the app doesn't offer. Sign in on the web, then try again.",
    });

    const unloaded: StartSsoFlow = async () => ({
      createdSessionId: null,
      authSessionResult: null,
    });
    expect(await runSsoFlow(unloaded, "oauth_github")).toEqual({
      kind: "error",
      message: "Your account is still loading. Try again in a moment.",
    });

    const apiFailure: StartSsoFlow = async () => {
      throw {
        code: "api_response_error",
        message: "OAuth failed",
        errors: [{ code: "oauth_access_denied", message: "Access denied", longMessage: "Provider access was denied." }],
      };
    };
    expect(await runSsoFlow(apiFailure, "oauth_google")).toEqual({
      kind: "error",
      message: "Provider access was denied.",
    });
  });
});

describe("createSsoCoordinator", () => {
  it("locks concurrent taps across providers until the active flow finishes", async () => {
    let resolveFirst!: (value: SsoFlowResult) => void;
    const firstPromise = new Promise<SsoFlowResult>((resolve) => {
      resolveFirst = resolve;
    });
    const setActive = vi.fn(async () => undefined);
    const startSSOFlow = vi.fn<StartSsoFlow>(() => firstPromise);

    const coordinator = createSsoCoordinator();
    const pending = coordinator.run("oauth_apple", startSSOFlow);
    expect(coordinator.active).toBe("oauth_apple");

    // Duplicate tap on the same provider and tap on another provider are both rejected immediately.
    expect(await coordinator.run("oauth_apple", startSSOFlow)).toEqual({ kind: "busy" });
    expect(await coordinator.run("oauth_google", startSSOFlow)).toEqual({ kind: "busy" });
    expect(startSSOFlow).toHaveBeenCalledTimes(1);

    resolveFirst({
      createdSessionId: "sess_1",
      authSessionResult: { type: "success", url: SSO_REDIRECT_URL },
      setActive,
    });
    expect(await pending).toEqual({ kind: "signedIn" });
    expect(coordinator.active).toBeNull();

    // After completion, a new flow can start cleanly.
    const secondStart = vi.fn<StartSsoFlow>(async () => ({
      createdSessionId: null,
      authSessionResult: { type: "cancel" },
    }));
    expect(await coordinator.run("oauth_github", secondStart)).toEqual({ kind: "cancelled" });
    expect(coordinator.active).toBeNull();
  });
});
