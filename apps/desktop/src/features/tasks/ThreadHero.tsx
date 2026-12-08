import { useEffect, useState, type ReactNode } from "react";
import type { PlanStep, TaskArtifact, TaskMoment } from "@/api/types.ts";
import { Button, Card, CircularProgressRing, Icon, Markdown, cn, type RingState } from "@/design-system/index.ts";
import { copyToClipboard, fireAndForget, formatRelativeTime } from "@/features/phase3Data.ts";
import { formatRunningFor } from "@/features/shell/LiveAgentPill.tsx";
import { calloutOf, type ThreadStatus } from "./threadState.ts";

const MUTED = "text-caption text-[var(--eh-text-muted)]";
const KICKER = "text-micro font-semibold uppercase tracking-[0.06em]";

/** A quiet fold: a label with a chevron, its content shown on demand. */
export function Disclosure(props: { label: ReactNode; count?: number; defaultOpen?: boolean; testId?: string; children: ReactNode }) {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  return (
    <section data-testid={props.testId} data-open={open} className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1.5 self-start px-1 text-caption font-medium text-[var(--eh-text-secondary)] hover:text-[var(--eh-text)]"
      >
        {props.label}
        {props.count ? <span className="text-[var(--eh-text-faint)]">{props.count}</span> : null}
        <Icon name={open ? "chevron-up" : "chevron-down"} aria-hidden="true" className="h-3 w-3" />
      </button>
      {open && props.children}
    </section>
  );
}

/**
 * The journey from Start to the deliverable, laid out like a trip: a lit trail up to the step under way, finished stops
 * filled, and a glowing marker on the live one.
 */
export function JourneyTrack({ steps, done, waiting = false }: { steps: readonly PlanStep[]; done: number; waiting?: boolean }) {
  const n = steps.length;
  if (n === 0) return null;
  const at = (i: number) => `${(i / (n + 1)) * 100}%`;
  const active = Math.min(done, n - 1);
  const live = waiting ? "var(--eh-status-warning)" : "var(--eh-focal)";
  const dot = (left: string, size: number, fill: boolean, extra?: object) => ({
    left,
    top: 9 - size / 2,
    width: size,
    height: size,
    transform: "translateX(-50%)",
    border: `2px solid ${fill ? live : "var(--eh-border-heavy)"}`,
    backgroundColor: fill ? live : "var(--eh-popover-bg)",
    ...extra,
  });
  const line = (width: string, color: string) => ({ top: 8, height: 2, left: 0, width, backgroundColor: color });
  const label = "absolute text-micro text-[var(--eh-text-faint)]";
  return (
    <div data-testid="task-journey" className="relative mx-2 select-none" style={{ height: 46 }}>
      <span aria-hidden="true" className="absolute rounded-full" style={line("100%", "var(--eh-border-default)")} />
      <span aria-hidden="true" className="absolute rounded-full" style={line(at(done < n ? active + 1 : n + 1), live)} />
      <span aria-hidden="true" className="absolute rounded-full" style={dot("0%", 10, true)} />
      {steps.map((step, i) => {
        const state = i < done ? "done" : i === active && done < n ? "active" : "todo";
        return (
          <span
            key={step.id}
            role="img"
            aria-label={`${step.title}: ${state === "active" ? (waiting ? "waiting on you" : "under way") : state}`}
            data-node-state={state}
            className={cn("absolute rounded-full", state === "active" && !waiting && "eh-ember-glow-working")}
            style={
              state === "active"
                ? dot(at(i + 1), 16, false, { borderColor: live, boxShadow: `0 0 0 4px color-mix(in oklch, ${live} 22%, transparent)` })
                : dot(at(i + 1), 10, state === "done", state === "done" ? { opacity: 0.75 } : undefined)
            }
          />
        );
      })}
      <span aria-hidden="true" className="absolute rounded-full" style={dot("100%", 16, done >= n)} />
      <span className={`${label} left-0`} style={{ top: 26 }}>
        Start
      </span>
      {done < n && (
        <span
          className={`${label} truncate font-semibold text-[var(--eh-text-secondary)]`}
          style={{ top: 26, left: at(active + 1), transform: "translateX(-50%)", maxWidth: 160 }}
        >
          {steps[active]?.title}
        </span>
      )}
      <span className={`${label} right-0`} style={{ top: 26 }}>
        Deliverable
      </span>
    </div>
  );
}

