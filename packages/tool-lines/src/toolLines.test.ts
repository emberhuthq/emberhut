import { describe, expect, it } from "vitest";
import {
  HIDDEN,
  HIDDEN_PATH,
  callInput,
  callStatus,
  cleanOutput,
  commandParts,
  detailText,
  groupLabel,
  isKeyPath,
  maskSecrets,
  pairResults,
  shortText,
  toolLine,
  type StepLike,
} from "./index";

/** A made-up token in a JSON web token's shape, put together here so secret scanners don't take it for a real one. */
const FAKE_JWT = ["eyJhbGciOiJFUzI1NiJ9", "eyJpc3MiOiI2OWE2In0", "c2lnbmF0dXJlLWhlcmU"].join(".");
const tool = (seq: number, name: string, summary: string, extra: Partial<StepLike> = {}): StepLike => ({
  seq,
  kind: "tool",
  name,
  summary,
  ...extra,
});
const result = (seq: number, text: string, extra: Partial<StepLike> = {}): StepLike => ({ seq, kind: "result", text, ...extra });

describe("toolLine", () => {
  it("reads a Bash call that prints a note and lists folders as what it did, not its output", () => {
    const call = tool(1, "Bash", "cat ~/.claude/memory/ios-testflight-recipe.md; ls -l ~/builds ~/runner");
    expect(toolLine(call)).toBe("Read ios-testflight-recipe.md, listed ~/builds, ~/runner");
  });

  it("names a command by what it runs, without its cd, wrappers or heredoc", () => {
    expect(toolLine(tool(1, "Bash", "cd /work/app && cargo test -p opensecond-api"))).toBe("Ran cargo test -p opensecond-api");
    expect(toolLine(tool(1, "Bash", "timeout 60 FOO=1 git status"))).toBe("Ran git status");
    expect(toolLine(tool(1, "Bash", "ls ~/builds | tail -3"))).toBe("Listed ~/builds");
    expect(toolLine(tool(1, "Bash", "cd /x && python3 - <<'EOF'\nimport os\nprint(1)\nEOF", { doing: "Running: Count the rows" }))).toBe(
      "Ran a python script: count the rows",
    );
    expect(toolLine(tool(1, "Bash", "a; b; c; d"))).toBe("Ran a, ran b and 2 more");
  });

  it("keeps a long command to one short line", () => {
    const line = toolLine(tool(1, "Bash", `node scripts/build.mjs ${"--flag ".repeat(30)}`));
    expect(line.length).toBeLessThanOrEqual(64);
    expect(line).toMatch(/^Ran node scripts\/build\.mjs .*…$/);
  });

  it("finds a Bash command in its input when the summary is missing", () => {
    expect(toolLine({ seq: 1, kind: "tool", name: "Bash", input: '{"command":"ls -la /tmp"}' })).toBe("Listed /tmp");
  });

  it("reads other tools as a verb and their target", () => {
    expect(toolLine(tool(1, "Read", "/work/app/src/view.ts"))).toBe("Read view.ts");
    expect(toolLine(tool(1, "Grep", "TODO"))).toBe("Searched for TODO");
    expect(toolLine(tool(1, "Edit", "/work/a.ts", { diff: "- x\n+ y\n+ z" }))).toBe("Edited a.ts +2 −1");
    expect(toolLine(tool(1, "Write", "/work/new.ts"))).toBe("Created new.ts");
    expect(toolLine(tool(1, "WebFetch", "https://example.com/docs/page"))).toBe("Read example.com");
    expect(toolLine(tool(1, "mcp__opensecond__plan_step", ""))).toBe("Used plan_step");
  });

  it("masks a key's path even in the line", () => {
    expect(toolLine(tool(1, "Read", "/work/me/.ssh/id_ed25519"))).toBe(`Read ${HIDDEN_PATH}`);
    expect(toolLine(tool(1, "Bash", "cat ~/.config/signing/keychain-pass"))).toBe(`Read ${HIDDEN_PATH}`);
  });
});

describe("commandParts", () => {
  it("splits outside quotes and skips heredoc bodies", () => {
    expect(commandParts(`echo "a; b" && ls; cat <<EOF\nx; y\nEOF\nwc -l f`)).toEqual(['echo "a; b"', "ls", "cat <<EOF", "wc -l f"]);
  });
});

describe("cleanOutput", () => {
  it("drops the shell's cwd note, reminders and colours", () => {
    const text = "\u001b[32mok\u001b[0m\nShell cwd was reset to /work/me/project\n<system-reminder>\nnoise\n</system-reminder>\ndone\n";
    expect(cleanOutput(text)).toBe("ok\ndone");
  });

  it("drops Read's line numbers only when every line has one", () => {
    expect(cleanOutput("     1→a\n     2→b")).toBe("a\nb");
    expect(cleanOutput("12→ means twelve\nplain")).toBe("12→ means twelve\nplain");
  });
});

