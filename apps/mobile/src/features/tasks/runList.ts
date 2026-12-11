import type { Issue, RunInfo, RunnerSession } from "@/api";
import { daysFromToday, parseInstant, relative, shortDate, span, weekdayClock } from "@/format/time";
import { shortTitle } from "@/features/sessions/sessionList";
import { isOpen } from "./model";
import { runStatus } from "./taskPage";

// Every run of work on a task's page while the server keeps plans, listed under Sessions whether or not anything runs
// now: each one's state, who ran it and on which account, when it started and ended, and what opening it shows (its
// session's transcript, a worker's too, else a sheet with what it was asked and what it answered). The head's session
// at work covers a live worker run, and a task with nothing behind it says so rather than "working".

/** What the head says of an open task with nothing behind it. */
export const NO_ONE = "No one is on it";

/** What Start it sends the task. */
export const START_IT = "Start it";

export type RunPhase = "running" | "finished" | "stopped" | "failed" | "lost";

export const phaseWords: Record<RunPhase, string> = {
  running: "Running",
  finished: "Finished",
  stopped: "Stopped",
  failed: "Failed",
  lost: "Lost",
};

/**
 * A process is behind it now: the server says so, or (an older server, which doesn't) it has no end and the task's open
 * run is its thread.
 */
export function isLiveRun(run: RunInfo, task: Issue): boolean {
  if (run.live) return true;
  const state = task.live?.state;
  const open = state === "running" || state === "queued" ? task.live?.run : null;
  return run.ended == null && run.outcome == null && open != null && open.session == null && open.thread === run.thread;
}

/** Where a run stands: running, finished, stopped, failed, or lost (nothing was behind it any more, or its end was never heard). */
export function runPhase(run: RunInfo, task: Issue): RunPhase {
  if (isLiveRun(run, task)) return "running";
  const outcome = run.outcome?.toLowerCase();
  if (outcome === "lost") return "lost";
  if (outcome && ["stopped", "canceled", "cancelled", "killed", "interrupted"].includes(outcome)) return "stopped";
  if (outcome && ["failed", "error", "errored"].includes(outcome)) return "failed";
  if (outcome || run.ended != null) return "finished";
  return "lost";
}

export type RunOpens = { kind: "session"; id: string } | { kind: "sheet" };

/** What opening a run shows: its session's transcript, as the server names it or (an older server) as the page lists it; else its sheet. */
export function runOpens(run: RunInfo, sessions: readonly RunnerSession[]): RunOpens {
  if (run.session) return { kind: "session", id: run.session };
  const listed = run.thread ? sessions.find((s) => s.id === run.thread) : undefined;
  return listed ? { kind: "session", id: listed.id } : { kind: "sheet" };
}

const isWorkerRun = (run: RunInfo): boolean => run.kind === "worker" || (run.session?.startsWith("w-") ?? false);

/** Who ran it: OpenSecond's worker, else its session's (or thread's) title. */
export function runWho(run: RunInfo, sessions: readonly RunnerSession[]): string {
  if (isWorkerRun(run)) return "OpenSecond's worker";
  const listed = run.thread ? sessions.find((s) => s.id === run.thread) : undefined;
  if (listed) return listed.place ? `${shortTitle(listed.title)} on ${listed.place}` : shortTitle(listed.title);
  return run.title?.trim() ? shortTitle(run.title) : "A turn of work";
}

/** When it started and ended: "Mon 14:05 → Mon 14:40 · 35 min"; one that is over but whose end was never heard says so, not "so far". */
export function runTimes(run: RunInfo, phase: RunPhase, now: Date = new Date()): string {
  const start = parseInstant(run.started);
  const end = parseInstant(run.ended);
  if (start && end) return `${weekdayClock(start)} → ${weekdayClock(end)} · ${span(start, end)}`;
  if (start)
    return phase === "running"
      ? `Started ${weekdayClock(start)} · ${span(start, now)} so far`
      : `Started ${weekdayClock(start)} · no end heard`;
  if (end) return weekdayClock(end);
  const sent = parseInstant(run.requested);
  return sent ? `Sent ${weekdayClock(sent)}${phase === "running" ? " · queued" : ""}` : phase === "running" ? "Queued" : "Never started";
}

