import { clerkErrorText, hasClerkErrorCode } from "./emailCodeFlow";

/** Shown when Clerk requires a fresh login before allowing account deletion. */
export const REVERIFICATION_MESSAGE = "For your security, sign out and sign back in, then try deleting your account again.";

const reverificationCodes = [
  "session_reverification_required",
  "session_step_up_verification_required",
  "reverification_required",
  "reverification_cancelled",
] as const;

export interface DeletableUser {
  delete: () => Promise<void>;
}

export interface DirectoryClient {
  machines: () => Promise<readonly { id: string }[]>;
  unlink: (id: string) => Promise<void>;
}

export interface DeleteAccountDeps {
  user: DeletableUser | null | undefined;
  directory: DirectoryClient | null;
  knownMachines?: readonly { id: string }[];
  signOut: () => Promise<unknown>;
  clearQueries: () => void | Promise<void>;
  clearLocalState: () => void;
  onUnlinkError?: (machineId: string, cause: unknown) => void;
}

export type DeleteAccountOutcome =
  | { ok: true; unlinkedIds: string[]; failedUnlinkIds: string[] }
  | {
      ok: false;
      kind: "reverificationRequired" | "error";
      message: string;
      unlinkedIds: string[];
      failedUnlinkIds: string[];
    };

export interface DeleteConfirmationDialog {
  title: string;
  message: string;
  confirmLabel: string;
}

export interface DeleteConfirmationSteps {
  first: DeleteConfirmationDialog;
  second: DeleteConfirmationDialog;
}

/** Checks whether Clerk refused deletion because the session is too old and needs re-verification. */
export function isReverificationError(error: unknown): boolean {
  if (hasClerkErrorCode(error, ...reverificationCodes)) return true;
  const text = clerkErrorText(error, "");
  return /reverify|reverification|re-?authenticate|recent(?:ly)?\s+(?:signed|logged)\s+in/i.test(text);
}

/** Two-step confirmation copy explaining directory unlinking, permanent deletion, and self-hosted device retention. */
export function deleteConfirmationSteps({
  email,
  directoryUnreachable = false,
}: {
  email?: string | null;
  directoryUnreachable?: boolean;
}): DeleteConfirmationSteps {
  const baseWarning =
    "Deleting your opensecond.ai account unlinks all connected devices from the directory and permanently deletes the account. Local data on your self-hosted devices stays on your computers.";
  const firstMessage = directoryUnreachable
    ? `${baseWarning} The directory can't be reached right now, so devices may not be unlinked automatically, but your account will still be deleted.`
    : baseWarning;
  const secondMessage = email
    ? `This will permanently delete ${email} and cannot be undone. Local data on your self-hosted devices stays on your computers.`
    : "This will permanently delete your opensecond.ai account and cannot be undone. Local data on your self-hosted devices stays on your computers.";

  return {
    first: {
      title: "Delete your account?",
      message: firstMessage,
      confirmLabel: "Continue",
    },
    second: {
      title: "Permanently delete account?",
      message: secondMessage,
      confirmLabel: "Delete account",
    },
  };
}

/**
 * Deletes the signed-in opensecond.ai account: best-effort unlinks every connected hut from the directory (never letting
 * a 404 or unreachable directory block deletion), calls Clerk's `user.delete()`, clears local caches/state, and signs
 * out cleanly.
 */
export async function deleteAccount({
  user,
  directory,
  knownMachines,
  signOut,
  clearQueries,
  clearLocalState,
  onUnlinkError,
}: DeleteAccountDeps): Promise<DeleteAccountOutcome> {
  if (!user) {
    return {
      ok: false,
      kind: "error",
      message: "Your account is still loading. Try again in a moment.",
      unlinkedIds: [],
      failedUnlinkIds: [],
    };
  }

  let machineIds: string[] = [];
  if (knownMachines !== undefined) {
    machineIds = [...new Set(knownMachines.map((m) => m.id))];
  } else if (directory !== null) {
    try {
      const listed = await directory.machines();
      machineIds = [...new Set(listed.map((m) => m.id))];
    } catch (cause) {
      onUnlinkError?.("*", cause);
    }
  }

  const unlinkedIds: string[] = [];
  const failedUnlinkIds: string[] = [];
  if (directory !== null && machineIds.length > 0) {
    const results = await Promise.allSettled(machineIds.map((id) => directory.unlink(id)));
    results.forEach((result, index) => {
      const id = machineIds[index]!;
      if (result.status === "fulfilled") {
        unlinkedIds.push(id);
      } else {
        failedUnlinkIds.push(id);
        onUnlinkError?.(id, result.reason);
      }
    });
  }

  try {
    await user.delete();
  } catch (cause) {
    if (isReverificationError(cause)) {
      return { ok: false, kind: "reverificationRequired", message: REVERIFICATION_MESSAGE, unlinkedIds, failedUnlinkIds };
    }
    return {
      ok: false,
      kind: "error",
      message: clerkErrorText(cause, "Couldn't delete your account. Try again."),
      unlinkedIds,
      failedUnlinkIds,
    };
  }

  clearLocalState();
  await Promise.resolve(clearQueries()).catch(() => undefined);
  await signOut().catch(() => undefined);
  return { ok: true, unlinkedIds, failedUnlinkIds };
}
