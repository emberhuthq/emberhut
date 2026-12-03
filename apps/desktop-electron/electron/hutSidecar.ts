import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { HutKeepLit, HutPairResult, HutStatusSnapshot } from "../src/shared/ipc.ts";

export const DEFAULT_HUT_PORT = 18990;
export const EXTRA_HUT_PORTS = 20;
export const SERVER_BINARY_BASE = "emberhut-server";
export const SERVER_BIN_ENV = "EMBERHUT_SERVER_BIN";

export interface HutPaths {
  dataDir: string;
  databasePath: string;
  machineKeyPath: string;
  secretsDir: string;
  statePath: string;
  logPath: string;
}

export interface HutStateFile {
  port?: number;
  server?: string;
  pid?: number;
  keep?: Partial<HutKeepLit>;
  accounts?: string[];
  moves?: boolean;
}

export interface SpawnedProcess {
  pid: number;
  hasExited: () => boolean;
  kill: (signal?: NodeJS.Signals) => void;
}

export interface CommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export interface ProcessRunner {
  spawnDetachedLog: (program: string, args: string[], cwd: string, env: Record<string, string>, logPath: string) => SpawnedProcess;
  runSync: (program: string, args: string[], cwd?: string, env?: Record<string, string>) => CommandResult;
  terminatePid: (pid: number) => void;
  isPidAlive: (pid: number) => boolean;
}

export interface LoopbackProber {
  checkHealth: (port: number) => Promise<boolean>;
  probeMachineId: (port: number) => Promise<string | null>;
}

export interface SidecarFs {
  exists: (target: string) => boolean;
  isExecutableFile: (target: string) => boolean;
  ensureDirPrivate: (dir: string) => void;
  ensureFilePrivate: (filePath: string) => void;
  readText: (filePath: string) => string | null;
  writeTextPrivate: (filePath: string, content: string) => void;
}

/** Resolves ADR 0030 data, database, secrets, state, and log paths for the host OS. */
export function resolveHutPaths(platform: NodeJS.Platform, homeDir: string, env: Record<string, string | undefined>): HutPaths {
  const xdg = (name: string, fallbackParts: string[]): string => {
    const val = env[name];
    if (val && path.isAbsolute(val)) return val;
    return path.join(homeDir, ...fallbackParts);
  };

  let dataDir: string;
  let logPath: string;

  if (platform === "darwin") {
    dataDir = path.join(homeDir, "Library", "Application Support", "Emberhut", "Hut");
    logPath = path.join(homeDir, "Library", "Logs", "Emberhut", "hut.log");
  } else if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA && path.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : path.join(homeDir, "AppData", "Local");
    const root = path.join(localAppData, "Emberhut");
    dataDir = path.join(root, "Hut");
    logPath = path.join(root, "Logs", "hut.log");
  } else {
    dataDir = path.join(xdg("XDG_DATA_HOME", [".local", "share"]), "emberhut", "hut");
    logPath = path.join(xdg("XDG_STATE_HOME", [".local", "state"]), "emberhut", "hut.log");
  }

  return {
    dataDir,
    databasePath: path.join(dataDir, "emberhut.db"),
    machineKeyPath: path.join(dataDir, "machine.key"),
    secretsDir: path.join(dataDir, "secrets"),
    statePath: path.join(dataDir, "hut.json"),
    logPath,
  };
}

