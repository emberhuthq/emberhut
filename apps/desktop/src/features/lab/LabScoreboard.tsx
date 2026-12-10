import type { ReactNode } from "react";
import type { LabScoreboard, LabThresholds } from "@/api/types.ts";
import { count, fixed, pct } from "./labFormat.ts";

function Tile({ label, value, detail, testId }: { label: string; value: ReactNode; detail?: ReactNode; testId?: string }) {
  return (
    <div className="lab-tile" data-testid={testId}>
      <span className="lab-tile-label">{label}</span>
      <span className="lab-tile-value">{value}</span>
      {detail && <span className="lab-tile-detail">{detail}</span>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="lab-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

interface Segment {
  key: string;
  label: string;
  value: number;
  tone: "good" | "warn" | "quiet";
}

/** One labeled stacked bar (legend below, each segment named on hover), for the cascade's three ways. */
function SplitBar({ segments, label }: { segments: Segment[]; label: string }) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <div className="lab-split">
      <div className="lab-split-bar" role="img" aria-label={`${label}: ${segments.map((s) => `${s.label} ${s.value}`).join(", ")}`}>
        {total === 0 ? (
          <span className="lab-split-empty" />
        ) : (
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <span
                key={s.key}
                className={`lab-split-seg lab-split-${s.tone}`}
                style={{ flexGrow: s.value }}
                title={`${s.label}: ${s.value} (${pct(s.value / total)})`}
              />
            ))
        )}
      </div>
      <div className="lab-legend">
        {segments.map((s) => (
          <span key={s.key} className="lab-legend-item">
            <span className={`lab-swatch lab-split-${s.tone}`} aria-hidden="true" />
            {s.label} <strong>{count(s.value)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

/** The calibration cutoffs on one 0–1 axis: abstain below τ low, escalate between, accept at τ high. */
function ThresholdAxis({ t }: { t: LabThresholds }) {
  return (
    <div className="lab-axis" data-testid="lab-threshold-axis">
      <div className="lab-axis-track" aria-hidden="true">
        <span className="lab-axis-zone lab-axis-abstain" style={{ width: `${t.tauLow * 100}%` }} />
        <span className="lab-axis-zone lab-axis-escalate" style={{ width: `${(t.tauHigh - t.tauLow) * 100}%` }} />
        <span className="lab-axis-zone lab-axis-accept" style={{ width: `${(1 - t.tauHigh) * 100}%` }} />
      </div>
      <div className="lab-axis-labels">
        <span style={{ left: `${t.tauLow * 100}%` }}>τ low {t.tauLow.toFixed(3)}</span>
        <span style={{ left: `${t.tauHigh * 100}%` }}>τ high {t.tauHigh.toFixed(3)}</span>
      </div>
      <div className="lab-legend">
        <span className="lab-legend-item">
          <span className="lab-swatch lab-axis-abstain" aria-hidden="true" />
          Abstain
        </span>
        <span className="lab-legend-item">
          <span className="lab-swatch lab-axis-escalate" aria-hidden="true" />
          Escalate
        </span>
        <span className="lab-legend-item">
          <span className="lab-swatch lab-axis-accept" aria-hidden="true" />
          Accept
        </span>
      </div>
    </div>
  );
}

/** Precision side by side: the gates, the equal-budget random pick, and the base rate any pick expects. */
function BaselineBars({ board }: { board: LabScoreboard }) {
  const b = board.baseline;
  const rows = [
    { key: "gate", label: "Gates", value: b.gatePrecision, n: b.gateLabeled, strong: true },
    { key: "random", label: "Random pick", value: b.randomPrecision, n: b.randomLabeled, strong: false },
    { key: "base", label: "Base rate", value: b.baseRate, n: board.labels.labeled, strong: false },
  ];
  return (
    <div className="lab-bars" data-testid="lab-baseline">
      {rows.map((r) => (
        <div key={r.key} className="lab-bar-row" title={`${r.label}: ${pct(r.value, 1)} on ${r.n} labeled`}>
          <span className="lab-bar-label">{r.label}</span>
          <span className="lab-bar-track">
            {r.value !== null && r.value !== undefined && (
              <span
                className={r.strong ? "lab-bar-fill lab-bar-strong" : "lab-bar-fill"}
                style={{ width: `${Math.max(r.value * 100, 1)}%` }}
              />
            )}
          </span>
          <span className="lab-bar-value">{pct(r.value, 1)}</span>
          <span className="lab-bar-n">n={r.n}</span>
        </div>
      ))}
    </div>
  );
}

export function LabScoreboardView({ board }: { board: LabScoreboard }) {
  const { perceive, focus, beliefs, wake, compact, labels, baseline, thresholds } = board;
  const lift =
    baseline.gatePrecision !== null && baseline.gatePrecision !== undefined && baseline.baseRate !== null && baseline.baseRate !== undefined
      ? baseline.gatePrecision - baseline.baseRate
      : null;
  return (
    <div className="lab-section" data-testid="lab-scoreboard">
      <div className="lab-tiles">
        <Tile
          label="Receipts"
          value={count(board.receipts)}
          detail={`last ${board.days === 1 ? "24 h" : `${board.days} days`}`}
          testId="lab-tile-receipts"
        />
        <Tile
          label="Labeled agreement"
          value={pct(labels.agreement)}
          detail={`${count(labels.right)} right · ${count(labels.wrong)} wrong`}
        />
        <Tile
          label="Precision · recall"
          value={`${pct(labels.precision)} · ${pct(labels.recall)}`}
          detail={`${count(labels.labeled)} labeled decisions`}
        />
        <Tile
          label="NO_REPLY rate"
          value={pct(wake.noReplyRate)}
          detail={
            wake.gated
              ? `${count(wake.quietTurns)} quiet of ${count(wake.eventTurns)} event turns · gate would skip ${count(wake.wouldSkip ?? 0)} (${count(wake.saved ?? 0)} quiet, ${count(wake.missed ?? 0)} replied)`
              : `${count(wake.quietTurns)} quiet of ${count(wake.eventTurns)} event turns`
          }
        />
      </div>

      <div className="lab-grid">
        <section className="lab-card">
          <h3 className="lab-card-title">Perceive cascade</h3>
          <SplitBar
            label="Perceive decisions"
            segments={[
              { key: "accept", label: "Accept", value: perceive.accept, tone: "good" },
              { key: "escalate", label: "Escalate", value: perceive.escalate, tone: "warn" },
              { key: "abstain", label: "Abstain", value: perceive.abstain, tone: "quiet" },
            ]}
          />
          <Row label="Decisions" value={count(perceive.decisions)} />
          <Row label="Mean calibrated confidence" value={fixed(perceive.meanConfidence)} />
          <Row
            label="Mean inference latency"
            value={
              perceive.meanLatencyMs === null || perceive.meanLatencyMs === undefined ? "—" : `${Math.round(perceive.meanLatencyMs)} ms`
            }
          />
          <Row label="Saturated (syntax hid low confidence)" value={count(perceive.saturated)} />
        </section>

        <section className="lab-card">
          <h3 className="lab-card-title">Calibration thresholds</h3>
          <ThresholdAxis t={thresholds} />
          <Row label="Mutation gate margin floor" value={fixed(thresholds.minMutationMargin)} />
          <Row
            label="Calibrated on"
            value={thresholds.calibrationN > 0 ? `${count(thresholds.calibrationN)} held-out points` : "cost-derived (not yet calibrated)"}
          />
        </section>

        <section className="lab-card">
          <h3 className="lab-card-title">Focus routing</h3>
          <SplitBar
            label="Focus routings"
            segments={[
              { key: "attach", label: "Attach", value: focus.attach, tone: "good" },
              { key: "candidates", label: "New topic", value: focus.candidates, tone: "warn" },
              { key: "abstain", label: "Held back", value: focus.abstain, tone: "quiet" },
            ]}
          />
          <Row label="Focus switches" value={count(focus.switches)} />
          <Row label="Mean joined posterior" value={fixed(focus.meanPosterior)} />
          <Row
            label="Stickiness κ · attach · margin"
            value={`${thresholds.stickinessKappa.toFixed(2)} · ${thresholds.attachThreshold.toFixed(2)} · ${thresholds.minMargin.toFixed(2)}`}
          />
          <Row label="Events kept (incl. syncs)" value={count(focus.events)} />
        </section>

        <section className="lab-card">
          <h3 className="lab-card-title">Beliefs (Ground + Revision)</h3>
          <Row label="Asks withdrawn · already closed" value={`${count(beliefs.withdrawn)} · ${count(beliefs.alreadyClosed)}`} />
          <Row label="Marked maybe stale (deferred)" value={count(beliefs.mayBeStale)} />
          <Row label="Linked entities" value={count(beliefs.linkedEntities)} />
          <Row label="Slot revisions · invalidations" value={`${count(beliefs.revisions)} · ${count(beliefs.invalidations)}`} />
          <Row
            label="Active · held · contested claims"
            value={`${count(beliefs.activeClaims)} · ${count(beliefs.heldClaims)} · ${count(beliefs.contested)}`}
          />
          <Row label="Asks still watched" value={count(beliefs.openAsks)} />
        </section>

        {compact && (
          <section className="lab-card">
            <h3 className="lab-card-title">Context compaction</h3>
            <Row
              label="Turns · scored · fired · acted"
              value={`${count(compact.turns)} · ${count(compact.scored)} · ${count(compact.fired)} · ${count(compact.acted)}`}
            />
            <Row label="Predicted net saving" value={`$${compact.predictedSavingUsd.toFixed(3)}`} />
            <Row
              label="Shadow (before) tokens / turn · hit rate"
              value={`${compact.shadowTokensPerTurn === null || compact.shadowTokensPerTurn === undefined ? "—" : count(Math.round(compact.shadowTokensPerTurn))} · ${pct(compact.shadowCacheHitRate)}`}
            />
            <Row
              label="Active (after) tokens / turn · hit rate"
              value={`${compact.activeTokensPerTurn === null || compact.activeTokensPerTurn === undefined ? "—" : count(Math.round(compact.activeTokensPerTurn))} · ${pct(compact.activeCacheHitRate)}`}
            />
          </section>
        )}

        <section className="lab-card lab-card-wide">
          <div className="lab-card-head">
            <h3 className="lab-card-title">Gates vs equal-budget random pick</h3>
            <span className="lab-muted">
              {count(baseline.budget)} acted on of {count(baseline.candidates)} decisions · seed {baseline.seed.toString(16).slice(0, 8)}
            </span>
          </div>
          <BaselineBars board={board} />
          <p className="lab-muted">
            {lift === null
              ? "Label a few decisions in the Breakage Queue to measure precision against the random pick."
              : `Lift over chance: ${lift >= 0 ? "+" : ""}${(lift * 100).toFixed(1)} points. A random pick of the same size from the same decisions expects the base rate.`}
          </p>
        </section>
      </div>
    </div>
  );
}
