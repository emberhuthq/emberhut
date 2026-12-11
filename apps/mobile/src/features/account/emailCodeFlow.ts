/** Pure email-code sign-in / sign-up orchestration for the opensecond.ai account (kept Clerk-free for Node tests and bundle stripping). */

export type AuthMode = "signIn" | "signUp";

export type CodeSentReason = "signIn" | "signUp" | "fallbackToSignUp" | "fallbackToSignIn";

export interface ClerkResult {
  error: unknown;
}

export interface SignInClient {
  readonly status: string | null | undefined;
  emailCode: {
    sendCode: (params: { emailAddress: string }) => Promise<ClerkResult>;
    verifyCode: (params: { code: string }) => Promise<ClerkResult>;
  };
  passkey: (params?: { flow?: "autofill" | "discoverable" }) => Promise<ClerkResult>;
  finalize: () => Promise<ClerkResult>;
  reset: () => Promise<ClerkResult>;
}

export interface SignUpClient {
  readonly status: string | null | undefined;
  create: (params: { emailAddress: string }) => Promise<ClerkResult>;
  verifications: {
    sendEmailCode: () => Promise<ClerkResult>;
    verifyEmailCode: (params: { code: string }) => Promise<ClerkResult>;
  };
  finalize: () => Promise<ClerkResult>;
  reset: () => Promise<ClerkResult>;
}

export interface EmailCodeClients {
  signIn: SignInClient;
  signUp: SignUpClient;
}

export type StartEmailCodeOutcome =
  { kind: "codeSent"; flow: AuthMode; reason: CodeSentReason; email: string } | { kind: "signedIn" } | { kind: "error"; message: string };

export type ActionOutcome = { ok: true } | { ok: false; message: string };

