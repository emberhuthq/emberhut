/** TypeScript client DTOs matching `/api/plugins/focus/*` OpenAPI schemas (`ADR 0042` Phase 1). */

export type FocusFrameStatus = "active" | "suspended" | "completed" | "archived";
export type FocusStepStatus = "todo" | "doing" | "done" | "blocked" | "skipped";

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
  updatedAt: number;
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
