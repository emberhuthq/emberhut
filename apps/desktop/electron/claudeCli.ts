import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ClaudeActionResult, ClaudeCliStatusSnapshot, ClaudeProbeOptions } from "../src/shared/ipc.ts";

const MARK_START = "__OPENSECOND_PATH_START__";
const MARK_END = "__OPENSECOND_PATH_END__";
const STRIP_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDECODE"] as const;

export const CLAUDE_INSTALL_COMMAND_UNIX = "curl -fsSL https://claude.ai/install.sh | bash";
export const CLAUDE_INSTALL_COMMAND_WIN32 = "irm https://claude.ai/install.ps1 | iex";

let cachedShellPath: string | null | undefined;

export function resetCachedShellPathForTest(): void {
  cachedShellPath = undefined;
}

export function sanitizeClaudeInput(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1_024) return undefined;
  for (let i = 0; i < trimmed.length; i += 1) {
    const c = trimmed.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return undefined;
  }
  return trimmed;
}

export function getClaudeInstallCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? CLAUDE_INSTALL_COMMAND_WIN32 : CLAUDE_INSTALL_COMMAND_UNIX;
}

export function extractMarkedPath(output: string): string | null {
  const start = output.indexOf(MARK_START);
  if (start === -1) return null;
  const from = start + MARK_START.length;
  const end = output.indexOf(MARK_END, from);
  if (end === -1) return null;
  const val = output.slice(from, end).trim();
  return val || null;
}

export function resolveUserShellPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  runner: (file: string, args: string[], timeoutMs: number) => string = (file, args, timeout) =>
    execFileSync(file, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "ignore"] }),
): string | null {
  if (platform === "win32") return null;
  if (cachedShellPath !== undefined) return cachedShellPath;

  const shells = [env.SHELL?.trim(), "/bin/zsh", "/bin/bash", "/bin/sh"].filter(
    (v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i,
  );
  for (const shell of shells) {
    try {
      const parsed = extractMarkedPath(runner(shell, ["-lc", `printf '${MARK_START}%s${MARK_END}' "$PATH"`], 3_000));
      if (parsed) return (cachedShellPath = parsed);
    } catch {
      // Try next login shell fallback.
    }
  }
  if (platform === "darwin") {
    try {
      const val = runner("launchctl", ["getenv", "PATH"], 3_000).trim();
      if (val) return (cachedShellPath = val);
    } catch {
      // Ignore launchctl absence or timeout.
    }
  }
  return (cachedShellPath = null);
}

function newestNvmNodeBin(homeDir: string): string | null {
  const dir = path.join(homeDir, ".nvm", "versions", "node");
  try {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" }));
    return entries[0] ? path.join(dir, entries[0], "bin") : null;
  } catch {
    return null;
  }
}

export function knownClaudeCliDirs(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform === "win32") {
    const p = env.USERPROFILE?.trim() || homeDir;
    const app = env.APPDATA?.trim() || path.join(p, "AppData", "Roaming");
    const loc = env.LOCALAPPDATA?.trim() || path.join(p, "AppData", "Local");
    const specs: Array<[string, ...string[]]> = [
      [p, ".local", "bin"],
      [p, ".claude", "local"],
      [app, "npm"],
      [loc, "Programs", "claude"],
      [loc, "Programs", "nodejs"],
      [loc, "pnpm"],
      [loc, "Volta", "bin"],
      [p, ".bun", "bin"],
      [p, "scoop", "shims"],
      [loc, "Microsoft", "WinGet", "Links"],
      [p, ".cargo", "bin"],
    ];
    return specs.map(([base, ...segs]) => path.join(base, ...segs));
  }

  const unixDirs = [
    ".local/bin",
    ".claude/local",
    ".claude/local/bin",
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    path.join("/", "home", "linuxbrew", ".linuxbrew", "bin"),
    "/usr/local/bin",
    ".npm-global/bin",
    ".volta/bin",
    ".bun/bin",
    ".asdf/shims",
    ".local/share/mise/shims",
    ".fnm/current/bin",
    ".nvm/current/bin",
  ].map((s) => (s.startsWith("/") ? s : path.join(homeDir, s)));
  const nvm = newestNvmNodeBin(homeDir);
  if (nvm) unixDirs.push(nvm);
  unixDirs.push(path.join(homeDir, ".cargo/bin"), "/usr/bin", "/bin");
  return unixDirs;
}

