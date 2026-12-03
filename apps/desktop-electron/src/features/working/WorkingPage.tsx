import {
  Activity,
  ChevronDown,
  ChevronRight,
  CircleUser,
  CircleX,
  ExternalLink,
  Frame,
  Network,
  RefreshCw,
  Search,
  Settings,
  Settings2,
  Square,
  SquareTerminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Job, JobsPage } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, Dialog, EmptyState, Input, SegmentedControl, cn, useToast } from "@/design-system/index.ts";
import { PREVIEW_JOBS } from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

function formatDurationSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${d}d ${remH}h` : `${d}d`;
}

function formatSinceSpan(iso: string | null | undefined, endIso?: string | null): string | null {
  if (!iso) return null;
  const start = new Date(iso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return formatDurationSeconds((end - start) / 1000);
}

function jobTaskRef(job: Job): { id: number; title: string } | null {
  if (job.task && typeof job.task === "object") {
    return { id: job.task.id, title: job.task.title };
  }
  if (typeof job.task === "number") {
    return { id: job.task, title: job.taskTitle ?? `Task #${job.task}` };
  }
  return null;
}

function JobIcon({ kind, state }: { kind?: string; state: string }) {
  if (state === "failed") return <CircleX className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" />;
  const live = state === "running" || state === "starting";
  const color = live ? "text-[var(--eh-info)]" : "text-[var(--eh-text-muted)]";
  switch (kind) {
    case "worker":
      return <CircleUser className={cn("h-4 w-4 shrink-0", color)} />;
    case "session":
      return <SquareTerminal className={cn("h-4 w-4 shrink-0", color)} />;
    case "server":
      return <Network className={cn("h-4 w-4 shrink-0", color)} />;
    case "service":
      return <Settings2 className={cn("h-4 w-4 shrink-0", color)} />;
    case "launchd":
      return <Frame className={cn("h-4 w-4 shrink-0", color)} />;
    default:
      return <Settings className={cn("h-4 w-4 shrink-0", color)} />;
  }
}

