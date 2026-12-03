import fs from "node:fs";
import path from "node:path";
import type { LockPrefs, LockSnapshot } from "../src/shared/ipc.ts";

/** Default inactivity window before re-locking after hide/idle (matches GPUI `AWAY = 5 min`). */
export const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export interface LockPromptResult {
  ok: boolean;
  unavailable?: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface LockAuthBackend {
  platformSupportsTouchId: boolean;
  isBiometricAvailable: () => boolean;
  promptUnlock: (reason: string) => Promise<LockPromptResult>;
}

export interface SystemPreferencesLike {
  canPromptTouchID?: () => boolean;
  promptTouchID?: (reason: string) => Promise<void>;
}

const UNAVAILABLE_PATTERNS = [
  "passcode not set",
  "not enrolled",
  "not available",
  "not supported",
  "biometry is not available",
  "touch id is not available",
];

const CANCELLED_PATTERNS = ["user cancel", "canceled", "cancelled", "authentication failed", "dismissed"];

/** Creates a platform-appropriate biometric/unlock backend (Touch ID on macOS, graceful fallback elsewhere). */
export function createElectronLockBackend(platform: NodeJS.Platform = process.platform, sysPrefs?: SystemPreferencesLike): LockAuthBackend {
  if (platform === "darwin") {
    return {
      platformSupportsTouchId: true,
      isBiometricAvailable: () => {
        try {
          return typeof sysPrefs?.canPromptTouchID === "function" && sysPrefs.canPromptTouchID();
        } catch {
          return false;
        }
      },
      promptUnlock: async (reason: string) => {
        if (typeof sysPrefs?.promptTouchID !== "function") {
          return { ok: false, unavailable: true, error: "Touch ID API is unavailable" };
        }
        try {
          await sysPrefs.promptTouchID(reason);
          return { ok: true };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const lower = message.toLowerCase();
          if (UNAVAILABLE_PATTERNS.some((pat) => lower.includes(pat))) {
            return { ok: false, unavailable: true, error: message };
          }
          if (CANCELLED_PATTERNS.some((pat) => lower.includes(pat))) {
            return { ok: false, cancelled: true, error: message };
          }
          return { ok: false, error: message };
        }
      },
    };
  }

  return {
    platformSupportsTouchId: false,
    isBiometricAvailable: () => false,
    promptUnlock: () => Promise.resolve({ ok: true }),
  };
}

export interface AppLockControllerOptions {
  prefsPath: string;
  backend: LockAuthBackend;
  openAtLaunch?: boolean;
  now?: () => number;
  onChange?: (snapshot: LockSnapshot) => void;
}

const DEFAULT_PREFS: LockPrefs = {
  enabled: false,
  lockOnHide: true,
  idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
};

function sanitizePrefs(raw: Partial<LockPrefs> | null | undefined): LockPrefs {
  return {
    enabled: typeof raw?.enabled === "boolean" ? raw.enabled : DEFAULT_PREFS.enabled,
    lockOnHide: typeof raw?.lockOnHide === "boolean" ? raw.lockOnHide : DEFAULT_PREFS.lockOnHide,
    idleTimeoutMs:
      typeof raw?.idleTimeoutMs === "number" && Number.isFinite(raw.idleTimeoutMs) && raw.idleTimeoutMs >= 10_000
        ? Math.floor(raw.idleTimeoutMs)
        : DEFAULT_PREFS.idleTimeoutMs,
  };
}

/** Manages application lock preferences, idle/hide locking, and biometric unlock state. */
export class AppLockController {
  private readonly prefsPath: string;
  private readonly backend: LockAuthBackend;
  private readonly now: () => number;
  private readonly onChange?: (snapshot: LockSnapshot) => void;

  private prefs: LockPrefs;
  private locked: boolean;
  private hidden = false;
  private couldntAsk = false;
  private unlocking = false;
  private leftAtMs: number | null = null;
  private activeUnlock: Promise<LockSnapshot> | null = null;

  constructor(options: AppLockControllerOptions) {
    this.prefsPath = options.prefsPath;
    this.backend = options.backend;
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange;
    this.prefs = this.readPrefs();
    this.locked = this.prefs.enabled && !options.openAtLaunch;
  }

  private readPrefs(): LockPrefs {
    try {
      const raw = fs.readFileSync(this.prefsPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<LockPrefs>;
      return sanitizePrefs(parsed);
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  private writePrefs(next: LockPrefs): void {
    try {
      fs.mkdirSync(path.dirname(this.prefsPath), { recursive: true, mode: 0o700 });
      const tmp = `${this.prefsPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, this.prefsPath);
    } catch {
      // Non-fatal preference write failure
    }
  }

  private emit(): LockSnapshot {
    const snap = this.getSnapshot();
    this.onChange?.(snap);
    return snap;
  }

  getSnapshot(): LockSnapshot {
    const covered = this.locked || (this.hidden && this.prefs.enabled && this.prefs.lockOnHide);
    return {
      ...this.prefs,
      locked: this.locked,
      hidden: this.hidden,
      covered,
      couldntAsk: this.couldntAsk && this.locked,
      unlocking: this.unlocking,
      biometricAvailable: this.backend.isBiometricAvailable(),
      platformSupportsTouchId: this.backend.platformSupportsTouchId,
    };
  }

  updatePrefs(patch: Partial<LockPrefs>): LockSnapshot {
    const next = sanitizePrefs({ ...this.prefs, ...patch });
    this.prefs = next;
    if (!next.enabled) {
      this.locked = false;
      this.couldntAsk = false;
      this.leftAtMs = null;
    }
    this.writePrefs(next);
    return this.emit();
  }

  lockNow(): LockSnapshot {
    this.locked = true;
    this.couldntAsk = false;
    this.leftAtMs = null;
    return this.emit();
  }

  onWindowHidden(): LockSnapshot {
    const wasCovered = this.getSnapshot().covered;
    this.hidden = true;
    if (this.leftAtMs === null) {
      this.leftAtMs = this.now();
    }
    if (this.prefs.enabled && this.prefs.lockOnHide && !wasCovered) {
      return this.emit();
    }
    return this.getSnapshot();
  }

  onWindowShown(): LockSnapshot {
    const wasCovered = this.getSnapshot().covered;
    this.hidden = false;
    const leftAt = this.leftAtMs;
    this.leftAtMs = null;
    if (leftAt !== null && this.prefs.enabled && !this.locked) {
      const elapsed = Math.max(0, this.now() - leftAt);
      if (elapsed > this.prefs.idleTimeoutMs) {
        this.locked = true;
        this.couldntAsk = false;
      }
    }
    if (wasCovered || this.locked) {
      return this.emit();
    }
    return this.getSnapshot();
  }

  onSystemSleepOrScreenLock(): LockSnapshot {
    if (!this.prefs.enabled || this.locked) {
      return this.getSnapshot();
    }
    this.locked = true;
    this.couldntAsk = false;
    return this.emit();
  }

  checkSystemIdle(idleSeconds: number): LockSnapshot {
    if (!this.prefs.enabled || this.locked) {
      return this.getSnapshot();
    }
    if (Number.isFinite(idleSeconds) && idleSeconds * 1000 >= this.prefs.idleTimeoutMs) {
      this.locked = true;
      this.couldntAsk = false;
      return this.emit();
    }
    return this.getSnapshot();
  }

  unlock(reason = "unlock Emberhut"): Promise<LockSnapshot> {
    if (!this.locked) {
      return Promise.resolve(this.getSnapshot());
    }
    if (this.activeUnlock) {
      return this.activeUnlock;
    }

    this.unlocking = true;
    this.couldntAsk = false;
    this.emit();

    const run = this.backend
      .promptUnlock(reason)
      .then((res) => {
        this.unlocking = false;
        if (res.ok || res.unavailable) {
          this.locked = false;
          this.couldntAsk = false;
        } else if (res.cancelled) {
          this.locked = true;
          this.couldntAsk = false;
        } else {
          this.locked = true;
          this.couldntAsk = true;
        }
        return this.emit();
      })
      .catch(() => {
        this.unlocking = false;
        this.locked = true;
        this.couldntAsk = true;
        return this.emit();
      })
      .finally(() => {
        this.activeUnlock = null;
      });

    this.activeUnlock = run;
    return run;
  }
}
