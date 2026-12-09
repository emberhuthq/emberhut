import { useEffect, useState, type ReactNode } from "react";
import type { TaskMoment } from "@/api/types.ts";
import { CircularProgressRing, Icon, LivingEmberMark, Markdown, type RingState } from "@/design-system/index.ts";
import { formatRelativeTime } from "@/features/phase3Data.ts";
import { formatRunningFor } from "@/features/shell/LiveAgentPill.tsx";
import { calloutOf, type ThreadStatus } from "./threadState.ts";

const MUTED = "text-caption text-[var(--eh-text-muted)]";
const KICKER = "text-micro font-semibold uppercase tracking-[0.06em]";

/** A hairline fold: one row with a chevron, its label, a count and a quiet summary; its content shown on demand. */
export function Disclosure(props: {
  label: ReactNode;
  count?: number | string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(props.defaultOpen ?? false);
  return (
    <section data-testid={props.testId} data-open={open} className="border-b border-[var(--eh-border-subtle)] last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="group/fold flex h-10 w-full min-w-0 items-center gap-2.5 text-left"
      >
        <Icon
          name="chevron-right"
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)] transition-transform ${open ? "rotate-90" : ""}`}
        />
        <span className="shrink-0 text-list font-medium text-[var(--eh-text-secondary)] group-hover/fold:text-[var(--eh-text)]">
          {props.label}
        </span>
        {props.count ? <span className="shrink-0 text-caption tabular-nums text-[var(--eh-text-faint)]">{props.count}</span> : null}
        {props.summary ? <span className="ml-1 min-w-0 truncate text-caption text-[var(--eh-text-faint)]">{props.summary}</span> : null}
      </button>
      {open && <div className="pb-3 pl-6">{props.children}</div>}
    </section>
  );
}

/** Running: the ring, what is happening in plain words, how far along and for how long — flat, for the rail. */
function Hero({
  status,
  ring,
  kicker,
  title,
  meta,
}: {
  status: ThreadStatus;
  ring: RingState;
  kicker: ReactNode;
  title: string;
  meta: string;
}) {
  return (
    <section data-testid="task-live-activity" className="flex items-start gap-3.5">
      <CircularProgressRing done={status.planDone} total={status.planTotal} state={ring} size={40} />
      <div className="min-w-0 flex-1">
        {kicker}
        <h2 className="text-body font-semibold text-[var(--eh-text)]">{title}</h2>
        {meta && <p className={MUTED}>{meta}</p>}
      </div>
    </section>
  );
}

const stepOf = (s: ThreadStatus) => Math.min(s.planDone + 1, s.planTotal);

/** Running: what the assistant is on right now, how far along, and for how long. */
export function LiveActivityCard(props: { status: ThreadStatus; stepTitle: string | null; since: string | null; emberName: string }) {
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
      status={status}
      ring="running"
      kicker={<div className={`${KICKER} text-[var(--eh-text-faint)]`}>{props.emberName} is working</div>}
      title={props.stepTitle ?? "Working on it"}
      meta={meta.filter(Boolean).join(" · ")}
    />
  );
}

/** The words that sum up the work: the assistant's latest word, with any "[confirm] …" lines drawn as callouts. */
export function OutputSummary(props: {
  status: ThreadStatus;
  emberName: string;
  text: string | null;
  at: string | null;
  onOpenExternal: (url: string) => void;
}) {
  const { state } = props.status;
  const verb =
    state === "waiting"
      ? "recommends"
      : state === "done"
        ? "finished"
        : state === "running"
          ? "latest"
          : state === "failed"
            ? "stopped"
            : "ready for review";
  // Lines asking for a check ("[confirm] …") become callouts; the rest stays markdown, in order.
  const blocks: Array<{ callout?: string; lines: string[] }> = [{ lines: [] }];
  for (const line of (props.text ?? "").split("\n")) {
    const callout = calloutOf(line);
    if (callout) blocks.push({ callout: callout.text, lines: [] }, { lines: [] });
    else blocks[blocks.length - 1]!.lines.push(line);
  }
  return (
    <section data-testid="task-result" data-state={state} className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-caption">
        <LivingEmberMark size={20} state="idle" />
        <span className="font-semibold text-[var(--eh-text)]">{props.emberName}</span>
        <span className="text-[var(--eh-text-faint)]">
          {verb}
          {props.at ? ` · ${formatRelativeTime(props.at)}` : ""}
        </span>
      </div>
      <div className="flex flex-col gap-2 pl-7 text-chat text-[var(--eh-text)]">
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
      </div>
    </section>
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
