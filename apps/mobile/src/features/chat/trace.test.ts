import { describe, expect, it } from "vitest";
import { classifyDiffLine, stepDetailSubline, traceLayout, traceSummaryLine } from "./trace";

describe("inline trace formatting and step detail sublines", () => {
  it("formats summary lines omitting zero file and command counts", () => {
    expect(traceSummaryLine({ steps: 9, files: 3, added: 42, removed: 9, commands: 2 })).toBe(
      "9 steps · 3 files changed +42 \u22129 · 2 commands",
    );
    expect(traceSummaryLine({ steps: 1, files: 0, added: 0, removed: 0, commands: 1 })).toBe("1 step · 1 command");
    expect(traceSummaryLine({ steps: 2, files: 1, added: 5, removed: 0, commands: 0 })).toBe("2 steps · 1 file changed +5 \u22120");
  });

  it("formats step detail sublines from command, files, or output", () => {
    expect(stepDetailSubline({ command: "cargo test", exit: 0 })).toBe("cargo test (exit 0)");
    expect(stepDetailSubline({ command: "ls -la" })).toBe("ls -la");
    const unbrokenCmd =
      "gh release view v0.1.0-alpha.5 -R example/repo --json name,tagName,assets --jq '{name,tagName,dmg:([.assets[]|select(.name|endswith(\".dmg\"))])}' && curl -sI https://example.com/releases/tag/v0.1.0-alpha.5";
    expect(stepDetailSubline({ command: unbrokenCmd, exit: 0 })).toBe(`${unbrokenCmd} (exit 0)`);
    expect(
      stepDetailSubline({
        files: [
          { path: "src/main.rs", edited: true, added: 4, removed: 1 },
          { path: "src/lib.rs", edited: false },
          { path: "Cargo.toml", edited: false },
        ],
      }),
    ).toBe("src/main.rs +4 \u22121, src/lib.rs, +1 more");
    expect(stepDetailSubline({ output: "\n  hello world  \nsecond line" })).toBe("hello world");
    expect(stepDetailSubline(undefined)).toBeNull();
  });

  it("classifies unified diff lines", () => {
    expect(classifyDiffLine("+++ b/a.ts")).toBe("meta");
    expect(classifyDiffLine("--- a/a.ts")).toBe("meta");
    expect(classifyDiffLine("@@ -1 +1 @@")).toBe("meta");
    expect(classifyDiffLine("+const a = 1;")).toBe("add");
    expect(classifyDiffLine("-const a = 0;")).toBe("remove");
    expect(classifyDiffLine(" export {};")).toBe("context");
  });

  it("constrains trace containers and unbroken text rows within card width", () => {
    expect(traceLayout.card).toMatchObject({ minWidth: 0, maxWidth: "100%", overflow: "hidden" });
    expect(traceLayout.commandRow).toMatchObject({ flexDirection: "row", flexWrap: "wrap", minWidth: 0, maxWidth: "100%" });
    expect(traceLayout.commandBox).toMatchObject({ flexShrink: 1, minWidth: 0, maxWidth: "100%", overflow: "hidden" });
    expect(traceLayout.exitBadge).toMatchObject({ flexShrink: 0, overflow: "hidden" });
    expect(traceLayout.fileRow).toMatchObject({ flexDirection: "row", minWidth: 0, maxWidth: "100%", overflow: "hidden" });
    expect(traceLayout.filePath).toMatchObject({ flexShrink: 1, minWidth: 0 });
    expect(traceLayout.fileStats).toMatchObject({ flexShrink: 0 });
    expect(traceLayout.codeBlock).toMatchObject({ minWidth: 0, maxWidth: "100%", overflow: "hidden" });
    expect(traceLayout.wrapText).toMatchObject({ flexShrink: 1, minWidth: 0 });
  });
});