export interface RunRow {
  run: RunInfo;
  phase: RunPhase;
  who: string;
  /** Its state, account, when it started and ended. */
  line: string;
  opens: RunOpens;
  /** It ran in a runner's session, which can move to another task. */
  movable: boolean;
}

/** The task's runs as the Sessions list shows them, newest first; turns rebuilt from an older server's history aren't listed. */
export function runRows(task: Issue, runs: readonly RunInfo[], sessions: readonly RunnerSession[], now: Date = new Date()): RunRow[] {
  return runs
    .filter((run) => run.id > 0)
    .map((run) => {
      const phase = runPhase(run, task);
      const opens = runOpens(run, sessions);
      const line = [phaseWords[phase], run.account?.trim() || null, runTimes(run, phase, now), run.imported ? "imported" : null]
        .filter(Boolean)
        .join(" · ");
      return { run, phase, who: runWho(run, sessions), line, opens, movable: opens.kind === "session" && opens.id.startsWith("r-") };
    });
}

/** A day as the Sessions line says it: "today", "yesterday", "27 Nov". */
function day(at: Date, now: Date): string {
  const days = daysFromToday(at, now);
  return days === 0 ? "today" : days === -1 ? "yesterday" : shortDate(at);
}

/** The Sessions line: "2 · 1 running", "2 · last finished 27 Nov"; null with no run. */
export function sessionsLine(rows: readonly RunRow[], now: Date = new Date()): string | null {
  if (rows.length === 0) return null;
  const running = rows.filter((r) => r.phase === "running").length;
  if (running > 0) return `${rows.length} · ${running} running`;
  const ends = rows.flatMap((r) => {
    const end = parseInstant(r.run.ended);
    return end ? [end.getTime()] : [];
  });
  return ends.length > 0 ? `${rows.length} · last finished ${day(new Date(Math.max(...ends)), now)}` : `${rows.length}`;
}

/** The task's sessions no run names, so a session moved onto it still shows. */
export function unlistedSessions(rows: readonly RunRow[], sessions: readonly RunnerSession[]): RunnerSession[] {
  const named = new Set(rows.flatMap((r) => (r.opens.kind === "session" ? [r.opens.id] : [])));
  return sessions.filter((s) => !named.has(s.id));
}

/** The worker run at work when no runner session runs: its transcript and "started 5 min ago", from the page's live runs or the task's open run. */
export function workerAtWork(task: Issue, runs: readonly RunInfo[], now: Date = new Date()): { session: string; line: string } | null {
  const fromPage = runs.find((r) => r.live && isWorkerRun(r) && r.session);
  const live = task.live;
  const open = live?.run && live.run.worker && live.run.session && (live.state === "running" || live.state === "queued") ? live.run : null;
  const session = fromPage?.session ?? open?.session;
  if (!session) return null;
  const started = parseInstant(fromPage ? fromPage.started : open?.started);
  return { session, line: ["OpenSecond's worker", started ? `started ${relative(started, now)}` : null].filter(Boolean).join(" · ") };
}

/** An open task with nothing behind it: "No one is on it", with Start it. */
export const noOneOnIt = (task: Issue): boolean => task.live?.state === "stalled" && isOpen(task) && task.status !== "waiting";

/** A run's sheet, when the server keeps no transcript of it: its facts, what it was asked, its answer, its STATUS. */
export interface RunSheet {
  title: string;
  facts: string;
  outcome: string | null;
  asked: string | null;
  answer: string | null;
  status: string | null;
  why: string;
}

export function runSheet(run: RunInfo, task: Issue, sessions: readonly RunnerSession[], now: Date = new Date()): RunSheet {
  const phase = runPhase(run, task);
  return {
    title: `${runWho(run, sessions)} · ${phaseWords[phase]}`,
    facts: [phaseWords[phase], run.account?.trim() ? `on ${run.account.trim()}` : null, runTimes(run, phase, now)]
      .filter(Boolean)
      .join(" · "),
    outcome: run.outcome || null,
    asked: run.asked?.trim() || null,
    answer: run.answer?.trim() || null,
    status: runStatus(run.status)?.text ?? null,
    why: run.imported ? "It came from an import, so this server has no transcript of it." : "This server keeps no transcript of it.",
  };
}
