import { useMemo, useState } from "react";
import type { Approval, Decision, Issue, NeedKind, Project, WorkRow } from "@/api/types.ts";
import { Badge, Chip, EmptyState, Input, Section, SegmentedControl, cn, useToast, Icon } from "@/design-system/index.ts";
import {
  PREVIEW_APPROVALS,
  PREVIEW_DECISIONS_BY_TASK,
  PREVIEW_ISSUES,
  PREVIEW_NEEDS_WORK,
  goalDotVar,
  todayIsoDay,
  usePhase3Client,
} from "@/features/phase3Data.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { DecisionCard } from "./DecisionCard.tsx";
import { groupNeedsByProject, groupNeedsByUrgency } from "./needsGrouping.ts";

const EMPTY_WORKING: readonly WorkRow[] = [];
const EMPTY_ISSUES: readonly Issue[] = [];
const EMPTY_PROJECTS: readonly Project[] = [];
const EMPTY_APPROVALS: readonly Approval[] = [];

type GroupingMode = "urgency" | "project";
type LayoutMode = "board" | "list";
type KindFilter = "all" | NeedKind;

export interface NeedsYouPageProps {
  onOpenExternal: (url: string) => void;
}

function buildFallbackDecision(row: WorkRow, issue: Issue | undefined, previewDecision: Decision | undefined): Decision {
  if (issue?.decision) return issue.decision;
  if (previewDecision) return previewDecision;
  return {
    question: row.action ?? row.ask ?? row.last ?? row.title,
    kind: row.need ?? "choose",
    options: row.options && row.options.length > 0 ? row.options : ["Approve", "Hold"],
    asked: row.asked ?? row.at ?? null,
    checked: row.checked ?? null,
    draft: row.draft ? (row.last ?? "") : null,
  };
}

