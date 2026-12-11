/**
 * Provider instances (`GET /api/providers`, `POST`/`PATCH`/`PUT`/`DELETE /api/providers/{device}/{id}`): every configured
 * agent runtime on every device (a Claude login, the ACP agent, an API key), with its health. An instance's `id` is
 * stable: it is how sessions and the apps name it, and a Claude account's id is its instance's. Never a key or a token:
 * a secret comes back only as set or not, with a masked hint.
 */

import type { Approval } from "./approvals";
import type { Instant } from "./common";

/** A kind of agent runtime; a newer server may send one this app doesn't know yet. */
export type ProviderDriver = "claude" | "acp" | "codex" | "opencode" | "http" | (string & {});

/** How an ACP Registry agent is packaged and installed on a runner. */
export type RegistryDistribution = "binary" | "npx" | "uvx" | (string & {});

/** Integrity guarantee of a registry agent distribution. */
export type RegistryIntegrity = "sha256" | "unverified" | "package" | (string & {});

/** OS filesystem/process sandbox wrapper used when launching a registry-installed agent. */
export type SandboxMode = "off" | "auto" | "bwrap" | "sandbox-exec" | (string & {});

/** Outcome of `POST /api/providers/{device}/registry` or `/update`. */
export type RegistryInstallStatus = "approval_required" | "installed" | (string & {});

/** How conversation continuation was handled during a pool failover or manual reset. */
export type ContinuationOutcome = "relinked" | "resumed_shared" | "started_afresh" | "exhausted" | "manual_reset" | (string & {});

/** Pinned ACP Registry provenance and update availability carried on a provider instance. */
export interface ProviderRegistryInfo {
  agentId: string;
  installedVersion: string;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  distribution: RegistryDistribution;
  sha256?: string | null;
  icon?: string | null;
  sandbox: SandboxMode;
}

/** Whether an instance's login works. */
export type ProviderAuth = "authenticated" | "unauthenticated" | "unknown" | (string & {});

/** Where an instance's record is kept: a runner's providers file, or the server's own agent accounts. */
export type ProviderSource = "runner" | "server" | (string & {});

/** How much an agent may do without asking, least first; the server clamps every mode it is sent. */
export type AccessMode = "supervised" | "auto-edits" | "auto" | "full" | (string & {});

/** How a config field is entered: a line, a program or folder, literal arguments or words one per row, a write-only
 * secret, or one of `options`. */
export type FieldControl = "text" | "path" | "args" | "list" | "secret" | "select" | (string & {});

/** Where a config field lives: on the device that runs the instance, or wherever it runs. */
export type FieldScope = "device" | "shared" | (string & {});

/** One choice of a select field or a model option. */
export interface Choice {
  value: string;
  label: string;
}

/** A field shown only while another field has one of some values. */
export interface VisibleWhen {
  key: string;
  anyOf: string[];
}

/** One field of a driver's configuration: the apps render their forms from these alone. */
export interface ProviderField {
  /** Its key in an instance's `config` (or `secrets`, for a secret). */
  key: string;
  title: string;
  /** A sentence on what it does. */
  help: string;
  placeholder?: string;
  control: FieldControl;
  /** A select's choices. */
  options?: Choice[];
  scope: FieldScope;
  required: boolean;
  /** Shown only while `config[key]` is one of `anyOf`; always, when left out. */
  visibleWhen?: VisibleWhen;
}

/** A config field's value: a line of text, or a list of words (`args` and `list` controls). */
export type ConfigValue = string | string[];

/** What the apps see of a secret: never its value. */
export interface SecretState {
  set: boolean;
  /** A masked hint (`sk-a••••`, or `••••` for a short one). */
  hint?: string;
}

