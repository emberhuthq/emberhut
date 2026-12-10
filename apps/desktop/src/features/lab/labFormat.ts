import type { BadgeTone } from "@/design-system/index.ts";
import type { LabNumber, LabReceipt, LabStage, LabVerdict } from "@/api/types.ts";

export const STAGE_LABEL: Record<LabStage, string> = {
  perceive: "Perceive",
  ground: "Ground",
  revision: "Revision",
  focus: "Focus",
  wake: "Wake",
  compact: "Compact",
};

/** The pipeline, in reading order. */
export const PIPELINE: readonly LabStage[] = ["perceive", "ground", "revision", "focus", "wake", "compact"];

const DECISION_LABEL: Record<string, string> = {
  accept_local: "Accept",
  escalate: "Escalate",
  abstain: "Abstain",
  attach: "Attach",
  create_candidate: "New topic",
  withdrawn: "Withdrawn",
  already_closed: "Already closed",
  may_be_stale: "Maybe stale",
  task_synced: "Task sync",
  stack_updated: "Stack update",
  swept: "Sweep",
  candidate_created: "Candidate",
  abstained: "Held back",
  wake: "Wake",
  ask: "Ask",
  defer: "Defer",
  drop: "Drop",
  fire: "Fire",
  hold: "Hold",
};

export function decisionLabel(decision: string): string {
  return DECISION_LABEL[decision] ?? decision.replace(/_/g, " ");
}

export function decisionTone(receipt: Pick<LabReceipt, "decision" | "acted" | "anomaly">): BadgeTone {
  if (receipt.decision === "escalate") return "warn";
  if (receipt.acted) return "success";
  if (receipt.anomaly) return "info";
  return "neutral";
}

const NUMBER_LABEL: Record<string, string> = {
  calibrated_confidence: "Calibrated confidence",
  tau_low: "τ low (abstain below)",
  tau_high: "τ high (accept at or above)",
  raw_confidence: "Raw decision score",
  mutation_gate_margin: "Mutation gate margin",
  key_field_min_prob: "Min decision-field prob",
  seq_conf: "Sequence confidence (diagnostic)",
  latency_ms: "Inference latency",
  mutated_claims: "Claims let through",
  quarantined_claims: "Claims held back",
  posterior: "Posterior of joined frame",
  posterior_new: "New-topic posterior",
  margin: "Lead over runner-up",
  stickiness_kappa: "Stickiness κ",
  reading_confidence: "Reading confidence",
  stack_depth: "Focus stack depth",
  tokens_before: "Context tokens before",
  tokens_after: "Context tokens after",
  tokens_saved_by_masking: "Saved by masking",
  tokens_saved_by_epistemic_pruning: "Saved by epistemic pruning",
  masked_count: "Masked tool outputs",
  transcript_items: "Transcript items",
  fresh_tokens: "Fresh checkpoint tokens",
  idle_secs: "Idle time",
  break_even_turns: "Break-even turns",
  remaining_turns: "Expected remaining turns",
  new_tokens_per_turn: "New tokens / turn",
  cost_resume_usd: "Resume cost",
  cost_mask_usd: "Mask cost",
  cost_fresh_usd: "Fresh reset cost",
  net_saving_usd: "Predicted net saving",
  actual_prompt_tokens: "Actual prompt tokens",
  actual_cache_read_tokens: "Actual cache reads",
  actual_cache_write_tokens: "Actual cache writes",
  actual_output_tokens: "Actual output tokens",
  actual_cache_hit_rate: "Actual cache hit rate",
};

export function numberLabel(key: string): string {
  if (key.startsWith("posterior:")) return `P(${key.slice("posterior:".length)})`;
  return NUMBER_LABEL[key] ?? key.replace(/_/g, " ");
}

const COUNT_KEYS = new Set([
  "mutated_claims",
  "quarantined_claims",
  "stack_depth",
  "tokens_before",
  "tokens_after",
  "tokens_saved_by_masking",
  "tokens_saved_by_epistemic_pruning",
  "masked_count",
  "transcript_items",
  "fresh_tokens",
  "remaining_turns",
  "new_tokens_per_turn",
  "actual_prompt_tokens",
  "actual_cache_read_tokens",
  "actual_cache_write_tokens",
  "actual_output_tokens",
]);
const USD_KEYS = new Set(["cost_resume_usd", "cost_mask_usd", "cost_fresh_usd", "net_saving_usd"]);
// Cutoffs are shown as numbers, never as meters: they are what the meters are compared to.
const UNBOUNDED_KEYS = new Set([
  "stickiness_kappa",
  "mutation_gate_margin",
  "latency_ms",
  "tau_low",
  "tau_high",
  "idle_secs",
  "break_even_turns",
  ...USD_KEYS,
  ...COUNT_KEYS,
]);

/** Whether a number lives on the unit interval (so it gets a meter). */
export function isUnit(n: LabNumber): boolean {
  return !UNBOUNDED_KEYS.has(n.key) && n.value >= 0 && n.value <= 1;
}

export function formatNumber(n: LabNumber): string {
  if (n.key === "latency_ms") return `${n.value < 10 ? n.value.toFixed(1) : Math.round(n.value)} ms`;
  if (n.key === "idle_secs") return `${Math.round(n.value)} s`;
  if (n.key === "break_even_turns") return n.value.toFixed(1);
  if (USD_KEYS.has(n.key)) return `${n.value < 0 ? "-" : ""}$${Math.abs(n.value).toFixed(3)}`;
  if (COUNT_KEYS.has(n.key)) return count(Math.round(n.value));
  return n.value.toFixed(3);
}

export function pct(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`;
}

export function fixed(value: number | null | undefined, digits = 3): string {
  return value === null || value === undefined ? "—" : value.toFixed(digits);
}

export function count(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatAt(epochSeconds: number, now: number = Date.now()): string {
  const diff = Math.max(0, Math.round(now / 1000 - epochSeconds));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86_400) return `${Math.floor(diff / 3600)} h ago`;
  return new Date(epochSeconds * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export interface VerdictChoice {
  verdict: LabVerdict;
  label: string;
}

/** The one-click labels a receipt offers: Wrong link where something was linked, Wrong revision where a belief was revised. */
export function verdictChoices(stage: LabStage): VerdictChoice[] {
  const choices: VerdictChoice[] = [
    { verdict: "right", label: "Right" },
    { verdict: "wrong_should_wake", label: "Should wake" },
    { verdict: "wrong_stay_quiet", label: "Stay quiet" },
  ];
  // A reading links nothing; a routing or a grounding can link the wrong frame or entity.
  if (stage !== "perceive") choices.push({ verdict: "wrong_cluster", label: "Wrong link" });
  if (stage === "revision" || stage === "ground") choices.push({ verdict: "wrong_revision", label: "Wrong revision" });
  return choices;
}

export const VERDICT_LABEL: Record<LabVerdict, string> = {
  right: "Right",
  wrong_should_wake: "Should wake",
  wrong_stay_quiet: "Stay quiet",
  wrong_cluster: "Wrong link",
  wrong_revision: "Wrong revision",
};