interface HeroProps {
  testId: string;
  status: ThreadStatus;
  ring: RingState;
  kicker: ReactNode;
  title: string;
  meta: string;
  steps: readonly PlanStep[];
  checklist?: ReactNode;
  children?: ReactNode;
}

/** A Live Activity card: the ring, what is happening in plain words, the journey, and the steps on demand. */
function Hero({ testId, status, ring, kicker, title, meta, steps, checklist, children }: HeroProps) {
  return (
    <Card data-testid={testId} elevated className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-3.5">
        <CircularProgressRing done={status.planDone} total={status.planTotal} state={ring} size={40} />
        <div className="min-w-0 flex-1">
          {kicker}
          <h2 className="truncate text-body font-semibold text-[var(--eh-text)]">{title}</h2>
          {meta && <p className={MUTED}>{meta}</p>}
        </div>
      </div>
      <JourneyTrack steps={steps} done={status.planDone} waiting={ring === "waiting"} />
      {children}
      {checklist && status.planTotal > 0 && (
        <Disclosure label={`Show all ${status.planTotal} steps`} testId="task-all-steps">
          {checklist}
        </Disclosure>
      )}
    </Card>
  );
}

const stepOf = (s: ThreadStatus) => Math.min(s.planDone + 1, s.planTotal);

