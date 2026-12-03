import { describe, expect, it, vi } from "vitest";
import {
  clerkErrorCodes,
  clerkErrorText,
  codeSentMessage,
  hasClerkErrorCode,
  isPlausibleEmail,
  resendEmailCode,
  signInWithPasskey,
  startEmailCode,
  verifyEmailCode,
  type EmailCodeClients,
  type SignInClient,
  type SignUpClient,
} from "./emailCodeFlow";

function apiError(code: string, message: string, longMessage?: string) {
  return {
    code: "api_response_error",
    message,
    errors: [{ code, message, longMessage }],
  };
}

function makeClients(overrides?: { signIn?: Partial<SignInClient>; signUp?: Partial<SignUpClient> }): EmailCodeClients & {
  signIn: SignInClient & { status: string | null };
  signUp: SignUpClient & { status: string | null };
} {
  const signIn: SignInClient & { status: string | null } = {
    status: "needs_first_factor",
    emailCode: {
      sendCode: vi.fn(async () => ({ error: null })),
      verifyCode: vi.fn(async () => ({ error: null })),
    },
    passkey: vi.fn(async () => ({ error: null })),
    finalize: vi.fn(async () => ({ error: null })),
    reset: vi.fn(async () => ({ error: null })),
    ...overrides?.signIn,
  };
  const signUp: SignUpClient & { status: string | null } = {
    status: "missing_requirements",
    create: vi.fn(async () => ({ error: null })),
    verifications: {
      sendEmailCode: vi.fn(async () => ({ error: null })),
      verifyEmailCode: vi.fn(async () => ({ error: null })),
    },
    finalize: vi.fn(async () => ({ error: null })),
    reset: vi.fn(async () => ({ error: null })),
    ...overrides?.signUp,
  };
  return { signIn, signUp };
}

describe("email validation and Clerk error extraction", () => {
  it("accepts plausible emails with whitespace trimmed and rejects incomplete addresses", () => {
    expect(isPlausibleEmail("  user@example.com ")).toBe(true);
    expect(isPlausibleEmail("reviewer+ios@sub.example.com")).toBe(true);
    expect(isPlausibleEmail("")).toBe(false);
    expect(isPlausibleEmail("user@")).toBe(false);
    expect(isPlausibleEmail("user@example")).toBe(false);
    expect(isPlausibleEmail("user example@example.com")).toBe(false);
  });

  it("extracts codes and human messages from ClerkAPIResponseError, flat ClerkError, and Error", () => {
    const apiErr = apiError("form_identifier_not_found", "Couldn't find your account.", "We couldn't find an account for that email.");
    expect(clerkErrorCodes(apiErr)).toEqual(["form_identifier_not_found", "api_response_error"]);
    expect(hasClerkErrorCode(apiErr, "form_identifier_not_found")).toBe(true);
    expect(clerkErrorText(apiErr)).toBe("We couldn't find an account for that email.");

    const flatErr = { code: "form_identifier_not_found", message: "Not found" };
    expect(clerkErrorCodes(flatErr)).toEqual(["form_identifier_not_found"]);
    expect(hasClerkErrorCode(flatErr, "form_identifier_not_found")).toBe(true);
    expect(clerkErrorText(flatErr)).toBe("Not found");

    expect(clerkErrorText(new Error("Network request failed"))).toBe("Network request failed");
    expect(clerkErrorText(null, "Fallback message")).toBe("Fallback message");
    expect(hasClerkErrorCode("boom", "form_identifier_not_found")).toBe(false);
  });

  it("formats clear verification copy for direct and fallback flows", () => {
    expect(codeSentMessage("signIn", "user@example.com")).toContain("emailed a code to user@example.com");
    expect(codeSentMessage("signUp", "user@example.com")).toContain("create your account");
    expect(codeSentMessage("fallbackToSignUp", "user@example.com")).toContain("No account exists for user@example.com yet");
    expect(codeSentMessage("fallbackToSignIn", "user@example.com")).toContain("An account already exists for user@example.com");
  });
});