export function buildClaudeSearchPath(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  currentPath?: string;
  shellPath?: string | null;
  extraDirs?: string[];
}): string {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const sep = platform === "win32" ? ";" : ":";
  const all = [
    ...(options?.currentPath ?? env.PATH ?? "").split(sep),
    ...(options?.shellPath ?? "").split(sep),
    ...(options?.extraDirs ?? []),
    ...knownClaudeCliDirs(platform, homeDir, env),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of all) {
    const entry = raw.trim();
    if (!entry) continue;
    const key = platform === "win32" ? entry.toLowerCase() : entry;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(entry);
    }
  }
  return out.join(sep);
}

function expandTilde(raw: string, home: string): string {
  return raw === "~" ? home : raw.startsWith("~/") || raw.startsWith("~\\") ? path.join(home, raw.slice(2)) : raw;
}

function isRunnableFile(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform !== "win32") fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function execNames(cmd: string, platform: NodeJS.Platform): string[] {
  return platform !== "win32" || /\.(exe|cmd|bat)$/i.test(cmd) ? [cmd] : [`${cmd}.exe`, `${cmd}.cmd`, `${cmd}.bat`, cmd];
}

export function detectLocalClaudeBinary(options?: {
  binaryPath?: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  shellPath?: string | null;
  searchPath?: string;
}): string | null {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const explicit = sanitizeClaudeInput(options?.binaryPath);

  if (explicit) {
    const expanded = expandTilde(explicit, homeDir);
    if (expanded.includes("/") || expanded.includes("\\") || path.isAbsolute(expanded)) {
      const resolved = path.resolve(expanded);
      return execNames(resolved, platform).find((c) => isRunnableFile(c, platform)) ?? null;
    }
  }

  const sep = platform === "win32" ? ";" : ":";
  const search =
    options?.searchPath ??
    buildClaudeSearchPath({
      platform,
      homeDir,
      env,
      shellPath: options?.shellPath !== undefined ? options.shellPath : resolveUserShellPath(platform, env),
    });
  const names = execNames(explicit ?? "claude", platform);
  for (const dir of search.split(sep)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isRunnableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}

export function parseClaudeVersionOutput(output: string): string | undefined {
  const line = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return undefined;
  const token = line.split(/\s+/).find((w) => /^\d/.test(w.replace(/^v/, "")));
  return token ? token.replace(/^v/, "") : line;
}

interface CmdResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: string;
}

function runBoundedCli(
  binary: string,
  args: string[],
  timeout: number,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<CmdResult> {
  return new Promise((resolve) => {
    const winBatch = platform === "win32" && /\.(cmd|bat)$/i.test(binary);
    execFile(
      winBatch ? env.ComSpec || "cmd.exe" : binary,
      winBatch ? ["/d", "/c", binary, ...args] : args,
      { encoding: "utf8", timeout, maxBuffer: 1024 * 1024, windowsHide: true, env },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr, timedOut: false });
        const e = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null; code?: number | string };
        const timedOut = Boolean(e.killed) || e.signal === "SIGTERM";
        resolve(
          typeof e.code === "number"
            ? { code: e.code, stdout, stderr, timedOut }
            : { code: null, stdout, stderr, timedOut, spawnError: e.message },
        );
      },
    );
  });
}