/** Builds a percent-encoded `sqlite://` URL matching `apps/desktop/src/hut/paths.rs`. */
export function databaseUrlFromPath(dbPath: string): string {
  const bytes = Buffer.from(dbPath, "utf8");
  let out = "sqlite://";
  for (const byte of bytes) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9/._~:-]/.test(ch) && ch !== ":") {
      out += ch;
    } else if (byte === 58 && /^[A-Za-z]:/.test(dbPath) && out === `sqlite://${dbPath[0]}`) {
      out += ":";
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

/** Searches bundle, resources, executable directory, and `EMBERHUT_SERVER_BIN` in ADR 0030 order. */
export function findServerBinary(options: {
  platform: NodeJS.Platform;
  exePath: string;
  resourcesPath?: string;
  env: Record<string, string | undefined>;
  isExecutableFile: (target: string) => boolean;
}): string | null {
  const ext = options.platform === "win32" ? ".exe" : "";
  const binName = `${SERVER_BINARY_BASE}${ext}`;
  const candidates: string[] = [];

  // 1. Inside macOS .app/Contents/MacOS/ or resources/bin/
  const exeDir = path.dirname(options.exePath);
  if (options.platform === "darwin" && exeDir.endsWith(path.join("Contents", "MacOS"))) {
    candidates.push(path.join(exeDir, binName));
  }
  if (options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, "bin", binName));
  }
  // 2. Beside executable
  candidates.push(path.join(exeDir, binName));
  // 3. Explicit environment override
  const envBin = options.env[SERVER_BIN_ENV]?.trim();
  if (envBin) {
    candidates.push(envBin);
  }

  for (const candidate of candidates) {
    if (options.isExecutableFile(candidate)) return candidate;
  }
  return null;
}

const CODE_RE = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/;

/** Parses `emberhut-server pair --json` stdout or legacy plain-text pairing output. */
export function parsePairOutput(stdout: string): HutPairResult | null {
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { code?: unknown; expiresAt?: unknown };
        if (typeof parsed.code === "string" && parsed.code.trim().length > 0) {
          return {
            code: parsed.code.trim(),
            expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : undefined,
          };
        }
      } catch {
        // Fall through to plain-text scan
      }
    }
    const match = CODE_RE.exec(trimmed);
    if (match?.[1]) {
      return { code: match[1] };
    }
  }
  return null;
}

export const nodeSidecarFs: SidecarFs = {
  exists: (target) => fs.existsSync(target),
  isExecutableFile: (target) => {
    try {
      const stat = fs.statSync(target);
      if (!stat.isFile()) return false;
      if (process.platform === "win32") return target.toLowerCase().endsWith(".exe");
      return (stat.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  },
  ensureDirPrivate: (dir) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  },
  ensureFilePrivate: (filePath) => {
    if (!fs.existsSync(filePath)) {
      const fd = fs.openSync(filePath, "a", 0o600);
      fs.closeSync(fd);
    }
  },
  readText: (filePath) => {
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  },
  writeTextPrivate: (filePath, content) => {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, filePath);
  },
};

export const nodeProcessRunner: ProcessRunner = {
  spawnDetachedLog: (program, args, cwd, env, logPath) => {
    fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
    const outFd = fs.openSync(logPath, "a", 0o600);
    const child = spawn(program, args, {
      cwd,
      env: { ...process.env, ...env },
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
    });
    fs.closeSync(outFd);
    let exited = false;
    child.once("exit", () => {
      exited = true;
    });
    child.unref();
    return {
      pid: child.pid ?? 0,
      hasExited: () => exited,
      kill: (signal = "SIGTERM") => {
        try {
          if (child.pid) process.kill(child.pid, signal);
        } catch {
          // Already gone
        }
      },
    };
  },
  runSync: (program, args, cwd, env) => {
    const res = spawnSync(program, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      windowsHide: true,
      encoding: "utf8",
      timeout: 10_000,
    });
    return {
      ok: res.status === 0,
      stdout: res.stdout ?? "",
      stderr: res.stderr ?? "",
    };
  },
  terminatePid: (pid) => {
    if (pid <= 0) return;
    if (process.platform === "win32") {
      spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
      return;
    }
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Already exited
    }
  },
  isPidAlive: (pid) => {
    if (pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  },
};

export const fetchLoopbackProber: LoopbackProber = {
  checkHealth: async (port) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return false;
      const body = (await res.json()) as { ok?: unknown };
      return body.ok === true;
    } catch {
      return false;
    }
  },
  probeMachineId: async (port) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const nonce = crypto.randomBytes(32).toString("base64url");
      const res = await fetch(`http://127.0.0.1:${port}/api/connect/probe?nonce=${encodeURIComponent(nonce)}&kind=local`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const body = (await res.json()) as { id?: unknown };
      return typeof body.id === "string" ? body.id : null;
    } catch {
      return null;
    }
  },
};

