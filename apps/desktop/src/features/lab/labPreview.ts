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

type Sample = readonly ["perceive" | "focus", number, string, string, 1?];

const SAMPLES: Sample[] = [
  ["perceive", 0.93, "accept_local", "Read as commit (fact)"],
  ["focus", 0.71, "attach", "msg-412 -> attach", 1],
  ["perceive", 0.62, "escalate", "Read as inform (fact)"],
  ["focus", 0.49, "abstain", "msg-415 -> abstain"],
];

const num = (key: string, value: number, threshold?: number) => (threshold === undefined ? { key, value } : { key, value, threshold });
const fact = (key: string, value: string) => ({ key, value });

function receiptOf([stage, value, decision, summary, switched]: Sample, i: number): LabReceipt {
  const at = NOW - (i + 1) * 1_380;
  if (stage === "perceive") {
    return {
      id: `perceive:preview-${i}`,
      stage,
      at,
      roomId: 1,
      decision,
      acted: decision === "accept_local",
      gateDecision: true,
      summary,
      anomaly: decision !== "accept_local",
      numbers: [num("calibrated_confidence", value, THRESHOLDS.tauHigh), num("latency_ms", 180 + i * 37)],
      facts: [
        fact("dialogue_act", summary.split(" ")[2] ?? "inform"),
        ...(decision === "accept_local" ? [] : [fact("reason", `confidence ${value.toFixed(3)}`)]),
      ],
    };
  }
  const second = Math.max(0.02, 1 - value - 0.12);
  return {
    id: `focus:preview-${i}`,
    stage,
    at,
    roomId: 1,
    messageId: Number(/msg-(\d+)/.exec(summary)?.[1]),
    decision,
    acted: decision !== "abstain",
    gateDecision: true,
    summary,
    anomaly: decision === "abstain",
    numbers: [
      ...(decision === "attach" ? [num("posterior", value, THRESHOLDS.attachThreshold)] : []),
      num("margin", value - second, THRESHOLDS.minMargin),
      num("posterior:task-12", value),
    ],
    facts: [
      ...(decision === "attach" ? [fact("frame", "task-12")] : []),
      ...(switched ? [fact("switched", "moved frame")] : []),
      ...(decision === "abstain" ? [fact("reason", "ambiguous margin")] : []),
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
    summary: "Merge release PR?",
    anomaly: false,
    numbers: [],
    facts: [fact("task", "T-12")],
  },
  {
    id: "beliefs:preview-b2",
    stage: "revision" as const,
    at: NOW - 9_000,
    decision: "may_be_stale",
    acted: false,
    gateDecision: true,
    summary: "Upload Android build?",
    anomaly: true,
    numbers: [],
    facts: [fact("task", "T-31")],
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
    summary: "142k -> 28k, saves $0.480",
    anomaly: true,
    numbers: [
      num("tokens_before", 142_000),
      num("tokens_after", 28_000),
      num("net_saving_usd", 0.48, 0),
      num("actual_cache_hit_rate", 0.89),
    ],
    facts: [fact("mode", "shadow"), fact("action", "cold_reset_checkpoint")],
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
  SAMPLES.forEach(([stage, value, decision, , switched], i) => {
    let next: string;
    if (stage === "perceive") {
      next = value < candidate.tauLow ? "abstain" : value < candidate.tauHigh ? "escalate" : "accept_local";
      bump(before, decision);
      bump(after, next);
    } else {
      const kappaShift = (candidate.stickinessKappa - THRESHOLDS.stickinessKappa) * 0.02;
      const p = Math.min(1, Math.max(0, value + (switched ? 0 : kappaShift)));
      const second = Math.max(0.02, 1 - value - 0.12);
      next = p >= candidate.attachThreshold && p - second >= candidate.minMargin ? "attach" : "abstain";
      bump(before, decision === "attach" ? "attach" : "focus_abstain");
      bump(after, next === "attach" ? "attach" : "focus_abstain");
      if (switched) {
        before.switches += 1;
        if (next === "attach") after.switches += 1;
      }
    }
    if (next !== decision) {
      flips.push({ receiptId: `${stage}:preview-${i}`, stage, before: decision, after: next, value });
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

function bump(c: LabDecisionCounts, d: string) {
  c[
    d === "accept_local"
      ? "accept"
      : d === "escalate"
        ? "escalate"
        : d === "abstain"
          ? "abstain"
          : d === "attach"
            ? "attach"
            : "focusAbstain"
  ] += 1;
}

function stripUndefined(request: LabReplayRequest): Partial<LabThresholds> {
  return Object.fromEntries(Object.entries(request).filter(([k, v]) => k !== "days" && typeof v === "number"));
}
