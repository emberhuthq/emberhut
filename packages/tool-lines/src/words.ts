// Each tool call as one plain line, past tense: a verb and what it acted on ("Read recipe.md", "Listed ~/builds",
// "Ran cargo test -p api"), and a run of them in words ("Edited view.ts +3 −1, ran the tests").
import { HIDDEN_PATH, isKeyPath, maskSecrets } from "./text";

/** The parts of a session step these words read; both apps' steps have them. */
export interface StepLike {
  seq: number;
  kind: string;
  name?: string | undefined;
  summary?: string | undefined;
  doing?: string | undefined;
  input?: string | undefined;
  text?: string | undefined;
  error?: boolean | undefined;
  id?: string | undefined;
  parent?: string | undefined;
  diff?: string | undefined;
  ms?: number | undefined;
}

/** A tool call and what it returned (null while it runs, or when the transcript lost it). */
export interface CallPair<S extends StepLike = StepLike> {
  call: S;
  result: S | null;
}

/** What a tool call is, for its words. */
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
export const baseName = (path: string | undefined): string =>
  (path ?? "")
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() ?? "";

/** A file's name for a line: its last part, or masked when the path is a key's. */
const fileName = (path: string | undefined): string => (path && isKeyPath(path) ? HIDDEN_PATH : baseName(path));

/** The command a Bash call ran: its summary, else its input's `command`. */
export function commandOf(call: StepLike): string {
  if (call.summary) return call.summary;
  try {
    const input = JSON.parse(call.input ?? "") as { command?: unknown };
    return typeof input.command === "string" ? input.command : "";
  } catch {
    return call.input ?? "";
  }
}