/** Running: what the assistant is on right now, how far along, and for how long. */
export function LiveActivityCard(props: {
  status: ThreadStatus;
  stepTitle: string | null;
  steps: readonly PlanStep[];
  since: string | null;
  emberName: string;
  checklist: ReactNode;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const { status } = props;
  const elapsed = formatRunningFor(props.since, now);
  const meta = [
    status.planTotal ? `Step ${stepOf(status)} of ${status.planTotal}` : "",
    elapsed && (elapsed === "now" ? "just started" : `${elapsed} elapsed`),
  ];
  return (
    <Hero
      testId="task-live-activity"
      status={status}
      ring="running"
      kicker={<div className={`${KICKER} text-[var(--eh-text-faint)]`}>{props.emberName} is working</div>}
      title={props.stepTitle ?? "Working on it"}
      meta={meta.filter(Boolean).join(" · ")}
      steps={props.steps}
      checklist={props.checklist}
    />
  );
}

/** Waiting on you: an amber ring paused on the blocked stop, and the decision right here. */
export function WaitingHero(props: {
  status: ThreadStatus;
  stepTitle: string | null;
  steps: readonly PlanStep[];
  ask: string | null;
  checklist?: ReactNode;
  children?: ReactNode;
}) {
  const { status, stepTitle, ask } = props;
  return (
    <Hero
      testId="task-waiting-hero"
      status={status}
      ring="waiting"
      kicker={<div className={`${KICKER} text-[var(--eh-status-warning-text)]`}>Waiting on you</div>}
      title={ask ?? stepTitle ?? "A decision is needed"}
      meta={status.planTotal ? `Paused at step ${stepOf(status)} of ${status.planTotal}${stepTitle && ask ? ` · ${stepTitle}` : ""}` : ""}
      steps={props.steps}
      checklist={props.checklist}
    >
      {props.children}
    </Hero>
  );
}

/** Done or ready: the whole journey folded into one line, opening onto the steps and the trace. */
export function CompletedJourneyPill({ status, children }: { status: ThreadStatus; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const count = status.planTotal ? `${status.planDone}/${status.planTotal} steps` : "No plan";
  return (
    <section data-testid="task-journey-pill" data-open={open} className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2.5 rounded-full border border-[var(--eh-border-subtle)] bg-[var(--eh-control-fill)] px-3.5 py-1.5 text-left text-caption hover:bg-[var(--eh-control-fill-hover)]"
      >
        <CircularProgressRing done={status.planDone} total={status.planTotal} state={status.complete ? "done" : "idle"} size={18} />
        <span className="font-medium text-[var(--eh-text)]">{status.complete ? `✓ ${count} completed` : count}</span>
        <span className="text-[var(--eh-text-muted)]">· Show steps &amp; trace</span>
        <Icon name={open ? "chevron-up" : "chevron-down"} aria-hidden="true" className="ml-auto h-3 w-3" />
      </button>
      {open && children}
    </section>
  );
}

/** Result-first: what the task produced, at the top — the summary, its open questions, and its files to open or copy. */
export function ResultCard(props: {
  status: ThreadStatus;
  text: string | null;
  at: string | null;
  artifacts: readonly TaskArtifact[];
  onOpenArtifact: (artifact: TaskArtifact) => void;
  onOpenExternal: (url: string) => void;
  onCopied: (what: string) => void;
}) {
  const done = props.status.state === "done";
  // Lines asking for a check ("[confirm] …") become callouts; the rest stays markdown, in order.
  const blocks: Array<{ callout?: string; lines: string[] }> = [{ lines: [] }];
  for (const line of (props.text ?? "").split("\n")) {
    const callout = calloutOf(line);
    if (callout) blocks.push({ callout: callout.text, lines: [] }, { lines: [] });
    else blocks[blocks.length - 1]!.lines.push(line);
  }
  return (
    <Card data-testid="task-result" elevated className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <Icon name={done ? "check-circle" : "sparkles"} className="h-4 w-4 text-[var(--eh-focal)]" aria-hidden="true" />
        <span className="text-list font-semibold text-[var(--eh-text)]">{done ? "Result" : "Ready for your review"}</span>
        {props.at && <span className="ml-auto text-micro text-[var(--eh-text-faint)]">{formatRelativeTime(props.at)}</span>}
      </div>
      {!props.text && <p className={MUTED}>Nothing has been written back yet.</p>}
      {blocks.map((b, i) =>
        b.callout !== undefined ? (
          <div
            key={i}
            data-testid="task-result-callout"
            className="flex gap-2 rounded-[var(--eh-radius-md)] bg-[var(--eh-status-warning-bg)] px-3 py-2 text-caption text-[var(--eh-status-warning-text)]"
          >
            <Icon name="alert-circle" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <b>Confirm: </b>
              {b.callout}
            </span>
          </div>
        ) : b.lines.join("").trim() ? (
          <Markdown key={i} source={b.lines.join("\n")} onOpenLink={props.onOpenExternal} />
        ) : null,
      )}
      {props.artifacts.map((art) => (
        <div
          key={art.id}
          data-testid={`task-result-file-${art.id}`}
          className="flex items-center gap-2.5 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] px-3 py-2"
        >
          <Icon name="file-text" className="h-4 w-4 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-list font-medium text-[var(--eh-text)]">
            {art.name}
            {art.caption && <span className={`${MUTED} font-normal`}> · {art.caption}</span>}
          </span>
          <Button size="sm" variant="ghost" onClick={() => props.onOpenArtifact(art)}>
            Open
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => fireAndForget(copyToClipboard(art.url).then((ok) => ok && props.onCopied(art.name)))}
          >
            Copy
          </Button>
        </div>
      ))}
    </Card>
  );
}

/** The machine's bookkeeping, kept out of the dialogue. */
export function ExecutionTrace({ moments }: { moments: readonly TaskMoment[] }) {
  return (
    <ol data-testid="task-execution-trace" className="flex flex-col gap-1 border-l border-[var(--eh-border-subtle)] pl-3">
      {moments.length === 0 && <li className={MUTED}>No trace yet.</li>}
      {moments.map((m, i) => (
        <li key={i} className={`flex gap-2 ${MUTED}`}>
          <span className="flex-1">{m.text}</span>
          <span className="text-micro text-[var(--eh-text-faint)]">{formatRelativeTime(m.at)}</span>
        </li>
      ))}
    </ol>
  );
}