describe("startEmailCode", () => {
  it("sends a sign-in code when the account exists without touching signUp", async () => {
    const clients = makeClients();
    const outcome = await startEmailCode(clients, "signIn", "  user@example.com ");
    expect(outcome).toEqual({ kind: "codeSent", flow: "signIn", reason: "signIn", email: "user@example.com" });
    expect(clients.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddress: "user@example.com" });
    expect(clients.signUp.create).not.toHaveBeenCalled();
  });

  it("automatically falls back to sign-up on ClerkAPIResponseError form_identifier_not_found", async () => {
    const clients = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({ error: apiError("form_identifier_not_found", "Couldn't find your account.") })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
    });
    const outcome = await startEmailCode(clients, "signIn", "new@example.com");
    expect(outcome).toEqual({ kind: "codeSent", flow: "signUp", reason: "fallbackToSignUp", email: "new@example.com" });
    expect(clients.signIn.reset).toHaveBeenCalledTimes(1);
    expect(clients.signUp.create).toHaveBeenCalledWith({ emailAddress: "new@example.com" });
    expect(clients.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(1);
  });

  it("automatically falls back to sign-up on a flat ClerkError form_identifier_not_found", async () => {
    const clients = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({ error: { code: "form_identifier_not_found", message: "Not found" } })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
    });
    const outcome = await startEmailCode(clients, "signIn", "new@example.com");
    expect(outcome).toEqual({ kind: "codeSent", flow: "signUp", reason: "fallbackToSignUp", email: "new@example.com" });
  });

  it("finalizes immediately if signUp.create completes without needing email code", async () => {
    const clients = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({ error: apiError("form_identifier_not_found", "Not found") })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
      signUp: {
        status: "complete",
      },
    });
    const outcome = await startEmailCode(clients, "signIn", "instant@example.com");
    expect(outcome).toEqual({ kind: "signedIn" });
    expect(clients.signUp.finalize).toHaveBeenCalledTimes(1);
    expect(clients.signUp.verifications.sendEmailCode).not.toHaveBeenCalled();
  });

  it("does not fall back to sign-up for other sign-in errors", async () => {
    const clients = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({
            error: apiError("too_many_requests", "Too many requests", "Wait a moment before trying again."),
          })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
    });
    const outcome = await startEmailCode(clients, "signIn", "user@example.com");
    expect(outcome).toEqual({ kind: "error", message: "Wait a moment before trying again." });
    expect(clients.signUp.create).not.toHaveBeenCalled();
  });

  it("returns an error when fallback signUp.create or sendEmailCode fails", async () => {
    const createFailed = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({ error: apiError("form_identifier_not_found", "Not found") })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
      signUp: {
        create: vi.fn(async () => ({ error: apiError("form_param_format_invalid", "Invalid email", "That email can't be used.") })),
      },
    });
    expect(await startEmailCode(createFailed, "signIn", "bad@example.com")).toEqual({
      kind: "error",
      message: "That email can't be used.",
    });

    const sendFailed = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => ({ error: apiError("form_identifier_not_found", "Not found") })),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
      signUp: {
        verifications: {
          sendEmailCode: vi.fn(async () => ({ error: apiError("verification_failed", "Could not send code") })),
          verifyEmailCode: vi.fn(async () => ({ error: null })),
        },
      },
    });
    expect(await startEmailCode(sendFailed, "signIn", "bad@example.com")).toEqual({
      kind: "error",
      message: "Could not send code",
    });
  });

  it("supports explicit Create account mode and falls back to sign-in when the email already exists", async () => {
    const direct = makeClients();
    expect(await startEmailCode(direct, "signUp", "new@example.com")).toEqual({
      kind: "codeSent",
      flow: "signUp",
      reason: "signUp",
      email: "new@example.com",
    });
    expect(direct.signUp.create).toHaveBeenCalledWith({ emailAddress: "new@example.com" });
    expect(direct.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(1);

    const existing = makeClients({
      signUp: {
        create: vi.fn(async () => ({ error: apiError("form_identifier_exists", "That email address is taken.") })),
      },
    });
    expect(await startEmailCode(existing, "signUp", "existing@example.com")).toEqual({
      kind: "codeSent",
      flow: "signIn",
      reason: "fallbackToSignIn",
      email: "existing@example.com",
    });
    expect(existing.signUp.reset).toHaveBeenCalledTimes(1);
    expect(existing.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddress: "existing@example.com" });
  });

  it("rejects invalid emails and catches unexpected thrown errors", async () => {
    const clients = makeClients({
      signIn: {
        emailCode: {
          sendCode: vi.fn(async () => {
            throw new Error("Offline");
          }),
          verifyCode: vi.fn(async () => ({ error: null })),
        },
      },
    });
    expect(await startEmailCode(clients, "signIn", "not-an-email")).toEqual({
      kind: "error",
      message: "Enter a valid email address.",
    });
    expect(clients.signIn.emailCode.sendCode).not.toHaveBeenCalled();

    expect(await startEmailCode(clients, "signIn", "user@example.com")).toEqual({
      kind: "error",
      message: "Offline",
    });
  });
});

