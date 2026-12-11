// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildClaudeLoginCommand,
  buildClaudeSearchPath,
  detectLocalClaudeBinary,
  extractMarkedPath,
  formatSubscriptionLabel,
  getClaudeInstallCommand,
  knownClaudeCliDirs,
  parseClaudeAuthOutput,
  parseClaudeVersionOutput,
  probeLocalClaudeStatus,
  resetCachedShellPathForTest,
  resolveUserShellPath,
  sanitizeClaudeInput,
} from "./claudeCli.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  resetCachedShellPathForTest();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("claudeCli shell PATH, directory discovery, and parsing", () => {
  it("extracts marked login-shell PATH cleanly even with profile banners", () => {
    const noisy = [
      "Welcome to shell",
      "__OPENSECOND_PATH_START__/opt/homebrew/bin:/usr/local/bin:/usr/bin__OPENSECOND_PATH_END__",
      "trailing output",
    ].join("\n");
    expect(extractMarkedPath(noisy)).toBe("/opt/homebrew/bin:/usr/local/bin:/usr/bin");
    expect(extractMarkedPath("no markers here")).toBeNull();
  });

  it("caches resolved shell PATH and falls back across shells", () => {
    const calls: string[] = [];
    const resolved = resolveUserShellPath("darwin", { SHELL: "/bin/broken-shell" }, (file) => {
      calls.push(file);
      if (file === "/bin/broken-shell") throw new Error("timeout");
      if (file === "/bin/zsh") {
        return "banner\n__OPENSECOND_PATH_START__/opt/homebrew/bin:/Users/example/.local/bin__OPENSECOND_PATH_END__\n";
      }
      return "";
    });
    expect(resolved).toBe("/opt/homebrew/bin:/Users/example/.local/bin");
    expect(calls).toEqual(["/bin/broken-shell", "/bin/zsh"]);

    // Subsequent call uses module cache.
    const cached = resolveUserShellPath("darwin", {}, () => {
      throw new Error("should not run again");
    });
    expect(cached).toBe("/opt/homebrew/bin:/Users/example/.local/bin");
  });

  it("enumerates known Claude CLI directories per OS", () => {
    const macDirs = knownClaudeCliDirs("darwin", "/Users/example", {});
    expect(macDirs).toContain("/Users/example/.local/bin");
    expect(macDirs).toContain("/Users/example/.claude/local");
    expect(macDirs).toContain("/opt/homebrew/bin");
    expect(macDirs).toContain("/Users/example/.bun/bin");

    const winDirs = knownClaudeCliDirs("win32", "C:\\Users\\example", {
      USERPROFILE: "C:\\Users\\example",
      APPDATA: "C:\\Users\\example\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\example\\AppData\\Local",
    });
    expect(winDirs.some((d) => d.includes(".local") && d.endsWith("bin"))).toBe(true);
    expect(winDirs.some((d) => d.includes("AppData") && d.endsWith("npm"))).toBe(true);
    expect(winDirs.some((d) => d.includes("WinGet"))).toBe(true);
  });

  it("parses versions, subscription tiers, and JSON/text auth output", () => {
    expect(parseClaudeVersionOutput("2.1.322 (Claude Code)\n")).toBe("2.1.322");
    expect(parseClaudeVersionOutput("\nv2.0.15\n")).toBe("2.0.15");
    expect(parseClaudeVersionOutput("   \n")).toBeUndefined();

    expect(formatSubscriptionLabel("max_20x")).toBe("Claude Max (20x)");
    expect(formatSubscriptionLabel("pro")).toBe("Claude Pro");
    expect(formatSubscriptionLabel("enterprise")).toBe("Claude Enterprise");

    const readyJson = parseClaudeAuthOutput(
      JSON.stringify({
        loggedIn: true,
        authMethod: "claude.ai",
        planTier: "max_5x",
        email: "user@example.com",
        orgName: "Example Org",
        configDirectory: "/home/example/.claude",
      }),
      "",
      0,
    );
    expect(readyJson).toEqual({
      state: "ready",
      loggedIn: true,
      authMethod: "claude.ai",
      subscription: "Claude Max (5x)",
      email: "user@example.com",
      orgName: "Example Org",
      configDir: "/home/example/.claude",
      detail: undefined,
    });

    const loggedOutText = parseClaudeAuthOutput("Not logged in. Please run claude auth login.", "", 1);
    expect(loggedOutText.state).toBe("installed_not_logged_in");
    expect(loggedOutText.loggedIn).toBe(false);
  });

  it("sanitizes inputs and formats OS install/login commands", () => {
    expect(sanitizeClaudeInput("  /usr/local/bin/claude  ")).toBe("/usr/local/bin/claude");
    expect(sanitizeClaudeInput("bad\npath")).toBeUndefined();
    expect(sanitizeClaudeInput("   ")).toBeUndefined();

    expect(getClaudeInstallCommand("darwin")).toBe("curl -fsSL https://claude.ai/install.sh | bash");
    expect(getClaudeInstallCommand("win32")).toBe("irm https://claude.ai/install.ps1 | iex");

    expect(
      buildClaudeLoginCommand({
        binaryPath: "/opt/bin/claude",
        configDir: "/home/example/.claude-work",
        platform: "linux",
      }),
    ).toBe("CLAUDE_CONFIG_DIR='/home/example/.claude-work' '/opt/bin/claude' auth login");
    expect(
      buildClaudeLoginCommand({
        configDir: "C:\\Users\\example\\.claude-work",
        platform: "win32",
      }),
    ).toBe("$env:CLAUDE_CONFIG_DIR='C:\\Users\\example\\.claude-work'; claude auth login");
  });

  it("probes all four states against isolated mock binaries and forwards CLAUDE_CONFIG_DIR cleanly", async () => {
    const emptyHome = makeTempDir("eh-claude-empty-");
    const notInstalled = await probeLocalClaudeStatus({
      platform: "linux",
      homeDir: emptyHome,
      env: { PATH: emptyHome },
      shellPath: null,
    });
    expect(notInstalled.state).toBe("not_installed");
    expect(notInstalled.loggedIn).toBe(false);

    const home = makeTempDir("eh-claude-home-");
    const binDir = path.join(home, ".local", "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const binPath = path.join(binDir, "claude");
    const customConfig = path.join(home, ".claude-alt");

    const writeMock = (script: string) => {
      fs.writeFileSync(binPath, script, { mode: 0o755 });
    };

    // 1. Ready + verifies stripped API key env and forwarded CLAUDE_CONFIG_DIR
    writeMock(`#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "2.1.322 (Claude Code)"
  exit 0
fi
if [ -n "$ANTHROPIC_API_KEY" ] || [ -n "$ANTHROPIC_AUTH_TOKEN" ]; then
  echo "leaked-api-env" >&2
  exit 1
fi
printf '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","email":"user@example.com","configDirectory":"%s"}\n' "$CLAUDE_CONFIG_DIR"
`);

    const search = buildClaudeSearchPath({ platform: "linux", homeDir: home, currentPath: "", shellPath: null });
    expect(detectLocalClaudeBinary({ platform: "linux", homeDir: home, searchPath: search, shellPath: null })).toBe(binPath);

    const ready = await probeLocalClaudeStatus({
      platform: "linux",
      homeDir: home,
      configDir: customConfig,
      env: {
        PATH: "",
        ANTHROPIC_API_KEY: "should-be-stripped",
        ANTHROPIC_AUTH_TOKEN: "should-be-stripped",
      },
      shellPath: null,
    });
    expect(ready.state).toBe("ready");
    expect(ready.loggedIn).toBe(true);
    expect(ready.binaryPath).toBe(binPath);
    expect(ready.version).toBe("2.1.322");
    expect(ready.subscription).toBe("Claude Max");
    expect(ready.email).toBe("user@example.com");
    expect(ready.configDir).toBe(customConfig);

    // 2. Installed, not logged in
    writeMock(`#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "2.1.322 (Claude Code)"
  exit 0
fi
echo '{"loggedIn":false,"authMethod":"none"}'
exit 1
`);
    const loggedOut = await probeLocalClaudeStatus({
      platform: "linux",
      homeDir: home,
      env: { PATH: "" },
      shellPath: null,
    });
    expect(loggedOut.state).toBe("installed_not_logged_in");
    expect(loggedOut.loggedIn).toBe(false);
    expect(loggedOut.version).toBe("2.1.322");

    // 3. Error state when binary fails unexpectedly
    writeMock(`#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "2.1.322"
  exit 0
fi
echo "corrupted credential store" >&2
exit 2
`);
    const errored = await probeLocalClaudeStatus({
      platform: "linux",
      homeDir: home,
      env: { PATH: "" },
      shellPath: null,
    });
    expect(errored.state).toBe("error");
    expect(errored.detail).toContain("corrupted credential store");

    // 4. Explicit missing binaryPath reports error cleanly
    const missingCustom = await probeLocalClaudeStatus({
      platform: "linux",
      homeDir: home,
      binaryPath: path.join(home, "nonexistent", "claude"),
      env: { PATH: "" },
      shellPath: null,
    });
    expect(missingCustom.state).toBe("error");
    expect(missingCustom.loggedIn).toBe(false);
  });
});
