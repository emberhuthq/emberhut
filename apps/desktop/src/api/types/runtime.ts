import type { Instant } from "./common.ts";

export interface EmberName {
  name: string;
  custom: boolean;
  at: Instant | null;
}

export interface EmberNameReply extends EmberName {
  ok?: boolean;
  error?: string;
}

export type ModelProvider = "claude" | "gemini" | (string & {});

export interface ModelChoice {
  provider: ModelProvider;
  model: string;
  account?: string | null;
}

export interface ModelOption {
  provider: ModelProvider;
  model: string;
  label: string;
  accounts: string[];
  available: boolean;
  why?: string | null;
}

export interface RoomModel {
  room: number;
  name: string;
  own?: ModelChoice | null;
  current: ModelChoice;
  label: string;
}

export interface EmberModel {
  default: ModelChoice;
  label: string;
  options: ModelOption[];
  rooms: RoomModel[];
}

export interface EmberModelChange {
  room?: number;
  choice: ModelChoice | null;
}

export interface ModelBadge {
  provider: ModelProvider;
  model: string;
  label: string;
  own: boolean;
  available: boolean;
}

export interface TasksModel {
  default?: ModelChoice | null;
  label: string;
  options: ModelOption[];
}

export interface TasksModelChange {
  choice: ModelChoice | null;
}

export interface PinnedTarget {
  machine: string;
  cwd: string;
  worktree?: boolean;
}

export type RoomTarget = "auto" | PinnedTarget;

export interface TargetBadge {
  label: string;
  machine?: string | null;
  folder?: string | null;
  online: boolean;
  own: boolean;
  waiting?: boolean;
}

export interface TargetHut {
  machine: string;
  label: string;
  online: boolean;
  acp?: boolean;
}

/** Engines a device can be set up with: `acp` shows as Gemini, `claude` as Claude. */
export type SetupEngine = "acp" | "claude";

export interface UnavailableModel {
  model: string;
  why: string;
  missingEngine?: SetupEngine;
  /** Device id for setup calls. */
  machine?: string;
  deviceLabel?: string;
  canAutoSetup?: boolean;
  /** Another online device that already runs this model. */
  fallbackMachine?: string;
  fallbackLabel?: string;
}

export type EngineSetupState = "running" | "ready" | "sign_in" | "failed";
export type EngineSetupStepState = "todo" | "doing" | "done" | "failed" | "skipped";

export interface EngineSetupStep {
  id: string;
  title: string;
  state: EngineSetupStepState;
  detail?: string | null;
}

/** `POST /api/runners/{machine}/setup-engine` and its poll route. */
export interface EngineSetupJob {
  jobId: string;
  machine: string;
  deviceLabel: string;
  engine: SetupEngine;
  state: EngineSetupState;
  steps: EngineSetupStep[];
  signInUrl?: string | null;
  message?: string | null;
  startedAt: string;
  finishedAt?: string | null;
}

export interface RoomTargetPage {
  room: number;
  target: RoomTarget;
  current: TargetBadge;
  pinnable: boolean;
  why?: string | null;
  huts: TargetHut[];
  unavailable?: UnavailableModel[];
}

export interface RoomTargetChange {
  target?: RoomTarget | null;
  serverOnce?: boolean;
}

export type AccountMode = "auto" | "pinned" | "providerManaged" | (string & {});
export type ProviderStatus = "connected" | "limited" | "expired" | "unconfigured" | (string & {});

export interface ProviderAccountInfo {
  kind: string;
  label: string;
  plan?: string | null;
  authMode?: string | null;
  status: ProviderStatus;
  note?: string | null;
  supportsUsage: boolean;
}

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

export interface RoomAccountChange {
  account: string | null;
}

export interface Account {
  id?: string | null;
  email?: string | null;
  plan?: string | null;
  loggedIn?: boolean | null;
  used5h?: number | null;
  resets5h?: Instant | null;
  used7d?: number | null;
  resets7d?: Instant | null;
  limitedUntil?: Instant | null;
  at?: Instant | null;
}

export interface ClaudeAccount {
  id: string;
  name: string;
  email?: string | null;
  loggedIn?: boolean | null;
  used5h?: number | null;
  used7d?: number | null;
  resets5h?: Instant | null;
  resets7d?: Instant | null;
  limitedUntil?: Instant | null;
  checked?: Instant | null;
  machine?: string | null;
  place?: string | null;
  scope?: string | null;
  enabled?: boolean | null;
}

export interface AssistantAccount {
  on?: string | null;
  pin?: string | null;
  mode?: string | null;
  pinOut?: boolean | null;
}

export interface UsageRow {
  id: string;
  name: string;
  scope?: string | null;
  loggedIn?: boolean | null;
  used5h?: number | null;
  resets5h?: Instant | null;
  used7d?: number | null;
  resets7d?: Instant | null;
  limitedUntil?: Instant | null;
  checked?: Instant | null;
  places?: string[] | null;
  best?: boolean | null;
}

export interface AccountUseResult extends AssistantAccount {
  ok: boolean;
  usage?: UsageRow[];
  error?: string;
}

/** `DELETE /api/accounts/{id}`: where it went, the devices that couldn't be reached, and the accounts now. */
export interface RemoveAccountResult {
  ok: boolean;
  id: string;
  removedFrom: string[];
  offlineMachines: string[];
  accounts: ClaudeAccount[];
  usage: UsageRow[];
  assistantAccount: AssistantAccount;
}

export type ProviderKind =
  "claude" | "anthropic" | "deepseek" | "openrouter" | "ollama" | "anthropic-compatible" | "openai" | "openai-compatible" | (string & {});

export type ClaudeCliState = "not_installed" | "installed_not_logged_in" | "ready" | "error";

export interface ClaudeCliStatus {
  state: ClaudeCliState;
  binaryPath?: string;
  version?: string;
  loggedIn: boolean;
  authMethod?: string;
  subscription?: string;
  email?: string;
  orgName?: string;
  configDir?: string;
  detail?: string;
}

export interface ClaudeStatusQuery {
  binaryPath?: string;
  configDir?: string;
}

export interface ProviderRequest {
  provider: ProviderKind;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  fastModel?: string;
  binaryPath?: string;
  configDir?: string;
}

export interface AgentProvider {
  provider?: ProviderKind;
  keySet: boolean;
  keyHint?: string;
  baseUrl?: string;
  model?: string;
  fastModel?: string;
  binaryPath?: string;
  configDir?: string;
  checkedAt?: Instant;
  usable: boolean;
  inUse: boolean;
}

export interface ProviderModel {
  id: string;
  name?: string;
}

export interface ProviderTest {
  checked: boolean;
  models: ProviderModel[];
  claude?: ClaudeCliStatus;
}
