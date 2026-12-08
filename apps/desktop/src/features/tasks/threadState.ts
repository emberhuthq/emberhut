import type { Issue, PlanStep, TaskMoment } from "@/api/types.ts";

/** The one state a Task Thread shows, everywhere on its page. */
export type ThreadState = "running" | "waiting" | "ready" | "done" | "failed";

export interface ThreadStatus {
  state: ThreadState;
  /** The badge's words. */
  label: string;
  planDone: number;
  planTotal: number;
  /** Every counted step is done. */
  complete: boolean;
}

const FAILED_LIVE = new Set(["failed", "error", "crashed"]);

/**
 * One honest state from everything the task says about itself. A run whose plan is complete is never "running" (it is
 * ready for review), so the page can't say "Starting…" beside 5/5.
 */
export function threadState(task: Pick<Issue, "status" | "live" | "plan" | "section">): ThreadStatus {
  const planTotal = task.plan?.total ?? 0;
  const planDone = Math.min(task.plan?.done ?? 0, planTotal || Infinity);
  const complete = planTotal > 0 && planDone >= planTotal;
  const liveState = task.live?.state ?? "";
  const open = task.status === "todo" || task.status === "working";

  let state: ThreadState;
  if (task.status === "done") state = "done";
  else if (task.status === "canceled" || task.section === "archived") state = "done";
  else if (task.status === "waiting") state = "waiting";
  else if (open && liveState === "running" && !complete) state = "running";
  else if (FAILED_LIVE.has(liveState)) state = "failed";
  else state = "ready";

  const label =
    state === "running"
      ? "Working"
      : state === "waiting"
        ? "Needs you"
        : state === "done"
          ? task.status === "canceled" || task.section === "archived"
            ? "Archived"
            : "Done"
          : state === "failed"
            ? "Failed"
            : complete
              ? "Ready for review"
              : "Not running";
  return { state, label, planDone, planTotal, complete };
}

/** Plain machine bookkeeping on a task ("Plan set", "Ticked …"), which belongs in the execution trace, not the dialogue. */
const TRACE_TEXT =
  /^(created\b|plan\b|ticked\b|step\b|started\b|stopped\b|run\b|moved\b|linked\b|branched\b|parked\b|archived\b|reopened\b|task .+ opened)/i;

export function isTraceMoment(moment: Pick<TaskMoment, "who" | "text">): boolean {
  if (moment.who === "system") return true;
  return TRACE_TEXT.test(moment.text.trim());
}

/** The top-level steps a journey track shows, in order. */
export function journeySteps(steps: readonly PlanStep[] | null | undefined): PlanStep[] {
  return (steps ?? []).filter((s) => s.parent == null && s.state !== "skipped");
}

/** Lines of a result that ask for a check: "[confirm] …", "[check] …", "[todo] …". */
export function calloutOf(line: string): { kind: "confirm"; text: string } | null {
  const m = /^\s*(?:[-*]\s*)?\[(confirm|check|verify|todo)\]\s*(.*)$/i.exec(line);
  return m ? { kind: "confirm", text: m[2] ?? "" } : null;
}
