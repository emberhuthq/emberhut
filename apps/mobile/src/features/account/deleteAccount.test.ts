import { describe, expect, it, vi } from "vitest";
import { DirectoryError } from "@/account/directory";
import { deleteAccount, deleteConfirmationSteps, isReverificationError, REVERIFICATION_MESSAGE } from "./deleteAccount";

describe("account deletion confirmation and error detection", () => {
  it("builds a two-step confirmation explaining directory unlinking and self-hosted device retention", () => {
    const steps = deleteConfirmationSteps({ email: "user@example.com" });
    expect(steps.first.title).toBe("Delete your account?");
    expect(steps.first.message).toContain("unlinks all connected devices from the directory");
    expect(steps.first.message).toContain("permanently deletes the account");
    expect(steps.first.message).toContain("stays on your computers");
    expect(steps.first.confirmLabel).toBe("Continue");

    expect(steps.second.title).toBe("Permanently delete account?");
    expect(steps.second.message).toContain("user@example.com");
    expect(steps.second.message).toContain("cannot be undone");
    expect(steps.second.confirmLabel).toBe("Delete account");

    const offline = deleteConfirmationSteps({ directoryUnreachable: true });
    expect(offline.first.message).toContain("directory can't be reached right now");
    expect(offline.second.message).toContain("your opensecond.ai account");
  });

  it("recognizes Clerk reverification requirements across API errors, flat codes, and messages", () => {
    expect(
      isReverificationError({
        code: "api_response_error",
        errors: [{ code: "session_reverification_required", message: "Session needs reverification" }],
      }),
    ).toBe(true);
    expect(isReverificationError({ code: "reverification_required", message: "Reverify" })).toBe(true);
    expect(isReverificationError(new Error("Please re-authenticate before deleting your account"))).toBe(true);
    expect(isReverificationError(new Error("Network request failed"))).toBe(false);
  });
});

