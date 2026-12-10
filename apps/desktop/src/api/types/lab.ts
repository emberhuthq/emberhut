/**
 * Developer mode's Lab (`/api/lab/*`): the gates' receipts with the numbers behind each, the
 * owner's labels, the scoreboard against an equal-budget random baseline, and an offline replay.
 */

export type LabStage = "perceive" | "ground" | "revision" | "focus" | "wake" | "compact";

export type LabVerdict = "right" | "wrong_should_wake" | "wrong_stay_quiet" | "wrong_cluster" | "wrong_revision";

export interface LabNumber {
  key: string;
  value: number;
  /** The cutoff it was compared to, if any. */
  threshold?: number | null;
}

export interface LabFact {
  key: string;
  value: string;
}

export interface LabLabel {
  receiptId: string;
  verdict: LabVerdict;
  note?: string | null;
  /** Epoch seconds. */
  at: number;
}

export interface LabLabelRequest {
  receiptId: string;
  verdict: LabVerdict;
  note?: string;
}

export interface LabLabels {
  labels: LabLabel[];
}

export interface LabReceipt {
  /** `perceive:<id>`, `focus:<id>`, `beliefs:<id>`. */
  id: string;
  stage: LabStage;
  /** Epoch seconds. */
  at: number;
  roomId?: number | null;
  messageId?: number | null;
  decision: string;
  acted: boolean;
  /** A gate decision (labels judge it); task syncs and sweeps are context only. */
  gateDecision: boolean;
  summary: string;
  anomaly: boolean;
  numbers: LabNumber[];
  facts: LabFact[];
  label?: LabLabel | null;
}

export interface LabSource {
  stage: LabStage;
  receipts: number;
  live: boolean;
}

export interface LabThresholds {
  tauLow: number;
  tauHigh: number;
  minMutationMargin: number;
  stickinessKappa: number;
  attachThreshold: number;
  minMargin: number;
  newTopicThreshold: number;
  calibrationN: number;
}

export interface LabTraceQuery {
  stage?: LabStage;
  q?: string;
  anomalies?: boolean;
  unlabeled?: boolean;
  /** Only gate decisions. */
  decisions?: boolean;
  message?: number;
  days?: number;
  limit?: number;
}

export interface LabTrace {
  days: number;
  since: number;
  total: number;
  receipts: LabReceipt[];
  sources: LabSource[];
  thresholds: LabThresholds;
}

export interface LabScoreboard {
  days: number;
  since: number;
  receipts: number;
  perceive: {
    decisions: number;
    accept: number;
    escalate: number;
    abstain: number;
    saturated: number;
    meanConfidence?: number | null;
    meanLatencyMs?: number | null;
  };
  focus: {
    events: number;
    routed: number;
    attach: number;
    switches: number;
    candidates: number;
    abstain: number;
    meanPosterior?: number | null;
  };
  beliefs: {
    receipts: number;
    withdrawn: number;
    alreadyClosed: number;
    mayBeStale: number;
    linkedEntities: number;
    openAsks: number;
    activeClaims: number;
    heldClaims: number;
    revisions: number;
    invalidations: number;
    contested: number;
  };
  wake: {
    eventTurns: number;
    quietTurns: number;
    noReplyRate?: number | null;
    /** Batches the wake gate judged; of those, the ones it would let wait, and how they ended. */
    gated?: number;
    wouldSkip?: number;
    saved?: number;
    missed?: number;
    held?: number;
  };
  compact?: {
    turns: number;
    scored: number;
    fired: number;
    acted: number;
    predictedSavingUsd: number;
    shadowTokensPerTurn?: number | null;
    shadowCacheHitRate?: number | null;
    activeTokensPerTurn?: number | null;
    activeCacheHitRate?: number | null;
  };
  labels: {
    labeled: number;
    right: number;
    wrong: number;
    agreement?: number | null;
    precision?: number | null;
    recall?: number | null;
  };
  baseline: {
    candidates: number;
    budget: number;
    seed: number;
    gatePrecision?: number | null;
    randomPrecision?: number | null;
    baseRate?: number | null;
    gateLabeled: number;
    randomLabeled: number;
  };
  thresholds: LabThresholds;
}

export interface LabReplayRequest {
  tauLow?: number;
  tauHigh?: number;
  minMutationMargin?: number;
  stickinessKappa?: number;
  attachThreshold?: number;
  minMargin?: number;
  newTopicThreshold?: number;
  days?: number;
}

export interface LabDecisionCounts {
  accept: number;
  escalate: number;
  abstain: number;
  attach: number;
  switches: number;
  candidates: number;
  focusAbstain: number;
}

export interface LabFlip {
  receiptId: string;
  stage: LabStage;
  before: string;
  after: string;
  value?: number | null;
  verdict?: LabVerdict | null;
}

export interface LabReplay {
  days: number;
  since: number;
  elapsedMicros: number;
  current: LabThresholds;
  candidate: LabThresholds;
  replayed: number;
  exact: number;
  before: LabDecisionCounts;
  after: LabDecisionCounts;
  changed: number;
  flips: LabFlip[];
  precisionBefore?: number | null;
  precisionAfter?: number | null;
  labeled: number;
}
