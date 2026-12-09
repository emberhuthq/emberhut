/** TypeScript client DTOs matching `/api/plugins/memory/*` OpenAPI schemas (`ADR 0042` Phase 2b). */

export interface MemoryConfigView {
  turnContextEnabled: boolean;
  afterTurnLearningEnabled: boolean;
  signalObservationEnabled: boolean;
  autoMatchFacts: boolean;
  autoMatchEpisodes: boolean;
  contextTokenBudget: number;
}

export interface MemoryConfigUpdateRequest {
  turnContextEnabled?: boolean;
  afterTurnLearningEnabled?: boolean;
  signalObservationEnabled?: boolean;
  autoMatchFacts?: boolean;
  autoMatchEpisodes?: boolean;
  contextTokenBudget?: number;
}

export interface MemoryFactsStatsView {
  total: number;
  confirmed: number;
  pending: number;
  pinned: number;
  hidden: number;
  sensitive: number;
  tombstones: number;
}

export interface MemoryLearningStatsView {
  lessons: number;
  activeTrials: number;
  recentCorrections: number;
  untriagedCandidates: number;
}

export interface MemoryRecallStatsView {
  indexedDocs: number;
  embeddedDocs: number;
  hasEmbedder: boolean;
  embedModel?: string | null;
}

export interface MemoryProfilePreviewView {
  day: string;
  estimatedTokens: number;
  eligibleFacts: number;
  markdown: string;
}

export interface MemoryCueView {
  cueId: string;
  title: string;
  content: string;
  factId?: string | null;
  roomId?: number | null;
  priority: number;
  includeInContext: boolean;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryCueActionRequest {
  action: "upsert" | "delete" | (string & {});
  cueId?: string;
  title?: string;
  content?: string;
  factId?: string;
  roomId?: number;
  priority?: number;
  includeInContext?: boolean;
}

export interface MemoryObservationView {
  observationId: string;
  kind: string;
  roomId?: number | null;
  taskId?: number | null;
  summary: string;
  createdAt: number;
}

export interface MemoryObservationsResponse {
  observations: MemoryObservationView[];
}

export interface MemorySummaryResponse {
  pluginId: string;
  config: MemoryConfigView;
  facts: MemoryFactsStatsView;
  learning: MemoryLearningStatsView;
  recall: MemoryRecallStatsView;
  profile: MemoryProfilePreviewView;
  cuesCount: number;
  observationsCount: number;
  contextFramesServed: number;
  turnsObserved: number;
  taskEventsObserved: number;
  signalEventsObserved: number;
  searchesObserved: number;
  episodesPushed: number;
  activeCues: MemoryCueView[];
  recentObservations: MemoryObservationView[];
}

export interface MemoryProfileResponse {
  day: string;
  estimatedTokens: number;
  eligibleFacts: number;
  profileMarkdown: string;
  projectSlice: string;
  promptSection: string;
  snapshotId?: string | null;
}

export interface MemoryRecallSearchRequest {
  query: string;
  limit?: number;
  source?: string;
  since?: string;
  until?: string;
  withoutNotes?: boolean;
  roomId?: number;
}

export interface MemoryRecallHitView {
  id: number;
  source: string;
  reference: string;
  title: string;
  text: string;
  place: string;
  trust: string;
  at?: string | null;
}

export interface MemoryRecallSearchResponse {
  query: string;
  meaning: boolean;
  indexed: number;
  embedded: number;
  latencyMs: number;
  hits: MemoryRecallHitView[];
}
