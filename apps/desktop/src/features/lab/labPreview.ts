/**
 * Preview Mode's Lab (no server): a small, fixed sample of receipts so the Lab can be seen and
 * tried. Labeled "Preview data" on the page; the real Lab reads `/api/lab/*`.
 */
import type {
  LabDecisionCounts,
  LabFlip,
  LabReceipt,
  LabReplay,
  LabReplayRequest,
  LabScoreboard,
  LabThresholds,
  LabTrace,
  LabTraceQuery,
} from "@/api/types.ts";

const THRESHOLDS: LabThresholds = {
  tauLow: 0.375,
  tauHigh: 0.85,
  minMutationMargin: 0.75,
  stickinessKappa: 2.5,
  attachThreshold: 0.58,
  minMargin: 0.15,
  newTopicThreshold: 0.52,
  calibrationN: 0,
};

const NOW = Math.floor(Date.UTC(2026, 11, 10, 9, 30) / 1000);

interface Sample {
  stage: "perceive" | "focus";
  value: number;
  decision: string;
  summary: string;
  switched?: boolean;
}

const SAMPLES: Sample[] = [
  { stage: "perceive", value: 0.93, decision: "accept_local", summary: "Read as commit (fact), tone neutral" },
  { stage: "focus", value: 0.71, decision: "attach", summary: "Routed turn msg-412 -> attach", switched: true },
  { stage: "perceive", value: 0.62, decision: "escalate", summary: "Read as inform (fact), tone tense" },
  { stage: "perceive", value: 0.31, decision: "abstain", summary: "Read as joke (non_literal), tone playful" },
  { stage: "focus", value: 0.49, decision: "abstain", summary: "Routed turn msg-415 -> abstain" },
  { stage: "perceive", value: 0.88, decision: "accept_local", summary: "Read as confirm (fact), tone warm" },
  { stage: "focus", value: 0.64, decision: "attach", summary: "Routed turn msg-419 -> attach" },
  { stage: "perceive", value: 0.79, decision: "escalate", summary: "Read as inform (plan), tone neutral" },
];

function receiptOf(sample: Sample, i: number): LabReceipt {
  const at = NOW - (i + 1) * 1_380;
  if (sample.stage === "perceive") {
    return {
      id: `perceive:preview-${i}`,
      stage: "perceive",
      at,
      roomId: 1,
      decision: sample.decision,
      acted: sample.decision === "accept_local",
      gateDecision: true,
      summary: sample.summary,
      anomaly: sample.decision !== "accept_local",
      numbers: [
        { key: "calibrated_confidence", value: sample.value, threshold: THRESHOLDS.tauHigh },
        { key: "tau_low", value: THRESHOLDS.tauLow },
        { key: "tau_high", value: THRESHOLDS.tauHigh },
        { key: "raw_confidence", value: Math.min(0.99, sample.value + 0.04) },
        { key: "mutation_gate_margin", value: 1.1 + sample.value, threshold: THRESHOLDS.minMutationMargin },
        { key: "key_field_min_prob", value: Math.max(0.05, sample.value - 0.07) },
        { key: "latency_ms", value: 180 + i * 37 },
      ],
      facts: [
        { key: "dialogue_act", value: sample.summary.split(" ")[2] ?? "inform" },
        ...(sample.decision === "accept_local"
          ? []
          : [
              {
                key: "reason",
                value: `calibrated confidence ${sample.value.toFixed(3)} ${sample.decision === "abstain" ? "below tau_low" : "in escalation band"}`,
              },
            ]),
      ],
    };
  }
  const second = Math.max(0.02, 1 - sample.value - 0.12);
  return {
    id: `focus:preview-${i}`,
    stage: "focus",
    at,
    roomId: 1,
    messageId: Number(/msg-(\d+)/.exec(sample.summary)?.[1]),
    decision: sample.decision,
    acted: sample.decision !== "abstain",
    gateDecision: true,
    summary: sample.summary,
    anomaly: sample.decision === "abstain",
    numbers: [
      ...(sample.decision === "attach" ? [{ key: "posterior", value: sample.value, threshold: THRESHOLDS.attachThreshold }] : []),
      { key: "posterior_new", value: 0.12, threshold: THRESHOLDS.newTopicThreshold },
      { key: "margin", value: sample.value - second, threshold: THRESHOLDS.minMargin },
      { key: "stickiness_kappa", value: THRESHOLDS.stickinessKappa },
      { key: "posterior:task-12", value: sample.value },
      { key: "posterior:task-31", value: second },
    ],
    facts: [
      ...(sample.decision === "attach" ? [{ key: "frame", value: "task-12" }] : []),
      ...(sample.switched ? [{ key: "switched", value: "focus moved to another frame" }] : []),
      ...(sample.decision === "abstain" ? [{ key: "reason", value: "competing frame posteriors within ambiguity margin" }] : []),
    ],
  };
}

