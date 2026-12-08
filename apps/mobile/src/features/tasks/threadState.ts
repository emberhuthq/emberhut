import { OWNER, type Issue, type TaskMoment } from "@/api";

// One honest state for a task's thread, read the same way everywhere on its page: a run is only "running" while it really
// runs and has steps left, so the page never says "Starting…" or offers Stop over a finished plan.

export type ThreadState = "running" | "waiting" | "ready" | "done" | "failed";

const failedLive = new Set(["failed", "error", "crashed"]);

type ThreadTask = Pick<Issue, "status" | "live" | "plan">;

/** Every step of its plan is done. */
export function planComplete(task: Pick<Issue, "plan">): boolean {
  const total = task.plan?.total ?? 0;
  return total > 0 && (task.plan?.done ?? 0) >= total;
}

/** The task thread's one state. */
export function threadState(task: ThreadTask): ThreadState {
  if (task.status === "done") return "done";
  const live = task.live?.state ?? "";
  if (failedLive.has(live)) return "failed";
  if (task.status === "waiting") return "waiting";
  if (live === "running" && (task.status === "todo" || task.status === "working") && !planComplete(task)) return "running";
  return "ready";
}

/** Its badge's words. */
export function threadStateLabel(task: ThreadTask): string {
  switch (threadState(task)) {
    case "running":
      return "Working";
    case "waiting":
      return "Needs you";
    case "done":
      return "Done";
    case "failed":
      return "Failed";
    default:
      return planComplete(task) ? "Ready for review" : "Not running";
  }
}

export type ThreadPrimary = "stop" | "markDone" | "decide" | "reopen" | null;

/** The page's one main action: Stop while it runs, Mark done when it's ready, the answer when it waits, Reopen once done. */
export function threadPrimary(task: Pick<Issue, "status" | "live" | "plan" | "decision">): ThreadPrimary {
  switch (threadState(task)) {
    case "running":
      return "stop";
    case "waiting":
      return (task.decision?.options.length ?? 0) > 0 ? "decide" : "markDone";
    case "done":
      return "reopen";
    case "failed":
    case "ready":
      return task.status === "canceled" ? null : "markDone";
  }
}

/** The ring's fill: done of total, at least a sliver while it's alive so it never looks stopped. */
export function ringFraction(done: number, total: number, state: "running" | "waiting" | "done" | "idle"): number {
  if (state === "done") return 1;
  const f = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return state === "running" || state === "waiting" ? Math.max(f, 0.12) : f;
}

/** The ring state a thread shows. */
export function ringState(state: ThreadState): "running" | "waiting" | "done" | "idle" {
  if (state === "running") return "running";
  if (state === "waiting") return "waiting";
  if (state === "done") return "done";
  return "idle";
}

// The thread body keeps the conversation; the system's own bookkeeping goes to the execution trace.

const systemWords = new Set([
  "Started",
  "Back to to do",
  "Waiting on the owner",
  "Done",
  "Canceled",
  "Archived by the owner",
  "Unarchived by the owner",
  "Created",
  "Created by Emberhut",
  "Created by the assistant",
  "A worker started on it",
]);
const systemPrefixes = ["Plan set", "Plan updated", "Ticked", "Step ", "Created by", "Moved to", "Run ", "Worker ", "Session "];

/** A moment that only records what the system did (state changes, plan bookkeeping), not something said. */
export function isSystemMoment(moment: Pick<TaskMoment, "text">): boolean {
  const text = moment.text.trim();
  return systemWords.has(text) || systemPrefixes.some((p) => text.startsWith(p));
}

/** What the task came to: its latest word from the assistant, else its last line. */
export function resultText(task: Pick<Issue, "last">, history: readonly TaskMoment[]): string | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i]!;
    if (m.who !== OWNER && !isSystemMoment(m) && m.text.trim()) return m.text.trim();
  }
  return task.last?.trim() || null;
}

const calloutMark = /\[(confirm|check|verify|todo|decide)\]/i;

/** The lines of a result that ask you to confirm or check something, without their markers. */
export function resultCallouts(text: string | null): string[] {
  if (!text) return [];
  return text
    .split("\n")
    .filter((line) => calloutMark.test(line))
    .map((line) =>
      line
        .replace(calloutMark, "")
        .replace(/^[\s>*-]+/, "")
        .trim(),
    )
    .filter(Boolean);
}

/** The composer's invitation: steer it while it runs, follow up once it's back. */
export function composerPlaceholder(state: ThreadState): string {
  if (state === "running") return "Steer this task...";
  if (state === "waiting") return "Answer in your own words...";
  return "Ask for a revision or follow up...";
}

/** How long it has run, short: "now", "14m", "1h 4m". */
export function elapsedWords(since: Date | null, now: Date = new Date()): string | null {
  if (!since) return null;
  const min = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return min % 60 ? `${hr}h ${min % 60}m` : `${hr}h`;
}

/** The hero's step line: "Step 3 of 5 · 14m elapsed". */
export function stepMeta(done: number, total: number, elapsed: string | null, state: ThreadState): string {
  const parts: string[] = [];
  if (total > 0) parts.push(`Step ${Math.min(done + (state === "running" || state === "waiting" ? 1 : 0), total)} of ${total}`);
  if (elapsed) parts.push(elapsed === "now" ? "just started" : `${elapsed} elapsed`);
  return parts.join(" · ");
}
