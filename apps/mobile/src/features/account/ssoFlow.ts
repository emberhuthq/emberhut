import { SSO_REDIRECT_URL } from "@/navigation/opensecondLink";
import { clerkErrorText, hasClerkErrorCode } from "./emailCodeFlow";

/** Supported OAuth strategies for social sign-in on Clerk's free tier. */
export type SocialStrategy = "oauth_apple" | "oauth_google" | "oauth_github";

export interface SocialProviderSpec {
  strategy: SocialStrategy;
  label: string;
  name: string;
}

/** Ordered per Apple HIG: Sign in with Apple first with equal or greater visual prominence. */
export const SOCIAL_PROVIDERS: readonly SocialProviderSpec[] = [
  { strategy: "oauth_apple", label: "Continue with Apple", name: "Apple" },
  { strategy: "oauth_google", label: "Continue with Google", name: "Google" },
  { strategy: "oauth_github", label: "Continue with GitHub", name: "GitHub" },
] as const;

export interface SsoAuthSessionResult {
  type: string;
  url?: string;
}

export interface SsoSignInLike {
  status?: string | null;
  createdSessionId?: string | null;
  firstFactorVerification?: { status?: string | null } | null;
}

export interface SsoSignUpLike {
  status?: string | null;
  createdSessionId?: string | null;
  missingFields?: readonly string[];
  unverifiedFields?: readonly string[];
  create?: (params: { transfer?: boolean }) => Promise<unknown>;
}

export interface SsoFlowResult {
  createdSessionId: string | null;
  authSessionResult: SsoAuthSessionResult | null;
  setActive?: (params: { session: string | null }) => Promise<void>;
  signIn?: SsoSignInLike;
  signUp?: SsoSignUpLike;
}

export type StartSsoFlow = (params: { strategy: SocialStrategy; redirectUrl: string }) => Promise<SsoFlowResult>;

export type SsoOutcome = { kind: "signedIn" } | { kind: "cancelled" } | { kind: "busy" } | { kind: "error"; message: string };

const cancellationCodes = ["ERR_CANCELED", "ERR_REQUEST_CANCELED", "user_cancelled", "cancelled", "cancel"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** True when an error came from the user dismissing or cancelling the system auth sheet. */
export function isCancelledSsoError(error: unknown): boolean {
  if (hasClerkErrorCode(error, ...cancellationCodes)) return true;
  const text = clerkErrorText(error, "");
  return /\b(?:cancell?ed|dismissed)\b/i.test(text);
}

const missingRequirementsMessage =
  "Creating this account needs one more step that the app doesn't offer. Finish creating it on the web, or continue with an emailed code.";

/**
 * Runs one Clerk OAuth / SSO sign-in flow using `startSSOFlow`, activating any created session, handling sign-in to
 * sign-up transfers or `missing_requirements`, and treating user cancellation silently without an error banner.
 */
export async function runSsoFlow(
  startSSOFlow: StartSsoFlow,
  strategy: SocialStrategy,
  redirectUrl = SSO_REDIRECT_URL,
): Promise<SsoOutcome> {
  try {
    const result = await startSSOFlow({ strategy, redirectUrl });
    if (result.createdSessionId) {
      if (!result.setActive) {
        return { kind: "error", message: "Sign-in finished, but the session couldn't be activated. Try again." };
      }
      await result.setActive({ session: result.createdSessionId });
      return { kind: "signedIn" };
    }
    if (result.authSessionResult === null) {
      return { kind: "error", message: "Your account is still loading. Try again in a moment." };
    }
    if (result.authSessionResult.type === "cancel" || result.authSessionResult.type === "dismiss") {
      return { kind: "cancelled" };
    }
    if (result.authSessionResult.type !== "success") {
      return { kind: "error", message: "Sign-in was interrupted before it finished. Try again." };
    }
    if (result.signIn?.firstFactorVerification?.status === "transferable" && result.signUp?.create) {
      const transferred = await result.signUp.create({ transfer: true });
      const createdSessionId =
        isRecord(transferred) && typeof transferred.createdSessionId === "string"
          ? transferred.createdSessionId
          : (result.signUp.createdSessionId ?? null);
      const status = isRecord(transferred) && typeof transferred.status === "string" ? transferred.status : result.signUp.status;
      if (createdSessionId) {
        if (!result.setActive) {
          return { kind: "error", message: "Sign-in finished, but the session couldn't be activated. Try again." };
        }
        await result.setActive({ session: createdSessionId });
        return { kind: "signedIn" };
      }
      if (status === "missing_requirements") {
        return { kind: "error", message: missingRequirementsMessage };
      }
    }
    if (result.signUp?.status === "missing_requirements") {
      return { kind: "error", message: missingRequirementsMessage };
    }
    if (result.signIn?.status === "needs_second_factor" || result.signIn?.status === "needs_client_trust") {
      return {
        kind: "error",
        message: "This account asks for a second verification step that the app doesn't offer. Sign in on the web, then try again.",
      };
    }
    return { kind: "error", message: "Sign-in didn't finish. Try again, or continue with an emailed code." };
  } catch (cause) {
    if (isCancelledSsoError(cause)) return { kind: "cancelled" };
    return { kind: "error", message: clerkErrorText(cause, "Sign-in didn't finish. Try again.") };
  }
}

/** Guards social sign-in against concurrent or duplicate taps across all OAuth providers. */
export function createSsoCoordinator(redirectUrl = SSO_REDIRECT_URL) {
  let current: SocialStrategy | null = null;
  return {
    get active(): SocialStrategy | null {
      return current;
    },
    async run(strategy: SocialStrategy, startSSOFlow: StartSsoFlow): Promise<SsoOutcome> {
      if (current !== null) return { kind: "busy" };
      current = strategy;
      try {
        return await runSsoFlow(startSSOFlow, strategy, redirectUrl);
      } finally {
        current = null;
      }
    },
  };
}
