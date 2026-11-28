import type { Issue, RunnerSession, TaskLive } from "@/api";
import { isRunning, shortTitle } from "@/features/sessions/sessionList";
import { parseInstant } from "@/format/time";

// A task's live state in the words its row and head use: which session or worker runs it now, what it waits on between
// turns, and how long it has been stalled.

type LiveRun = NonNullable<TaskLive["run"]>;

/** Who does a run: its session's short title, "Emberhut's worker", or "a session" when the server names neither. */
export function runWho(run: Pick<LiveRun, "title" | "worker">): string {
  if (run.worker) return "Emberhut's worker";
  const title = run.title?.trim();
  return title ? shortTitle(title) : "a session";
}

/** "Running · Fix the build on the Linux PC": while a turn of its own runs now; null otherwise. */
export function runningLine(task: Issue): string | null {
  const live = task.live;
  if (live?.state !== "running" || !live.run) return null;
  return `Running · ${runWho(live.run)} on ${live.run.place ?? live.run.machine}`;
}

/** A span in words: "40 min" under an hour, "3 h" under two days, else "4 d". */
export function spanWords(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** Between turns: "Waiting on the merge queue", "Blocked: the signing key", or "Between turns" when its turn named nothing. */
export function betweenName(live: Pick<TaskLive, "waitingOn" | "blocked">): string {
  const on = live.waitingOn?.trim();
  if (!on) return "Between turns";
  return live.blocked ? `Blocked: ${on}` : `Waiting on ${on}`;
}

/**
 * The session that last worked on the task, by its short title: the newest of those that name it and run no turn now
 * (none when the state lists none).
 */
export function lastSessionTitle(task: Issue, sessions: readonly RunnerSession[]): string | null {
  const last = sessions
    .filter((s) => s.tasks.includes(task.id) && !isRunning(s.status))
    .reduce<RunnerSession | null>((best, s) => (best === null || s.updatedAt > best.updatedAt ? s : best), null);
  return last ? shortTitle(last.title) : null;
}

/** Between turns, with whose turn it was: "Waiting on the merge queue · Fix the build"; null in any other state. */
export function betweenLine(task: Issue, sessions: readonly RunnerSession[]): string | null {
  const live = task.live;
  if (live?.state !== "between") return null;
  return [betweenName(live), lastSessionTitle(task, sessions)].filter(Boolean).join(" · ");
}

/**
 * Stalled, as stuck: "Stalled · 40 min since Fix the build said: waiting on the merge queue". How long since its last turn
 * ended, who said it and what (its turn's "waiting on …", else its last line); the parts the server didn't send are left
 * out ("Stalled · 40 min"). Null unless the task is stalled.
 */
export function stalledLine(task: Issue, sessions: readonly RunnerSession[], now: Date = new Date()): string | null {
  const live = task.live;
  if (live?.state !== "stalled") return null;
  const since = parseInstant(live.since ?? live.last?.ended);
  const on = live.waitingOn?.trim();
  const said = on ? (live.blocked ? `blocked: ${on}` : `waiting on ${on}`) : live.last?.line?.trim() || null;
  const who = lastSessionTitle(task, sessions) ?? "its last turn";
  return [
    "Stalled",
    since ? ` · ${spanWords(now.getTime() - since.getTime())}` : "",
    said ? `${since ? "" : " ·"} since ${who} said: ${said}` : "",
  ].join("");
}

/** A task row's line on what is going on now: which one runs it, what it waits on between turns, or how it stalled. */
export function liveRowLine(task: Issue, sessions: readonly RunnerSession[], now: Date = new Date()): string | null {
  return runningLine(task) ?? betweenLine(task, sessions) ?? stalledLine(task, sessions, now);
}
