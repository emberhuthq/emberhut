export type JisrStorageMode = "in_memory" | "file";

export interface JisrConfigView {
  enabled: boolean;
  backgroundPolling: boolean;
  injectTurnContext: boolean;
  pollIntervalSecs: number;
  idlePollIntervalSecs: number;
  maxContextTokens: number;
  sqlitePath?: string | null;
}

export interface JisrConfigUpdateRequest {
  enabled?: boolean;
  backgroundPolling?: boolean;
  injectTurnContext?: boolean;
  pollIntervalSecs?: number;
  idlePollIntervalSecs?: number;
  maxContextTokens?: number;
  sqlitePath?: string;
}

export interface JisrStatusResponse {
  pluginId: string;
  inboundOnly: boolean;
  availableConnectors: string[];
  storageMode: JisrStorageMode;
  pollerActive: boolean;
  config: JisrConfigView;
  connectors: {
    configuredCount: number;
    enabledCount: number;
    healthyCount: number;
    warnCount: number;
    downCount: number;
  };
  telemetry: {
    eventsIngested: number;
    eventsDeduped: number;
    syncRuns: number;
    syncFailures: number;
    webhooksReceived: number;
    webhooksRejected: number;
    webhooksIgnored: number;
  };
  storedEventsCount: number;
}