interface ErrorDetail {
  code?: unknown;
  message?: unknown;
  longMessage?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const nonEmptyText = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** Lightweight email shape check so the button enables only once an address looks complete. */
export function isPlausibleEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

/** Collects every machine-readable error code on a Clerk API response error or flat Clerk error. */
export function clerkErrorCodes(error: unknown): string[] {
  if (!isRecord(error)) return [];
  const codes: string[] = [];
  if (Array.isArray(error.errors)) {
    for (const entry of error.errors) {
      if (!isRecord(entry)) continue;
      const code = nonEmptyText(entry.code);
      if (code !== null) codes.push(code);
    }
  }
  const top = nonEmptyText(error.code);
  if (top !== null && !codes.includes(top)) codes.push(top);
  return codes;
}

/** True when any error detail or top-level code matches one of `codes`. */
export function hasClerkErrorCode(error: unknown, ...codes: readonly string[]): boolean {
  const present = clerkErrorCodes(error);
  return codes.some((code) => present.includes(code));
}

/** What Clerk's refusal says in plain English (`errors[0].longMessage` / `message`, then top-level fields). */
export function clerkErrorText(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (isRecord(error)) {
    if (Array.isArray(error.errors)) {
      for (const entry of error.errors as ErrorDetail[]) {
        if (!isRecord(entry)) continue;
        const text = nonEmptyText(entry.longMessage) ?? nonEmptyText(entry.message);
        if (text !== null) return text;
      }
    }
    const top = nonEmptyText(error.longMessage) ?? nonEmptyText(error.message);
    if (top !== null) return top;
  }
  if (error instanceof Error) {
    const text = nonEmptyText(error.message);
    if (text !== null) return text;
  }
  return fallback;
}

/** Plain explanation shown on the verification-code step for how the code was sent. */
export function codeSentMessage(reason: CodeSentReason, email: string): string {
  switch (reason) {
    case "signIn":
      return `We emailed a code to ${email}. It works for 10 minutes.`;
    case "signUp":
      return `We emailed a verification code to ${email} to create your account. It works for 10 minutes.`;
    case "fallbackToSignUp":
      return `No account exists for ${email} yet, so we emailed a verification code to create one. It works for 10 minutes.`;
    case "fallbackToSignIn":
      return `An account already exists for ${email}, so we emailed a sign-in code instead. It works for 10 minutes.`;
  }
}

type SignUpStart = StartEmailCodeOutcome | { kind: "createFailed"; error: unknown };

async function startSignUpAttempt(signUp: SignUpClient, email: string, reason: "signUp" | "fallbackToSignUp"): Promise<SignUpStart> {
  const created = await signUp.create({ emailAddress: email });
  if (created.error) return { kind: "createFailed", error: created.error };
  if (signUp.status === "complete") {
    const finalized = await signUp.finalize();
    return finalized.error ? { kind: "error", message: clerkErrorText(finalized.error) } : { kind: "signedIn" };
  }
  const sent = await signUp.verifications.sendEmailCode();
  if (sent.error) return { kind: "error", message: clerkErrorText(sent.error) };
  return { kind: "codeSent", flow: "signUp", reason, email };
}

/**
 * Starts an email-code flow in the chosen mode, automatically switching between sign-in and sign-up when Clerk reports
 * that the email does not exist yet (`form_identifier_not_found`) or already belongs to an account (`form_identifier_exists`).
 */
export async function startEmailCode(clients: EmailCodeClients, mode: AuthMode, rawEmail: string): Promise<StartEmailCodeOutcome> {
  const email = rawEmail.trim();
  if (!isPlausibleEmail(email)) return { kind: "error", message: "Enter a valid email address." };
  try {
    if (mode === "signIn") {
      const sent = await clients.signIn.emailCode.sendCode({ emailAddress: email });
      if (!sent.error) return { kind: "codeSent", flow: "signIn", reason: "signIn", email };
      if (!hasClerkErrorCode(sent.error, "form_identifier_not_found")) {
        return { kind: "error", message: clerkErrorText(sent.error) };
      }
      await clients.signIn.reset().catch(() => undefined);
      const created = await startSignUpAttempt(clients.signUp, email, "fallbackToSignUp");
      return created.kind === "createFailed" ? { kind: "error", message: clerkErrorText(created.error) } : created;
    }

    const created = await startSignUpAttempt(clients.signUp, email, "signUp");
    if (created.kind !== "createFailed") return created;
    if (!hasClerkErrorCode(created.error, "form_identifier_exists")) {
      return { kind: "error", message: clerkErrorText(created.error) };
    }
    await clients.signUp.reset().catch(() => undefined);
    const fallback = await clients.signIn.emailCode.sendCode({ emailAddress: email });
    if (fallback.error) return { kind: "error", message: clerkErrorText(fallback.error) };
    return { kind: "codeSent", flow: "signIn", reason: "fallbackToSignIn", email };
  } catch (cause) {
    return { kind: "error", message: clerkErrorText(cause) };
  }
}

/** Sends another email code for the active sign-in or sign-up attempt. */
export async function resendEmailCode(clients: EmailCodeClients, flow: AuthMode, rawEmail: string): Promise<ActionOutcome> {
  try {
    const result =
      flow === "signIn"
        ? await clients.signIn.emailCode.sendCode({ emailAddress: rawEmail.trim() })
        : await clients.signUp.verifications.sendEmailCode();
    return result.error ? { ok: false, message: clerkErrorText(result.error) } : { ok: true };
  } catch (cause) {
    return { ok: false, message: clerkErrorText(cause) };
  }
}

const signInIncompleteMessage =
  "This account asks for another step to sign in, which the app doesn't offer. Sign in on the web, then try again.";
const signUpIncompleteMessage =
  "Creating this account asks for another step that the app doesn't offer. Finish creating it on the web, then sign in here.";

async function finalizeAttempt(resource: Pick<SignInClient, "status" | "finalize">, incompleteMessage: string): Promise<ActionOutcome> {
  if (resource.status !== "complete") return { ok: false, message: incompleteMessage };
  const finalized = await resource.finalize();
  return finalized.error ? { ok: false, message: clerkErrorText(finalized.error) } : { ok: true };
}

/** Verifies the emailed one-time code and activates the resulting session. */
export async function verifyEmailCode(clients: EmailCodeClients, flow: AuthMode, rawCode: string): Promise<ActionOutcome> {
  const code = rawCode.trim();
  if (code === "") return { ok: false, message: "Enter the code from your email." };
  try {
    if (flow === "signIn") {
      const verified = await clients.signIn.emailCode.verifyCode({ code });
      if (verified.error) return { ok: false, message: clerkErrorText(verified.error) };
      return await finalizeAttempt(clients.signIn, signInIncompleteMessage);
    }
    const verified = await clients.signUp.verifications.verifyEmailCode({ code });
    if (verified.error) return { ok: false, message: clerkErrorText(verified.error) };
    return await finalizeAttempt(clients.signUp, signUpIncompleteMessage);
  } catch (cause) {
    return { ok: false, message: clerkErrorText(cause) };
  }
}

/** Signs in with a discoverable passkey and activates the session. */
export async function signInWithPasskey(signIn: SignInClient): Promise<ActionOutcome> {
  try {
    const result = await signIn.passkey({ flow: "discoverable" });
    if (result.error) return { ok: false, message: clerkErrorText(result.error) };
    return await finalizeAttempt(signIn, signInIncompleteMessage);
  } catch (cause) {
    return { ok: false, message: clerkErrorText(cause) };
  }
}
