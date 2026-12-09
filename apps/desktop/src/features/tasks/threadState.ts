import type { Issue, PlanStep, TaskArtifact, TaskMoment } from "@/api/types.ts";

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

/**
 * Plain machine bookkeeping on a task ("Plan set", "Ticked …", "Requested by …", "A worker started on it",
 * "Re-checked: …"), which belongs in Activity & logs, not the conversation.
 */
const TRACE_TEXT =
  /^(created\b|plan\b|ticked\b|step\b|started\b|stopped\b|run\b|moved\b|linked\b|branched\b|parked\b|archived\b|reopened\b|task .+ opened|requested by\b|an? (worker|run)\b.*\b(started|finished|stopped|ended)\b|re-?checked\b)/i;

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

/** A run's log rather than an output: a "Browser log" note, a page capture, a `T-12.md` / `.log` file. */
export function isLogArtifact(art: Pick<TaskArtifact, "name" | "caption">): boolean {
  const caption = art.caption ?? "";
  return (
    /\b(browser )?log\b/i.test(caption) ||
    /^opened https?:\/\//i.test(caption) ||
    /\.log$/i.test(art.name) ||
    /^[a-z]{1,5}-\d+\.md$/i.test(art.name)
  );
}

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i;
const VIDEO_NAME = /\.(mp4|mov|webm|m4v)$/i;

/** An output that is a picture or a video, by its kind (a MIME type or a word) or its file name; else null. */
export function mediaKind(art: Pick<TaskArtifact, "kind" | "name">): "image" | "video" | null {
  const kind = art.kind.toLowerCase();
  if (kind === "video" || kind.startsWith("video/") || VIDEO_NAME.test(art.name)) return "video";
  if (kind === "image" || kind.startsWith("image/") || IMAGE_NAME.test(art.name)) return "image";
  return null;
}

/** What a task produced, split for the output canvas: one live HTML preview, the media gallery, other files, X reply sets, and logs. */
export function splitOutputs(artifacts: readonly TaskArtifact[] | null | undefined) {
  const html: TaskArtifact[] = [];
  const media: TaskArtifact[] = [];
  const files: TaskArtifact[] = [];
  const x: TaskArtifact[] = [];
  const logs: TaskArtifact[] = [];
  for (const art of artifacts ?? []) {
    if (art.x) x.push(art);
    else if (isLogArtifact(art)) logs.push(art);
    else if (art.kind === "html" || /\.html?$/i.test(art.name)) html.push(art);
    else if (mediaKind(art)) media.push(art);
    else files.push(art);
  }
  return { preview: html[0] ?? null, media, files: [...html.slice(1), ...files], x, logs };
}
