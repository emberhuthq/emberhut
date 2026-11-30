import type { Instant } from "./common";

/** How a room selects its account within a provider. */
export type AccountMode = "auto" | "pinned" | "providerManaged" | (string & {});

/** Live health/auth status of a provider account. */
export type ProviderStatus = "connected" | "limited" | "expired" | "unconfigured" | (string & {});

/** Extensible provider/account status summary for Claude, Gemini ACP, and API-key providers. */
export interface ProviderAccountInfo {
  kind: string;
  label: string;
  plan?: string | null;
  authMode?: string | null;
  status: ProviderStatus;
  note?: string | null;
  supportsUsage: boolean;
}

/** The open room's account and usage summary, as carried in `EmberhutState.roomAccount`. */
export interface RoomAccountBadge {
  provider: string;
  mode: AccountMode;
  own: boolean;
  accountId?: string | null;
  label: string;
  targetMachine?: string | null;
  used5h?: number | null;
  resets5h?: Instant | null;
  used7d?: number | null;
  resets7d?: Instant | null;
  limitedUntil?: Instant | null;
  limitedWhy?: string | null;
  available: boolean;
  fallbackLabel?: string | null;
  checked?: Instant | null;
  providerInfo?: ProviderAccountInfo | null;
}

/** One selectable (or disabled) account option in `RoomAccountPage`. */
export interface RoomAccountOption {
  id: string;
  name: string;
  provider: string;
  scope: string;
  loggedIn: boolean;
  used5h?: number | null;
  resets5h?: Instant | null;
  used7d?: number | null;
  resets7d?: Instant | null;
  limitedUntil?: Instant | null;
  limitedWhy?: string | null;
  best: boolean;
  availableOnTarget: boolean;
  unavailableWhy?: string | null;
  places: string[];
  checked?: Instant | null;
}

/** `GET /api/rooms/{id}/account` and `POST /api/rooms/{id}/account` reply. */
export interface RoomAccountPage {
  room: number;
  provider: string;
  own?: string | null;
  defaultMode: AccountMode;
  defaultPin?: string | null;
  defaultLabel: string;
  current: RoomAccountBadge;
  selectable: boolean;
  providerInfo?: ProviderAccountInfo | null;
  accounts: RoomAccountOption[];
  checked?: Instant | null;
}

/** `POST /api/rooms/{id}/account`: pin a room to an account id, or `null` to follow the default. */
export interface RoomAccountChange {
  account: string | null;
}
