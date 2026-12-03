import type { PlanStep, SessionStep, TodoItem } from "@/api";
import type { ToolCall } from "./transcript";

// A session read the way Claude Code reads: the agent's words first, and the tool work between them folded into one
// calm line per group in plain words ("Read 5 files, ran the tests · 1 failed"), its edits as one compact diff card.
// Thinking, a turn's ordinary end, timers and tokens stay out of it unless asked for. Pure, so the session screen and
// the task page's activity share it; the desktop app has the same rules in store/sessions/fold.rs.

/** What a tool call is, for its group's words. */
export type CallKind = "read" | "search" | "test" | "run" | "edit" | "write" | "web" | "fetch" | "agent" | "other";

/** Calls a reader never needs: the to-do list shows them, loading a tool says nothing, a question has its own card. */
export const quietTools: ReadonlySet<string> = new Set([
  "TodoWrite",
  "TaskCreate",
  "TaskUpdate",
  "TaskList",
  "TaskGet",
  "TaskOutput",
  "ToolSearch",
  "AskUserQuestion",
]);

const testCommand =
  /\b(?:(?:npm|pnpm|yarn|bun) (?:run )?test|cargo (?:test|nextest)|pytest|vitest|jest|go test|dotnet test|node --test|swift test|xcodebuild test|gradlew test|mvn test|rspec|phpunit)\b/;

/** The last part of a path, whichever separator it uses. */
export const baseName = (path: string | undefined): string => (path ?? "").split(/[\\/]/).pop() ?? "";

export function callKind(call: SessionStep): CallKind {
  switch (call.name) {
    case "Read":
    case "NotebookRead":
      return "read";
    case "Grep":
    case "Glob":
    case "LS":
      return "search";
    case "Bash":
      return testCommand.test(call.summary ?? "") ? "test" : "run";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return "edit";
    case "Write":
      return "write";
    case "WebSearch":
      return "web";
    case "WebFetch":
      return "fetch";
    case "Agent":
    case "Task":
      return "agent";
    default:
      return "other";
  }
}

/** An edit's changed lines counted: `+ ` added, `- ` removed. */
export function diffCounts(diff: string | undefined): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const line of (diff ?? "").split("\n")) {
    if (line.startsWith("+ ")) add++;
    else if (line.startsWith("- ")) del++;
  }
  return { add, del };
}

/** A test run whose output says something failed, though the command itself exited fine (`npm test | tail`). */
const failedOutput = /(?:^|\n)not ok \d|(?:^|\n)# fail [1-9]|\b[1-9]\d* (?:failed|failing)\b|test result: FAILED|FAILED \(failures=/;

/** The call failed: its result says so, or a test run's output does. */
export function callFailed(c: ToolCall): boolean {
  if (c.result?.error === true) return true;
  return callKind(c.call) === "test" && failedOutput.test(c.result?.text ?? "");
}

const counted = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));

/** The kinds in the order a reader cares about: what changed, whether the tests pass, then what it looked at. */
const weight: CallKind[] = ["edit", "write", "test", "run", "agent", "read", "search", "web", "fetch", "other"];

/**
 * A finished group's calls in words, past tense, the two that matter most first, the rest counted:
 * "Edited view.ts +12 −3, ran the tests", "Edited 3 files, ran the tests and 2 more".
 */
export function groupLabel(calls: readonly ToolCall[]): string {
  const byKind = new Map<CallKind, ToolCall[]>();
  for (const c of calls) {
    const k = callKind(c.call);
    byKind.set(k, [...(byKind.get(k) ?? []), c]);
  }
  const files = (cs: ToolCall[]) => [...new Set(cs.map((c) => baseName(c.call.summary)))];
  const parts: string[] = [];
  const changed = [...(byKind.get("edit") ?? []), ...(byKind.get("write") ?? [])];
  for (const k of weight) {
    const cs = byKind.get(k);
    if (!cs) continue;
    switch (k) {
      case "edit":
      case "write": {
        if (k === "write" && byKind.has("edit")) break; // counted with the edits
        const f = files(changed);
        if (f.length !== 1) parts.push(`${byKind.has("edit") ? "edited" : "created"} ${f.length} files`);
        else if (!byKind.has("edit")) parts.push(`created ${f[0]}`);
        else {
          const { add, del } = changed.reduce(
            (a, c) => {
              const n = diffCounts(c.call.diff);
              return { add: a.add + n.add, del: a.del + n.del };
            },
            { add: 0, del: 0 },
          );
          parts.push(add + del > 0 ? `edited ${f[0]} +${add} −${del}` : `edited ${f[0]}`);
        }
        break;
      }
      case "test":
        parts.push("ran the tests");
        break;
      case "run":
        parts.push(counted(cs.length, "ran a command", "ran # commands"));
        break;
      case "agent":
        parts.push(counted(cs.length, "ran a helper agent", "ran # helper agents"));
        break;
      case "read": {
        const f = files(cs);
        parts.push(f.length === 1 ? `read ${f[0]}` : `read ${f.length} files`);
        break;
      }
      case "search":
        parts.push(counted(cs.length, "searched the code", "searched the code # times"));
        break;
      case "web":
        parts.push(counted(cs.length, "searched the web", "searched the web # times"));
        break;
      case "fetch":
        parts.push(counted(cs.length, "read a page", "read # pages"));
        break;
      case "other":
        parts.push(counted(cs.length, "used a tool", "used # tools"));
        break;
    }
  }
  const shown = parts.length > 2 ? `${parts.slice(0, 2).join(", ")} and ${parts.length - 2} more` : parts.join(", ");
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}

/** A call as one line of an opened group, past tense and plain: "Read store.js", "Edited view.ts +3 −1", or the command. */
export function callLine(c: ToolCall): string {
  const call = c.call;
  switch (callKind(call)) {
    case "read":
      return `Read ${baseName(call.summary)}`;
    case "search":
      return `Searched for ${call.summary ?? ""}`.trimEnd();
    case "test":
    case "run":
      return `$ ${(call.summary ?? "").replace(/^cd\s+\S+\s*(&&|;)\s*/, "").split("\n")[0]}`;
    case "edit": {
      const { add, del } = diffCounts(call.diff);
      return `Edited ${baseName(call.summary)}${add + del > 0 ? ` +${add} −${del}` : ""}`;
    }
    case "write":
      return `Created ${baseName(call.summary)}`;
    case "web":
      return `Searched the web for ${call.summary ?? ""}`.trimEnd();
    case "fetch":
      return `Read ${call.summary ?? "a page"}`;
    case "agent":
      return `Helper agent: ${call.summary ?? ""}`.trimEnd();
    case "other":
      return (call.doing ?? call.name ?? "Tool").replace(/^Using /, "Used ");
  }
}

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
  const results = new Map<string, SessionStep>();
  for (const s of steps) {
    if (s.parent) inside.set(s.parent, [...(inside.get(s.parent) ?? []), s]);
    if (s.kind === "result" && s.id && !results.has(s.id)) results.set(s.id, s);
  }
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
        group.calls.push({ call: s, result: (s.id && results.get(s.id)) || null, inside: (s.id && inside.get(s.id)) || [] });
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
