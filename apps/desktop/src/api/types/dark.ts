export interface DarkConfigView {
  preferLocal: boolean;
  allowCloudFallback: boolean;
  localTemperature: number;
  localTopK: number;
  localRepeatPenalty: number;
  localMaxTokens: number;
}

export interface DarkConfigUpdateRequest {
  preferLocal?: boolean;
  allowCloudFallback?: boolean;
  localTemperature?: number;
  localTopK?: number;
  localRepeatPenalty?: number;
  localMaxTokens?: number;
}

export interface DarkIsolationGuaranteesView {
  isolatedFileName: string;
  excludedFromBackups: boolean;
  zeroAssistantTools: boolean;
  zeroTurnHooks: boolean;
  storeInitialized: boolean;
}

export interface DarkRoutingStatusView {
  cloudLabel: string;
  localLabel: string | null;
  localConfigured: boolean;
  busy: boolean;
}

export interface DarkTelemetryView {
  localReplies: number;
  cloudFallbacks: number;
  clears: number;
  configUpdates: number;
}

export interface DarkPolicyRevisionView {
  revisionId: string;
  preferLocal: boolean;
  allowCloudFallback: boolean;
  localTemperature: number;
  localTopK: number;
  localRepeatPenalty: number;
  localMaxTokens: number;
  updatedAt: number;
}

export interface DarkRevisionsResponse {
  revisions: DarkPolicyRevisionView[];
}

export interface DarkSummaryResponse {
  pluginId: string;
  config: DarkConfigView;
  isolation: DarkIsolationGuaranteesView;
  routing: DarkRoutingStatusView;
  telemetry: DarkTelemetryView;
  revisionsCount: number;
}