export function callKind(call: StepLike): CallKind {
  switch (call.name) {
    case "Read":
    case "NotebookRead":
      return "read";
    case "Grep":
    case "Glob":
    case "LS":
      return "search";
    case "Bash":
      return testCommand.test(commandOf(call)) ? "test" : "run";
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
export function callFailed(c: CallPair): boolean {
  if (c.result?.error === true) return true;
  return callKind(c.call) === "test" && failedOutput.test(c.result?.text ?? "");
}

/** Where a call is: running (live, no result yet), failed, ok, or done with its result lost. */
export type CallStatus = "running" | "failed" | "ok" | "done";

export function callStatus(c: CallPair, live: boolean): CallStatus {
  if (c.result === null) return live ? "running" : "done";
  return callFailed(c) ? "failed" : "ok";
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const counted = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));

/** A command's simple parts, in order: split on `&&`, `||`, `;` and new lines outside quotes, heredoc bodies left out. */
export function commandParts(command: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let heredoc: string | null = null;
  const lines = command.split("\n");
  for (const [n, line] of lines.entries()) {
    if (heredoc !== null) {
      if (line.trim() === heredoc) heredoc = null;
      continue;
    }
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (quote) {
        if (ch === quote) quote = null;
        cur += ch;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        cur += ch;
      } else if (ch === ";" || ((ch === "&" || ch === "|") && line[i + 1] === ch)) {
        parts.push(cur);
        cur = "";
        if (ch !== ";") i++;
      } else cur += ch;
    }
    const doc = /<<-?\s*["']?(\w+)["']?/.exec(line);
    if (doc && !quote) heredoc = doc[1]!;
    if (!quote && n < lines.length - 1) {
      parts.push(cur);
      cur = "";
    } else if (quote) cur += "\n";
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

/** Words that set up a command rather than do anything a reader needs. */
const setup = /^(?:cd|pushd|popd|export|set|source|\.|sleep|true|false|:|unset|alias|ulimit|umask|trap)(?:\s|$)/;
/** Wrappers before the real command: `timeout 60`, `FOO=1`, `env`, `sudo`, `nohup`, `time`. */
const wrapper =
  /^(?:\w+=(?:"[^"]*"|'[^']*'|\S*)\s+|(?:sudo|nohup|time|env|exec|command|stdbuf\s+-\S+)\s+|timeout\s+(?:-\S+\s+)*\d+[smh]?\s+)/;
const inlineScript = /^(?:python3?|node|bash|sh|zsh|ruby|perl|deno|bun|dotnet)\s+(?:-[cec]\b|-\s|-$|<<)/;

/** The words of a command, quotes taken off. */
function argsOf(part: string): string[] {
  return (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^(["'])([\s\S]*)\1$/, "$2"));
}

/** Its file and folder arguments: words not flags, not redirections, not numbers. */
const operands = (args: string[]) => args.filter((a) => !a.startsWith("-") && !/^\d*[<>]/.test(a) && !/^\d+$/.test(a));

/** One part of a command in words, or null when it only sets things up. */
function describePart(part: string): string | null {
  let p = part.split(/\s\|\s/)[0]!.trim();
  for (let prev = ""; prev !== p;) {
    prev = p;
    p = p.replace(wrapper, "");
  }
  if (p === "" || setup.test(p) || /^echo\s/.test(p)) return null;
  const args = argsOf(p);
  const [cmd = "", ...rest] = args;
  const files = operands(rest);
  switch (baseName(cmd)) {
    case "cat":
    case "head":
    case "tail":
    case "less":
    case "more":
    case "bat":
    case "nl":
      if (files.length > 0)
        return `Read ${files.map(fileName).slice(0, 2).join(", ")}${files.length > 2 ? ` and ${files.length - 2} more` : ""}`;
      break;
    case "sed":
      if (rest.includes("-n") && files.length > 1) return `Read ${fileName(files.at(-1))}`;
      break;
    case "ls":
    case "tree":
    case "eza":
    case "exa":
      return files.length === 0
        ? "Listed the folder"
        : `Listed ${files.slice(0, 2).join(", ")}${files.length > 2 ? ` and ${files.length - 2} more` : ""}`;
    case "grep":
    case "rg":
    case "ag":
    case "egrep":
      if (files.length > 0) return `Searched for ${clip(files[0]!, 40)}`;
      break;
    case "find":
    case "fd":
      return `Looked for files in ${files[0] ?? "the folder"}`;
    case "wc":
      if (files.length > 0) return `Counted ${files.map(fileName).slice(0, 2).join(", ")}`;
      break;
  }
  if (inlineScript.test(p)) return `Ran a ${baseName(cmd).replace(/\d+$/, "")} script`;
  return `Ran ${clip(p.split("\n")[0]!, 60)}`;
}

/** A Bash call in words: its first two real parts, the rest counted; a script, its description when Claude gave one. */
export function commandLine(command: string, description?: string): string {
  const said = [
    ...new Set(
      commandParts(command)
        .map(describePart)
        .filter((d): d is string => d !== null),
    ),
  ];
  if (said.length === 0) return command.trim() === "" ? "Ran a command" : `Ran ${clip(command.trim().split("\n")[0]!, 60)}`;
  const first = said[0]!;
  if (said.length === 1 && /^Ran a \w+ script$/.test(first) && description) return `${first}: ${lowerFirst(clip(description, 60))}`;
  const shown = said.slice(0, 2).map((s, i) => (i === 0 ? s : lowerFirst(s)));
  return `${shown.join(", ")}${said.length > 2 ? ` and ${said.length - 2} more` : ""}`;
}

/** An MCP tool's own name: `mcp__server__tool` is "tool". */
const toolName = (name: string) => name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "");

/** Claude's own description of a Bash call, when the runner kept it. */
function descriptionOf(call: StepLike): string | undefined {
  const what = (call.doing ?? "").replace(/^Running:\s*/, "").trim();
  return what !== "" && what !== commandOf(call).trim() ? what : undefined;
}

function urlHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** A call as one line, past tense and plain, secrets masked: "Read store.js", "Edited view.ts +3 −1", "Ran cargo test". */
export function toolLine(call: StepLike): string {
  const target = call.summary ?? "";
  let line: string;
  switch (callKind(call)) {
    case "read":
      line = `Read ${fileName(target) || "a file"}`;
      break;
    case "search":
      line =
        call.name === "LS"
          ? `Listed ${target || "the folder"}`
          : call.name === "Glob"
            ? `Looked for ${target || "files"}`
            : `Searched for ${clip(target, 50)}`.trimEnd();
      break;
    case "test":
    case "run":
      line = commandLine(commandOf(call), descriptionOf(call));
      break;
    case "edit": {
      const { add, del } = diffCounts(call.diff);
      line = `Edited ${fileName(target) || "a file"}${add + del > 0 ? ` +${add} −${del}` : ""}`;
      break;
    }
    case "write":
      line = `Created ${fileName(target) || "a file"}`;
      break;
    case "web":
      line = `Searched the web for ${clip(target, 50)}`.trimEnd();
      break;
    case "fetch":
      line = `Read ${target ? urlHost(target) : "a page"}`;
      break;
    case "agent":
      line = `Ran a helper agent${target ? `: ${clip(target, 50)}` : ""}`;
      break;
    case "other":
      line = call.name ? `Used ${toolName(call.name)}` : (call.doing ?? "Used a tool").replace(/^Using /, "Used ");
      break;
  }
  return maskSecrets(line);
}

/** The kinds in the order a reader cares about: what changed, whether the tests pass, then what it looked at. */
const weight: CallKind[] = ["edit", "write", "test", "run", "agent", "read", "search", "web", "fetch", "other"];

/**
 * A finished run of calls in words, past tense, the two that matter most first, the rest counted:
 * "Edited view.ts +12 −3, ran the tests", "Edited 3 files, ran the tests and 2 more".
 */
export function groupLabel(calls: readonly CallPair[]): string {
  const byKind = new Map<CallKind, CallPair[]>();
  for (const c of calls) {
    const k = callKind(c.call);
    byKind.set(k, [...(byKind.get(k) ?? []), c]);
  }
  const files = (cs: CallPair[]) => [...new Set(cs.map((c) => fileName(c.call.summary)))];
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
  return maskSecrets(shown.charAt(0).toUpperCase() + shown.slice(1));
}

/**
 * What a call was given, for its details: a command, a path, a search, else its input as sent. A result's own text is
 * `detailText(result.text)`.
 */
export function callInput(call: StepLike): string {
  switch (callKind(call)) {
    case "test":
    case "run":
      return commandOf(call);
    case "read":
    case "write":
    case "fetch":
      return call.summary ?? call.input ?? "";
    default:
      return call.input ?? call.summary ?? "";
  }
}

/**
 * Each call's result, by the call's seq. A result names its call by id; an older or imported transcript whose results
 * carry no id has each matched, in order, to the first call before it still waiting for one.
 */
export function pairResults<S extends StepLike>(steps: readonly S[]): { results: Map<number, S>; orphans: Set<number> } {
  const results = new Map<number, S>();
  const orphans = new Set<number>();
  const callById = new Map<string, S>();
  const waiting: S[] = [];
  for (const s of steps) {
    if (s.kind === "tool") {
      if (s.id) callById.set(s.id, s);
      waiting.push(s);
    } else if (s.kind === "result") {
      const open = (c: S | undefined) => (c && !results.has(c.seq) ? c : undefined);
      const call = s.id
        ? open(callById.get(s.id))
        : (waiting.find((c) => !c.id && !results.has(c.seq)) ?? waiting.find((c) => !results.has(c.seq)));
      if (call) results.set(call.seq, s);
      else orphans.add(s.seq);
    }
  }
  return { results, orphans };
}
