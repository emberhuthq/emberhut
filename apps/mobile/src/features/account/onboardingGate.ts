import { createStore } from "zustand/vanilla";
import type { PairRole } from "@/state/session";

export const ENVIRONMENT_SETUP_SIGN_IN_TITLE = "Sign in to set up your environment";

export const ENVIRONMENT_SETUP_SIGN_IN_MESSAGE =
  "Setting up a new environment on mobile requires signing in to your emberhut.com account first. Sign in with Apple, Google, GitHub, or email to continue.";

export const SKIP_TO_PAIR_LABEL = "Skip for now — pair an existing server";

export const SKIP_TO_PAIR_SUBTITLE =
  "Already running a self-hosted hut? Pair directly via QR code, pairing link, or server address and one-time code.";

export type UnpairedStartView = "welcome" | "pair";

export interface UnpairedStartInput {
  accountEnabled: boolean;
  role: PairRole;
  accountSignedIn: boolean;
  skippedAccount: boolean;
  hasKeptServer: boolean;
  hasPinnedMachine: boolean;
  hasErrorOrRefusal: boolean;
}

/**
 * Picks whether the unpaired sign-in screen shows the first-launch account vs skip-to-pair choice (`"welcome"`) or goes
 * straight to server pairing (`"pair"`). Self-hosted builds without the account always show `"pair"`.
 */
export function unpairedStartView(input: UnpairedStartInput): UnpairedStartView {
  if (!input.accountEnabled || input.role !== "server") return "pair";
  if (input.accountSignedIn || input.skippedAccount || input.hasKeptServer || input.hasPinnedMachine || input.hasErrorOrRefusal) {
    return "pair";
  }
  return "welcome";
}

export type EnvironmentSetupDecision =
  | { allowed: true; screen: "Account" }
  | { allowed: false; reason: "accountDisabled"; message: string }
  | {
      allowed: false;
      reason: "signInRequired";
      title: string;
      message: string;
      screen: "Account";
      params: { reason: "setupEnvironment" };
    };

/**
 * Enforces that mobile environment setup cannot proceed while signed out or after skipping account creation: unsigned
 * users are always routed to Account sign-in with an explanation.
 */
export function checkMobileEnvironmentSetup(state: {
  accountEnabled: boolean;
  accountSignedIn: boolean;
  skippedAccount?: boolean;
}): EnvironmentSetupDecision {
  if (!state.accountEnabled) {
    return {
      allowed: false,
      reason: "accountDisabled",
      message: "This build has no emberhut.com account enabled. Pair with an existing self-hosted hut instead.",
    };
  }
  if (!state.accountSignedIn) {
    return {
      allowed: false,
      reason: "signInRequired",
      title: ENVIRONMENT_SETUP_SIGN_IN_TITLE,
      message: ENVIRONMENT_SETUP_SIGN_IN_MESSAGE,
      screen: "Account",
      params: { reason: "setupEnvironment" },
    };
  }
  return { allowed: true, screen: "Account" };
}

export interface OnboardingSkipState {
  skipped: boolean;
  skip: () => void;
  reset: () => void;
}

/** Tracks whether the user chose to skip account creation to pair an existing self-hosted server during onboarding. */
export function createOnboardingSkipStore() {
  return createStore<OnboardingSkipState>()((set) => ({
    skipped: false,
    skip: () => set({ skipped: true }),
    reset: () => set({ skipped: false }),
  }));
}

export const onboardingSkipStore = createOnboardingSkipStore();