function firstStr(rec: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function parseJsonObj(text: string): Record<string, unknown> | null {
  const s = text.trim();
  if (!s.startsWith("{")) return null;
  try {
    const v: unknown = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const SUBSCRIPTION_MAP: Record<string, string> = {
  max20x: "Claude Max (20x)",
  max20: "Claude Max (20x)",
  max5x: "Claude Max (5x)",
  max5: "Claude Max (5x)",
  max: "Claude Max",
  pro: "Claude Pro",
  team: "Claude Team",
  enterprise: "Claude Enterprise",
  free: "Claude Free",
};

export function formatSubscriptionLabel(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const norm = trimmed
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
    .replace(/^claude/, "")
    .replace(/(subscription|plan)+$/, "");
  return SUBSCRIPTION_MAP[norm] ?? (trimmed.startsWith("Claude ") ? trimmed : `Claude ${trimmed}`);
}

export function parseClaudeAuthOutput(
  stdout: string,
  stderr: string,
  code: number | null,
  fallbackConfigDir?: string,
): Pick<ClaudeCliStatusSnapshot, "state" | "loggedIn" | "authMethod" | "subscription" | "email" | "orgName" | "configDir" | "detail"> {
  const json = parseJsonObj(stdout) ?? parseJsonObj(stderr);
  if (json) {
    const loggedIn = typeof json.loggedIn === "boolean" ? json.loggedIn : typeof json.logged_in === "boolean" ? json.logged_in : code === 0;
    return {
      state: loggedIn ? "ready" : "installed_not_logged_in",
      loggedIn,
      authMethod: firstStr(json, ["authMethod", "auth_method", "apiProvider", "api_provider"]),
      subscription: formatSubscriptionLabel(
        firstStr(json, ["planTier", "plan_tier", "subscriptionType", "subscription_type", "subscription"]),
      ),
      email: firstStr(json, ["email", "accountEmail", "account_email"]),
      orgName: firstStr(json, ["orgName", "org_name"]),
      configDir: firstStr(json, ["configDirectory", "config_directory", "configDir", "config_dir"]) ?? fallbackConfigDir,
      detail: loggedIn ? undefined : (firstStr(json, ["message", "detail"]) ?? "Sign in with Claude to connect your subscription."),
    };
  }

  const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
  const lower = combined.toLowerCase();
  const loggedOut =
    lower.includes("not logged in") ||
    lower.includes("logged out") ||
    lower.includes("not authenticated") ||
    lower.includes("please log in") ||
    lower.includes("claude auth login");
  if (loggedOut || (code !== 0 && lower.includes("auth"))) {
    return {
      state: "installed_not_logged_in",
      loggedIn: false,
      configDir: fallbackConfigDir,
      detail: "Claude Code is installed but not signed in yet.",
    };
  }
  if (lower.includes("logged in") || lower.includes("authenticated as")) {
    const email = combined.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0];
    return { state: "ready", loggedIn: true, email, configDir: fallbackConfigDir };
  }
  if (code !== 0) {
    return {
      state: "error",
      loggedIn: false,
      configDir: fallbackConfigDir,
      detail: combined || "Failed to inspect Claude CLI auth status.",
    };
  }
  return {
    state: "installed_not_logged_in",
    loggedIn: false,
    configDir: fallbackConfigDir,
    detail: "Could not confirm Claude CLI auth status; sign in again.",
  };
}

function buildSanitizedChildEnv(env: NodeJS.ProcessEnv, childPath: string, configDir?: string): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = { ...env, PATH: childPath };
  for (const k of STRIP_ENV) delete child[k];
  if (configDir) child.CLAUDE_CONFIG_DIR = configDir;
  return child;
}

function validatePaths(
  options: ClaudeProbeOptions | undefined,
  homeDir: string,
): { ok: true; binaryPath?: string; configDir?: string } | { ok: false; error: string } {
  const rawBin = options?.binaryPath?.trim();
  const safeBin = sanitizeClaudeInput(options?.binaryPath);
  if (rawBin && !safeBin) return { ok: false, error: "Configured binary path is invalid." };
  const rawCfg = options?.configDir?.trim();
  const safeCfg = sanitizeClaudeInput(options?.configDir);
  if (rawCfg && !safeCfg) return { ok: false, error: "Configured CLAUDE_CONFIG_DIR is invalid." };
  return { ok: true, binaryPath: safeBin, configDir: safeCfg ? path.resolve(expandTilde(safeCfg, homeDir)) : undefined };
}

export async function probeLocalClaudeStatus(
  options?: ClaudeProbeOptions & { platform?: NodeJS.Platform; homeDir?: string; env?: NodeJS.ProcessEnv; shellPath?: string | null },
): Promise<ClaudeCliStatusSnapshot> {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const installCommand = getClaudeInstallCommand(platform);
  const valid = validatePaths(options, homeDir);
  if (!valid.ok) {
    return { state: "error", loggedIn: false, detail: valid.error, installCommand };
  }

  const resolved = detectLocalClaudeBinary({
    binaryPath: valid.binaryPath,
    platform,
    homeDir,
    env,
    shellPath: options?.shellPath,
  });
  const loginCommand = buildClaudeLoginCommand({ binaryPath: resolved ?? valid.binaryPath, configDir: valid.configDir, platform });
  const fail = (detail: string, version?: string): ClaudeCliStatusSnapshot => ({
    state: "error",
    binaryPath: resolved ?? undefined,
    version,
    loggedIn: false,
    configDir: valid.configDir,
    detail,
    installCommand,
    loginCommand,
  });

  if (!resolved) {
    return {
      state: valid.binaryPath ? "error" : "not_installed",
      loggedIn: false,
      configDir: valid.configDir,
      detail: valid.binaryPath
        ? `Could not find executable Claude CLI at ${valid.binaryPath}.`
        : "Claude Code CLI was not found on PATH or standard install locations.",
      installCommand,
      loginCommand,
    };
  }

  const childPath = buildClaudeSearchPath({
    platform,
    homeDir,
    env,
    shellPath: options?.shellPath ?? resolveUserShellPath(platform, env),
    extraDirs: [path.dirname(resolved)],
  });
  const childEnv = buildSanitizedChildEnv(env, childPath, valid.configDir);

  const [verRes, authJson] = await Promise.all([
    runBoundedCli(resolved, ["--version"], 5_000, childEnv, platform),
    runBoundedCli(resolved, ["auth", "status", "--json"], 8_000, childEnv, platform),
  ]);
  const version = verRes.code === 0 ? parseClaudeVersionOutput(verRes.stdout) : undefined;
  if (authJson.timedOut) return fail("Timed out checking `claude auth status`.", version);
  if (authJson.spawnError && authJson.code === null) return fail(`Failed to launch Claude CLI: ${authJson.spawnError}`, version);

  let authRes = authJson;
  const hasJson = parseJsonObj(authJson.stdout) ?? parseJsonObj(authJson.stderr);
  const combinedErr = `${authJson.stdout}\n${authJson.stderr}`.toLowerCase();
  if (!hasJson && (combinedErr.includes("unknown option") || combinedErr.includes("unrecognized"))) {
    authRes = await runBoundedCli(resolved, ["auth", "status"], 8_000, childEnv, platform);
  }
  return {
    ...parseClaudeAuthOutput(authRes.stdout, authRes.stderr, authRes.code, valid.configDir),
    binaryPath: resolved,
    version,
    installCommand,
    loginCommand,
  };
}

const quotePosix = (v: string) => `'${v.replace(/'/g, "'\\''")}'`;
const quotePs = (v: string) => `'${v.replace(/'/g, "''")}'`;

export function buildClaudeLoginCommand(options?: { binaryPath?: string; configDir?: string; platform?: NodeJS.Platform }): string {
  const platform = options?.platform ?? process.platform;
  const bin = sanitizeClaudeInput(options?.binaryPath) ?? "claude";
  const cfg = sanitizeClaudeInput(options?.configDir);
  if (platform === "win32") {
    return `${cfg ? `$env:CLAUDE_CONFIG_DIR=${quotePs(cfg)}; ` : ""}${bin === "claude" ? "claude" : `& ${quotePs(bin)}`} auth login`;
  }
  return `${cfg ? `CLAUDE_CONFIG_DIR=${quotePosix(cfg)} ` : ""}${bin === "claude" ? "claude" : quotePosix(bin)} auth login`;
}

function spawnDetached(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { detached: true, stdio: "ignore", env });
      let done = false;
      const finish = (ok: boolean) => {
        if (!done) {
          done = true;
          resolve(ok);
        }
      };
      child.once("error", () => finish(false));
      child.once("spawn", () => {
        child.unref();
        finish(true);
      });
    } catch {
      resolve(false);
    }
  });
}

