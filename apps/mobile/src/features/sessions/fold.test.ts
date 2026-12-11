import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PlanStep, SessionStep } from "@/api";
import { detailText } from "@opensecond/tool-lines";
import {
  calmItems,
  callFailed,
  callLine,
  checklistNow,
  diffCounts,
  editCards,
  groupLabel,
  planChecklist,
  presentWords,
  todoChecklist,
  type CalmItem,
  type Group,
} from "./fold";
import { turns, type ToolCall } from "./transcript";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../fixtures/${name}`, import.meta.url)), "utf8"));

/** A recorded Claude Code session (two turns on a small example repo, then a question), as the runner writes it. */
const recorded = fixture("session-steps.json") as SessionStep[];
/** What each turn folds to: the desktop app's fold.rs checks the same file, so the two apps say the same words. */
const expected = fixture("session-folds.json") as { turn: string; items: string[] }[];

const s = (seq: number, kind: string, extra: Partial<SessionStep> = {}): SessionStep => ({ seq, turn: "r-a:1", at: null, kind, ...extra });
const call = (
  seq: number,
  name: string,
  summary: string,
  extra: Partial<SessionStep> = {},
  result: Partial<SessionStep> | null = {},
): ToolCall => ({
  call: s(seq, "tool", { name, summary, id: `c${seq}`, ...extra }),
  result: result === null ? null : s(seq + 1000, "result", { id: `c${seq}`, ...result }),
  inside: [],
});

/** An item in a line, the way session-folds.json writes it. */
export function itemLine(i: CalmItem): string {
  switch (i.kind) {
    case "group":
      return `group: ${i.label}${i.failed > 0 ? ` · ${i.failed} failed` : ""}${i.edits.length > 0 ? ` [${i.edits.map((e) => `${e.file} +${e.add} −${e.del}`).join(", ")}]` : ""}`;
    case "said":
      return `said by ${i.step.by ?? "?"}`;
    case "note":
      return `note: ${i.step.outcome ?? i.step.text ?? ""}`;
    default:
      return i.kind;
  }
}

describe("calmItems on a recorded session", () => {
  it("folds each turn as session-folds.json says", () => {
    const got = turns(recorded).map((t) => ({ turn: t.id, items: calmItems(t.steps, false).map(itemLine) }));
    expect(got).toEqual(expected);
  });

  it("keeps the agent's words whole and in order", () => {
    const words = turns(recorded).flatMap((t) => calmItems(t.steps, false).filter((i) => i.kind === "text"));
    expect(words.map((w) => w.step.seq)).toEqual(recorded.filter((x) => x.kind === "text" && !x.parent).map((x) => x.seq));
  });

  it("shows no quiet tool, result, to-do or ordinary turn end", () => {
    const items = turns(recorded).flatMap((t) => calmItems(t.steps, false));
    const calls = items.flatMap((i) => (i.kind === "group" ? i.calls.map((c) => c.call.name) : []));
    expect(calls).not.toContain("TaskCreate");
    expect(calls).not.toContain("ToolSearch");
    expect(items.some((i) => i.kind === "note")).toBe(false);
  });
});

describe("a live turn", () => {
  it("says what the running call does, in the present tense", () => {
    const steps = [
      s(1, "user", { by: "owner", text: "go" }),
      s(2, "tool", { name: "Read", summary: "src/a.ts", id: "r" }),
      s(3, "result", { id: "r" }),
      s(4, "tool", { name: "Edit", summary: "src/view.ts", id: "e", diff: "- a\n+ b" }),
    ];
    const g = calmItems(steps, true)[1] as Group;
    expect(g.running).toBe(true);
    expect(g.now).toBe("Editing view.ts");
    expect(g.label).toBe("Read a.ts");
  });

  it("words a running group, and its edits card, by what it finished", () => {
    const steps = [
      s(1, "tool", { name: "Edit", summary: "a.ts", id: "e1", diff: "+ x" }),
      s(2, "result", { id: "e1" }),
      s(3, "tool", { name: "Edit", summary: "b.ts", id: "e2", diff: "+ y" }),
    ];
    const g = calmItems(steps, true)[0] as Group;
    expect(g.label).toBe("Edited a.ts +1 −0");
    expect(g.edits.map((e) => e.file)).toEqual(["a.ts"]);
    expect(g.now).toBe("Editing b.ts");
    expect((calmItems(steps.slice(2), true)[0] as Group).label).toBe("");
  });

  it("doesn't spin on a finished turn whose call never answered", () => {
    const g = calmItems([s(1, "tool", { name: "Bash", summary: "sleep 9", id: "b" }), s(2, "end", { outcome: "interrupted" })], false);
    expect((g[0] as Group).running).toBe(false);
    expect(g[1]).toMatchObject({ kind: "note" });
  });

  it("keeps thinking in a group of its own when nothing else ran", () => {
    const items = calmItems([s(1, "thinking", { ms: 2000 }), s(2, "text", { text: "Done." })], true);
    expect(items[0]).toMatchObject({ kind: "group", label: "Thought", calls: [] });
  });
});

describe("groupLabel", () => {
  it("counts files once, commands, searches and edits in the order they came", () => {
    const calls = [
      call(1, "Grep", "render"),
      call(2, "Read", "src/a.ts"),
      call(3, "Read", "src/b.ts"),
      call(4, "Read", "src/a.ts"),
      call(5, "Bash", "git status"),
      call(6, "Bash", "ls"),
      call(7, "Edit", "src/a.ts", { diff: "- x\n+ y\n+ z" }),
      call(8, "Edit", "src/b.ts", { diff: "+ w" }),
    ];
    expect(groupLabel(calls)).toBe("Edited 2 files, ran 2 commands and 2 more");
  });

  it("puts a single edit with its line counts first", () => {
    expect(groupLabel([call(1, "Read", "a.ts"), call(2, "Edit", "src/view.ts", { diff: "- x\n+ y\n+ z" })])).toBe(
      "Edited view.ts +2 −1, read a.ts",
    );
  });

  it("names a test run, a new file and the web", () => {
    expect(groupLabel([call(1, "Bash", "cd app && pnpm test -- --run"), call(2, "Write", "test/view.test.js")])).toBe(
      "Created view.test.js, ran the tests",
    );
    expect(groupLabel([call(3, "WebSearch", "q"), call(4, "WebFetch", "https://x"), call(5, "WebFetch", "https://y")])).toBe(
      "Searched the web, read 2 pages",
    );
  });

  it("counts helper agents and other tools", () => {
    expect(groupLabel([call(1, "Agent", "Explore"), call(2, "Task", "Review"), call(3, "mcp__x__y", "")])).toBe(
      "Ran 2 helper agents, used a tool",
    );
  });
});

describe("failures", () => {
  it("counts an error result, and a test run whose output failed though the command didn't", () => {
    expect(callFailed(call(1, "Bash", "ls nope", {}, { error: true }))).toBe(true);
    expect(callFailed(call(2, "Bash", "npm test 2>&1 | tail -5", {}, { text: "# tests 7\n# pass 6\n# fail 1" }))).toBe(true);
    expect(callFailed(call(3, "Bash", "npm test", {}, { text: "# tests 7\n# pass 7\n# fail 0" }))).toBe(false);
    expect(callFailed(call(4, "Bash", "grep 'not ok' log", {}, { text: "not ok 1 - x" }))).toBe(false);
  });
});

describe("editCards", () => {
  it("merges a file's edits into one card and counts its lines", () => {
    const cards = editCards([
      call(1, "Edit", "src/a.ts", { diff: "- x\n+ y" }),
      call(2, "Write", "src/n.ts", { diff: "+ 1\n+ 2" }),
      call(3, "Edit", "src/a.ts", { diff: "+ z" }),
    ]);
    expect(cards.map((c) => [c.file, c.add, c.del, c.created])).toEqual([
      ["a.ts", 2, 1, false],
      ["n.ts", 2, 0, true],
    ]);
    expect(cards[0]!.diff).toBe("- x\n+ y\n…\n+ z");
  });

  it("leaves out an edit that failed", () => {
    expect(editCards([call(1, "Edit", "a.ts", { diff: "+ y" }, { error: true })])).toEqual([]);
  });

  it("counts a diff's lines by their marks", () => {
    expect(diffCounts("- a\n+ b\n+ c\n  d\n…")).toEqual({ add: 2, del: 1 });
  });
});

describe("presentWords", () => {
  it("uses the agent's own description of a command, never the command", () => {
    expect(presentWords(s(1, "tool", { name: "Bash", summary: "git log -3", doing: "Running: Check the last commits" }))).toBe(
      "Check the last commits",
    );
    expect(presentWords(s(1, "tool", { name: "Bash", summary: "ls | head", doing: "Running: ls | head" }))).toBe("Running a command");
    expect(presentWords(s(1, "tool", { name: "Bash", summary: "cargo test -p x", doing: "Running: cargo test -p x" }))).toBe(
      "Running the tests",
    );
  });
});

describe("todoChecklist", () => {
  it("is the newest to-do list, the one in progress in its active words", () => {
    const list = todoChecklist([
      s(1, "todos", { todos: [{ content: "A", status: "pending" }] }),
      s(2, "todos", {
        todos: [
          { content: "A", status: "completed" },
          { content: "B", status: "in_progress", activeForm: "Doing B" },
          { content: "C", status: "pending" },
        ],
      }),
    ])!;
    expect(list.items.map((i) => [i.title, i.state])).toEqual([
      ["A", "done"],
      ["Doing B", "doing"],
      ["C", "todo"],
    ]);
    expect(checklistNow(list)).toEqual({ done: 1, total: 3, now: "Doing B" });
  });

  it("is nothing without a to-do list", () => {
    expect(todoChecklist([s(1, "text", { text: "hi" })])).toBeNull();
  });
});

describe("planChecklist", () => {
  const step = (id: number, state: string, parent?: number): PlanStep => ({
    id,
    parent,
    title: `Step ${id}`,
    state,
    updated: "2026-12-03T10:00:00Z",
  });

  it("counts leaf steps instead of top-level containers and hides active doing when not running", () => {
    const list = planChecklist([
      step(1, "doing"),
      step(2, "done", 1),
      step(3, "done", 1),
      step(4, "done", 1),
      step(5, "done", 1),
      step(6, "doing", 1),
      step(7, "todo", 1),
      step(8, "todo"),
      step(9, "todo", 8),
      step(10, "todo", 8),
      step(11, "todo", 8),
    ])!;
    expect(checklistNow(list, true)).toEqual({ done: 4, total: 9, now: "Step 6" });
    expect(checklistNow(list, false)).toEqual({ done: 4, total: 9, now: "Step 7" });
  });
});

describe("a long tool output", () => {
  const note = [
    "---",
    "name: ios-testflight-recipe",
    "---",
    "- unlock ~/Library/Keychains/signing.keychain-db with ~/.config/signing/keychain-pass",
    ...Array.from({ length: 30 }, (_, i) => `drwxr-xr-x@ 34 me  staff  1088 Nov 29 02:${10 + i} src-${i + 10}`),
    "Shell cwd was reset to /work/me/project",
  ].join("\n");

  it("folds into one line saying what the call did, with its output only in the details, cleaned and masked", () => {
    const steps = [
      s(1, "text", { text: "I'll read the recipe." }),
      s(2, "tool", { name: "Bash", id: "c1", summary: "cat ~/.claude/memory/ios-testflight-recipe.md; ls -l ~/builds ~/runner" }),
      s(3, "result", { id: "c1", text: note }),
      s(4, "text", { text: "Done." }),
    ];
    const items = calmItems(steps, false);
    expect(items.map((i) => i.kind)).toEqual(["text", "group", "text"]);
    const group = items[1] as Group;
    expect(group.label).toBe("Ran a command");
    expect(group.calls.map(callLine)).toEqual(["Read ios-testflight-recipe.md, listed ~/builds, ~/runner"]);
    const details = detailText(group.calls[0]!.result!.text!);
    expect(details).toContain("unlock [hidden path] with [hidden path]");
    expect(details).not.toContain("Shell cwd");
  });

  it("pairs an imported transcript's results that carry no id", () => {
    const steps = [s(1, "tool", { name: "Bash", summary: "cargo test -p api" }), s(2, "result", { text: "test result: FAILED. 1 failed" })];
    const group = calmItems(steps, false)[0] as Group;
    expect(group.calls[0]!.result?.text).toContain("FAILED");
    expect(group.failed).toBe(1);
    expect(group.running).toBe(false);
  });
});
