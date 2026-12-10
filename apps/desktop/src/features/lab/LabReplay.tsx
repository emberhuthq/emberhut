import { useEffect, useMemo, useState } from "react";
import type { LabDecisionCounts, LabReplay, LabReplayRequest, LabThresholds } from "@/api/types.ts";
import { Badge, Button, Icon } from "@/design-system/index.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { STAGE_LABEL, VERDICT_LABEL, count, decisionLabel, fixed, pct } from "./labFormat.ts";
import { previewReplay } from "./labPreview.ts";

type Knob = "tauLow" | "tauHigh" | "minMutationMargin" | "stickinessKappa" | "attachThreshold" | "minMargin";

const KNOBS: ReadonlyArray<{ key: Knob; label: string; hint: string; min: number; max: number; step: number }> = [
  { key: "tauLow", label: "τ low", hint: "Perceive abstains below it", min: 0, max: 1, step: 0.005 },
  { key: "tauHigh", label: "τ high", hint: "Perceive accepts at or above it", min: 0, max: 1, step: 0.005 },
  { key: "minMutationMargin", label: "Mutation margin floor", hint: "A belief change below it escalates", min: 0, max: 3, step: 0.05 },
  { key: "stickinessKappa", label: "Stickiness κ", hint: "Prior mass for the frame in focus", min: 0, max: 8, step: 0.1 },
  { key: "attachThreshold", label: "Attach threshold", hint: "Posterior a frame needs to take a turn", min: 0, max: 1, step: 0.01 },
  { key: "minMargin", label: "Min margin", hint: "Lead over the runner-up a frame needs", min: 0, max: 1, step: 0.01 },
];

const ROWS: ReadonlyArray<{ key: keyof LabDecisionCounts; label: string; stage: string }> = [
  { key: "accept", label: "Accept", stage: "Perceive" },
  { key: "escalate", label: "Escalate", stage: "Perceive" },
  { key: "abstain", label: "Abstain", stage: "Perceive" },
  { key: "attach", label: "Attach", stage: "Focus" },
  { key: "switches", label: "Focus switches", stage: "Focus" },
  { key: "candidates", label: "New topic", stage: "Focus" },
  { key: "focusAbstain", label: "Held back", stage: "Focus" },
];

function pick(t: LabThresholds): Record<Knob, number> {
  return {
    tauLow: t.tauLow,
    tauHigh: t.tauHigh,
    minMutationMargin: t.minMutationMargin,
    stickinessKappa: t.stickinessKappa,
    attachThreshold: t.attachThreshold,
    minMargin: t.minMargin,
  };
}

function Delta({ before, after }: { before: number; after: number }) {
  const d = after - before;
  if (d === 0) return <span className="lab-delta">±0</span>;
  return <span className={d > 0 ? "lab-delta lab-delta-up" : "lab-delta lab-delta-down"}>{d > 0 ? `+${count(d)}` : `−${count(-d)}`}</span>;
}

