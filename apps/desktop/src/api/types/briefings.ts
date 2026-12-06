/** TypeScript client DTOs matching `/api/plugins/briefings/*` OpenAPI schemas (`ADR 0042` Phase 2a). */

export type BriefingsPrepStatus = "active" | "done" | "dismissed";

export type BriefingsDigestKind =
  "morning_brief" | "evening_wrap" | "nightly_preview" | "meeting_prep_preview" | "weekly_digest" | "report_digest";

export interface BriefingsConfigView {
  meetingPrepEnabled: boolean;
  nightlyReviewEnabled: boolean;
  reportDigestEnabled: boolean;
  contextTokenBudget: number;
  lastNightlyRunDay?: string | null;
}

export interface BriefingsConfigUpdateRequest {
  meetingPrepEnabled?: boolean;
  nightlyReviewEnabled?: boolean;
  reportDigestEnabled?: boolean;
  contextTokenBudget?: number;
}

export interface BriefingsPrepView {
  dedupKey: string;
  meetingTitle: string;
  meetingStart: string;
  localTime: string;
  location?: string | null;
  peopleCount?: number | null;
  taskId?: number | null;
  status: BriefingsPrepStatus;
  briefText: string;
  createdAt: number;
  updatedAt: number;
}

export interface BriefingsRunView {
  runId: string;
  kind: string;
  status: string;
  title: string;
  summary: string;
  roomId?: number | null;
  taskId?: number | null;
  includeInContext: boolean;
  createdAt: number;
}

export interface BriefingsSignalView {
  signalId: string;
  source: string;
  kind: string;
  roomId?: number | null;
  urgency: string;
  summary: string;
  classifiedAs: string;
  receivedAt: number;
}

export interface BriefingsReportHitView {
  address: string;
  path: string;
  notedAt: number;
}

export interface BriefingsReportDigestView {
  totalNoted: number;
  totalSuppressed: number;
  uniquePeers: number;
  recent: BriefingsReportHitView[];
}

export interface BriefingsSummaryResponse {
  initialized: boolean;
  config: BriefingsConfigView;
  activePrepsCount: number;
  totalPrepsCount: number;
  upcomingMeetingsCount: number;
  pendingTrialsCount: number;
  untriagedCandidatesCount: number;
  pendingFactsCount: number;
  recentRunsCount: number;
  signalsCount: number;
  contextFramesServed: number;
  taskEventsObserved: number;
  signalEventsObserved: number;
  reportDigest: BriefingsReportDigestView;
  activePreps: BriefingsPrepView[];
  recentRuns: BriefingsRunView[];
  recentSignals: BriefingsSignalView[];
}

export interface BriefingsRunsResponse {
  runs: BriefingsRunView[];
}

export interface BriefingsDigestGenerateRequest {
  kind: BriefingsDigestKind;
  roomId?: number;
  persist?: boolean;
  includeInContext?: boolean;
}

export interface BriefingsDigestResponse {
  runId?: string | null;
  kind: string;
  title: string;
  markdown: string;
  persisted: boolean;
  includeInContext: boolean;
  generatedAt: number;
}

export interface BriefingsPrepActionRequest {
  action: "create" | "complete" | "dismiss";
  dedupKey?: string;
  meetingTitle?: string;
  meetingStart?: string;
  localTime?: string;
  location?: string;
  peopleCount?: number;
  notes?: string;
  taskId?: number;
}
