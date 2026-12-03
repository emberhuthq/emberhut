import { describe, expect, it } from "vitest";
import {
  checkMobileEnvironmentSetup,
  createOnboardingSkipStore,
  ENVIRONMENT_SETUP_SIGN_IN_MESSAGE,
  ENVIRONMENT_SETUP_SIGN_IN_TITLE,
  unpairedStartView,
} from "./onboardingGate";

describe("unpairedStartView", () => {
  const base = {
    accountEnabled: true,
    role: "server" as const,
    accountSignedIn: false,
    skippedAccount: false,
    hasKeptServer: false,
    hasPinnedMachine: false,
    hasErrorOrRefusal: false,
  };

  it("shows the first-launch choice between sign-in and skipping to pair an existing server when account is enabled", () => {
    expect(unpairedStartView(base)).toBe("welcome");
  });

  it("switches to server pairing after choosing Skip for now — pair an existing server", () => {
    expect(unpairedStartView({ ...base, skippedAccount: true })).toBe("pair");
  });

  it("goes straight to pairing in builds without the account or when switching/adding fallback servers", () => {
    expect(unpairedStartView({ ...base, accountEnabled: false })).toBe("pair");
    expect(unpairedStartView({ ...base, role: "switch" })).toBe("pair");
    expect(unpairedStartView({ ...base, role: "fallback" })).toBe("pair");
  });

  it("goes straight to pairing when already signed in, pinned, previously paired, or showing an error", () => {
    expect(unpairedStartView({ ...base, accountSignedIn: true })).toBe("pair");
    expect(unpairedStartView({ ...base, hasPinnedMachine: true })).toBe("pair");
    expect(unpairedStartView({ ...base, hasKeptServer: true })).toBe("pair");
    expect(unpairedStartView({ ...base, hasErrorOrRefusal: true })).toBe("pair");
  });
});

describe("checkMobileEnvironmentSetup", () => {
  it("requires sign-in before setting up an environment on mobile when signed out or skipped", () => {
    expect(checkMobileEnvironmentSetup({ accountEnabled: true, accountSignedIn: false })).toEqual({
      allowed: false,
      reason: "signInRequired",
      title: ENVIRONMENT_SETUP_SIGN_IN_TITLE,
      message: ENVIRONMENT_SETUP_SIGN_IN_MESSAGE,
      screen: "Account",
      params: { reason: "setupEnvironment" },
    });

    expect(checkMobileEnvironmentSetup({ accountEnabled: true, accountSignedIn: false, skippedAccount: true })).toEqual({
      allowed: false,
      reason: "signInRequired",
      title: ENVIRONMENT_SETUP_SIGN_IN_TITLE,
      message: ENVIRONMENT_SETUP_SIGN_IN_MESSAGE,
      screen: "Account",
      params: { reason: "setupEnvironment" },
    });
  });

  it("allows opening account environment setup only when signed in", () => {
    expect(checkMobileEnvironmentSetup({ accountEnabled: true, accountSignedIn: true })).toEqual({
      allowed: true,
      screen: "Account",
    });
  });

  it("refuses environment setup in builds without an account", () => {
    const decision = checkMobileEnvironmentSetup({ accountEnabled: false, accountSignedIn: false });
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toBe("accountDisabled");
      expect(decision.message).toContain("no emberhut.com account enabled");
    }
  });
});

describe("createOnboardingSkipStore", () => {
  it("tracks skipping to pair while keeping environment setup gated behind sign-in", () => {
    const store = createOnboardingSkipStore();
    expect(store.getState().skipped).toBe(false);

    store.getState().skip();
    expect(store.getState().skipped).toBe(true);
    expect(
      unpairedStartView({
        accountEnabled: true,
        role: "server",
        accountSignedIn: false,
        skippedAccount: store.getState().skipped,
        hasKeptServer: false,
        hasPinnedMachine: false,
        hasErrorOrRefusal: false,
      }),
    ).toBe("pair");

    expect(
      checkMobileEnvironmentSetup({
        accountEnabled: true,
        accountSignedIn: false,
        skippedAccount: store.getState().skipped,
      }),
    ).toMatchObject({ allowed: false, reason: "signInRequired", screen: "Account", params: { reason: "setupEnvironment" } });

    store.getState().reset();
    expect(store.getState().skipped).toBe(false);
  });
});
