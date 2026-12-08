/** TypeScript client DTOs matching `/api/plugins/focus/*` OpenAPI schemas (`ADR 0042` Phase 1). */

export type FocusFrameStatus = "active" | "suspended" | "completed" | "archived";
export type FocusStepStatus = "todo" | "doing" | "done" | "blocked" | "skipped";

/** How Focus reads owner turns: Ember Lite, Perceive's local lift, the owner's own model endpoint
 * (`llm_structured` is the older name for it), or neither (Focus then changes only by hand and from task plans). */
export type FocusExtractionMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "llm_structured" | "manual_and_tasks_only";

/** The reading modes an owner can pick. */
export type FocusReadingMode = "auto_lite" | "perceive_local" | "custom_endpoint" | "manual_and_tasks_only";

export interface FocusExtractionStatusView {
  /** What is in effect now. */
  mode: FocusExtractionMode;
  /** What the owner picked (absent on older servers). */
  configuredMode?: FocusReadingMode;
  label: string;
  /** Plain reason when the picked mode is not the one in effect. */
  hint?: string | null;
  perceiveReady: boolean;
  structuredConfigured: boolean;
  abstainedTurns: number;
  lastAbstainReason?: string | null;
}

export type FocusFrameOrigin = "task" | "semantic" | "manual" | "legacy";

export interface FocusStackEntryView {
  frameId: string;
  title: string;
  status: FocusFrameStatus;
  progress: number;
  readyStepCount: number;
  blockedStepCount: number;
}

export interface FocusFrameView {
  id: string;
  title: string;
  summary: string;
  status: FocusFrameStatus;
  priority: number;
  pinned: boolean;
  keywords: string[];
  constraints: string[];
  progress: number;
  completedWeight: number;
  totalWeight: number;
  readyStepCount: number;
  blockedStepCount: number;
  descendantCount: number;
  activation: number;
  recentTurnCount: number;
  updatedAt: number;
  /** Linked task number when the frame mirrors a task's plan. */
  taskId?: number | null;
  origin?: FocusFrameOrigin;
}

export interface FocusStepView {
  id: string;
  frameId: string;
  title: string;
  status: FocusStepStatus;
  weight: number;
  notes?: string | null;
  ready: boolean;
  blockedBy: string[];
  updatedAt: number;
}

export interface FocusEdgeView {
  kind: "precedence" | "dominance";
  fromKind: "frame" | "step";
  fromId: string;
  toKind: "frame" | "step";
  toId: string;
  weight: number;
}

export interface FocusCandidateView {
  id: string;
  provisionalTitle: string;
  keywords: string[];
  reinforcements: number;
  createdAt: number;
  lastSeenAt: number;
  /** Semantic extractor confidence in [0, 1]. */
  confidence?: number | null;
  goalSummary?: string | null;
  steps?: string[];
}

export interface FocusSignalView {
  signalId: string;
  source: string;
  kind: string;
  urgency: string;
  topFrameId?: string | null;
  topAffinity: number;
  summary: string;
  scoredAt: number;
}

export interface FocusRoomStateResponse {
  roomId: number;
  scopeId: string;
  activeFrameId?: string | null;
  stack: string[];
  returnStack: FocusStackEntryView[];
  frames: FocusFrameView[];
  steps: FocusStepView[];
  edges: FocusEdgeView[];
  candidates: FocusCandidateView[];
  recentSignals: FocusSignalView[];
  extraction?: FocusExtractionStatusView;
  updatedAt: number;
}

export interface FocusSweepReport {
  legacyCandidates: number;
  expiredCandidates: number;
  cappedCandidates: number;
  legacyFrames: number;
  placeholderTaskFrames: number;
  legacyTaskSteps: number;
}

export interface FocusSweepResponse {
  report: FocusSweepReport;
  state: FocusRoomStateResponse;
}

export interface FocusScopeSummary {
  scopeId: string;
  roomId?: number | null;
  activeFrameId?: string | null;
  activeFrameTitle?: string | null;
  frameCount: number;
  candidateCount: number;
  updatedAt: number;
}

export interface FocusTaskFrontier {
  taskId: number;
  roomId: number;
  frameId: string;
  title: string;
  status: string;
  isActiveOnStack: boolean;
  progress: number;
  readyStepCount: number;
  blockedStepCount: number;
}

export interface FocusSummaryResponse {
  initialized: boolean;
  scopes: FocusScopeSummary[];
  taskFrontiers: FocusTaskFrontier[];
  totalFrames: number;
  activeFrames: number;
  totalCandidates: number;
  routedTurns: number;
  signalsScored: number;
  taskSyncs: number;
  lastRouteDecision?: string | null;
  extraction?: FocusExtractionStatusView;
}

export interface FocusFrameActionRequest {
  roomId?: number;
  action: "create" | "activate" | "suspend" | "complete" | "archive" | "pop" | "promote_candidate" | "dismiss_candidate";
  frameId?: string;
  candidateId?: string;
  title?: string;
  summary?: string;
  pinned?: boolean;
  push?: boolean;
  targetStatus?: "completed" | "suspended" | "archived";
  keywords?: string[];
  constraints?: string[];
}

export interface FocusStepMutationRequest {
  roomId?: number;
  action: "add" | "update";
  frameId?: string;
  stepId?: string;
  title?: string;
  status?: FocusStepStatus;
  notes?: string;
  weight?: number;
}

export interface FocusEdgeCreateRequest {
  roomId?: number;
  kind: "precedence" | "dominance";
  fromKind?: "frame" | "step";
  fromId: string;
  toKind?: "frame" | "step";
  toId: string;
  weight?: number;
}

/** `GET/PUT /api/plugins/focus/config`. */
export interface FocusConfigView {
  mode: FocusReadingMode;
  liteUrl: string;
  signedIn: boolean;
  customUrl?: string | null;
  customModel?: string | null;
  customKeySaved: boolean;
  setByServer: boolean;
  perceiveReady: boolean;
  status: FocusExtractionStatusView;
}

export interface FocusConfigUpdate {
  mode: FocusReadingMode;
  customUrl?: string | null;
  customModel?: string | null;
  /** Write-only; never returned. */
  customKey?: string | null;
  clearCustomKey?: boolean;
}

/** `POST /api/plugins/focus/test`. */
export interface FocusTestResult {
  ok: boolean;
  mode: FocusReadingMode;
  message: string;
  latencyMs?: number | null;
}
