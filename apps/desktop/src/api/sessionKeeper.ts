import type { AuthReply } from "./types.ts";

/** What an API client asks of the session it sends: the access token now, and a new one when the server refuses it. */
export interface AuthHandler {
  accessToken(): string | null;
  /**
   * Renews the session after the server refused `rejected` with `signIn: true`. True when there is a new access token to
   * retry with; false when there is none (the refresh token was refused, or the server couldn't be reached).
   */
  renew(rejected: string | null): Promise<boolean>;
  /** Whether the server has refused the refresh token: nothing will work until the device is paired again. */
  isSignedOut(): boolean;
}

export interface KeptTokens {
  accessToken: string;
  refreshToken?: string;
  deviceId?: number;
  expires?: string;
}

export interface SessionKeeperOptions {
  baseUrl: string;
  tokens: KeptTokens | null;
  fetchImpl?: typeof fetch;
  /** The server turned the tokens over: keep the new ones (the old refresh token no longer works). */
  onRenewed?: (tokens: KeptTokens) => void;
  /** The server refused the refresh token: the device has to be paired again. */
  onSignedOut?: () => void;
  /** How long a renewal may take. Long, and never a caller's: one cut off after the server turned the token over would keep the old one. */
  renewalTimeoutMs?: number;
}

/**
 * This device's session with one server: a short-lived access token, and a refresh token the server turns over on every
 * use (`POST /api/auth/refresh`). Only one renewal is ever in flight; a caller whose token was already replaced gets the
 * new one without asking again. Only the refresh route's own refusal (401 with `ok: false`) ends the session: a network
 * error or any other answer leaves the refresh token for the next try.
 */
export class SessionKeeper implements AuthHandler {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly options: SessionKeeperOptions;
  private tokens: KeptTokens | null;
  private renewing: Promise<boolean> | null = null;
  private signedOut = false;

  constructor(options: SessionKeeperOptions) {
    this.options = options;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tokens = options.tokens;
  }

  accessToken(): string | null {
    return this.tokens?.accessToken ?? null;
  }

  isSignedOut(): boolean {
    return this.signedOut;
  }

  renew(rejected: string | null): Promise<boolean> {
    if (this.signedOut) return Promise.resolve(false);
    // Another request already renewed past the refused token: retry with the new one.
    if (this.tokens && this.tokens.accessToken !== rejected) return Promise.resolve(true);
    this.renewing ??= this.renewOnce().finally(() => {
      this.renewing = null;
    });
    return this.renewing;
  }

  private async renewOnce(): Promise<boolean> {
    const refresh = this.tokens?.refreshToken;
    if (!refresh) {
      this.signOut();
      return false;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.renewalTimeoutMs ?? 60_000);
    let status: number;
    let body: AuthReply | undefined;
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/auth/refresh`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refresh }),
        signal: controller.signal,
      });
      status = res.status;
      body = (await res.json().catch(() => undefined)) as AuthReply | undefined;
    } catch {
      return false; // unreachable: the refresh token stays for the next try
    } finally {
      clearTimeout(timer);
    }
    if (status === 200 && body?.ok === true && body.access) {
      const next: KeptTokens = {
        accessToken: body.access,
        refreshToken: body.refresh ?? refresh,
        ...(body.device != null ? { deviceId: body.device } : this.tokens?.deviceId != null ? { deviceId: this.tokens.deviceId } : {}),
        ...(body.expires ? { expires: body.expires } : {}),
      };
      this.tokens = next;
      this.options.onRenewed?.(next);
      return true;
    }
    if (status === 401 && body?.ok === false) {
      this.signOut();
    }
    return false;
  }

  private signOut(): void {
    if (this.signedOut) return;
    this.signedOut = true;
    this.options.onSignedOut?.();
  }
}

/** Whether a 401's body says the request needs a (fresh) session, as opposed to a device the server doesn't let in. */
export function needsSignIn(body: unknown): boolean {
  return typeof body === "object" && body !== null && (body as { signIn?: unknown }).signIn === true;
}