const RECEIPTS: LabReceipt[] = [
  ...SAMPLES.map(receiptOf),
  {
    id: "beliefs:preview-b1",
    stage: "revision" as const,
    at: NOW - 600,
    decision: "withdrawn",
    acted: true,
    gateDecision: true,
    summary: "Merge the release notes PR?",
    anomaly: false,
    numbers: [],
    facts: [
      { key: "task", value: "T-12" },
      { key: "settled_by", value: "pull request merged" },
    ],
  },
  {
    id: "beliefs:preview-b2",
    stage: "revision" as const,
    at: NOW - 9_000,
    decision: "may_be_stale",
    acted: false,
    gateDecision: true,
    summary: "Upload the Android build?",
    anomaly: true,
    numbers: [],
    facts: [{ key: "task", value: "T-31" }],
  },
  {
    id: "compact:preview-c1",
    stage: "compact" as const,
    at: NOW - 1_500,
    roomId: 1,
    messageId: 420,
    decision: "fire",
    acted: false,
    gateDecision: true,
    summary: "Would start fresh from a checkpoint: 142k -> 28k tokens, saving $0.480 over 8 turns",
    anomaly: true,
    numbers: [
      { key: "tokens_before", value: 142_000 },
      { key: "tokens_after", value: 28_000 },
      { key: "tokens_saved_by_masking", value: 18_400 },
      { key: "masked_count", value: 6 },
      { key: "idle_secs", value: 4_000, threshold: 300 },
      { key: "net_saving_usd", value: 0.48, threshold: 0 },
      { key: "actual_cache_hit_rate", value: 0.89 },
    ],
    facts: [
      { key: "mode", value: "shadow" },
      { key: "action", value: "cold_reset_checkpoint" },
      { key: "shadow", value: "true" },
      { key: "acted", value: "false" },
      { key: "cache_surprise", value: "false" },
    ],
  },
].sort((a, b) => b.at - a.at);

export function previewTrace(query: LabTraceQuery): LabTrace {
  const q = query.q?.toLowerCase();
  const matching = RECEIPTS.filter(
    (r) =>
      (!query.stage || r.stage === query.stage) &&
      (!query.anomalies || r.anomaly) &&
      (!query.unlabeled || !r.label) &&
      (!query.decisions || r.gateDecision) &&
      (query.message === undefined || r.messageId === query.message) &&
      (!q || `${r.id} ${r.summary} ${r.decision}`.toLowerCase().includes(q)),
  );
  const count = (stage: LabReceipt["stage"]) => RECEIPTS.filter((r) => r.stage === stage).length;
  return {
    days: query.days ?? 7,
    since: NOW - (query.days ?? 7) * 86_400,
    total: matching.length,
    receipts: matching,
    sources: (["perceive", "ground", "revision", "focus", "wake", "compact"] as const).map((stage) => ({
      stage,
      receipts: count(stage),
      live: stage !== "ground",
    })),
    thresholds: THRESHOLDS,
  };
}