/** Needs You board grouped by urgency or project with inline decision cards and top Approvals summary banner. */
export function NeedsYouPage({ onOpenExternal }: NeedsYouPageProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const connectionMode = useWorkspace((s) => s.connectionMode);
  const storeWorking = useWorkspace((s) => s.state?.working ?? EMPTY_WORKING);
  const storeIssues = useWorkspace((s) => s.state?.issues ?? EMPTY_ISSUES);
  const storeProjects = useWorkspace((s) => s.state?.projects ?? EMPTY_PROJECTS);
  const storeApprovals = useWorkspace((s) => s.state?.approvals ?? EMPTY_APPROVALS);

  const [grouping, setGrouping] = useState<GroupingMode>("urgency");
  const [layout, setLayout] = useState<LayoutMode>("board");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [search, setSearch] = useState("");
  const [goneTaskIds, setGoneTaskIds] = useState<Set<number>>(() => new Set());
  const [submittingIds, setSubmittingIds] = useState<Set<number>>(() => new Set());
  const [postedXByArtifact, setPostedXByArtifact] = useState<Record<number, number>>({});

  const isPreview = connectionMode === "preview";
  const allProjects = storeProjects;

  const workingRows = useMemo(() => {
    const raw = isPreview && storeWorking.length === 0 ? PREVIEW_NEEDS_WORK : storeWorking;
    if (raw.length > 0) {
      return raw.filter((row) => row.kind === "task" && (row.state === "needs_you" || Boolean(row.need)));
    }
    // Synthesize rows from waiting issues when /api/state only provides issues
    const issuesSource = isPreview && storeIssues.length <= 2 ? PREVIEW_ISSUES : storeIssues;
    return issuesSource
      .filter((iss) => iss.status === "waiting" && (iss.decision || iss.action))
      .map<WorkRow>((iss) => ({
        id: `issue-${iss.id}`,
        kind: "task",
        task: iss.id,
        title: iss.title,
        pid: iss.pid ?? null,
        area: iss.area ?? null,
        who: iss.owner,
        state: "needs_you",
        action: iss.action ?? iss.decision?.question ?? null,
        ask: iss.decision?.question ?? iss.action ?? null,
        options: iss.decision?.options ?? null,
        draft: typeof iss.decision?.draft === "string",
        need: iss.decision?.kind ?? "choose",
        asked: iss.decision?.asked ?? iss.updated,
        decideBy: iss.decideBy ?? iss.due ?? null,
        hardBy: iss.hardDeadline ?? iss.hard ?? null,
      }));
  }, [isPreview, storeIssues, storeWorking]);

  const issueById = useMemo(() => {
    const source = isPreview ? [...PREVIEW_ISSUES, ...storeIssues] : storeIssues;
    return new Map(source.map((iss) => [iss.id, iss]));
  }, [isPreview, storeIssues]);

  const projectById = useMemo(() => new Map(allProjects.map((p) => [p.id, p])), [allProjects]);

  const approvalsSummary = useMemo(() => {
    const source = isPreview && storeApprovals.length === 0 ? PREVIEW_APPROVALS : storeApprovals;
    const pending = source.filter((a) => a.state === "pending");
    const yours = pending.filter((a) => a.waitsOnOwner !== false);
    return { total: pending.length, yours: yours.length, others: pending.length - yours.length };
  }, [isPreview, storeApprovals]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workingRows.filter((row) => {
      const taskId = row.task ?? -1;
      if (taskId > 0 && goneTaskIds.has(taskId)) return false;
      if (kindFilter !== "all" && (row.need ?? "choose") !== kindFilter) return false;
      if (!q) return true;
      const iss = taskId > 0 ? issueById.get(taskId) : undefined;
      const haystack = `${row.title} ${iss?.key ?? ""} ${row.action ?? ""} ${row.ask ?? ""} ${iss?.project ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [goneTaskIds, issueById, kindFilter, search, workingRows]);

  const today = todayIsoDay();
  const urgencyGrouped = useMemo(() => groupNeedsByUrgency(visibleRows, today), [today, visibleRows]);
  const projectGrouped = useMemo(() => groupNeedsByProject(visibleRows, allProjects, today), [allProjects, today, visibleRows]);

  const laterRows = grouping === "urgency" ? urgencyGrouped.later : projectGrouped.later;
  const activeCount =
    (grouping === "urgency"
      ? urgencyGrouped.buckets.reduce((sum, b) => sum + b.rows.length, 0)
      : projectGrouped.groups.reduce((sum, g) => sum + g.rows.length, 0)) + approvalsSummary.yours;

  const handleSubmitDecision = async (taskId: number, rowTitle: string, choice: string) => {
    setSubmittingIds((prev) => new Set(prev).add(taskId));
    setGoneTaskIds((prev) => new Set(prev).add(taskId));

    try {
      if (client) {
        await client.applySettings({ taskDecide: taskId, choice });
        await store.getState().refreshRoomState();
      }
      pushToast({
        tone: "success",
        title: "Decision submitted",
        description: `${rowTitle}: "${choice.slice(0, 72)}${choice.length > 72 ? "…" : ""}"`,
        action: isPreview
          ? {
              label: "Undo",
              onClick: () => {
                setGoneTaskIds((prev) => {
                  const next = new Set(prev);
                  next.delete(taskId);
                  return next;
                });
              },
            }
          : undefined,
      });
    } catch (err: unknown) {
      setGoneTaskIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
      pushToast({
        tone: "danger",
        title: "Could not submit decision",
        description: err instanceof Error ? err.message : "Server refused the decision.",
      });
    } finally {
      setSubmittingIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }
  };

  const handleMarkXPosted = async (artifactId: number, optionIndex: number) => {
    if (client) {
      await client.applySettings({ xPosted: artifactId, option: optionIndex });
      await store.getState().refreshRoomState();
      return;
    }
    setPostedXByArtifact((prev) => ({ ...prev, [artifactId]: optionIndex }));
  };

  const renderCard = (row: WorkRow) => {
    const taskId = row.task ?? 0;
    const iss = taskId > 0 ? issueById.get(taskId) : undefined;
    const projName = row.pid ? projectById.get(row.pid)?.name : iss?.project;
    const decision = buildFallbackDecision(row, iss, isPreview ? PREVIEW_DECISIONS_BY_TASK[taskId] : undefined);
    const artifacts = iss?.artifacts?.map((art) => {
      const localChoice = postedXByArtifact[art.id];
      if (typeof localChoice === "number" && art.x && !art.x.posted) {
        return {
          ...art,
          x: {
            ...art.x,
            posted: { option: localChoice, text: art.x.replies[localChoice]?.text ?? "", at: new Date().toISOString() },
          },
        };
      }
      return art;
    });
    return (
      <DecisionCard
        key={row.id}
        taskId={taskId}
        taskKey={iss?.key}
        title={row.title}
        projectName={projName}
        goalId={iss?.goal}
        needKind={row.need}
        decideBy={row.decideBy}
        hardBy={row.hardBy}
        asked={row.asked ?? row.at}
        decision={decision}
        artifacts={artifacts}
        submitting={submittingIds.has(taskId)}
        onOpenTask={() => {
          if (taskId > 0) store.getState().navigate({ kind: "task", taskId });
        }}
        onOpenExternal={onOpenExternal}
        onOpenFile={(file) => store.getState().openFileViewer({ name: file.name, url: file.url, kind: "file", path: file.url }, "modal")}
        onSubmitChoice={(choice) => handleSubmitDecision(taskId, row.title, choice)}
        onMarkXPosted={handleMarkXPosted}
        compact={layout === "board"}
      />
    );
  };

  const groups =
    grouping === "urgency"
      ? urgencyGrouped.buckets.map((b) => ({
          id: b.key,
          title: b.label,
          dotColor: b.key === "today" ? "var(--eh-danger)" : b.key === "week" ? "var(--eh-accent)" : "var(--eh-text-faint)",
          rows: b.rows,
        }))
      : projectGrouped.groups.map((g) => ({
          id: g.projectId ? `proj-${g.projectId}` : "proj-other",
          title: g.name,
          dotColor: g.projectId ? goalDotVar(projectById.get(g.projectId)?.goal) : "var(--eh-text-faint)",
          rows: g.rows,
        }));

  return (
    <div data-testid="needs-you-page" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]">
      {/* Page Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--eh-text)]">Needs You</h1>
          <Badge tone={activeCount > 0 ? "accent" : "neutral"} dot={activeCount > 0}>
            {activeCount} waiting
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-56">
            <Input
              inputSize="sm"
              aria-label="Filter asks"
              placeholder="Filter asks or projects…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch("")}
              leading={<Icon name="search" className="h-3.5 w-3.5" aria-hidden="true" />}
            />
          </div>

          <SegmentedControl
            size="sm"
            aria-label="Group asks by"
            value={grouping}
            onChange={setGrouping}
            options={[
              { value: "urgency", label: "Urgency", icon: <Icon name="list-filter" className="h-3 w-3" aria-hidden="true" /> },
              { value: "project", label: "Project", icon: <Icon name="folder-kanban" className="h-3 w-3" aria-hidden="true" /> },
            ]}
          />

          <SegmentedControl
            size="sm"
            aria-label="Board or list layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: "board", label: "Board", icon: <Icon name="layout-grid" className="h-3 w-3" aria-hidden="true" /> },
              { value: "list", label: "List", icon: <Icon name="rows" className="h-3 w-3" aria-hidden="true" /> },
            ]}
          />
        </div>
      </div>

      {/* Kind filter strip */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/40 px-6 py-2">
        {(
          [
            { id: "all", label: "All asks" },
            { id: "approve", label: "Approve" },
            { id: "choose", label: "Choose" },
            { id: "do", label: "Do" },
          ] as const
        ).map((item) => (
          <Chip key={item.id} label={item.label} selected={kindFilter === item.id} onClick={() => setKindFilter(item.id)} />
        ))}
      </div>

      {/* Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[1260px] flex-col gap-5">
          {/* Pending Approvals Summary Banner */}
          {approvalsSummary.total > 0 && (
            <button
              type="button"
              data-testid="needs-approvals-banner"
              onClick={() => store.getState().navigate({ kind: "approvals" })}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-[12px] border px-4 py-3 text-left transition-[background-color,border-color,box-shadow] duration-120",
                "hover:bg-[var(--eh-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--eh-accent)]",
                approvalsSummary.yours > 0
                  ? "border-[var(--eh-danger)]/45 bg-[var(--eh-danger-soft)]/50"
                  : "border-[var(--eh-border)] bg-[var(--eh-surface-raised)]",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px]",
                    approvalsSummary.yours > 0
                      ? "bg-[var(--eh-danger-soft)] text-[var(--eh-danger)]"
                      : "bg-[var(--eh-surface)] text-[var(--eh-text-muted)]",
                  )}
                >
                  <Icon name="shield-alert" className="h-4.5 w-4.5" aria-hidden="true" />
                </div>
                <div className="flex min-w-0 flex-col">
                  <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--eh-text)]">
                    <span>Approvals · {approvalsSummary.yours} wait on you</span>
                    {approvalsSummary.others > 0 && (
                      <span className="text-[12px] font-normal text-[var(--eh-text-muted)]">
                        (+{approvalsSummary.others} pending another approver)
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[12px] text-[var(--eh-text-muted)]">
                    Inspect exact agent payloads, file SHA-256 digests, and payment amounts before authorizing.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[12.5px] font-medium text-[var(--eh-accent)]">
                <span>Review</span>
                <Icon name="chevron-right" className="h-4 w-4" aria-hidden="true" />
              </div>
            </button>
          )}

          {/* Main Board / List */}
          {groups.length === 0 ? (
            laterRows.length === 0 ? (
              <EmptyState
                icon={
                  approvalsSummary.yours > 0 ? <Icon name="inbox" className="h-5 w-5" /> : <Icon name="check-circle" className="h-5 w-5" />
                }
                title={search || kindFilter !== "all" ? "No asks match your filter" : "Nothing waiting on you"}
                description={
                  search || kindFilter !== "all"
                    ? "Try clearing your filter query or checking the folded Later section."
                    : "Decisions, draft approvals, and blocked worker asks will surface here as soon as an agent needs input."
                }
              />
            ) : null
          ) : layout === "board" ? (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] items-start gap-4">
              {groups.map((group) => (
                <div
                  key={group.id}
                  data-testid={`needs-group-${group.id}`}
                  className="flex flex-col gap-3 rounded-[14px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/45 p-3"
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" style={{ backgroundColor: group.dotColor }} className="h-2.5 w-2.5 shrink-0 rounded-full" />
                      <h2 className="truncate text-[12.5px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-muted)]">
                        {group.title}
                      </h2>
                    </div>
                    <Badge tone="neutral">{group.rows.length}</Badge>
                  </div>
                  <div className="flex flex-col gap-3">{group.rows.map(renderCard)}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
              {groups.map((group) => (
                <Section
                  key={group.id}
                  data-testid={`needs-section-${group.id}`}
                  title={group.title}
                  count={group.rows.length}
                  collapsible
                  defaultExpanded
                >
                  <div className="flex flex-col gap-3 pt-1">{group.rows.map(renderCard)}</div>
                </Section>
              ))}
            </div>
          )}

          {/* Folded Later section */}
          {laterRows.length > 0 && (
            <div className="rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/35 p-3">
              <Section
                title="Later"
                count={laterRows.length}
                collapsible
                defaultExpanded={false}
                action={
                  <span className="text-[11.5px] text-[var(--eh-text-faint)]">&gt;30d out or in a paused project — waits quietly</span>
                }
              >
                <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3 pt-2">{laterRows.map(renderCard)}</div>
              </Section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