describe("maskSecrets", () => {
  it("masks tokens, keys and secret assignments", () => {
    const text = [
      `ASC_API_TOKEN=${FAKE_JWT}`,
      "GITHUB_TOKEN: ghp_abcdefghijklmnopqrstuvwxyz0123",
      '"apiKey": "k3yValue99"',
      "Authorization: Bearer abcdefghijklmnop1234",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----",
      "https://user:pa55word@example.com/repo.git",
      "random Ab3dEf9hIj2kLm4nOp6qRs8tUv0wXy1zAB",
    ].join("\n");
    const out = maskSecrets(text);
    for (const secret of ["eyJhbGci", "ghp_abc", "k3yValue99", "abcdefghijklmnop1234", "b3BlbnNzaC1rZXk", "pa55word", "Ab3dEf9h"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain(`GITHUB_TOKEN: ${HIDDEN}`);
    expect(out).toContain(`"apiKey": "${HIDDEN}"`);
  });

  it("masks key and keychain paths and env files", () => {
    const out = maskSecrets(
      "unlock ~/Library/Keychains/signing.keychain-db with ~/.config/signing/keychain-pass. Read /app/.env and C:\\keys\\dev.pem",
    );
    expect(out).toBe(`unlock ${HIDDEN_PATH} with ${HIDDEN_PATH}. Read ${HIDDEN_PATH} and ${HIDDEN_PATH}`);
  });

  it("leaves ordinary words, ids, hashes and code alone", () => {
    const text =
      "the keychain is locked; ASC_KEY_ID=ABC123; profile c110a226-ecaf-4123-a940-a8f160944aaf; commit 0123456789abcdef0123456789abcdef01234567; process.env.HOME; tokens: 18420; source env.sh";
    expect(maskSecrets(text)).toBe(text);
  });

  it("knows a key path from a plain word", () => {
    expect(isKeyPath("~/.ssh/config")).toBe(true);
    expect(isKeyPath("AuthKey_ABC123.p8")).toBe(true);
    expect(isKeyPath("keychain")).toBe(false);
    expect(isKeyPath(".env")).toBe(false);
    expect(isKeyPath("apps/mobile/.env")).toBe(true);
    expect(isKeyPath("src/keys.ts")).toBe(false);
  });
});

describe("details", () => {
  it("are the output cleaned and masked, kept short until Show all", () => {
    const out = detailText(`${Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n")}\nShell cwd was reset to /x`);
    expect(out).not.toContain("Shell cwd");
    const short = shortText(out);
    expect(short.more).toBe(true);
    expect(short.text.split("\n")).toHaveLength(12);
    expect(shortText("two\nlines")).toEqual({ text: "two\nlines", more: false });
  });

  it("show a call's command or path as its input", () => {
    expect(callInput(tool(1, "Bash", "ls -l"))).toBe("ls -l");
    expect(callInput(tool(1, "Read", "/a/b.ts", { input: '{"file_path":"/a/b.ts"}' }))).toBe("/a/b.ts");
    expect(callInput(tool(1, "Grep", "TODO", { input: '{"pattern":"TODO"}' }))).toBe('{"pattern":"TODO"}');
  });
});

describe("pairResults", () => {
  it("pairs a result with its call by id", () => {
    const steps = [
      tool(1, "Read", "a", { id: "c1" }),
      tool(2, "Read", "b", { id: "c2" }),
      result(3, "B", { id: "c2" }),
      result(4, "A", { id: "c1" }),
    ];
    const { results, orphans } = pairResults(steps);
    expect(results.get(1)?.text).toBe("A");
    expect(results.get(2)?.text).toBe("B");
    expect(orphans.size).toBe(0);
  });

  it("pairs an imported transcript's results without ids in order, and keeps a result with no call apart", () => {
    const steps = [result(1, "lost"), tool(2, "Read", "a"), tool(3, "Read", "b"), result(4, "A"), result(5, "B")];
    const { results, orphans } = pairResults(steps);
    expect(results.get(2)?.text).toBe("A");
    expect(results.get(3)?.text).toBe("B");
    expect([...orphans]).toEqual([1]);
  });

  it("gives each call a status", () => {
    const call = tool(1, "Bash", "npm test");
    expect(callStatus({ call, result: null }, true)).toBe("running");
    expect(callStatus({ call, result: null }, false)).toBe("done");
    expect(callStatus({ call, result: result(2, "3 failed") }, false)).toBe("failed");
    expect(callStatus({ call, result: result(2, "ok") }, false)).toBe("ok");
  });
});

describe("groupLabel", () => {
  it("sums a run of calls in words", () => {
    const calls = [tool(1, "Read", "a.ts"), tool(2, "Edit", "src/view.ts", { diff: "- x\n+ y\n+ z" })].map((call) => ({
      call,
      result: null,
    }));
    expect(groupLabel(calls)).toBe("Edited view.ts +2 −1, read a.ts");
  });
});
