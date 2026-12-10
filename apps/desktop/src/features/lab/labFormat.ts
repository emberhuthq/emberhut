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
  create_candidate: "New topic",
  may_be_stale: "Maybe stale",
  task_synced: "Task sync",
  stack_updated: "Stack update",
  swept: "Sweep",
  candidate_created: "Candidate",
  abstained: "Held back",
};

const title = (s: string) =>
  s
    .replace(/_usd$/, "")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

export function decisionLabel(decision: string): string {
  return DECISION_LABEL[decision] ?? title(decision);
}

export function decisionTone(receipt: Pick<LabReceipt, "decision" | "acted" | "anomaly">): BadgeTone {
  if (receipt.decision === "escalate") return "warn";
  if (receipt.acted) return "success";
  if (receipt.anomaly) return "info";
  return "neutral";
}

const NUMBER_LABEL: Record<string, string> = {
  tau_low: "τ low (abstain below)",
  tau_high: "τ high (accept at or above)",
  raw_confidence: "Raw decision score",
  key_field_min_prob: "Min decision-field prob",
  seq_conf: "Sequence confidence (diagnostic)",
  latency_ms: "Inference latency",
  mutated_claims: "Claims let through",
  quarantined_claims: "Claims held back",
  posterior: "Posterior of joined frame",
  posterior_new: "New-topic posterior",
  margin: "Lead over runner-up",
  stickiness_kappa: "Stickiness κ",
  stack_depth: "Focus stack depth",
};

export function numberLabel(key: string): string {
  if (key.startsWith("posterior:")) return `P(${key.slice("posterior:".length)})`;
  return NUMBER_LABEL[key] ?? title(key);
}

const COUNT_RE = /^(mutated_claims|quarantined_claims|stack_depth|remaining_turns)$|tokens|_(count|items)$/;
// Cutoffs are shown as numbers, never as meters: they are what the meters are compared to.
const UNBOUNDED_RE = /^(stickiness_kappa|mutation_gate_margin|latency_ms|tau_(low|high)|idle_secs|break_even_turns)$|_usd$/;

/** Whether a number lives on the unit interval (so it gets a meter). */
export function isUnit(n: LabNumber): boolean {
  return !COUNT_RE.test(n.key) && !UNBOUNDED_RE.test(n.key) && n.value >= 0 && n.value <= 1;
}

export function formatNumber(n: LabNumber): string {
  if (n.key === "latency_ms") return `${n.value < 10 ? n.value.toFixed(1) : Math.round(n.value)} ms`;
  if (n.key === "idle_secs") return `${Math.round(n.value)} s`;
  if (n.key === "break_even_turns") return n.value.toFixed(1);
  if (n.key.endsWith("_usd")) return `${n.value < 0 ? "-" : ""}$${Math.abs(n.value).toFixed(3)}`;
  if (COUNT_RE.test(n.key)) return count(Math.round(n.value));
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
