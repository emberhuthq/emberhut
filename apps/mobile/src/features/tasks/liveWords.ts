import type { Issue, TaskLive } from "@/api";
import { shortTitle } from "@/features/sessions/sessionList";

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

/** What of its live state a task's row words, as one string, so the row draws again when it changes. */
export function liveKey(task: Issue): string {
  const run = task.live?.run;
  return run ? `${run.worker}:${run.title ?? ""}:${run.place ?? run.machine}` : "";
}
