import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionStep } from "@/api/types.ts";
import { ThemeProvider } from "@/design-system/index.ts";
import { SessionTranscriptView } from "./SessionTranscriptView.tsx";

/** A made-up token in a JSON web token's shape, put together here so secret scanners don't take it for a real one. */
const FAKE_JWT = ["eyJhbGciOiJFUzI1NiJ9", "eyJpc3MiOiI2OWE2In0", "c2lnbmF0dXJlLWhlcmU"].join(".");

afterEach(() => {
  cleanup();
});

// A run like the one that showed a whole tool output in a task's activity: a Bash call that printed a note with key
// paths and a token, a folder listing and the shell's "cwd was reset" line, then a long Read, around the agent's words.
const NOTE = [
  "---",
  "name: ios-testflight-recipe",
  "---",
  "Builds live in ~/builds (export-N/, src-N/).",
  "- unlock ~/Library/Keychains/signing.keychain-db with ~/.config/signing/keychain-pass",
  `- ASC_API_TOKEN=${FAKE_JWT}`,
  ...Array.from({ length: 20 }, (_, i) => `drwxr-xr-x@ 34 me  staff  1088 Nov 29 02:${10 + i} src-${i + 10}`),
  "Shell cwd was reset to /work/me/project",
].join("\n");
const FILE = Array.from({ length: 140 }, (_, i) => `export const value${i} = ${i};`).join("\n");

const at = null;
const steps: SessionStep[] = [
  { seq: 1, turn: "r-1:1", at, kind: "user", text: "Find how the iPhone build is made." },
  { seq: 2, turn: "r-1:1", at, kind: "text", text: "I'll read the build recipe first." },
  {
    seq: 3,
    turn: "r-1:1",
    at,
    kind: "tool",
    name: "Bash",
    id: "c1",
    summary: "cat ~/.claude/memory/ios-testflight-recipe.md; ls -l ~/builds ~/runner",
  },
  { seq: 4, turn: "r-1:1", at, kind: "result", id: "c1", text: NOTE },
  { seq: 5, turn: "r-1:1", at, kind: "tool", name: "Read", id: "c2", summary: "/work/me/project/apps/mobile/app.config.ts" },
  { seq: 6, turn: "r-1:1", at, kind: "result", id: "c2", text: FILE },
  { seq: 7, turn: "r-1:1", at, kind: "text", text: "The build is made from a fresh clone per build number." },
  { seq: 8, turn: "r-1:1", at, kind: "end", n: 1, outcome: "completed" },
];

function view(list: SessionStep[], collapseToolGroups = false) {
  return render(
    <ThemeProvider>
      <SessionTranscriptView steps={list} collapseToolGroups={collapseToolGroups} onOpenExternal={() => undefined} />
    </ThemeProvider>,
  );
}

/** What the transcript shows, row by row. */
const rows = (root: HTMLElement) => [...root.firstElementChild!.children].map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim());

describe("tool calls in a transcript", () => {
  it("show a long Read or Bash result as a single line by default", () => {
    const { container } = view(steps);
    expect(rows(container)).toMatchInlineSnapshot(`
      [
        "YouFind how the iPhone build is made.",
        "I'll read the build recipe first.",
        "Read ios-testflight-recipe.md, listed ~/builds, ~/runnerRead app.config.ts",
        "The build is made from a fresh clone per build number.",
      ]
    `);
    const bash = screen.getByTestId("session-tool-3");
    expect(bash).toHaveAttribute("aria-expanded", "false");
    expect(bash).toHaveAttribute("data-status", "ok");
    for (const hidden of ["ASC_API_TOKEN", "Shell cwd", "drwxr-xr-x", "export const value"]) {
      expect(container.textContent).not.toContain(hidden);
    }
  });

  it("open into their input and output, cleaned, masked and short until Show all", () => {
    const { container } = view(steps);
    fireEvent.click(screen.getByTestId("session-tool-3"));
    const text = container.textContent ?? "";
    expect(text).toContain("cat ~/.claude/memory/ios-testflight-recipe.md; ls -l ~/builds ~/runner");
    expect(text).toContain("unlock [hidden path] with [hidden path]");
    expect(text).toContain("ASC_API_TOKEN=[hidden]");
    expect(text).not.toContain("eyJhbGci");
    expect(text).not.toContain("keychain-pass");
    expect(text).not.toContain("Shell cwd");
    expect(text).not.toContain("src-29");
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.textContent).toContain("src-29");
    expect(container.textContent).not.toContain("Shell cwd");
  });

  it("fold a long run of calls on the task page into one line in words", () => {
    const many: SessionStep[] = [
      ...steps.slice(0, 6),
      { seq: 9, turn: "r-1:1", at, kind: "tool", name: "Bash", id: "c3", summary: "cargo test -p opensecond-api" },
      { seq: 10, turn: "r-1:1", at, kind: "tool", name: "Edit", id: "c4", summary: "/w/view.ts", diff: "- a\n+ b" },
      ...steps.slice(6),
    ];
    const { container } = view(many, true);
    expect(rows(container)[2]).toBe("Edited view.ts +1 −1, ran the tests and 2 more4");
    fireEvent.click(screen.getByTestId("session-tool-group-3"));
    expect(screen.getByTestId("session-tool-3")).toHaveTextContent("Read ios-testflight-recipe.md, listed ~/builds, ~/runner");
    cleanup();
    expect(rows(view(steps, true).container)[2]).toBe("Read ios-testflight-recipe.md, listed ~/builds, ~/runnerRead app.config.ts");
  });

  it("read old imported transcripts the same way: results without ids, a lost call, the older word for the agent's text", () => {
    const old: SessionStep[] = [
      { seq: 1, turn: null, at: null, kind: "result", text: "a result whose call is gone\nShell cwd was reset to /x" },
      { seq: 2, turn: null, at: null, kind: "tool", name: "Bash", summary: "cd /x && cargo test -p opensecond-api" },
      { seq: 3, turn: null, at: null, kind: "result", text: "test result: ok. 3 passed\nShell cwd was reset to /x" },
      { seq: 4, turn: null, at: null, kind: "assistant", text: "Tests pass." },
    ];
    const { container } = view(old);
    expect(rows(container)).toEqual(["Tool outputRan cargo test -p opensecond-api", "Tests pass."]);
    expect(screen.getByTestId("session-tool-2")).toHaveAttribute("data-status", "ok");
    fireEvent.click(screen.getByTestId("session-tool-2"));
    expect(container.textContent).toContain("test result: ok. 3 passed");
    expect(container.textContent).not.toContain("Shell cwd");
  });
});