/** Sliders over the current thresholds; each change replays the window in the server's pure-Rust replay. */
export function LabReplayView({ days }: { days: number }) {
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const [current, setCurrent] = useState<LabThresholds | null>(null);
  const [knobs, setKnobs] = useState<Record<Knob, number> | null>(null);
  const [result, setResult] = useState<LabReplay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const request = useMemo<LabReplayRequest>(() => ({ ...(knobs ?? {}), days }), [knobs, days]);
  const key = JSON.stringify(request);

  useEffect(() => {
    const body = JSON.parse(key) as LabReplayRequest;
    if (body.tauLow !== undefined && body.tauHigh !== undefined && body.tauLow >= body.tauHigh) {
      setError("τ low must stay below τ high.");
      return undefined;
    }
    let live = true;
    const timer = setTimeout(() => {
      setRunning(true);
      Promise.resolve()
        .then(() => (preview || !client ? previewReplay(body) : client.replayLab(body)))
        .then((next) => {
          if (!live) return;
          setResult(next);
          setError(null);
          setCurrent((c) => c ?? next.current);
          setKnobs((k) => k ?? pick(next.current));
        })
        .catch((err: unknown) => {
          if (live) setError(err instanceof Error ? err.message : "The replay did not run.");
        })
        .finally(() => {
          if (live) setRunning(false);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, preview, key]);

  const moved = Boolean(current && knobs && KNOBS.some((k) => Math.abs(knobs[k.key] - current[k.key]) > 1e-9));

  return (
    <div className="lab-section" data-testid="lab-replay">
      <p className="lab-lede">
        Re-decides the last {days === 1 ? "24 hours" : `${days} days`} of kept Perceive decisions and Focus routings under the thresholds
        below, in memory. Nothing live changes.
      </p>
      <div className="lab-replay">
        <section className="lab-card lab-knobs" aria-label="Candidate thresholds">
          <div className="lab-card-head">
            <h3 className="lab-card-title">Candidate thresholds</h3>
            <Button
              size="sm"
              variant="ghost"
              disabled={!moved}
              iconLeft={<Icon name="rotate-ccw" className="h-3.5 w-3.5" />}
              onClick={() => current && setKnobs(pick(current))}
            >
              Reset
            </Button>
          </div>
          {KNOBS.map((k) => {
            const value = knobs?.[k.key] ?? 0;
            const changed = current ? Math.abs(value - current[k.key]) > 1e-9 : false;
            return (
              <label key={k.key} className="lab-knob">
                <span className="lab-knob-head">
                  <span className="lab-knob-label">{k.label}</span>
                  <span className={changed ? "lab-knob-value lab-knob-changed" : "lab-knob-value"}>
                    {value.toFixed(k.step < 0.01 ? 3 : 2)}
                    {changed && current && <span className="lab-knob-was"> was {current[k.key].toFixed(k.step < 0.01 ? 3 : 2)}</span>}
                  </span>
                </span>
                <input
                  type="range"
                  className="lab-range"
                  min={k.min}
                  max={k.max}
                  step={k.step}
                  value={value}
                  disabled={!knobs}
                  aria-label={k.label}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setKnobs((prev) => (prev ? { ...prev, [k.key]: next } : prev));
                  }}
                />
                <span className="lab-knob-hint">{k.hint}</span>
              </label>
            );
          })}
        </section>

        <section className="lab-card lab-outcome" aria-live="polite">
          <div className="lab-card-head">
            <h3 className="lab-card-title">Before vs after</h3>
            {result && (
              <span className="lab-muted" data-testid="lab-replay-stats">
                {count(result.replayed)} receipts in {(result.elapsedMicros / 1000).toFixed(1)} ms ·{" "}
                {pct(result.replayed ? result.exact / result.replayed : null)} exact
                {running ? " · replaying…" : ""}
              </span>
            )}
          </div>
          {error && <p className="lab-error">{error}</p>}
          {result ? (
            <>
              <table className="lab-table">
                <thead>
                  <tr>
                    <th scope="col">Decision</th>
                    <th scope="col">Before</th>
                    <th scope="col">After</th>
                    <th scope="col">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((r) => (
                    <tr key={r.key} className={result.before[r.key] !== result.after[r.key] ? "lab-tr-changed" : undefined}>
                      <th scope="row">
                        <span className="lab-tr-stage">{r.stage}</span> {r.label}
                      </th>
                      <td>{count(result.before[r.key])}</td>
                      <td>{count(result.after[r.key])}</td>
                      <td>
                        <Delta before={result.before[r.key]} after={result.after[r.key]} />
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row">
                      <span className="lab-tr-stage">Labels</span> Precision ({count(result.labeled)} labeled)
                    </th>
                    <td>{pct(result.precisionBefore, 1)}</td>
                    <td>{pct(result.precisionAfter, 1)}</td>
                    <td>
                      {result.precisionBefore !== null &&
                      result.precisionBefore !== undefined &&
                      result.precisionAfter !== null &&
                      result.precisionAfter !== undefined ? (
                        <span className="lab-delta">
                          {result.precisionAfter >= result.precisionBefore ? "+" : "−"}
                          {Math.abs((result.precisionAfter - result.precisionBefore) * 100).toFixed(1)} pts
                        </span>
                      ) : (
                        <span className="lab-delta">—</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="lab-flips">
                <h4 className="lab-flips-title">
                  {count(result.changed)} receipts decided differently
                  {result.changed > result.flips.length ? ` · first ${result.flips.length} shown, labeled first` : ""}
                </h4>
                {result.flips.length === 0 ? (
                  <p className="lab-muted">Move a slider to see which decisions would flip.</p>
                ) : (
                  <ul className="lab-flip-list">
                    {result.flips.map((f) => (
                      <li key={f.receiptId} className="lab-flip">
                        <span className="lab-stage">{STAGE_LABEL[f.stage]}</span>
                        <span className="lab-flip-move">
                          {decisionLabel(f.before)} <Icon name="arrow-right" className="lab-flip-arrow" aria-hidden="true" />{" "}
                          {decisionLabel(f.after)}
                        </span>
                        <span className="lab-flip-value">{fixed(f.value)}</span>
                        {f.verdict && (
                          <Badge tone={f.verdict === "right" ? "success" : "danger"} variant="outline">
                            {VERDICT_LABEL[f.verdict]}
                          </Badge>
                        )}
                        <code className="lab-id">{f.receiptId}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : (
            !error && <p className="lab-muted">Replaying…</p>
          )}
        </section>
      </div>
    </div>
  );
}