function findLinuxTerminal(searchPath: string): string | null {
  const terms = ["x-terminal-emulator", "gnome-terminal", "konsole", "xfce4-terminal", "alacritty", "kitty", "wezterm", "foot", "xterm"];
  const dirs = searchPath.split(":").filter(Boolean);
  for (const t of terms) {
    for (const d of dirs) {
      const full = path.join(d, t);
      if (isRunnableFile(full, "linux")) return full;
    }
  }
  return null;
}

const actionOutcome = (launched: boolean, method: string, app: string, command: string): ClaudeActionResult =>
  launched
    ? { launched: true, command, method, detail: `Opened ${app}. Complete the step there, then return to OpenSecond.` }
    : { launched: false, command, detail: `Could not open ${app}. Copy and run the command below.` };

async function openInteractiveShellCommand(
  shellCmd: string,
  displayCmd: string,
  title: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<ClaudeActionResult> {
  const unsetUnix = `unset ${STRIP_ENV.join(" ")}`;
  if (platform === "darwin") {
    const scriptPath = path.join(os.tmpdir(), `opensecond-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}.command`);
    const body = `#!/bin/bash\n${unsetUnix}\necho ${quotePosix(title)}\n${shellCmd}\ns=$?\necho ''\nread -r -p "Press Enter to close..." _\nexit $s\n`;
    fs.writeFileSync(scriptPath, body, { mode: 0o700 });
    return actionOutcome(await spawnDetached("open", ["-a", "Terminal", scriptPath], env), "terminal", "Terminal", displayCmd);
  }
  if (platform === "win32") {
    const ps = `Remove-Item ${STRIP_ENV.map((k) => `Env:${k}`).join(",")} -ErrorAction SilentlyContinue; ${shellCmd}`;
    return actionOutcome(await spawnDetached("powershell.exe", ["-NoExit", "-Command", ps], env), "powershell", "PowerShell", displayCmd);
  }
  const term = findLinuxTerminal(env.PATH ?? "");
  if (!term) return actionOutcome(false, "terminal", "a terminal", displayCmd);
  const base = path.basename(term);
  const cmd = `${unsetUnix}; ${shellCmd}; echo ''; read -r -p 'Press Enter to close... ' _`;
  const args =
    base === "gnome-terminal"
      ? ["--", "bash", "-lc", cmd]
      : base === "wezterm"
        ? ["start", "--", "bash", "-lc", cmd]
        : ["-e", "bash", "-lc", cmd];
  return actionOutcome(await spawnDetached(term, args, env), "terminal", "your terminal", displayCmd);
}

export async function launchClaudeSignIn(
  options?: ClaudeProbeOptions & { platform?: NodeJS.Platform; homeDir?: string; env?: NodeJS.ProcessEnv },
): Promise<ClaudeActionResult> {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const valid = validatePaths(options, homeDir);
  if (!valid.ok) return { launched: false, command: "claude auth login", detail: valid.error };

  const resolved = detectLocalClaudeBinary({ binaryPath: valid.binaryPath, platform, homeDir, env });
  const command = buildClaudeLoginCommand({ binaryPath: resolved ?? valid.binaryPath, configDir: valid.configDir, platform });
  if (!resolved) {
    return { launched: false, command, detail: "Claude Code CLI was not found yet. Install it first or set a custom path." };
  }

  const PATH = buildClaudeSearchPath({
    platform,
    homeDir,
    env,
    shellPath: resolveUserShellPath(platform, env),
    extraDirs: [path.dirname(resolved)],
  });
  return openInteractiveShellCommand(command, command, "OpenSecond: Sign in with Claude", platform, { ...env, PATH });
}

export async function launchClaudeInstall(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<ClaudeActionResult> {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;
  const command = getClaudeInstallCommand(platform);
  const PATH = buildClaudeSearchPath({ platform, homeDir, env, shellPath: resolveUserShellPath(platform, env) });
  return openInteractiveShellCommand(command, command, "OpenSecond: Install Claude Code", platform, { ...env, PATH });
}
