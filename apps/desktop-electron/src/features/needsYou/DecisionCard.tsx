import { useEffect, useState } from "react";
import type { Decision, NeedKind, TaskArtifact } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, Chip, Textarea, cn, Icon } from "@/design-system/index.ts";
import { XReplyCard } from "@/features/chat/XReplyCard.tsx";
import { copyToClipboard, fireAndForget, formatDayLabel, formatRelativeTime, goalDotVar, todayIsoDay } from "@/features/phase3Data.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { dayDiffFromToday } from "./needsGrouping.ts";

export interface DecisionCardProps {
  taskId: number;
  taskKey?: string;
  title: string;
  projectName?: string | null;
  goalId?: number | null;
  needKind?: NeedKind | null;
  decideBy?: string | null;
  hardBy?: boolean | null;
  asked?: string | null;
  decision: Decision;
  artifacts?: readonly TaskArtifact[] | null;
  submitting?: boolean;
  onSubmitChoice: (choice: string) => Promise<void> | void;
  onMarkXPosted?: (artifactId: number, optionIndex: number) => Promise<void> | void;
  onOpenTask?: () => void;
  onOpenExternal?: (url: string) => void;
  onOpenFile?: (file: { name: string; url: string }) => void;
  compact?: boolean;
}

function needKindMeta(kind: NeedKind | null | undefined): { label: string; tone: "accent" | "info" | "warn" } {
  switch (kind) {
    case "approve":
      return { label: "Approve", tone: "warn" };
    case "do":
      return { label: "Do", tone: "info" };
    case "choose":
    default:
      return { label: "Choose", tone: "accent" };
  }
}

