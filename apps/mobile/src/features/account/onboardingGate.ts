import { createStore } from "zustand/vanilla";
import { needsSignIn, type PairRole, type SessionState } from "@/state/session";

export const ENVIRONMENT_SETUP_SIGN_IN_TITLE = "Sign in to set up your environment";

export const ENVIRONMENT_SETUP_SIGN_IN_MESSAGE =
  "Setting up a new environment on mobile requires signing in to your opensecond.ai account first. Sign in with Apple, Google, GitHub, or email to continue.";

export const NO_COMPUTER_YET_TITLE = "Don't have OpenSecond on a computer yet?";

export const NO_COMPUTER_YET_SUBTITLE =
  "Sign in with your account to start right away in Ember Lite — capture notes and tasks on your phone and link a computer later.";

export const LITE_START_SIGN_IN_TITLE = "Sign in to start with Ember Lite";

export const LITE_START_SIGN_IN_MESSAGE =
  "Sign in or create an opensecond.ai account to chat immediately in Ember Lite, save notes and tasks on your phone, and link a computer later.";

export const SKIP_TO_PAIR_LABEL = "Skip for now — pair an existing server";

export const SKIP_TO_PAIR_SUBTITLE =
  "Already running a self-hosted device? Pair directly via QR code, pairing link, or server address and one-time code.";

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

/** Whether RootStack should show the SignIn gate instead of main Tabs (bypassed in mobile-first Ember Lite mode). */
export function shouldShowSignIn(session: Pick<SessionState, "status" | "required" | "later">, mobileFirstLite: boolean): boolean {
  if (mobileFirstLite) return false;
  return needsSignIn(session as SessionState);
}

export type LiteStartDecision =
  | { allowed: true; action: "enterLite" }
  | { allowed: false; reason: "accountDisabled"; message: string }
  | {
      allowed: false;
      reason: "signInRequired";
      title: string;
      message: string;
      screen: "Account";
      params: { reason: "startLite" };
    };

/** Routes phone-first users into Clerk sign-in if needed before entering mobile-first Ember Lite. */
export function checkMobileLiteStart(state: { accountEnabled: boolean; accountSignedIn: boolean }): LiteStartDecision {
  if (!state.accountEnabled) {
    return {
      allowed: false,
      reason: "accountDisabled",
      message: "Ember Lite needs an opensecond.ai account in this build. Download OpenSecond for your computer and pair instead.",
    };
  }
  if (!state.accountSignedIn) {
    return {
      allowed: false,
      reason: "signInRequired",
      title: LITE_START_SIGN_IN_TITLE,
      message: LITE_START_SIGN_IN_MESSAGE,
      screen: "Account",
      params: { reason: "startLite" },
    };
  }
  return { allowed: true, action: "enterLite" };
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
      message: "This build has no opensecond.ai account enabled. Pair with an existing self-hosted device instead.",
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
