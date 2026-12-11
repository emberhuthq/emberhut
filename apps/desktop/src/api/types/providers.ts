import type { Approval } from "./approvals.ts";
import type { Instant } from "./common.ts";

/** A kind of agent runtime: `claude`, `codex`, `opencode`, `acp`, `http`, or one this app doesn't know yet. */
export type ProviderDriver = "claude" | "codex" | "opencode" | "acp" | "http" | (string & {});

/** How an ACP Registry agent is packaged and installed on a runner. */
export type RegistryDistribution = "binary" | "npx" | "uvx" | (string & {});

/** Integrity level of a registry agent distribution. */
export type RegistryIntegrity = "sha256" | "unverified" | "package" | (string & {});

/** OS sandbox wrapper used when launching a registry-installed agent. */
export type SandboxMode = "off" | "auto" | "bwrap" | "sandbox-exec" | (string & {});

/** Outcome of `POST /api/providers/{device}/registry` or `/update`. */
export type RegistryInstallStatus = "approval_required" | "installed" | (string & {});

/** Pinned ACP Registry provenance and update status on an installed instance. */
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

/** One validated ACP Registry catalog entry returned by `GET /api/acp-registry`. */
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

/** `GET /api/acp-registry`. */
export interface AcpRegistryPage {
  agents: AcpRegistryAgent[];
  total: number;
  cachedAt?: string | null;
  stale?: boolean;
  sandboxAvailable?: SandboxMode | null;
}

/** `POST /api/providers/{device}/registry`. */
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

/** `POST /api/providers/{device}/{id}/update`. */
export interface RegistryUpdateRequest {
  version?: string;
  allowUnverified?: boolean;
  allowPackageManagers?: boolean;
  sandbox?: SandboxMode;
  approvalId?: number;
}

/** Response for `POST /api/providers/{device}/registry` and `.../update`. */
export interface RegistryInstallReply {
  status: RegistryInstallStatus;
  approval?: Approval | null;
  instance?: ProviderInstance | null;
}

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
  /** Continuation family key for failover pool compatibility. */
  continuationFamily: string;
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
  optIn?: boolean;
  used5h?: number | null;
  used7d?: number | null;
  limitedUntil?: Instant | null;
  limitedWhy?: string | null;
  health: ProviderHealth;
  source: ProviderSource;
  /** Its settings by field key; never a secret. */
  config?: Record<string, ConfigValue>;
  /** Whether each secret field holds a value, by key. */
  secrets?: Record<string, SecretState>;
  env?: EnvView[];
  /** The access modes it allows; left out: every mode its driver offers. */
  modes?: AccessMode[];
  /** ACP Registry provenance and update state when installed from the registry. */
  registry?: ProviderRegistryInfo | null;
}

/** How much a session may do without asking, least first. */
export type AccessMode = "supervised" | "auto-edits" | "auto" | "full" | (string & {});

/** One value out of a select's list. */
export interface Choice {
  value: string;
  label: string;
}

/** A field's value: `args` and `list` controls hold one string per row. */
export type ConfigValue = string | string[];

/** A stored secret: whether it is set, and a hint of it (`sk-a••••`). */
export interface SecretState {
  set: boolean;
  hint?: string;
}

/** An environment variable of an instance: a sensitive one's value never comes back. */
export interface EnvView {
  name: string;
  sensitive: boolean;
  value?: string;
  secret?: SecretState;
}

/** One setting a driver takes, for a form generated from it. */
export interface ProviderField {
  key: string;
  title: string;
  help: string;
  placeholder?: string;
  control: "text" | "path" | "args" | "list" | "secret" | "select" | (string & {});
  /** Only for `select`. */
  options?: Choice[];
  /** `device`: kept on its device; `shared`: the same everywhere. */
  scope: string;
  required: boolean;
  /** Shown only while the field `key` holds one of `anyOf`. */
  visibleWhen?: { key: string; anyOf: string[] };
}

/** An environment row to write: sensitive with no value keeps the stored one. */
export interface EnvWrite {
  name: string;
  value?: string;
  sensitive: boolean;
}

/** `PUT /api/providers/{device}/{id}`: a key left out keeps its value, `""` clears it (a secret's text replaces it). */
export interface ProviderWrite extends ProviderPatch {
  config?: Record<string, ConfigValue>;
  /** Replaces the whole list. */
  env?: EnvWrite[];
  modes?: AccessMode[];
}

/** `POST /api/providers`: a new instance on `device` (the server derives `id` when left out). */
export interface ProviderCreate extends ProviderWrite {
  device: string;
  id?: string;
  driver: ProviderDriver;
  label: string;
}