/** Inline decision card supporting structured choice comparisons, quick options, and editable draft replies. */
export function DecisionCard({
  taskId,
  taskKey,
  title,
  projectName,
  goalId,
  needKind,
  decideBy,
  hardBy,
  asked,
  decision,
  artifacts,
  submitting = false,
  onSubmitChoice,
  onMarkXPosted,
  onOpenTask,
  onOpenExternal,
  onOpenFile,
  compact = false,
}: DecisionCardProps) {
  const initialSelected =
    typeof decision.recommend === "number" && decision.recommend >= 0 ? decision.recommend : decision.choices?.length ? 0 : 0;
  const [selectedChoiceIdx, setSelectedChoiceIdx] = useState<number>(initialSelected);
  const [draftText, setDraftText] = useState<string>(decision.draft ?? "");
  const [copiedDraft, setCopiedDraft] = useState(false);

  useEffect(() => {
    setDraftText(decision.draft ?? "");
  }, [decision.draft, taskId]);

  useEffect(() => {
    setSelectedChoiceIdx(typeof decision.recommend === "number" && decision.recommend >= 0 ? decision.recommend : 0);
  }, [decision.recommend, taskId]);

  const kindMeta = needKindMeta(decision.kind ?? needKind);
  const today = todayIsoDay();
  const dayDelta = dayDiffFromToday(decideBy, today);
  const overdue = dayDelta !== null && dayDelta < 0;
  const dueToday = dayDelta === 0;
  const dueTone = overdue || (dueToday && hardBy) ? "danger" : dueToday ? "warn" : "neutral";
  const dayLabel = formatDayLabel(decideBy, today);

  const structuredChoices = decision.choices ?? [];
  const hasStructured = structuredChoices.length > 0;
  const artifactById = new Map((artifacts ?? []).map((a) => [a.id, a]));

  const handleCopyDraft = () => {
    fireAndForget(
      copyToClipboard(draftText).then((ok) => {
        if (ok) {
          setCopiedDraft(true);
          setTimeout(() => setCopiedDraft(false), 1600);
        }
      }),
    );
  };

  return (
    <Card
      elevated
      data-testid={`decision-card-${taskId}`}
      className={cn("overflow-hidden transition-[border-color,box-shadow] duration-150", overdue && "border-[var(--eh-danger)]/45")}
    >
      <CardBody className={cn("flex flex-col gap-3", compact ? "p-3.5" : "p-4")}>
        {/* Card header metadata */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={kindMeta.tone}>{kindMeta.label}</Badge>
              {taskKey && <span className="font-mono text-[11px] font-medium text-[var(--eh-text-faint)]">{taskKey}</span>}
              {projectName && (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--eh-text-muted)]">
                  <span aria-hidden="true" style={{ backgroundColor: goalDotVar(goalId) }} className="h-2 w-2 rounded-full" />
                  <span>{projectName}</span>
                </span>
              )}
              {dayLabel && (
                <Badge tone={dueTone} icon={<Icon name="clock" className="h-3 w-3" aria-hidden="true" />}>
                  {hardBy ? `${dayLabel} · Hard` : dayLabel}
                </Badge>
              )}
              {asked && <span className="text-[11px] text-[var(--eh-text-faint)]">{formatRelativeTime(asked)}</span>}
            </div>

            {onOpenTask ? (
              <button
                type="button"
                onClick={onOpenTask}
                className="group/title flex items-center gap-1 text-left text-[14px] font-semibold leading-snug tracking-[-0.01em] text-[var(--eh-text)] transition-colors hover:text-[var(--eh-accent)] focus-visible:outline-none focus-visible:underline"
              >
                <span className="line-clamp-2">{title}</span>
                <Icon
                  name="arrow-up-right"
                  className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)] opacity-0 transition-opacity group-hover/title:opacity-100"
                  aria-hidden="true"
                />
              </button>
            ) : (
              <h3 className="text-[14px] font-semibold leading-snug tracking-[-0.01em] text-[var(--eh-text)]">{title}</h3>
            )}
          </div>
        </div>

        {/* Question + Context + Brief bullets */}
        <div className="flex flex-col gap-2 rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3 py-2.5">
          <p className="text-[13px] font-medium leading-relaxed text-[var(--eh-text)]">{decision.question}</p>
          {decision.context && <p className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">{decision.context}</p>}
          {decision.brief && decision.brief.length > 0 && (
            <ul className="flex flex-col gap-1 pl-4 text-[12px] leading-relaxed text-[var(--eh-text-muted)] list-disc">
              {decision.brief.map((bullet, idx) => (
                <li key={`${taskId}-brief-${idx}`}>{bullet}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Structured Comparison Choice Cards */}
        {hasStructured ? (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-2.5">
              {structuredChoices.map((choice, idx) => {
                const isRecommended = decision.recommend === idx;
                const isSelected = selectedChoiceIdx === idx;
                const optionValue = decision.options[idx] ?? choice.title ?? choice.label;
                const mediaItems = (choice.media ?? [])
                  .map((id) => artifactById.get(id))
                  .filter((item): item is TaskArtifact => Boolean(item));

                return (
                  <div
                    key={`${taskId}-choice-${idx}`}
                    role="group"
                    aria-label={choice.title ?? choice.label}
                    onClick={() => setSelectedChoiceIdx(idx)}
                    className={cn(
                      "flex cursor-pointer flex-col justify-between gap-2.5 rounded-[10px] border p-3 text-left transition-[border-color,background-color,box-shadow] duration-120",
                      isSelected
                        ? "border-[var(--eh-accent)] bg-[var(--eh-accent-soft)]/50 shadow-[var(--eh-shadow-sm)]"
                        : "border-[var(--eh-border)] bg-[var(--eh-surface)] hover:border-[var(--eh-outline)] hover:bg-[var(--eh-hover)]/45",
                    )}
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-muted)]">
                          {isSelected && <Icon name="check-circle" className="h-3.5 w-3.5 text-[var(--eh-accent)]" aria-hidden="true" />}
                          <span>{choice.label}</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {isRecommended && (
                            <Badge tone="accent" icon={<Icon name="sparkles" className="h-2.5 w-2.5" aria-hidden="true" />}>
                              Recommended
                            </Badge>
                          )}
                          {choice.badge && <Badge tone="neutral">{choice.badge}</Badge>}
                        </div>
                      </div>

                      {choice.title && <div className="text-[13px] font-semibold leading-snug text-[var(--eh-text)]">{choice.title}</div>}
                      {choice.summary && <p className="text-[12px] leading-relaxed text-[var(--eh-text-muted)]">{choice.summary}</p>}

                      {choice.fields && choice.fields.length > 0 && (
                        <dl className="grid grid-cols-1 gap-1 rounded-[7px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/60 px-2.5 py-2 text-[11.5px]">
                          {choice.fields.slice(0, 4).map((field, fIdx) => (
                            <div key={`${taskId}-c-${idx}-f-${fIdx}`} className="flex items-baseline justify-between gap-2">
                              <dt className="shrink-0 text-[var(--eh-text-faint)]">{field.k}</dt>
                              <dd className="truncate font-mono text-[11px] font-medium text-[var(--eh-text)]">{field.v}</dd>
                            </div>
                          ))}
                        </dl>
                      )}

                      {choice.why && (
                        <div className="text-[11.5px] leading-snug text-[var(--eh-text-muted)]">
                          <span className="font-semibold text-[var(--eh-text)]">Why: </span>
                          {choice.why}
                        </div>
                      )}
                      {choice.then && (
                        <div className="text-[11.5px] leading-snug text-[var(--eh-text-muted)]">
                          <span className="font-semibold text-[var(--eh-text)]">Then: </span>
                          {choice.then}
                        </div>
                      )}

                      {mediaItems.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {mediaItems.map((media) => (
                            <Chip
                              key={media.id}
                              label={media.name}
                              leading={<Icon name="file-text" className="h-3 w-3" aria-hidden="true" />}
                              onClick={() => {
                                if (!media.url) return;
                                const isExternalWeb = /^https?:\/\//i.test(media.url) && !media.url.includes("/uploads/");
                                if (!isExternalWeb && onOpenFile) {
                                  onOpenFile({ name: media.name, url: media.url });
                                } else if (onOpenExternal) {
                                  onOpenExternal(media.url);
                                }
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <Button
                      size="sm"
                      variant={isSelected ? "primary" : "secondary"}
                      loading={submitting && isSelected}
                      disabled={submitting}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedChoiceIdx(idx);
                        fireAndForget(onSubmitChoice(optionValue));
                      }}
                    >
                      {isSelected ? `Confirm · ${choice.title ?? choice.label}` : `Pick ${choice.label}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Plain options buttons */
          decision.options.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {decision.options.map((option, idx) => {
                  const isRecommended = decision.recommend === idx || (decision.recommend === undefined && idx === 0);
                  return (
                    <Button
                      key={`${taskId}-opt-${idx}`}
                      size="sm"
                      variant={isRecommended ? "primary" : "secondary"}
                      disabled={submitting}
                      onClick={() => fireAndForget(onSubmitChoice(option))}
                      iconLeft={isRecommended ? <Icon name="check" className="h-3.5 w-3.5" aria-hidden="true" /> : undefined}
                    >
                      {option}
                    </Button>
                  );
                })}
              </div>
              {decision.notes && decision.notes.some(Boolean) && (
                <ul className="flex flex-col gap-0.5 text-[11.5px] text-[var(--eh-text-muted)]">
                  {decision.options.map((opt, idx) => {
                    const note = decision.notes?.[idx];
                    if (!note) return null;
                    return (
                      <li key={`${taskId}-note-${idx}`}>
                        <span className="font-medium text-[var(--eh-text)]">{opt}: </span>
                        {note}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )
        )}

        {/* Interactive X Post Reply Cards */}
        {artifacts
          ?.filter((art) => Boolean(art.x))
          .map((art) => (
            <XReplyCard
              key={`x-card-${art.id}`}
              artifact={art}
              compact={compact}
              onOpenExternal={(url) => {
                if (onOpenExternal) onOpenExternal(url);
                else
                  getDesktopBridge()
                    .shell.openExternal(url)
                    .catch(() => undefined);
              }}
              onMarkPosted={onMarkXPosted}
            />
          ))}

        {/* Editable Draft Reply Panel */}
        {typeof decision.draft === "string" && (
          <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-faint)]">
                Editable draft reply
              </span>
              <div className="flex items-center gap-1">
                {draftText !== decision.draft && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDraftText(decision.draft ?? "")}
                    iconLeft={<Icon name="rotate-ccw" className="h-3 w-3" aria-hidden="true" />}
                  >
                    Reset
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleCopyDraft}
                  iconLeft={
                    copiedDraft ? (
                      <Icon name="check" className="h-3 w-3 text-[var(--eh-success)]" />
                    ) : (
                      <Icon name="copy" className="h-3 w-3" />
                    )
                  }
                >
                  {copiedDraft ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
            <Textarea
              aria-label={`Draft reply for ${title}`}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={3}
              maxRows={8}
              disabled={submitting}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                size="sm"
                variant="primary"
                loading={submitting}
                disabled={submitting || !draftText.trim()}
                iconLeft={<Icon name="send" className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => fireAndForget(onSubmitChoice(draftText.trim()))}
              >
                Send edited draft
              </Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
