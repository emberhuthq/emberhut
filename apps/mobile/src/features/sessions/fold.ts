import type { PlanStep, SessionStep, TodoItem } from "@/api";
import {
  baseName,
  callFailed as sharedCallFailed,
  callKind,
  diffCounts,
  groupLabel,
  pairResults,
  quietTools,
  toolLine,
} from "@opensecond/tool-lines";
import type { ToolCall } from "./transcript";

// A session read the way Claude Code reads: the agent's words first, and the tool work between them folded into one
// calm line per group in plain words ("Read 5 files, ran the tests · 1 failed"), its edits as one compact diff card.
// Thinking, a turn's ordinary end, timers and tokens stay out of it unless asked for. Pure, so the session screen and
// the task page's activity share it; the words for each call and each run of calls are @opensecond/tool-lines', which the
// desktop app uses too.

export { baseName, callKind, diffCounts, groupLabel, quietTools, type CallKind } from "@opensecond/tool-lines";

/** The call failed: its result says so, or a test run's output does. */
export const callFailed = (c: ToolCall): boolean => sharedCallFailed(c);

/** A call as one line of an opened group, past tense and plain: "Read store.js", "Edited view.ts +3 −1", "Ran cargo test". */
export const callLine = (c: ToolCall): string => toolLine(c.call);

/** What a call is doing, present tense, for the live line: "Editing view.ts", "Running the tests". */
export function presentWords(call: SessionStep): string {
  switch (callKind(call)) {
    case "read":
      return `Reading ${baseName(call.summary)}`;
    case "search":
      return "Searching the code";
    case "test":
      return "Running the tests";
    case "run": {
      const what = (call.doing ?? "").replace(/^Running: /, "").trim();
      // The runner's "doing" is Claude's own description when it gave one, else the command: words read better.
      return what !== "" && !/[|&;$<>]/.test(what) && what !== call.summary ? what : "Running a command";
    }
    case "edit":
      return `Editing ${baseName(call.summary)}`;
    case "write":
      return `Creating ${baseName(call.summary)}`;
    case "web":
      return "Searching the web";
    case "fetch":
      return "Reading a page";
    case "agent":
      return `Helper agent: ${call.summary ?? "working"}`;
    case "other":
      return call.doing ?? `Using ${call.name ?? "a tool"}`;
  }
}

/** One file's edits in a group, merged into one card. */
export interface EditCard {
  file: string;
  path: string;
  /** The changed lines, each edit's after the last ("…" between). */
  diff: string;
  add: number;
  del: number;
  /** Written whole (a new file, or one replaced). */
  created: boolean;
  /** The edit's call, for its own key. */
  seq: number;
}

export function editCards(calls: readonly ToolCall[]): EditCard[] {
  const cards = new Map<string, EditCard>();
  for (const c of calls) {
    const k = callKind(c.call);
    if ((k !== "edit" && k !== "write") || !c.call.diff || callFailed(c)) continue;
    const path = c.call.summary ?? "";
    const { add, del } = diffCounts(c.call.diff);
    const had = cards.get(path);
    if (had) cards.set(path, { ...had, diff: `${had.diff}\n…\n${c.call.diff}`, add: had.add + add, del: had.del + del });
    else cards.set(path, { file: baseName(path), path, diff: c.call.diff, add, del, created: k === "write", seq: c.call.seq });
  }
  return [...cards.values()];
}

/** A run of tool work between the agent's words. */
export interface Group {
  kind: "group";
  /** Its first step's seq: a stable key, so opening it survives new steps. */
  key: number;
  calls: ToolCall[];
  thoughts: SessionStep[];
  label: string;
  failed: number;
  edits: EditCard[];
  /** A call in it still runs (the turn is live and its result isn't in). */
  running: boolean;
  /** The running call in the present tense. */
  now: string | null;
}

export type CalmItem =
  | { kind: "said"; step: SessionStep }
  | { kind: "text"; step: SessionStep }
  | Group
  | { kind: "question"; step: SessionStep }
  | { kind: "note"; step: SessionStep };

/**
 * A turn's steps as a reader takes them: messages, the agent's words, its questions and the runner's notes in order,
 * each run of calls (and thinking) between them one group. A turn's ordinary end says nothing; one that was stopped or
 * failed stays as a note. `live`: the turn runs now, so a call with no result yet is running.
 */