/** What a driver is, for the apps to render. */
export interface ProviderDescriptor {
  driver: ProviderDriver;
  label: string;
  multiInstance: boolean;
  /** Model-id prefixes its agent runs without an instance listing them. */
  modelPrefixes?: string[];
  description?: string;
  /** Listed before the others in the Add provider wizard. */
  featured?: boolean;
  fields?: ProviderField[];
  /** Whether instances take environment variables. */
  env?: boolean;
  modes?: AccessMode[];
}

/** `GET /api/providers`. */
export interface ProvidersPage {
  descriptors: ProviderDescriptor[];
  instances: ProviderInstance[];
  /** Devices that didn't answer; their instances are missing from the list. */
  unreachable?: string[];
  /** Runners a provider can be added on, by name (never the server's own). */
  devices?: string[];
}

/** `PATCH /api/providers/{device}/{id}`: each field given replaces the instance's; an empty `accent` clears it. */
export interface ProviderPatch {
  enabled?: boolean;
  label?: string;
  accent?: string;
  order?: number;
  groups?: string[];
  groupsOnly?: boolean;
  optIn?: boolean;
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

/** A model option's spec: Claude's effort, an ACP agent's thinking level. */
export interface ModelOptionSpec {
  kind: "select" | "boolean" | (string & {});
  id: string;
  /** The right pane's heading (`Effort`, `Thinking level`). */
  label: string;
  /** `reasoning`: its choice follows the model's name on the chip. */
  role?: string;
  choices?: Choice[];
  default?: string;
}

/** A model an instance offers. */
export interface PickerModel {
  id: string;
  name: string;
  /** Its name without its family, for the chip. */
  shortName: string;
  isDefault: boolean;
  options?: ModelOptionSpec[];
}

/** An access mode in the footer, and why it can't be picked. */
export interface ModeChoice {
  mode: AccessMode;
  label: string;
  allowed: boolean;
  reason?: string;
}

/** An instance in the picker's rail. */
export interface PickerInstance {
  id: string;
  driver: ProviderDriver;
  device: string;
  label: string;
  initials: string;
  accent?: string;
  auth: ProviderAuth;
  available: boolean;
  why?: string;
  models: PickerModel[];
  modes: ModeChoice[];
}

/** A model of an instance, as a favourite. */
export interface ModelKey {
  instanceId: string;
  model: string;
}

/** What a room runs: an instance's model, its option values and an access mode. */
export interface ModelSelection extends ModelKey {
  options: { id: string; value: string }[];
  mode?: AccessMode;
}

/** A failover pool entry exposed in the composer picker. */
export interface PickerPool {
  id: string;
  label: string;
  driver: ProviderDriver;
  continuationFamily: string;
  device?: string | null;
  memberIds: string[];
  activeInstanceId?: string | null;
}

/** Server-synced owner preferences shared across Desktop and Mobile (`GET/PUT /api/providers/preferences`). */
export interface ProviderPreferences {
  favorites: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  defaultChat?: ModelSelection | null;
  defaultTasks?: ModelSelection | null;
}

/** `GET /api/rooms/{id}/picker`. */
export interface PickerPage {
  instances: PickerInstance[];
  pools?: PickerPool[];
  favorites: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  selection?: ModelSelection | null;
  /** The highest mode the owner allows here. */
  ceiling: AccessMode;
}

/** `PUT /api/rooms/{id}/picker`: each field given replaces the room's. */
export interface PickerChange {
  selection?: ModelSelection;
  /** At most 32. */
  favorites?: ModelKey[];
  modelOrder?: Record<string, string[]>;
  hiddenModels?: ModelKey[];
  startAfresh?: boolean;
}

/** How conversation continuation was handled during a pool failover or manual reset. */
export type ContinuationOutcome = "relinked" | "resumed_shared" | "started_afresh" | "exhausted" | "manual_reset" | (string & {});

export interface PoolMemberWrite {
  instanceId: string;
  device: string;
  order: number;
  groups?: string[];
  groupsOnly?: boolean;
  optIn?: boolean;
  enabled?: boolean;
}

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

export interface PoolsPage {
  pools: PoolView[];
  unreachable?: string[];
}

export interface FailoverHistoryQuery {
  pool?: string;
  instance?: string;
  device?: string;
  room?: number;
  limit?: number;
  before?: number;
}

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

export interface FailoverHistoryPage {
  events: FailoverEventView[];
  hasMore: boolean;
}
