import { useState } from "react";
import type { LabNumber, LabReceipt, LabVerdict } from "@/api/types.ts";
import { Badge, Icon } from "@/design-system/index.ts";
import {
  PIPELINE,
  STAGE_LABEL,
  VERDICT_LABEL,
  decisionLabel,
  decisionTone,
  formatAt,
  formatNumber,
  isUnit,
  numberLabel,
  verdictChoices,
} from "./labFormat.ts";

/** One number: its value, the cutoff it was compared to, and a meter when it is a probability. */
function NumberRow({ n }: { n: LabNumber }) {
  const unit = isUnit(n);
  const threshold = n.threshold ?? null;
  const passes = threshold === null ? null : n.value >= threshold;
  return (
    <div className="lab-num" data-testid={`lab-num-${n.key}`}>
      <span className="lab-num-key">{numberLabel(n.key)}</span>
      <span className="lab-num-value">
        {formatNumber(n)}
        {threshold !== null && (
          <span className="lab-num-cut">
            {passes ? " ≥ " : " < "}
            {threshold.toFixed(3)}
          </span>
        )}
      </span>
      {unit && (
        <span className="lab-meter" aria-hidden="true">
          <span
            className={passes === false ? "lab-meter-fill lab-meter-fill-under" : "lab-meter-fill"}
            style={{ width: `${n.value * 100}%` }}
          />
          {threshold !== null && threshold >= 0 && threshold <= 1 && (
            <span className="lab-meter-tick" style={{ left: `${threshold * 100}%` }} />
          )}
        </span>
      )}
    </div>
  );
}

/** Perceive → Ground → Revision → Focus → Wake → Compact, with this receipt's stage lit. */
function PipelineStrip({ receipt }: { receipt: LabReceipt }) {
  const lit = new Set([receipt.stage, ...(receipt.stage === "revision" ? (["ground"] as const) : [])]);
  return (
    <ol className="lab-pipe" aria-label="Pipeline stage">
      {PIPELINE.map((stage) => (
        <li
          key={stage}
          className={
            stage === "ground" && !lit.has(stage)
              ? "lab-pipe-step lab-pipe-soon"
              : lit.has(stage)
                ? "lab-pipe-step lab-pipe-lit"
                : "lab-pipe-step"
          }
        >
          {STAGE_LABEL[stage]}
        </li>
      ))}
    </ol>
  );
}

export interface LabReceiptCardProps {
  receipt: LabReceipt;
  /** Starts open (the Math receipt and the Breakage Queue show the math at once). */
  defaultOpen?: boolean;
  /** Shows the one-click label buttons. */
  onLabel?: (receipt: LabReceipt, verdict: LabVerdict) => void;
  labeling?: boolean;
  /** Keeps the label buttons visible while closed (the Breakage Queue); otherwise they show when opened. */
  alwaysLabel?: boolean;
}

/** A gate receipt: what was decided, and (opened) the exact numbers behind it. */
export function LabReceiptCard({ receipt, defaultOpen = false, onLabel, labeling = false, alwaysLabel = false }: LabReceiptCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const label = receipt.label?.verdict ?? null;
  return (
    <article className={receipt.anomaly ? "lab-receipt lab-receipt-anomaly" : "lab-receipt"} data-testid={`lab-receipt-${receipt.id}`}>
      <button type="button" className="lab-receipt-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="lab-stage">{STAGE_LABEL[receipt.stage]}</span>
        <Badge tone={decisionTone(receipt)}>{decisionLabel(receipt.decision)}</Badge>
        <span className="lab-receipt-summary">{receipt.summary}</span>
        {label && (
          <Badge tone={label === "right" ? "success" : "danger"} variant="outline">
            {VERDICT_LABEL[label]}
          </Badge>
        )}
        <span className="lab-receipt-at">{formatAt(receipt.at)}</span>
        <Icon name={open ? "chevron-up" : "chevron-down"} className="lab-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="lab-receipt-body">
          <PipelineStrip receipt={receipt} />
          {receipt.numbers.length > 0 ? (
            <div className="lab-nums">
              {receipt.numbers.map((n) => (
                <NumberRow key={n.key} n={n} />
              ))}
            </div>
          ) : (
            <p className="lab-muted">
              {receipt.stage === "revision"
                ? "Settled on a fact, not a score: what settled it is below."
                : "No numbers kept: this event is context, not a gate decision."}
            </p>
          )}
          {receipt.facts.length > 0 && (
            <dl className="lab-facts">
              {receipt.facts.map((f) => (
                <div key={f.key} className="lab-fact">
                  <dt>{f.key.replace(/_/g, " ")}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="lab-receipt-foot">
            <code className="lab-id">{receipt.id}</code>
            {receipt.roomId ? <span className="lab-muted">room {receipt.roomId}</span> : null}
            {receipt.messageId ? <span className="lab-muted">message {receipt.messageId}</span> : null}
          </div>
        </div>
      )}
      {onLabel && receipt.gateDecision && (open || alwaysLabel) && (
        <div className="lab-label-row" role="group" aria-label="Label this decision">
          {verdictChoices(receipt.stage).map((choice) => (
            <button
              key={choice.verdict}
              type="button"
              className={label === choice.verdict ? "lab-chip lab-chip-on" : "lab-chip"}
              aria-pressed={label === choice.verdict}
              disabled={labeling}
              onClick={() => onLabel(receipt, choice.verdict)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