describe("verifyEmailCode, resendEmailCode, and signInWithPasskey", () => {
  it("verifies and finalizes sign-in codes", async () => {
    const clients = makeClients();
    clients.signIn.emailCode.verifyCode = vi.fn(async () => {
      clients.signIn.status = "complete";
      return { error: null };
    });
    expect(await verifyEmailCode(clients, "signIn", " 123456 ")).toEqual({ ok: true });
    expect(clients.signIn.emailCode.verifyCode).toHaveBeenCalledWith({ code: "123456" });
    expect(clients.signIn.finalize).toHaveBeenCalledTimes(1);
  });

  it("verifies and finalizes sign-up codes", async () => {
    const clients = makeClients();
    clients.signUp.verifications.verifyEmailCode = vi.fn(async () => {
      clients.signUp.status = "complete";
      return { error: null };
    });
    expect(await verifyEmailCode(clients, "signUp", "654321")).toEqual({ ok: true });
    expect(clients.signUp.verifications.verifyEmailCode).toHaveBeenCalledWith({ code: "654321" });
    expect(clients.signUp.finalize).toHaveBeenCalledTimes(1);
  });

  it("rejects empty codes, invalid codes, incomplete statuses, and finalize errors", async () => {
    const emptyClients = makeClients();
    expect(await verifyEmailCode(emptyClients, "signIn", "  ")).toEqual({ ok: false, message: "Enter the code from your email." });

    const wrongCode = makeClients({
      signUp: {
        verifications: {
          sendEmailCode: vi.fn(async () => ({ error: null })),
          verifyEmailCode: vi.fn(async () => ({ error: apiError("form_code_incorrect", "Incorrect code", "That code doesn't match.") })),
        },
      },
    });
    expect(await verifyEmailCode(wrongCode, "signUp", "000000")).toEqual({ ok: false, message: "That code doesn't match." });
    expect(wrongCode.signUp.finalize).not.toHaveBeenCalled();

    const incompleteSignIn = makeClients({ signIn: { status: "needs_second_factor" } });
    expect(await verifyEmailCode(incompleteSignIn, "signIn", "123456")).toEqual({
      ok: false,
      message: "This account asks for another step to sign in, which the app doesn't offer. Sign in on the web, then try again.",
    });
    expect(incompleteSignIn.signIn.finalize).not.toHaveBeenCalled();

    const incompleteSignUp = makeClients({ signUp: { status: "missing_requirements" } });
    expect(await verifyEmailCode(incompleteSignUp, "signUp", "123456")).toEqual({
      ok: false,
      message: "Creating this account asks for another step that the app doesn't offer. Finish creating it on the web, then sign in here.",
    });
    expect(incompleteSignUp.signUp.finalize).not.toHaveBeenCalled();

    const finalizeFailed = makeClients({
      signIn: {
        status: "complete",
        finalize: vi.fn(async () => ({ error: { code: "session_error", message: "Could not start session" } })),
      },
    });
    expect(await verifyEmailCode(finalizeFailed, "signIn", "123456")).toEqual({
      ok: false,
      message: "Could not start session",
    });
  });

  it("resends codes for both sign-in and sign-up flows", async () => {
    const clients = makeClients();
    expect(await resendEmailCode(clients, "signIn", "user@example.com")).toEqual({ ok: true });
    expect(clients.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddress: "user@example.com" });

    expect(await resendEmailCode(clients, "signUp", "user@example.com")).toEqual({ ok: true });
    expect(clients.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(1);

    clients.signUp.verifications.sendEmailCode = vi.fn(async () => ({
      error: apiError("rate_limit", "Too fast", "Wait before resending."),
    }));
    expect(await resendEmailCode(clients, "signUp", "user@example.com")).toEqual({ ok: false, message: "Wait before resending." });
  });

  it("handles discoverable passkey sign-in, errors, and incomplete flows", async () => {
    const clients = makeClients();
    clients.signIn.passkey = vi.fn(async () => {
      clients.signIn.status = "complete";
      return { error: null };
    });
    expect(await signInWithPasskey(clients.signIn)).toEqual({ ok: true });
    expect(clients.signIn.passkey).toHaveBeenCalledWith({ flow: "discoverable" });
    expect(clients.signIn.finalize).toHaveBeenCalledTimes(1);

    const failed = makeClients({
      signIn: {
        passkey: vi.fn(async () => ({ error: { code: "passkey_retrieval_cancelled", message: "Passkey cancelled" } })),
      },
    });
    expect(await signInWithPasskey(failed.signIn)).toEqual({ ok: false, message: "Passkey cancelled" });

    const needsMore = makeClients({ signIn: { status: "needs_second_factor" } });
    expect(await signInWithPasskey(needsMore.signIn)).toEqual({
      ok: false,
      message: "This account asks for another step to sign in, which the app doesn't offer. Sign in on the web, then try again.",
    });
  });
});
