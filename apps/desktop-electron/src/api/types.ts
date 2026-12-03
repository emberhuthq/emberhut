import type { ThemeChoice } from "@/design-system/theme/types.ts";

export interface HealthResponse {
  ok: boolean;
}

export interface ConnectProbeResponse {
  id: string;
  publicKey: string;
  via: string;
  local: string;
  host: string;
  signature: string;
}

export interface AuthDevice {
  id: number;
  name: string;
  model?: string | null;
  lastSeen?: string | null;
}

export interface AuthInfo {
  mode: string;
  bound: boolean;
  devices?: AuthDevice[];
}

export interface AuthStatus extends AuthInfo {
  signedIn: boolean;
  version?: string | null;
}

export interface PairRequest {
  code: string;
  name?: string;
  model?: string;
  install?: string;
}

export interface MachineIdentity {
  id: string;
  publicKey: string;
}

export interface AuthReply {
  ok: boolean;
  status: number;
  error?: string | null;
  access?: string | null;
  refresh?: string | null;
  device?: number | null;
  expires?: string | null;
  machine?: MachineIdentity | null;
}

export interface ChatFile {
  name: string;
  url: string;
  kind: "image" | "video" | "file";
  path?: string;
}

export interface ChatQuote {
  id: number;
  mine: boolean;
  at?: string | null;
  text: string;
  file?: ChatFile | null;
}

export interface MessageRef {
  kind: "task" | "pr" | "ticket" | "card" | "report" | "file" | "thread";
  label: string;
  title?: string;
  url?: string;
  task?: number;
  name?: string;
  room?: number;
}

export interface ChatMsg {
  id: number;
  mine: boolean;
  event?: boolean | null;
  text: string;
  time: string;
  at?: string | null;
  files?: ChatFile[] | null;
  reply?: ChatQuote | null;
  refs?: MessageRef[] | null;
}

export type LivePlanStatus = "pending" | "in_progress" | "done" | "skipped" | "failed" | (string & {});

export interface LivePlanItem {
  id: string;
  title: string;
  status: LivePlanStatus;
  activeLabel?: string | null;
}

export type LiveGroupKind = "read" | "search" | "edit" | "run" | "subagent" | "mcp" | "web" | "system" | "tool" | (string & {});

export interface LiveActivityGroup {
  id: string;
  kind: LiveGroupKind;
  summary: string;
  status: string;
  count: number;
  stepIds?: string[];
}

export type LiveSubagentStatus = "running" | "done" | "failed" | (string & {});

export interface LiveSubagent {
  id: string;
  conversationId?: string | null;
  role: string;
  model?: string | null;
  status: LiveSubagentStatus;
  currentStep?: string | null;
  toolCount?: number;
  recentSteps?: string[];
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface LiveStep {
  id: string;
  kind: string;
  label: string;
  status: string;
  detail?: {
    command?: string;
    exit?: number;
    files?: string[];
  } | null;
}

export interface Live {
  text: string;
  doing: string | null;
  steps?: LiveStep[];
  thinking?: string | null;
  thinkingHeading?: string | null;
  plan?: LivePlanItem[];
  groups?: LiveActivityGroup[];
  subagents?: LiveSubagent[];
  startedAt?: string | null;
  turn?: number | null;
}

export interface LiveSnapshot {
  seq: number;
  live: Live | null;
}

export interface LiveDelta {
  turn: number;
  seq: number;
  start?: boolean;
  text: string;
}

export interface LiveThink {
  turn: number;
  seq: number;
  start?: boolean;
  text: string;
  heading?: string | null;
}

export interface LiveStepEvent {
  turn: number;
  seq: number;
  doing?: string | null;
  steps?: LiveStep[];
  groups?: LiveActivityGroup[];
}

export interface LivePlanEvent {
  turn: number;
  seq: number;
  source?: string | null;
  items: LivePlanItem[];
}

export interface LiveSubagentEvent {
  turn: number;
  seq: number;
  subagents: LiveSubagent[];
}

export interface LiveMessageEvent {
  turn?: number | null;
  message: ChatMsg;
}

export type TurnEndReason = "replied" | "no_reply" | "stopped" | "failed" | "idle" | (string & {});

export interface LiveTurnEnd {
  turn: number;
  seq: number;
  reason: TurnEndReason;
  messageId?: number | null;
}

export type RoomStreamEvent =
  | { kind: "snapshot"; payload: LiveSnapshot }
  | { kind: "delta"; payload: LiveDelta }
  | { kind: "think"; payload: LiveThink }
  | { kind: "step"; payload: LiveStepEvent }
  | { kind: "plan"; payload: LivePlanEvent }
  | { kind: "subagent"; payload: LiveSubagentEvent }
  | { kind: "chat_message"; payload: LiveMessageEvent }
  | { kind: "turn_end"; payload: LiveTurnEnd };

export interface ApprovalsEvent {
  id: number;
  status?: string;
}

export interface RoomRow {
  id: number;
  name: string;
  project?: number | null;
  goal?: number | null;
  unread: number;
  needs: number;
  ask?: string | null;
  askId?: number | null;
  busy: boolean;
  doing?: string | null;
  last?: string | null;
  lastAt?: string | null;
  lastMine?: boolean | null;
  active: boolean;
  status?: string | null;
  parent?: number | null;
  task?: number | null;
}

export interface EmberName {
  name: string;
  custom: boolean;
  at: string | null;
}

export interface EmberhutState {
  on: boolean;
  busy: boolean;
  live?: Live | null;
  unread: boolean;
  pending: number;
  chat: ChatMsg[];
  earlier: boolean;
  room: number;
  rooms?: RoomRow[] | null;
  theme?: ThemeChoice | null;
  emberName?: EmberName | null;
  needs?: { total: number; urgent?: number } | null;
  auth?: AuthInfo | null;
}

export interface TalkRequest {
  text: string;
  files: ChatFile[];
  room: number;
  replyTo?: number;
}

export interface TalkResult {
  ok: boolean;
  started: boolean;
  id?: number;
}