/** One of an instance's environment variables, as the apps see it. */
export interface EnvView {
  name: string;
  /** Whether its value is in the device's secret store (and so never shown). */
  sensitive: boolean;
  /** Its value, when it isn't sensitive. */
  value?: string;
  /** A sensitive one's state. */
  secret?: SecretState;
}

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
  /** Continuation family key for failover pool compatibility. */
  continuationFamily?: string;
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
  /** Whether this instance is opt-in only inside a pool. */
  optIn?: boolean;
  /** 5-hour usage percentage (`0..100`), when known. */
  used5h?: number | null;
  /** 7-day usage percentage (`0..100`), when known. */
  used7d?: number | null;
  /** Cooldown expiry timestamp when currently limited. */
  limitedUntil?: Instant | null;
  /** Short reason for active cooldown, if limited. */
  limitedWhy?: string | null;
  health: ProviderHealth;
  source: ProviderSource;
  /** Its configuration by field key; never a secret. */
  config?: Record<string, ConfigValue>;
  /** Its secret fields' states, by field key. */
  secrets?: Record<string, SecretState>;
  /** Its environment variables. */
  env?: EnvView[];
  /** The access modes it allows; none: every mode its driver has. */
  modes?: AccessMode[];
  /** ACP Registry provenance, pinned version, and update availability, when installed from the registry. */
  registry?: ProviderRegistryInfo | null;
}

/** What a driver is, for the apps to render. */
export interface ProviderDescriptor {
  driver: ProviderDriver;
  label: string;
  /** Whether a device may hold more than one instance of it. */
  multiInstance: boolean;
  /** Model-id prefixes its agent runs without an instance listing them. */
  modelPrefixes?: string[];
  /** A sentence on what it is. */
  description?: string;
  /** Whether the Add Provider grid shows it before "Show more". */
  featured?: boolean;
  /** Its configuration, as fields to render. */
  fields?: ProviderField[];
  /** Whether its instances take environment variables. */
  env?: boolean;
  /** The access modes it supports, least first. */
  modes?: AccessMode[];
}

/** `GET /api/providers`. */
export interface ProvidersPage {
  /** The drivers the server knows, in the order the apps list them. */
  descriptors: ProviderDescriptor[];
  /** Every instance: the server's own first, then each runner's by its name, each in its failover order. */
  instances: ProviderInstance[];
  /** Devices that didn't answer, by name; their instances are missing from the list. */
  unreachable?: string[];
  /** Runners a provider can be added on, by name (never the server's own). */
  devices?: string[];
}

/** `PATCH /api/providers/{device}/{id}`: each field given replaces the instance's; `accent: ""` clears it. */
export interface ProviderPatch {
  enabled?: boolean;
  label?: string;
  accent?: string;
  order?: number;
  groups?: string[];
  groupsOnly?: boolean;
  optIn?: boolean;
}

/** One environment variable in a write: a sensitive one sent without a value keeps the value it has. */
export interface EnvWrite {
  name: string;
  value?: string;
  sensitive: boolean;
}

/**
 * `PUT /api/providers/{device}/{id}`, and the body of a new one. A config key left out keeps its value and `""` clears
 * it; a secret field's text is its new secret and `""` removes it. `env` replaces the whole list. `accent: ""` clears it.
 */
export interface ProviderWrite extends ProviderPatch {
  config?: Record<string, ConfigValue>;
  env?: EnvWrite[];
  modes?: AccessMode[];
}

/** `POST /api/providers`: a new instance on `device` (its id derived from its label when left out); `label` required. */
export interface ProviderCreate extends ProviderWrite {
  device: string;
  id?: string;
  driver: ProviderDriver;
  label: string;
}

/** Query parameters for `GET /api/acp-registry`. */
export interface AcpRegistryQuery {
  q?: string;
  device?: string;
  limit?: number;
  refresh?: boolean;
}

/** One validated ACP Registry agent returned by `GET /api/acp-registry`. */
export interface AcpRegistryAgent {
  id: string;
  name: string;
  version: string;
  description: string;
  authors?: string[];
  license?: string | null;
  website?: string | null;
  repository?: string | null;
  icon?: string | null;
  distribution: RegistryDistribution;
  integrity: RegistryIntegrity;
  sha256?: string | null;
  artifact: string;
  envNames?: string[];
}