export function calmItems(steps: readonly SessionStep[], live: boolean): CalmItem[] {
  const inside = new Map<string, SessionStep[]>();
  for (const s of steps) if (s.parent) inside.set(s.parent, [...(inside.get(s.parent) ?? []), s]);
  // By id, or in order for an imported transcript whose results carry none.
  const { results } = pairResults(steps.filter((s) => !s.parent));
  const out: CalmItem[] = [];
  let group: { key: number; calls: ToolCall[]; thoughts: SessionStep[] } | null = null;
  const flush = () => {
    if (group && (group.calls.length > 0 || group.thoughts.length > 0)) out.push(finish(group, live));
    group = null;
  };
  for (const s of steps) {
    if (s.parent) continue;
    switch (s.kind) {
      case "tool":
        if (quietTools.has(s.name ?? "")) break;
        group ??= { key: s.seq, calls: [], thoughts: [] };
        group.calls.push({ call: s, result: results.get(s.seq) ?? null, inside: (s.id && inside.get(s.id)) || [] });
        break;
      case "thinking":
        group ??= { key: s.seq, calls: [], thoughts: [] };
        group.thoughts.push(s);
        break;
      case "result":
      case "todos":
        break;
      case "end":
        flush();
        if (s.outcome && s.outcome !== "completed") out.push({ kind: "note", step: s });
        break;
      case "user":
        flush();
        out.push({ kind: "said", step: s });
        break;
      case "text":
        flush();
        if ((s.text ?? "").trim() !== "") out.push({ kind: "text", step: s });
        break;
      case "question":
        flush();
        out.push({ kind: "question", step: s });
        break;
      default:
        flush();
        out.push({ kind: "note", step: s });
    }
  }
  flush();
  return out;
}

function finish(g: { key: number; calls: ToolCall[]; thoughts: SessionStep[] }, live: boolean): Group {
  const open = live ? g.calls.findLast((c) => c.result === null) : undefined;
  // While it runs, its line and its edits card speak of what it finished; the call it's on is the live line's.
  const done = open ? g.calls.filter((c) => c.result !== null) : g.calls;
  return {
    kind: "group",
    key: g.key,
    calls: g.calls,
    thoughts: g.thoughts,
    label: g.calls.length === 0 ? "Thought" : done.length === 0 ? "" : groupLabel(done),
    failed: g.calls.filter(callFailed).length,
    edits: editCards(done),
    running: open !== undefined,
    now: open ? presentWords(open.call) : null,
  };
}

/** A group with nothing a reader would see: thinking alone, while thinking stays hidden. */
export const isOnlyThought = (g: Group): boolean => g.calls.length === 0;

/** The session's checklist, newest first: the task's plan when it has one, else its own to-do list. */
export interface Checklist {
  source: "plan" | "todos";
  items: { id: string; title: string; state: "done" | "doing" | "todo" | "blocked" | "skipped" }[];
}

export function todoChecklist(steps: readonly SessionStep[]): Checklist | null {
  const t = steps.findLast((s) => s.kind === "todos" && !s.parent);
  const todos: TodoItem[] = t?.todos ?? [];
  if (todos.length === 0) return null;
  return {
    source: "todos",
    items: todos.map((x, i) => ({
      id: x.id ?? String(i),
      title: x.status === "in_progress" && x.activeForm ? x.activeForm : x.content,
      state: x.status === "completed" ? "done" : x.status === "in_progress" ? "doing" : "todo",
    })),
  };
}

/** A task's plan as the checklist: leaf steps (sub-steps in place of their parent), skipped ones excluded by `checklistNow`. */
export function planChecklist(steps: readonly PlanStep[] | null | undefined): Checklist | null {
  const all = steps ?? [];
  if (all.length === 0) return null;
  const parents = new Set(all.flatMap((x) => (x.parent != null ? [x.parent] : [])));
  const leaves = all.filter((x) => x.parent != null || !parents.has(x.id));
  if (leaves.length === 0) return null;
  const known = new Set(["done", "doing", "todo", "blocked", "skipped"]);
  return {
    source: "plan",
    items: leaves.map((x) => ({
      id: String(x.id),
      title: x.title,
      state: (known.has(x.state) ? x.state : "todo") as Checklist["items"][number]["state"],
    })),
  };
}

/** Where the checklist stands: done of total, and the step on now (or the next one). */
export function checklistNow(list: Checklist, running = true): { done: number; total: number; now: string | null } {
  const shown = list.items.filter((i) => i.state !== "skipped");
  const now =
    (running ? shown.find((i) => i.state === "doing") : undefined) ??
    shown.find((i) => i.state === "blocked") ??
    shown.find((i) => i.state === "todo");
  return { done: shown.filter((i) => i.state === "done").length, total: shown.length, now: now?.title ?? null };
}
