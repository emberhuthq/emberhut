import { EmberhutApiClient, type RefreshedSession, type SignedOutReason } from "./client.ts";

export type FailoverRole = "primary" | "fallback";
export type FailoverHealth = "healthy" | "degraded" | "offline";

export interface FailoverEndpoint {
  baseUrl: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  expires?: string | number | null;
  deviceId?: number | null;
  onSessionRefreshed?: (session: RefreshedSession) => void | Promise<void>;
  onSignedOut?: (reason: SignedOutReason) => void | Promise<void>;
}

export interface FailoverSnapshot {
  role: FailoverRole;
  health: FailoverHealth;
  activeUrl: string;
  primaryUrl: string;
  fallbackUrl: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  checkedAt: number | null;
}

export interface FailoverOptions {
  primary: FailoverEndpoint;
  fallback?: FailoverEndpoint | null;
  fetchImpl?: typeof fetch;
  everyMs?: number;
  failureThreshold?: number;
  initialRole?: FailoverRole;
  onChange?: (snapshot: FailoverSnapshot) => void;
}

/**
 * Primary/fallback server health controller matching `apps/desktop/src/backend/failover.rs`.
 * Once switched to fallback, stays on fallback until explicit `tryPrimary()` recovery succeeds
 * so work is never split silently between two servers.
 */
export class FailoverController {
  private readonly primaryClient: EmberhutApiClient;
  private readonly fallbackClient: EmberhutApiClient | null;
  private readonly everyMs: number;
  private readonly failureThreshold: number;
  private readonly onChange?: (snapshot: FailoverSnapshot) => void;

  private role: FailoverRole;
  private health: FailoverHealth = "healthy";
  private consecutiveFailures = 0;
  private lastError: string | null = null;
  private checkedAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(options: FailoverOptions) {
    this.primaryClient = new EmberhutApiClient({
      baseUrl: options.primary.baseUrl,
      accessToken: options.primary.accessToken,
      refreshToken: options.primary.refreshToken,
      expires: options.primary.expires,
      deviceId: options.primary.deviceId,
      fetchImpl: options.fetchImpl,
      onSessionRefreshed: options.primary.onSessionRefreshed,
      onSignedOut: options.primary.onSignedOut,
    });
    this.fallbackClient = options.fallback
      ? new EmberhutApiClient({
          baseUrl: options.fallback.baseUrl,
          accessToken: options.fallback.accessToken,
          refreshToken: options.fallback.refreshToken,
          expires: options.fallback.expires,
          deviceId: options.fallback.deviceId,
          fetchImpl: options.fetchImpl,
          onSessionRefreshed: options.fallback.onSessionRefreshed,
          onSignedOut: options.fallback.onSignedOut,
        })
      : null;
    this.everyMs = options.everyMs ?? 15_000;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.role = options.initialRole === "fallback" && this.fallbackClient ? "fallback" : "primary";
    this.onChange = options.onChange;
  }

  getActiveClient(): EmberhutApiClient {
    return this.role === "fallback" && this.fallbackClient ? this.fallbackClient : this.primaryClient;
  }

  getPrimaryClient(): EmberhutApiClient {
    return this.primaryClient;
  }

  getFallbackClient(): EmberhutApiClient | null {
    return this.fallbackClient;
  }

  syncSessionTokens(session: {
    accessToken?: string | null;
    refreshToken?: string | null;
    expires?: string | number | null;
    deviceId?: number | null;
  }): void {
    this.primaryClient.setSessionTokens(session);
    this.fallbackClient?.setSessionTokens(session);
  }

  getSnapshot(): FailoverSnapshot {
    return {
      role: this.role,
      health: this.health,
      activeUrl: this.getActiveClient().getBaseUrl(),
      primaryUrl: this.primaryClient.getBaseUrl(),
      fallbackUrl: this.fallbackClient?.getBaseUrl() ?? null,
      consecutiveFailures: this.consecutiveFailures,
      lastError: this.lastError,
      checkedAt: this.checkedAt,
    };
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      this.checkOnce().catch(() => undefined);
    }, this.everyMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Probes whichever endpoint is currently serving and switches to fallback after repeated primary failures. */
  async checkOnce(): Promise<FailoverSnapshot> {
    if (this.stopped) return this.getSnapshot();
    const target = this.getActiveClient();
    this.checkedAt = Date.now();
    try {
      await target.health();
      this.consecutiveFailures = 0;
      this.health = "healthy";
      this.lastError = null;
      this.emit();
      return this.getSnapshot();
    } catch (err) {
      this.consecutiveFailures += 1;
      this.lastError = err instanceof Error ? err.message : "Health probe failed";
      this.health = this.consecutiveFailures >= this.failureThreshold ? "offline" : "degraded";
      if (this.role === "primary" && this.fallbackClient && this.consecutiveFailures >= this.failureThreshold) {
        try {
          await this.fallbackClient.health();
          this.role = "fallback";
          this.health = "healthy";
          this.consecutiveFailures = 0;
          this.lastError = null;
        } catch (fallbackErr) {
          this.lastError = fallbackErr instanceof Error ? fallbackErr.message : this.lastError;
        }
      } else if (this.role === "fallback" && this.consecutiveFailures >= this.failureThreshold) {
        // Fallback also went down: probe primary and return only when primary answers.
        try {
          await this.primaryClient.health();
          this.role = "primary";
          this.health = "healthy";
          this.consecutiveFailures = 0;
          this.lastError = null;
        } catch {
          // Keep current state
        }
      }
      this.emit();
      return this.getSnapshot();
    }
  }

  /** Explicitly checks primary when on fallback and returns to primary only if it answers `/health`. */
  async tryPrimary(): Promise<{ switched: boolean; snapshot: FailoverSnapshot }> {
    this.checkedAt = Date.now();
    try {
      await this.primaryClient.health();
      const switched = this.role !== "primary";
      this.role = "primary";
      this.health = "healthy";
      this.consecutiveFailures = 0;
      this.lastError = null;
      this.emit();
      return { switched, snapshot: this.getSnapshot() };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : "Primary server unreachable";
      this.emit();
      return { switched: false, snapshot: this.getSnapshot() };
    }
  }

  private emit(): void {
    this.onChange?.(this.getSnapshot());
  }
}