describe("deleteAccount", () => {
  it("unlinks known huts, deletes the Clerk user, clears local state/queries, and signs out", async () => {
    const events: string[] = [];
    const directory = {
      machines: vi.fn(async () => []),
      unlink: vi.fn(async (id: string) => {
        events.push(`unlink:${id}`);
      }),
    };
    const user = {
      delete: vi.fn(async () => {
        events.push("user.delete");
      }),
    };
    const signOut = vi.fn(async () => {
      events.push("signOut");
    });
    const clearQueries = vi.fn(async () => {
      events.push("clearQueries");
    });
    const clearLocalState = vi.fn(() => {
      events.push("clearLocalState");
    });

    const outcome = await deleteAccount({
      user,
      directory,
      knownMachines: [{ id: "hut-1" }, { id: "hut-2" }, { id: "hut-1" }],
      signOut,
      clearQueries,
      clearLocalState,
    });

    expect(outcome).toEqual({ ok: true, unlinkedIds: ["hut-1", "hut-2"], failedUnlinkIds: [] });
    expect(directory.machines).not.toHaveBeenCalled();
    expect(events).toEqual(["unlink:hut-1", "unlink:hut-2", "user.delete", "clearLocalState", "clearQueries", "signOut"]);
  });

  it("fetches directory machines when knownMachines is omitted", async () => {
    const directory = {
      machines: vi.fn(async () => [{ id: "hut-a" }]),
      unlink: vi.fn(async () => undefined),
    };
    const user = { delete: vi.fn(async () => undefined) };

    const outcome = await deleteAccount({
      user,
      directory,
      signOut: vi.fn(async () => undefined),
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
    });

    expect(outcome).toEqual({ ok: true, unlinkedIds: ["hut-a"], failedUnlinkIds: [] });
    expect(directory.machines).toHaveBeenCalledTimes(1);
    expect(directory.unlink).toHaveBeenCalledWith("hut-a");
  });

  it("continues deleting the account when a hut unlink returns 404 or the directory is unreachable", async () => {
    const onUnlinkError = vi.fn();
    const directory = {
      machines: vi.fn(async () => []),
      unlink: vi.fn(async (id: string) => {
        if (id === "hut-404") throw new DirectoryError("refused", "No such machine in this account.", "not-found");
      }),
    };
    const user = { delete: vi.fn(async () => undefined) };
    const signOut = vi.fn(async () => undefined);

    const partial = await deleteAccount({
      user,
      directory,
      knownMachines: [{ id: "hut-404" }, { id: "hut-ok" }],
      signOut,
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
      onUnlinkError,
    });

    expect(partial).toEqual({ ok: true, unlinkedIds: ["hut-ok"], failedUnlinkIds: ["hut-404"] });
    expect(user.delete).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(onUnlinkError).toHaveBeenCalledWith("hut-404", expect.any(DirectoryError));

    const unreachable = await deleteAccount({
      user: { delete: vi.fn(async () => undefined) },
      directory: {
        machines: vi.fn(async () => {
          throw new DirectoryError("unreachable", "Can't reach your account's directory.");
        }),
        unlink: vi.fn(async () => undefined),
      },
      signOut: vi.fn(async () => undefined),
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
      onUnlinkError,
    });

    expect(unreachable).toEqual({ ok: true, unlinkedIds: [], failedUnlinkIds: [] });
  });

  it("works cleanly when the directory client is null", async () => {
    const outcome = await deleteAccount({
      user: { delete: vi.fn(async () => undefined) },
      directory: null,
      knownMachines: [{ id: "hut-1" }],
      signOut: vi.fn(async () => undefined),
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
    });
    expect(outcome).toEqual({ ok: true, unlinkedIds: [], failedUnlinkIds: [] });
  });

  it("returns a plain re-login instruction on reverification errors without signing out", async () => {
    const signOut = vi.fn(async () => undefined);
    const clearLocalState = vi.fn();
    const clearQueries = vi.fn();

    const outcome = await deleteAccount({
      user: {
        delete: vi.fn(async () => {
          throw {
            code: "api_response_error",
            message: "Forbidden",
            errors: [{ code: "session_reverification_required", message: "Session verification too old" }],
          };
        }),
      },
      directory: {
        machines: vi.fn(async () => []),
        unlink: vi.fn(async () => undefined),
      },
      knownMachines: [{ id: "hut-1" }],
      signOut,
      clearQueries,
      clearLocalState,
    });

    expect(outcome).toEqual({
      ok: false,
      kind: "reverificationRequired",
      message: REVERIFICATION_MESSAGE,
      unlinkedIds: ["hut-1"],
      failedUnlinkIds: [],
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(clearLocalState).not.toHaveBeenCalled();
    expect(clearQueries).not.toHaveBeenCalled();
  });

  it("returns a plain error when user.delete fails for another reason or user is missing", async () => {
    const signOut = vi.fn(async () => undefined);
    const failed = await deleteAccount({
      user: {
        delete: vi.fn(async () => {
          throw new Error("Server temporarily unavailable");
        }),
      },
      directory: null,
      signOut,
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
    });
    expect(failed).toEqual({
      ok: false,
      kind: "error",
      message: "Server temporarily unavailable",
      unlinkedIds: [],
      failedUnlinkIds: [],
    });
    expect(signOut).not.toHaveBeenCalled();

    const unlink = vi.fn(async () => undefined);
    const missingUser = await deleteAccount({
      user: null,
      directory: { machines: vi.fn(async () => []), unlink },
      knownMachines: [{ id: "hut-1" }],
      signOut,
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
    });
    expect(missingUser.ok).toBe(false);
    expect(unlink).not.toHaveBeenCalled();
  });

  it("tolerates signOut rejecting after user.delete already succeeded", async () => {
    const outcome = await deleteAccount({
      user: { delete: vi.fn(async () => undefined) },
      directory: null,
      signOut: vi.fn(async () => {
        throw new Error("Session already invalidated");
      }),
      clearQueries: vi.fn(),
      clearLocalState: vi.fn(),
    });
    expect(outcome).toEqual({ ok: true, unlinkedIds: [], failedUnlinkIds: [] });
  });
});
