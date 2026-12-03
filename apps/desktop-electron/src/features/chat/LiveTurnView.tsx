import { useEffect, useMemo, useRef, useState } from "react";
import type { Live, LiveActivityGroup, LiveSubagent } from "@/api/types.ts";
import { LIVE_STEP_KIND } from "@/api/wire.ts";
import { Badge, LivingEmberMark, Markdown, cn, useTheme, Icon } from "@/design-system/index.ts";
import { TextPacer, chronicleHeaderLabel, formatElapsedSince } from "./pacer.ts";

export interface LiveTurnViewProps {
  live: Live;
  onOpenLink: (href: string) => void;
  resolveTaskTitle?: (taskId: number) => string | undefined;
}

function groupIcon(kind: LiveActivityGroup["kind"]) {
  switch (kind) {
    case "read":
    case "edit":
      return <Icon name="file-text" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />;
    case "search":
      return <Icon name="search" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />;
    case "run":
      return <Icon name="terminal" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />;
    case "web":
      return <Icon name="globe" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />;
    case "subagent":
      return <Icon name="bot" className="h-3.5 w-3.5 text-[var(--eh-accent)]" aria-hidden="true" />;
    default:
      return <Icon name="wrench" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />;
  }
}

function SubagentCard({ agent, expanded, onToggle }: { agent: LiveSubagent; expanded: boolean; onToggle: () => void }) {
  const tone = agent.status === "failed" ? "danger" : agent.status === "done" ? "success" : "info";
  return (
    <div
      data-testid={`subagent-card-${agent.id}`}
      className="rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/65 p-2.5 transition-colors duration-150"
    >
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full items-center gap-2 text-left">
        <Badge tone={tone} dot>
          {agent.status === "running" ? "Running" : agent.status === "done" ? "Done" : "Failed"}
        </Badge>
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--eh-text)]">{agent.role}</span>
        {typeof agent.toolCount === "number" && (
          <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{agent.toolCount} tools</span>
        )}
        {expanded ? (
          <Icon name="chevron-down" className="h-3.5 w-3.5 text-[var(--eh-text-faint)]" />
        ) : (
          <Icon name="chevron-right" className="h-3.5 w-3.5 text-[var(--eh-text-faint)]" />
        )}
      </button>

      {agent.currentStep && <p className="mt-1 truncate text-[11.5px] text-[var(--eh-text-muted)]">{agent.currentStep}</p>}

      {expanded && (
        <div className="mt-2 flex flex-col gap-1 border-t border-[var(--eh-border-subtle)] pt-1.5 text-[11px] text-[var(--eh-text-faint)]">
          {agent.model && <span className="font-mono">Model: {agent.model}</span>}
          {(agent.recentSteps ?? []).map((step, i) => (
            <div key={`${agent.id}-s-${i}`} className="truncate">
              • {step}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Chronicle Spine + frame-paced progressive reply stream for active SSE v3 turns. */
export function LiveTurnView({ live, onOpenLink, resolveTaskTitle }: LiveTurnViewProps) {
  const { reducedMotion } = useTheme();
  const [trailOpen, setTrailOpen] = useState(false);
  const [openSubagents, setOpenSubagents] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const pacerRef = useRef<TextPacer | null>(null);
  if (!pacerRef.current) pacerRef.current = new TextPacer();

  const [revealedText, setRevealedText] = useState(() => {
    pacerRef.current!.sync(live.turn ?? null, live.text, reducedMotion);
    return pacerRef.current!.visible();
  });

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const pacer = pacerRef.current!;
    pacer.sync(live.turn ?? null, live.text, reducedMotion);
    setRevealedText(pacer.visible());
    if (reducedMotion || !pacer.isCatchingUp()) return undefined;

    let rafId = 0;
    const stepFrame = (ts: number) => {
      const changed = pacer.tick(ts, reducedMotion);
      if (changed) setRevealedText(pacer.visible());
      if (pacer.isCatchingUp()) {
        rafId = requestAnimationFrame(stepFrame);
      }
    };
    rafId = requestAnimationFrame(stepFrame);
    return () => cancelAnimationFrame(rafId);
  }, [live.turn, live.text, reducedMotion]);

  const headerLabel = chronicleHeaderLabel(live.doing, live.thinkingHeading);
  const elapsed = formatElapsedSince(live.startedAt, nowMs);
  const visibleSteps = useMemo(() => (live.steps ?? []).filter((s) => s.kind !== LIVE_STEP_KIND.thinking), [live.steps]);
  const groups = live.groups ?? [];
  const subagents = live.subagents ?? [];
  const hasDetails = Boolean(live.thinking?.trim()) || groups.length > 0 || visibleSteps.length > 0;

  return (
    <div data-testid="live-turn-spine" className="flex w-full flex-col gap-2.5 py-1">
      {/* Whisper-quiet Chronicle Spine Header + Expandable Trail */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 rounded-[10px] px-1.5 py-1 transition-colors duration-150 hover:bg-[var(--eh-hover)]">
          <div className="flex min-w-0 items-center gap-2">
            <LivingEmberMark size={15} state="working" />
            <span className="truncate text-[12.5px] font-medium text-[var(--eh-text-muted)]">{headerLabel}</span>
            {elapsed && <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--eh-text-faint)]">{elapsed}</span>}
          </div>
          {hasDetails && (
            <button
              type="button"
              onClick={() => setTrailOpen((v) => !v)}
              aria-expanded={trailOpen}
              className="inline-flex shrink-0 items-center gap-1 rounded-[7px] px-2 py-0.5 text-[11px] font-medium text-[var(--eh-text-faint)] transition-colors duration-150 hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
            >
              <span>{groups.length > 0 ? `${groups.length} groups` : `${visibleSteps.length} steps`}</span>
              {trailOpen ? <Icon name="chevron-down" className="h-3 w-3" /> : <Icon name="chevron-right" className="h-3 w-3" />}
            </button>
          )}
        </div>

        {/* Subagent Branch Cards */}
        {subagents.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {subagents.map((sub) => (
              <SubagentCard
                key={sub.id}
                agent={sub}
                expanded={Boolean(openSubagents[sub.id])}
                onToggle={() => setOpenSubagents((prev) => ({ ...prev, [sub.id]: !prev[sub.id] }))}
              />
            ))}
          </div>
        )}

        {/* Chronicle Spine Drawer */}
        {trailOpen && hasDetails && (
          <div
            data-testid="chronicle-spine-drawer"
            className="ml-2 flex flex-col gap-1.5 border-l-2 border-[var(--eh-border-subtle)] pl-3 text-[12px]"
          >
            {live.thinking?.trim() && (
              <div className="rounded-[9px] bg-[var(--eh-surface-raised)]/60 px-3 py-2">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-faint)]">
                  <Icon name="sparkles" className="h-3 w-3 text-[var(--eh-info)]" />
                  <span>{live.thinkingHeading ?? "Reasoning"}</span>
                </div>
                <p className="whitespace-pre-wrap text-[12px] leading-[1.5] text-[var(--eh-text-muted)]">{live.thinking}</p>
              </div>
            )}

            {groups.length > 0
              ? groups.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-start justify-between gap-2 rounded-[8px] px-2.5 py-1.5 transition-colors hover:bg-[var(--eh-hover)]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {groupIcon(g.kind)}
                      <span className="truncate text-[var(--eh-text)]">{g.summary}</span>
                    </div>
                    <Badge tone={g.status === "failed" ? "danger" : g.status === "done" ? "success" : "info"} variant="soft">
                      {g.count}
                    </Badge>
                  </div>
                ))
              : visibleSteps.map((step) => (
                  <div
                    key={step.id}
                    className="flex items-start justify-between gap-2 rounded-[8px] px-2.5 py-1.5 transition-colors hover:bg-[var(--eh-hover)]"
                  >
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        step.status === "done" ? "text-[var(--eh-text-muted)]" : "text-[var(--eh-text)]",
                      )}
                    >
                      {step.label}
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--eh-text-faint)]">{step.status}</span>
                  </div>
                ))}
          </div>
        )}
      </div>

      {/* Streaming Assistant Editorial Canvas Reply */}
      {revealedText.length > 0 && (
        <div data-testid="streaming-bubble" className="w-full py-0.5 text-[14.5px] text-[var(--eh-text)]">
          <Markdown source={revealedText} onOpenLink={onOpenLink} taskRefs resolveTaskTitle={resolveTaskTitle} />
          {!reducedMotion && (
            <div className="pt-1.5">
              <span aria-hidden="true" className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--eh-accent)]" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
