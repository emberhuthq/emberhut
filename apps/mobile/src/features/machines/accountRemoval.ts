import type { AlertButton } from "react-native";
import type { ClaudeAccount, RemoveAccountResult } from "@/api";

/** Shows a native alert: `Alert.alert`'s shape, so tests can pass their own. */
export type ShowAlert = (title: string, message?: string, buttons?: AlertButton[]) => void;

/**
 * Asks before taking `account` off the device `machineName`: the native confirmation, which says the local CLI login folder
 * stays on disk. `remove` runs only on Remove.
 */
export function askToRemoveAccount(alert: ShowAlert, account: Pick<ClaudeAccount, "name">, machineName: string, remove: () => void): void {
  alert(
    `Remove ${account.name}?`,
    `Emberhut stops using it on ${machineName} and forgets its usage. The local CLI login folder stays on disk, so you can add it back later.`,
    [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: remove },
    ],
  );
}

/** What to say after a removal: nothing when every device took it off, else the devices that couldn't be reached. */
export function removalNote(result: Pick<RemoveAccountResult, "offlineMachines">): { title: string; message: string } | null {
  if (result.offlineMachines.length === 0) return null;
  return {
    title: "Not removed everywhere",
    message: `${result.offlineMachines.join(", ")} couldn't be reached and still ${result.offlineMachines.length === 1 ? "has" : "have"} it. Remove it again once online.`,
  };
}
