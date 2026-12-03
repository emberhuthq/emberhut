import type { ThemeChange, ThemePage } from "@/design-system/theme/types.ts";
import { decodeRoomStreamEvent, parseSse } from "./sse.ts";
import type {
  ApprovalsEvent,
  AuthReply,
  AuthStatus,
  EmberhutState,
  HealthResponse,
  Live,
  PairRequest,
  RoomStreamEvent,
  TalkRequest,
  TalkResult,
} from "./types.ts";
import { LIVE_STREAM_V3, LOOKING_HEADER, SSE_EVENTS } from "./wire.ts";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
}

export interface FollowRoomLiveOptions {
  room: number;
  signal: AbortSignal;
  idleMs?: number;
  retryMs?: number;
  onConnection?: (connected: boolean) => void;
  onStreamEvent?: (event: RoomStreamEvent) => void;
  onLegacyLive?: (live: Live | null) => void;
  onApprovals?: (event: ApprovalsEvent) => void;
}

/** Typed HTTP and SSE v3 client aligned with `crates/emberhut-server/openapi.json`. */
export class EmberhutApiClient {
  private readonly baseUrl: string;
  private readonly accessToken: string | null;
  private readonly fetchFn: typeof fetch;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.accessToken = config.accessToken ?? null;
    this.fetchFn = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private url(path: string, query?: Record<string, string | number | undefined>): string {
    const u = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) u.searchParams.set(k, String(v));
      }
    }
    return u.toString();
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { ...(extra ?? {}) };
    if (this.accessToken) {
      out.Authorization = `Bearer ${this.accessToken}`;
    }
    return out;
  }

  private async jsonRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchFn(this.url(path), {
      ...init,
      headers: this.headers({
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      }),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (typeof body.error === "string" && body.error) detail = body.error;
      } catch {
        // Keep HTTP status fallback
      }
      throw new ApiError(res.status, detail);
    }
    return (await res.json()) as T;
  }

  async health(): Promise<HealthResponse> {
    return this.jsonRequest<HealthResponse>("/health");
  }

  async authStatus(): Promise<AuthStatus> {
    return this.jsonRequest<AuthStatus>("/api/auth/status");
  }

  async pair(req: PairRequest): Promise<AuthReply> {
    return this.jsonRequest<AuthReply>("/api/auth/pair", {
      method: "POST",
      body: JSON.stringify(req),
    });
  }

  async getState(options?: {
    room?: number;
    etag?: string;
    looking?: boolean;
  }): Promise<{ notModified: true; etag: string | null } | { notModified: false; etag: string | null; state: EmberhutState }> {
    const headers: Record<string, string> = {};
    if (options?.etag) headers["If-None-Match"] = options.etag;
    if (options?.looking) headers[LOOKING_HEADER] = String(options.room ?? 1);

    const res = await this.fetchFn(this.url("/api/state", { room: options?.room }), {
      headers: this.headers({ Accept: "application/json", ...headers }),
    });
    const etag = res.headers.get("ETag");
    if (res.status === 304) return { notModified: true, etag };
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    const state = (await res.json()) as EmberhutState;
    return { notModified: false, etag, state };
  }

  async getTheme(): Promise<ThemePage> {
    return this.jsonRequest<ThemePage>("/api/theme");
  }

  async postTheme(change: ThemeChange): Promise<ThemePage> {
    return this.jsonRequest<ThemePage>("/api/theme", {
      method: "POST",
      body: JSON.stringify(change),
    });
  }

  async postTalk(body: TalkRequest): Promise<TalkResult> {
    return this.jsonRequest<TalkResult>("/api/talk", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async followRoomLive(options: FollowRoomLiveOptions): Promise<void> {
    const { room, signal } = options;
    const retryMs = options.retryMs ?? 2_000;
    const idleMs = options.idleMs ?? 45_000;

    while (!signal.aborted) {
      let connected = false;
      const idleController = new AbortController();
      const abortIdle = () => idleController.abort();
      signal.addEventListener("abort", abortIdle);
      let idleTimer: ReturnType<typeof setTimeout> | undefined;

      const resetIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(abortIdle, idleMs);
      };

      try {
        resetIdle();
        const res = await this.fetchFn(this.url("/api/live", { room, v: LIVE_STREAM_V3 }), {
          headers: this.headers({ Accept: "text/event-stream" }),
          signal: idleController.signal,
        });
        if (!res.ok || !res.body) throw new ApiError(res.status, `HTTP ${res.status}`);

        for await (const msg of parseSse(res.body, { onChunk: resetIdle, signal: idleController.signal })) {
          if (!connected) {
            connected = true;
            options.onConnection?.(true);
          }
          if (msg.event === SSE_EVENTS.APPROVALS) {
            try {
              const evt = JSON.parse(msg.data) as ApprovalsEvent;
              if (typeof evt.id === "number") options.onApprovals?.(evt);
            } catch {
              // Ignore malformed approval notification
            }
            continue;
          }
          const decoded = decodeRoomStreamEvent(msg.event, msg.data);
          if (decoded) {
            options.onStreamEvent?.(decoded);
            continue;
          }
          if (msg.event === "message") {
            try {
              options.onLegacyLive?.(JSON.parse(msg.data) as Live | null);
            } catch {
              // Ignore malformed legacy frame
            }
          }
        }
      } catch {
        // Reconnect after retry delay unless aborted
      } finally {
        clearTimeout(idleTimer);
        signal.removeEventListener("abort", abortIdle);
        idleController.abort();
      }

      if (connected) options.onConnection?.(false);
      if (signal.aborted) return;

      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, retryMs);
        signal.addEventListener("abort", done, { once: true });
        function done() {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        }
      });
    }
  }
}
