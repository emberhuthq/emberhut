export type PerceiveBackendKind = "disabled" | "local_llama_cpp" | "hosted_http";

export interface PerceiveConfigView {
  backend: PerceiveBackendKind;
  injectTurnContext: boolean;
  observeTurns: boolean;
  modelId: string;
  modelVersion: string;
  quantization?: string | null;
  localEndpointUrl?: string | null;
  hostedEndpointUrl?: string | null;
  apiKeyEnv?: string | null;
  modelPath?: string | null;
  expectedSha256?: string | null;
  manifestPath?: string | null;
  calibrationPath?: string | null;
  inferenceTimeoutMs: number;
  maxContextTokens: number;
}

export interface PerceiveConfigUpdateRequest {
  backend?: PerceiveBackendKind;
  injectTurnContext?: boolean;
  observeTurns?: boolean;
  modelId?: string;
  modelVersion?: string;
  quantization?: string;
  localEndpointUrl?: string;
  hostedEndpointUrl?: string;
  apiKeyEnv?: string;
  modelPath?: string;
  expectedSha256?: string;
  manifestPath?: string;
  calibrationPath?: string;
  inferenceTimeoutMs?: number;
  maxContextTokens?: number;
}

export interface PerceiveSummaryResponse {
  pluginId: string;
  config: PerceiveConfigView;
  backend: {
    kind: PerceiveBackendKind;
    label: string;
    configured: boolean;
    reachable: boolean;
    detail: string;
  };
  calibration: {
    loaded: boolean;
    source: string;
    calibrationPath?: string | null;
    tauLow: number;
    tauHigh: number;
    plattSlope: number;
    plattIntercept: number;
    minMutationMargin: number;
    confidenceFeature: string;
    onlineUpdates: number;
  };
  artifact: {
    weightsBundled: boolean;
    recommendedModelId: string;
    recommendedModelVersion: string;
    recommendedQuantizations: string[];
    modelPath?: string | null;
    expectedSha256?: string | null;
    actualSha256?: string | null;
    sizeBytes?: number | null;
    verified: boolean;
    manifestLoaded: boolean;
    error?: string | null;
  };
  telemetry: {
    totalDecisions: number;
    acceptedLocal: number;
    escalated: number;
    abstained: number;
    mutatedClaims: number;
    quarantinedClaims: number;
    saturationWarnings: number;
    backendFailures: number;
    feedbackUpdates: number;
  };
  storedDecisionsCount: number;
}
