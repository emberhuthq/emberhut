import type { Instant } from "./common.ts";

/** A kind of agent runtime: `claude` (subscription login), `acp` (Agent Client Protocol), `http` (paid per token), or one this app doesn't know yet. */
export type ProviderDriver = "claude" | "acp" | "http" | (string & {});

/** Whether an instance's login works. */
export type ProviderAuth = "authenticated" | "unauthenticated" | "unknown" | (string & {});

/** Where an instance's record is kept. */
export type ProviderSource = "runner" | "server" | (string & {});

/** What a device last found out about an instance's runtime. */
export interface ProviderHealth {
  installed: boolean;
  version?: string | null;
  auth: ProviderAuth;
  /** A word on the login: its plan, or why it isn't signed in. */
  authDetail?: string | null;
  checkedAt?: Instant | null;
  error?: string | null;
}

/** One provider instance on one device. */
export interface ProviderInstance {
  /** Stable: how sessions and the apps name it (a Claude account's id). */
  id: string;
  driver: ProviderDriver;
  /** A runner's name, or `server`. */
  device: string;
  label: string;
  initials: string;
  /** `#rrggbb`; left out for a neutral badge. */
  accent?: string | null;
  enabled: boolean;
  /** Place in the failover order, lower first; left out: after every numbered one. */
  order?: number | null;
  groups?: string[];
  groupsOnly?: boolean;
  health: ProviderHealth;
  source: ProviderSource;
}

/** What a driver is, for the apps to render. */
export interface ProviderDescriptor {
  driver: ProviderDriver;
  label: string;
  multiInstance: boolean;
  /** Model-id prefixes its agent runs without an instance listing them. */
  modelPrefixes?: string[];
}

/** `GET /api/providers`. */
export interface ProvidersPage {
  descriptors: ProviderDescriptor[];
  instances: ProviderInstance[];
  /** Devices that didn't answer; their instances are missing from the list. */
  unreachable?: string[];
}

/** `PATCH /api/providers/{device}/{id}`: each field given replaces the instance's; an empty `accent` clears it. */
export interface ProviderPatch {
  enabled?: boolean;
  label?: string;
  accent?: string;
}

/** One engine a runner has, on `GET /api/runners`. */
export interface EngineInfo {
  kind: ProviderDriver;
  available: boolean;
  installed?: boolean | null;
  version?: string | null;
  command?: string | null;
  models?: string[];
}