/** Active workers, runner sessions, detached systemd/launchd units, and background jobs with quick open/stop controls. */
export function WorkingPage() {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [page, setPage] = useState<JobsPage | null>(() => (connectionMode === "preview" ? PREVIEW_JOBS : null));
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "worker" | "session" | "unit">("all");
  const [servicesOpen, setServicesOpen] = useState(false);
  const [confirmJob, setConfirmJob] = useState<{ job: Job; action: "stop" | "clear" } | null>(null);
  const [acting, setActing] = useState(false);

  const loadJobs = useCallback(
    async (fresh = false) => {
      const client = store.getState().getClient();
      if (!client || connectionMode === "preview") {
        setPage((prev) => (connectionMode === "preview" ? (prev ?? PREVIEW_JOBS) : prev));
        setProblem(null);
        return;
      }
      try {
        const res = await client.listJobs(undefined, { fresh });
        setPage(res);
        setProblem(null);
      } catch (err) {
        setProblem(err instanceof Error ? err.message : "Couldn't read background jobs");
      }
    },
    [connectionMode, store],
  );

  useEffect(() => {
    loadJobs().catch(() => undefined);
    if (connectionMode === "preview") return undefined;
    const id = setInterval(() => {
      loadJobs().catch(() => undefined);
    }, 10_000);
    return () => clearInterval(id);
  }, [loadJobs, connectionMode]);

  const { workJobs, serviceJobs, failedCount, runningCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const raw = (page?.jobs ?? []).filter((job) => {
      if (kindFilter === "worker" && job.kind !== "worker") return false;
      if (kindFilter === "session" && job.kind !== "session") return false;
      if (kindFilter === "unit" && job.kind !== "launchd" && job.kind !== "service" && job.kind !== "server") return false;
      if (!q) return true;
      return `${job.title ?? ""} ${job.name ?? ""} ${job.command ?? ""} ${job.place ?? job.machine ?? ""}`.toLowerCase().includes(q);
    });

    const isQuiet = (j: Job) => j.kind === "service" || j.kind === "server";
    const work = raw
      .filter((j) => j.state === "failed" || !isQuiet(j))
      .sort((a, b) => Number(b.state === "failed") - Number(a.state === "failed"));
    const services = raw.filter((j) => j.state !== "failed" && isQuiet(j));
    const failed = work.filter((j) => j.state === "failed").length;
    const running = (page?.jobs ?? []).filter((j) => j.state === "running" || j.state === "starting").length;

    return { workJobs: work, serviceJobs: services, failedCount: failed, runningCount: running };
  }, [page?.jobs, query, kindFilter]);

  const activeWorkers = useMemo(
    () => (state?.working ?? []).filter((w) => w.state === "working" || w.state === "running"),
    [state?.working],
  );

  const executeJobAction = async (job: Job, action: "stop" | "clear") => {
    setActing(true);
    try {
      const client = store.getState().getClient();
      if (!client || connectionMode === "preview") {
        setPage((prev) =>
          prev
            ? {
                ...prev,
                jobs:
                  action === "clear"
                    ? prev.jobs.filter((j) => j.id !== job.id)
                    : prev.jobs.map((j) => (j.id === job.id ? { ...j, state: "ended", ended: new Date().toISOString(), stop: false } : j)),
              }
            : prev,
        );
        pushToast({ title: action === "stop" ? `Stopped ${job.name ?? job.id}` : `Cleared ${job.name ?? job.id}`, tone: "info" });
      } else {
        if (action === "stop") await client.stopJob({ id: job.id, machine: job.machine, action: "stop" });
        else await client.clearJob(job.id);
        await loadJobs(true);
        pushToast({ title: action === "stop" ? "Job stopped" : "Job cleared", tone: "success" });
      }
      setConfirmJob(null);
    } catch (err) {
      pushToast({ title: "Action failed", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    } finally {
      setActing(false);
    }
  };

  const renderJobRow = (job: Job) => {
    const failed = job.state === "failed";
    const live = job.state === "running" || job.state === "starting";
    const taskRef = jobTaskRef(job);
    const span = formatSinceSpan(job.since, failed || !live ? job.ended : null);
    const activity = job.last ?? job.file;

    return (
      <div
        key={job.id}
        data-testid={`job-row-${job.id}`}
        className={cn(
          "flex items-start justify-between gap-3 rounded-[10px] border px-3.5 py-2.5 transition-colors",
          failed
            ? "border-[var(--eh-danger)]/35 bg-[var(--eh-danger-soft)]"
            : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:bg-[var(--eh-hover)]",
        )}
      >
        <button
          type="button"
          onClick={() => store.getState().navigate({ kind: "job", jobId: job.id })}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <span className="mt-0.5">
            <JobIcon kind={job.kind} state={job.state} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[13.5px] font-semibold text-[var(--eh-text)]">{job.title ?? job.name ?? job.id}</span>
              {job.what && <Badge tone={failed ? "danger" : live ? "info" : "neutral"}>{job.what}</Badge>}
              {taskRef && (
                <Badge tone="neutral" variant="outline">
                  E-{taskRef.id} · {taskRef.title}
                </Badge>
              )}
            </div>
            {activity && (
              <div className="mt-0.5 truncate text-[12px] text-[var(--eh-text-muted)]">
                {activity.from === "file" ? "File: " : ""}
                {activity.text}
              </div>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums text-[var(--eh-text-faint)]">
              <span className={cn(failed && "font-semibold text-[var(--eh-danger-text)]")}>
                {failed
                  ? `Failed${job.exit ? ` · ${job.exit}` : ""}`
                  : live
                    ? `Running ${span ?? ""}`
                    : `Ended${span ? ` · ran ${span}` : ""}`}
              </span>
              {job.cpu !== null && job.cpu !== undefined && <span>· CPU {Math.round(job.cpu)}%</span>}
              {job.memory ? <span>· {(job.memory / (1024 * 1024 * 1024)).toFixed(2)} GB</span> : null}
              <span>· {job.place ?? job.machine ?? "Hut"}</span>
              {job.ports.length > 0 && <span>· ports {job.ports.join(", ")}</span>}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Open ${job.title ?? job.id}`}
            iconLeft={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => store.getState().navigate({ kind: "job", jobId: job.id })}
          >
            Open
          </Button>
          {job.stop && (
            <Button
              size="sm"
              variant="danger"
              iconLeft={<Square className="h-3 w-3" />}
              onClick={() => setConfirmJob({ job, action: "stop" })}
            >
              Stop
            </Button>
          )}
          {job.clear && (
            <Button size="sm" variant="secondary" onClick={() => setConfirmJob({ job, action: "clear" })}>
              Clear
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div data-testid="working-page" className="flex flex-1 flex-col overflow-y-auto bg-[var(--eh-surface)] px-6 py-5">
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--eh-text)]">Working &amp; Background Jobs</h1>
            <p className="text-[12.5px] text-[var(--eh-text-muted)]">
              {runningCount} running{failedCount > 0 ? ` · ${failedCount} failed` : ""}
              {connectionMode !== "preview" ? " · live, every 10 s" : " · preview"}
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => {
              loadJobs(true).catch(() => undefined);
            }}
          >
            Refresh
          </Button>
        </div>

        {/* Active Task Workers */}
        {activeWorkers.length > 0 && (
          <Card>
            <CardBody className="flex flex-col gap-2 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
                Active Task Workers ({activeWorkers.length})
              </div>
              {activeWorkers.map((w) => (
                <div key={w.id} className="flex items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 hover:bg-[var(--eh-hover)]">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[var(--eh-text)]">{w.title}</div>
                    <div className="truncate text-[11.5px] text-[var(--eh-text-muted)]">
                      {w.line ?? w.progress ?? w.state}
                      {w.machine ? ` · ${w.machine}` : ""}
                    </div>
                  </div>
                  {w.task && (
                    <Button size="sm" variant="ghost" onClick={() => store.getState().navigate({ kind: "task", taskId: w.task! })}>
                      Open Task
                    </Button>
                  )}
                </div>
              ))}
            </CardBody>
          </Card>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            aria-label="Filter job kind"
            size="sm"
            value={kindFilter}
            onChange={setKindFilter}
            options={[
              { value: "all", label: "All" },
              { value: "worker", label: "Workers" },
              { value: "session", label: "Sessions" },
              { value: "unit", label: "Systemd / Units" },
            ]}
          />
          <div className="w-[240px]">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onClear={() => setQuery("")}
              placeholder="Filter jobs, commands, huts…"
              inputSize="sm"
              leading={<Search className="h-3.5 w-3.5" />}
            />
          </div>
        </div>

        {workJobs.length === 0 && serviceJobs.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5 text-[var(--eh-accent)]" />}
            title="No background jobs running"
            description={problem ?? "Active workers, coding sessions, and systemd units will appear here."}
          />
        ) : (
          <div className="flex flex-col gap-2.5">
            {workJobs.map(renderJobRow)}

            {serviceJobs.length > 0 && (
              <div className="mt-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setServicesOpen((v) => !v)}
                  className="flex w-full items-center justify-between text-left text-[12.5px] font-medium text-[var(--eh-text)]"
                >
                  <span>Services · {serviceJobs.length} (Always on: servers, feeds, listeners)</span>
                  {servicesOpen ? (
                    <ChevronDown className="h-4 w-4 text-[var(--eh-text-faint)]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[var(--eh-text-faint)]" />
                  )}
                </button>
                {servicesOpen && <div className="mt-2.5 flex flex-col gap-2">{serviceJobs.map(renderJobRow)}</div>}
              </div>
            )}
          </div>
        )}

        {problem && (
          <div className="rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12px] text-[var(--eh-danger-text)]">{problem}</div>
        )}
      </div>

      <Dialog
        open={Boolean(confirmJob)}
        onOpenChange={(open) => {
          if (!open) setConfirmJob(null);
        }}
        size="sm"
        title={
          confirmJob?.action === "stop"
            ? `Stop ${confirmJob.job.name ?? confirmJob.job.id}?`
            : `Clear ${confirmJob?.job.name ?? confirmJob?.job.id ?? ""}?`
        }
        description={
          confirmJob?.action === "stop"
            ? "This process ends immediately on its hut and cannot be undone."
            : "This failed job stays stopped and is only removed from the active list."
        }
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmJob(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={confirmJob?.action === "stop" ? "danger" : "primary"}
              loading={acting}
              onClick={() => {
                if (confirmJob) executeJobAction(confirmJob.job, confirmJob.action).catch(() => undefined);
              }}
            >
              {confirmJob?.action === "stop" ? "Stop it" : "Clear"}
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] font-mono text-[var(--eh-text-muted)]">{confirmJob?.job.command ?? confirmJob?.job.id}</p>
      </Dialog>
    </div>
  );
}