/** Response of `GET /api/acp-registry`. */
export interface AcpRegistryPage {
  agents: AcpRegistryAgent[];
  total: number;
  cachedAt?: Instant | null;
  stale?: boolean;
  sandboxAvailable?: SandboxMode | null;
}

/** `POST /api/providers/{device}/registry`: request a Proof `install_agent` approval, or install once approved. */
export interface RegistryInstallRequest {
  agentId: string;
  version: string;
  label?: string;
  id?: string;
  accent?: string;
  sandbox?: SandboxMode;
  allowUnverified?: boolean;
  allowPackageManagers?: boolean;
  approvalId?: number;
}

/** `POST /api/providers/{device}/{id}/update`: Proof-gated version bump for an installed registry agent. */
export interface RegistryUpdateRequest {
  version?: string;
  allowUnverified?: boolean;
  allowPackageManagers?: boolean;
  sandbox?: SandboxMode;
  approvalId?: number;
}

/** Response for `POST /api/providers/{device}/registry` and `POST /api/providers/{device}/{id}/update`. */
export interface RegistryInstallReply {
  status: RegistryInstallStatus;
  approval?: Approval | null;
  instance?: ProviderInstance | null;
}

/** One member in a `POST /api/pools` or `PUT /api/pools/{id}` write. */
export interface PoolMemberWrite {
  instanceId: string;
  device: string;
  order: number;
  groups?: string[];
  groupsOnly?: boolean;
  optIn?: boolean;
  enabled?: boolean;
}

/** `POST /api/pools` or `PUT /api/pools/{id}` request body. */
export interface PoolWrite {
  id?: string;
  label: string;
  continuationFamily: string;
  driver: ProviderDriver;
  device?: string | null;
  groups?: string[];
  groupsOnly?: boolean;
  enabled: boolean;
  defaultCooldownSecs?: number;
  relinkOnFailover?: boolean;
  members: PoolMemberWrite[];
}

/** Live view of one pool member with current availability and quota meters. */
export interface PoolMemberView {
  instanceId: string;
  device: string;
  label: string;
  initials: string;
  accent?: string | null;
  driver: ProviderDriver;
  order: number;
  groups?: string[];
  groupsOnly?: boolean;
  optIn?: boolean;
  enabled: boolean;
  canWork: boolean;
  limitedUntil?: Instant | null;
  limitedWhy?: string | null;
  used5h?: number | null;
  used7d?: number | null;
}

/** One configured failover pool returned by `GET/POST/PUT /api/pools`. */
export interface PoolView {
  id: string;
  label: string;
  continuationFamily: string;
  driver: ProviderDriver;
  device?: string | null;
  groups?: string[];
  groupsOnly?: boolean;
  enabled: boolean;
  defaultCooldownSecs: number;
  relinkOnFailover: boolean;
  members: PoolMemberView[];
  updatedAt: Instant;
}

/** `GET /api/pools`. */
export interface PoolsPage {
  pools: PoolView[];
  unreachable?: string[];
}

/** Query parameters for `GET /api/pools/failover-history`. */
export interface FailoverHistoryQuery {
  pool?: string;
  instance?: string;
  device?: string;
  room?: number;
  limit?: number;
  before?: number;
}

/** One event in the failover history timeline. */
export interface FailoverEventView {
  id: number;
  at: Instant;
  poolId: string;
  continuationFamily: string;
  driver: ProviderDriver;
  device: string;
  roomId?: number | null;
  sessionId?: string | null;
  fromInstance: string;
  fromLabel?: string | null;
  toInstance?: string | null;
  toLabel?: string | null;
  reason: string;
  outcome: ContinuationOutcome;
  detail?: string | null;
  resumeAt?: Instant | null;
}

/** `GET /api/pools/failover-history`. */
export interface FailoverHistoryPage {
  events: FailoverEventView[];
  hasMore: boolean;
}
