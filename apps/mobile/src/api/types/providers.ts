/**
 * Provider instances (`GET /api/providers`, `PATCH /api/providers/{device}/{id}`): every configured agent runtime on every
 * device (a Claude login, the ACP agent, an API key), with its health. An instance's `id` is stable: it is how sessions
 * and the apps name it, and a Claude account's id is its instance's. Never a key, a folder or a token.
 */

import type { Instant } from "./common";

/** A kind of agent runtime; a newer server may send one this app doesn't know yet. */
export type ProviderDriver = "claude" | "acp" | "http" | (string & {});

/** Whether an instance's login works. */
export type ProviderAuth = "authenticated" | "unauthenticated" | "unknown" | (string & {});

/** Where an instance's record is kept: a runner's providers file, or the server's own agent accounts. */
export type ProviderSource = "runner" | "server" | (string & {});

/** What a device last found out about an instance's runtime. */
export interface ProviderHealth {
  /** Whether its program is installed. */
  installed: boolean;
  /** Its program's version, as the program says it. */
  version?: string | null;
  auth: ProviderAuth;
  /** A word on the login: its plan, or why it isn't signed in. */
  authDetail?: string | null;
  /** When it was looked at; none: not yet. */
  checkedAt?: Instant | null;
  /** What went wrong the last time, in words. */
  error?: string | null;
}

/** One provider instance on one device. */
export interface ProviderInstance {
  id: string;
  driver: ProviderDriver;
  /** The device it runs on: a runner's name, or `server`. */
  device: string;
  label: string;
  /** Its badge letters, from its label. */
  initials: string;
  /** Its colour, `#rrggbb`; none: a neutral badge. */
  accent?: string | null;
  /** Whether it may be picked. */
  enabled: boolean;
  /** Its place in the failover order (lower first; none: after every numbered one). */
  order?: number | null;
  /** The work groups it takes. */
  groups?: string[];
  /** Whether it takes only its groups' work. */
  groupsOnly?: boolean;
  health: ProviderHealth;
  source: ProviderSource;
}

/** What a driver is, for the apps to render. */
export interface ProviderDescriptor {
  driver: ProviderDriver;
  label: string;
  /** Whether a device may hold more than one instance of it. */
  multiInstance: boolean;
  /** Model-id prefixes its agent runs without an instance listing them. */
  modelPrefixes?: string[];
}

/** `GET /api/providers`. */
export interface ProvidersPage {
  /** The drivers the server knows, in the order the apps list them. */
  descriptors: ProviderDescriptor[];
  /** Every instance: the server's own first, then each runner's by its name, each in its failover order. */
  instances: ProviderInstance[];
  /** Devices that didn't answer, by name; their instances are missing from the list. */
  unreachable?: string[];
}

/** `PATCH /api/providers/{device}/{id}`: each field given replaces the instance's; `accent: ""` clears it. */
export interface ProviderPatch {
  enabled?: boolean;
  label?: string;
  accent?: string;
}