export interface HutSidecarOptions {
  platform: NodeJS.Platform;
  paths: HutPaths;
  binaryPath: string | null;
  runner: ProcessRunner;
  prober: LoopbackProber;
  fs: SidecarFs;
  basePort?: number;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
  pollIntervalMs?: number;
}

/** Manages the local `emberhut-server` sidecar lifecycle per ADR 0030 and ADR 0036. */
export class HutSidecar {
  private child: SpawnedProcess | null = null;
  private activePort: number | null = null;
  private lastError: string | null = null;
  private opLock: Promise<void> = Promise.resolve();

  constructor(private readonly options: HutSidecarOptions) {}

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opLock.then(fn, fn);
    this.opLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private readState(): HutStateFile {
    const raw = this.options.fs.readText(this.options.paths.statePath);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as HutStateFile;
    } catch {
      return {};
    }
  }

  private writeState(patch: HutStateFile): void {
    const current = this.readState();
    const merged: HutStateFile = { ...current, ...patch };
    this.options.fs.ensureDirPrivate(this.options.paths.dataDir);
    this.options.fs.writeTextPrivate(this.options.paths.statePath, JSON.stringify(merged, null, 2));
  }

  private localMachineId(): string | null {
    if (!this.options.binaryPath || !this.options.fs.exists(this.options.paths.machineKeyPath)) return null;
    const ran = this.options.runner.runSync(this.options.binaryPath, ["id", "--key-path", this.options.paths.machineKeyPath]);
    if (!ran.ok) return null;
    const line = ran.stdout.trim();
    return line.length > 0 ? line : null;
  }

  private async isOurHutOnPort(port: number): Promise<boolean> {
    const healthy = await this.options.prober.checkHealth(port);
    if (!healthy) return false;
    const localId = this.localMachineId();
    if (!localId) return true;
    const remoteId = await this.options.prober.probeMachineId(port);
    return remoteId === null || remoteId === localId;
  }

  async status(): Promise<HutStatusSnapshot> {
    const state = this.readState();
    const candidatePort = this.activePort ?? state.port ?? this.options.basePort ?? DEFAULT_HUT_PORT;
    const running = await this.options.prober.checkHealth(candidatePort);
    const keep: HutKeepLit = {
      whenClosed: Boolean(state.keep?.whenClosed),
      atLogin: Boolean(state.keep?.atLogin),
    };
    return {
      available: this.options.binaryPath !== null,
      running,
      url: running ? `http://127.0.0.1:${candidatePort}` : null,
      port: running ? candidatePort : (state.port ?? null),
      binaryPath: this.options.binaryPath,
      dataDir: this.options.paths.dataDir,
      logPath: this.options.paths.logPath,
      keep,
      error: this.lastError,
    };
  }

  async start(): Promise<HutStatusSnapshot> {
    return this.serialize(async () => {
      this.lastError = null;
      const binary = this.options.binaryPath;
      if (!binary) {
        this.lastError = "emberhut-server binary was not found beside the app or via EMBERHUT_SERVER_BIN.";
        return this.status();
      }

      this.options.fs.ensureDirPrivate(this.options.paths.dataDir);
      this.options.fs.ensureDirPrivate(this.options.paths.secretsDir);
      this.options.fs.ensureFilePrivate(this.options.paths.databasePath);

      const state = this.readState();
      const firstPort = state.port ?? this.options.basePort ?? DEFAULT_HUT_PORT;
      const ports: number[] = [firstPort];
      const base = this.options.basePort ?? DEFAULT_HUT_PORT;
      for (let p = base; p <= base + EXTRA_HUT_PORTS; p += 1) {
        if (!ports.includes(p)) ports.push(p);
      }

      // Reuse an already-running local hut if it matches our machine identity.
      for (const port of ports) {
        if (await this.isOurHutOnPort(port)) {
          this.activePort = port;
          this.writeState({ port });
          return this.status();
        }
      }

      // Find the first free port where nothing answers `/health`.
      let chosenPort: number | null = null;
      for (const port of ports) {
        const occupied = await this.options.prober.checkHealth(port);
        if (!occupied) {
          chosenPort = port;
          break;
        }
      }

      if (chosenPort === null) {
        this.lastError = `No free loopback port available between ${base} and ${base + EXTRA_HUT_PORTS}.`;
        return this.status();
      }

      const args = [
        "serve",
        "--listen",
        `127.0.0.1:${chosenPort}`,
        "--database-url",
        databaseUrlFromPath(this.options.paths.databasePath),
        "--secrets-dir",
        this.options.paths.secretsDir,
      ];

      const spawned = this.options.runner.spawnDetachedLog(binary, args, this.options.paths.dataDir, {}, this.options.paths.logPath);
      this.child = spawned;
      this.activePort = chosenPort;
      this.writeState({ port: chosenPort, pid: spawned.pid });

      const deadline = Date.now() + (this.options.startTimeoutMs ?? 60_000);
      const pollMs = this.options.pollIntervalMs ?? 200;
      while (Date.now() < deadline) {
        if (await this.options.prober.checkHealth(chosenPort)) {
          return this.status();
        }
        if (spawned.hasExited()) {
          this.lastError = `Local hut exited before becoming ready. See ${this.options.paths.logPath}`;
          this.child = null;
          return this.status();
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }

      this.lastError = `Local hut did not answer within 60 s. See ${this.options.paths.logPath}`;
      return this.status();
    });
  }

  async pairCode(): Promise<HutPairResult> {
    return this.serialize(() => {
      const binary = this.options.binaryPath;
      if (!binary) {
        throw new Error("emberhut-server binary is unavailable.");
      }
      const ran = this.options.runner.runSync(
        binary,
        ["pair", "--json", "--database-url", databaseUrlFromPath(this.options.paths.databasePath)],
        this.options.paths.dataDir,
      );
      if (!ran.ok) {
        throw new Error(ran.stderr.trim() || ran.stdout.trim() || "Failed to mint a local pairing code.");
      }
      const parsed = parsePairOutput(ran.stdout);
      if (!parsed) {
        throw new Error("emberhut-server pair did not return a pairing code.");
      }
      return Promise.resolve(parsed);
    });
  }

  async stop(): Promise<HutStatusSnapshot> {
    return this.serialize(async () => {
      const state = this.readState();
      const pid = this.child?.pid ?? state.pid;
      if (pid && pid > 0) {
        this.options.runner.terminatePid(pid);
        const deadline = Date.now() + (this.options.stopTimeoutMs ?? 15_000);
        const pollMs = this.options.pollIntervalMs ?? 200;
        while (Date.now() < deadline && this.options.runner.isPidAlive(pid)) {
          await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
        if (this.options.runner.isPidAlive(pid)) {
          this.child?.kill("SIGKILL");
        }
      }
      this.child = null;
      this.activePort = null;
      this.writeState({ pid: undefined });
      return this.status();
    });
  }

  /** Returns up to `maxLines` lines from the tail of the local hut log file. */
  readLogs(maxLines = 200): string {
    const raw = this.options.fs.readText(this.options.paths.logPath);
    if (!raw) return "";
    const lines = raw.split(/\r?\n/);
    if (lines.length <= maxLines) return raw;
    return lines.slice(-maxLines).join("\n");
  }

  /** Updates Keep Lit preferences (`whenClosed` / `atLogin`) in `hut.json` and returns refreshed status. */
  async setKeepLit(keep: HutKeepLit): Promise<HutStatusSnapshot> {
    return this.serialize(async () => {
      this.writeState({
        keep: {
          whenClosed: Boolean(keep.whenClosed),
          atLogin: Boolean(keep.atLogin),
        },
      });
      return this.status();
    });
  }

  /** Sends non-blocking SIGTERM to an app-owned sidecar on quit per ADR 0030 and ADR 0036. */
  letGoOnQuit(): void {
    const state = this.readState();
    const keepLit = Boolean(state.keep?.whenClosed || state.keep?.atLogin);
    if (keepLit) return;
    const pid = this.child?.pid ?? state.pid;
    if (pid && pid > 0) {
      this.options.runner.terminatePid(pid);
    }
    this.child = null;
  }
}