export function previewScoreboard(days: number): LabScoreboard {
  return {
    days,
    since: NOW - days * 86_400,
    receipts: RECEIPTS.length,
    perceive: { decisions: 5, accept: 2, escalate: 2, abstain: 1, saturated: 0, meanConfidence: 0.706, meanLatencyMs: 254 },
    focus: { events: 3, routed: 3, attach: 2, switches: 1, candidates: 0, abstain: 1, meanPosterior: 0.675 },
    beliefs: {
      receipts: 2,
      withdrawn: 1,
      alreadyClosed: 0,
      mayBeStale: 1,
      linkedEntities: 14,
      openAsks: 3,
      activeClaims: 22,
      heldClaims: 4,
      revisions: 6,
      invalidations: 2,
      contested: 0,
    },
    wake: { eventTurns: 48, quietTurns: 31, noReplyRate: 31 / 48, gated: 40, wouldSkip: 22, saved: 19, missed: 3, held: 0 },
    compact: {
      turns: 24,
      scored: 22,
      fired: 3,
      acted: 0,
      predictedSavingUsd: 0.84,
      shadowTokensPerTurn: 68_400,
      shadowCacheHitRate: 0.84,
      activeTokensPerTurn: null,
      activeCacheHitRate: null,
    },
    labels: { labeled: 6, right: 4, wrong: 2, agreement: 4 / 6, precision: 0.75, recall: 0.75 },
    baseline: {
      candidates: 10,
      budget: 5,
      seed: 0x5eed1ab,
      gatePrecision: 0.75,
      randomPrecision: 0.5,
      baseRate: 0.5,
      gateLabeled: 4,
      randomLabeled: 4,
    },
    thresholds: THRESHOLDS,
  };
}

/** The sample re-decided on confidence and posterior alone. */
export function previewReplay(request: LabReplayRequest): LabReplay {
  const candidate: LabThresholds = { ...THRESHOLDS, ...stripUndefined(request) };
  const before: LabDecisionCounts = { accept: 0, escalate: 0, abstain: 0, attach: 0, switches: 0, candidates: 0, focusAbstain: 0 };
  const after: LabDecisionCounts = { ...before };
  const flips: LabFlip[] = [];
  SAMPLES.forEach((s, i) => {
    let next: string;
    if (s.stage === "perceive") {
      next = s.value < candidate.tauLow ? "abstain" : s.value < candidate.tauHigh ? "escalate" : "accept_local";
      bump(before, s.decision);
      bump(after, next);
    } else {
      const kappaShift = (candidate.stickinessKappa - THRESHOLDS.stickinessKappa) * 0.02;
      const p = Math.min(1, Math.max(0, s.value + (s.switched ? 0 : kappaShift)));
      const second = Math.max(0.02, 1 - s.value - 0.12);
      next = p >= candidate.attachThreshold && p - second >= candidate.minMargin ? "attach" : "abstain";
      bump(before, s.decision === "attach" ? "attach" : "focus_abstain");
      bump(after, next === "attach" ? "attach" : "focus_abstain");
      if (s.switched) {
        before.switches += 1;
        if (next === "attach") after.switches += 1;
      }
    }
    if (next !== s.decision) {
      flips.push({ receiptId: `${s.stage}:preview-${i}`, stage: s.stage, before: s.decision, after: next, value: s.value });
    }
  });
  return {
    days: request.days ?? 7,
    since: NOW - (request.days ?? 7) * 86_400,
    elapsedMicros: 140,
    current: THRESHOLDS,
    candidate,
    replayed: SAMPLES.length,
    exact: SAMPLES.length,
    before,
    after,
    changed: flips.length,
    flips,
    precisionBefore: 0.75,
    precisionAfter: flips.length === 0 ? 0.75 : 0.75 - flips.length * 0.05,
    labeled: 6,
  };
}

function bump(counts: LabDecisionCounts, decision: string) {
  if (decision === "accept_local") counts.accept += 1;
  else if (decision === "escalate") counts.escalate += 1;
  else if (decision === "abstain") counts.abstain += 1;
  else if (decision === "attach") counts.attach += 1;
  else counts.focusAbstain += 1;
}

function stripUndefined(request: LabReplayRequest): Partial<LabThresholds> {
  const out: Partial<LabThresholds> = {};
  for (const [k, v] of Object.entries(request)) {
    if (k !== "days" && typeof v === "number") (out as Record<string, number>)[k] = v;
  }
  return out;
}
