import { createRelayStore as createMachineRelayStore, type RelayStore } from "@opensecond/connect";
import type { SecureStorage } from "@/api/auth";
import { slotPrefix } from "@/api/server";

export type { PersistedRelayState, RelayStore } from "@opensecond/connect";

/** The server slot's learned routes, sealed versions, key pin and relay tickets, kept in SecureStorage. */
export function createRelayStore(storage: SecureStorage, prefix: string = slotPrefix.server): RelayStore {
  return createMachineRelayStore(storage, `${prefix}connect.state.v1`);
}
