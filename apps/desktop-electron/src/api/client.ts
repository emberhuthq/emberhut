import type { ThemeChange, ThemePage } from "@/design-system/theme/types.ts";
import { decodeRoomNotificationsEvent, decodeRoomStreamEvent, parseSse } from "./sse.ts";
import type {
  AccountUseResult,
  Agent,
  AgentChange,
  AgentPage,
  AgentProvider,
  AgentsPage,
  AnchorThread,
  Approval,
  ApprovalDecision,
  ApprovalReply,
  ApprovalsEvent,
  ApprovalsPage,
  ApprovalsQuery,
  Approver,
  ApproverChange,
  ApproversPage,
  AssistantAccount,
  AuthReply,
  AuthStatus,
  BranchTaskReply,
  BranchTaskRequest,
  Branches,
  BrowserInfo,
  BrowserInput,
  BrowserSession,
  CalendarPage,
  ChatFile,
  ChatPage,
  ChromeAction,
  ChromeReply,
  ClaudeAccount,
  ConnectProbeResponse,
  DarkEvent,
  DarkRoom,
  DropNodeLinkReply,
  EmberModel,
  EmberModelChange,
  EmberName,
  EmberNameReply,
  EmberhutState,
  EnvironmentsPage,
  ExternalThreadActivity,
  FactsPage,
  FolderListing,
  FolderRoots,
  ForgetPreview,
  HealthResponse,
  Issue,
  JobAction,
  JobsPage,
  LinkStatementRequest,
  Live,
  LoopReport,
  MachinesPage,
  MessageTrace,
  NewAgentRequest,
  NewPartyRequest,
  NewSessionRequest,
  NewSessionResult,
  NewTaskView,
  NodeCard,
  NodeCardResponse,
  NodeLinksResponse,
  NoteSave,
  NoteSaved,
  NotesPage,
  PairRequest,
  PairingCode,
  ParsedFilter,
  PartiesPage,
  PartyEvent,
  PartyPage,
  PartyReply,
  PinMessageReply,
  PoliciesRequest,
  ProviderRequest,
  ProviderTest,
  Reply,
  RoomAccountChange,
  RoomAccountPage,
  RoomNotificationPage,
  RoomNotificationPatch,
  RoomNotificationsEvent,
  RoomStreamEvent,
  RoomTargetChange,
  RoomTargetPage,
  RunnerCode,
  RunnerMachine,
  RunnersPage,
  RunnerSession,
  ScheduledPage,
  SessionHead,
  SessionMoved,
  SessionSendResult,
  SessionSettings,
  SessionTranscript,
  SetNodeCardRequest,
  SetNodeLinkReply,
  SetNodeLinkRequest,
  SettingsChange,
  SetupPage,
  SignedLink,
  SwitchAction,
  SwitchPage,
  TalkRequest,
  TalkResult,
  TaskMessageRequest,
  TaskMessageResult,
  TaskPage,
  TaskQueryAnswer,
  TaskQueryRequest,
  TaskView,
  TaskViewPatch,
  TaskViews,
  TasksModel,
  TasksModelChange,
  TasksPage,
  TasksQuery,
  ThreadSteerReply,
  ThreadSteerRequest,
  TrackSessionReply,
  TrackSessionRequest,
  TrustedRequestersPage,
  WaitlistEntry,
} from "./types.ts";
import { EXTERNAL_THREAD_ACTIVITY_PATH, LIVE_STREAM_V3, LOOKING_HEADER, SESSION_TASK_ROUTE, SSE_EVENTS, TASK_PATH } from "./wire.ts";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const REFRESH_MARGIN_MS = 60_000;
const REFRESH_TIMEOUT_MS = 30_000;
const SSE_RETRY_MIN_MS = 2_000;
const SSE_RETRY_MAX_MS = 30_000;

export interface RefreshedSession {
  accessToken: string;
  refreshToken: string;
  expires: string | null;
  deviceId: number | null;
}

export type SignedOutReason = "expired" | "unauthenticated";

export type RefreshOutcome = "refreshed" | "signed_out" | "transient_error" | "no_refresh_token";

function parseExpiryMs(expires: string | number | null | undefined): number | null {
  if (typeof expires === "number") {
    return Number.isFinite(expires) && expires > 0 ? expires : null;
  }
  if (typeof expires === "string" && expires.trim().length > 0) {
    const parsed = Date.parse(expires);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export interface ApiClientConfig {
  baseUrl: string;
  accessToken?: string | null;
  refreshToken?: string | null;
  expires?: string | number | null;
  deviceId?: number | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onSessionRefreshed?: (session: RefreshedSession) => void | Promise<void>;
  onSignedOut?: (reason: SignedOutReason) => void | Promise<void>;
}

export interface FollowRoomLiveOptions {
  room: number;
  signal: AbortSignal;
  idleMs?: number;
  retryMs?: number;
  maxRetryMs?: number;
  onConnection?: (connected: boolean) => void;
  onStreamEvent?: (event: RoomStreamEvent) => void;
  onLegacyLive?: (live: Live | null) => void;
  onApprovals?: (event: ApprovalsEvent) => void;
  onRoomNotifications?: (event: RoomNotificationsEvent) => void;
  onAuthError?: (status: number) => void;
}

export type QueryParams = Record<string, string | number | boolean | undefined | null>;

export function fileForSend(file: ChatFile): Required<ChatFile> {
  return {
    name: file.name,
    url: file.url,
    kind: file.kind,
    path: file.path ?? "",
  };
}

/** Complete typed HTTP + SSE v3 client aligned with `crates/emberhut-server/openapi.json`. */
export class EmberhutApiClient {
  private readonly baseUrl: string;
  private accessToken: string | null;
  private refreshToken: string | null;
  private accessExpiresAt: number | null;
  private deviceId: number | null;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private onSessionRefreshed?: (session: RefreshedSession) => void | Promise<void>;
  private onSignedOut?: (reason: SignedOutReason) => void | Promise<void>;
  private readonly stateCache = new Map<number, { etag: string; state: EmberhutState }>();
  private renewing: Promise<RefreshOutcome> | null = null;
  private signedOut = false;
  private signedOutNotified = false;
  private tokenEpoch = 0;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.accessToken = config.accessToken ?? null;
    this.refreshToken = config.refreshToken ?? null;
    this.accessExpiresAt = parseExpiryMs(config.expires);
    this.deviceId = typeof config.deviceId === "number" ? config.deviceId : null;
    this.fetchFn = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.now = config.now ?? Date.now;
    this.onSessionRefreshed = config.onSessionRefreshed;
    this.onSignedOut = config.onSignedOut;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
    this.tokenEpoch += 1;
    if (token) {
      this.signedOut = false;
      this.signedOutNotified = false;
    }
  }

  setSessionTokens(session: {
    accessToken?: string | null;
    refreshToken?: string | null;
    expires?: string | number | null;
    deviceId?: number | null;
  }): void {
    if ("accessToken" in session) {
      this.accessToken = session.accessToken ?? null;
      this.tokenEpoch += 1;
    }
    if ("refreshToken" in session) this.refreshToken = session.refreshToken ?? null;
    if ("expires" in session) this.accessExpiresAt = parseExpiryMs(session.expires);
    if ("deviceId" in session) this.deviceId = typeof session.deviceId === "number" ? session.deviceId : null;
    if (this.accessToken || this.refreshToken) {
      this.signedOut = false;
      this.signedOutNotified = false;
    }
  }

  setAuthCallbacks(callbacks: {
    onSessionRefreshed?: (session: RefreshedSession) => void | Promise<void>;
    onSignedOut?: (reason: SignedOutReason) => void | Promise<void>;
  }): void {
    if ("onSessionRefreshed" in callbacks) this.onSessionRefreshed = callbacks.onSessionRefreshed;
    if ("onSignedOut" in callbacks) this.onSignedOut = callbacks.onSignedOut;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  getRefreshToken(): string | null {
    return this.refreshToken;
  }

  isSignedOut(): boolean {
    return this.signedOut;
  }

  private async notifySignedOut(reason: SignedOutReason): Promise<void> {
    this.signedOut = true;
    this.stateCache.clear();
    if (this.signedOutNotified) return;
    this.signedOutNotified = true;
    try {
      await Promise.resolve(this.onSignedOut?.(reason)).catch(() => undefined);
    } catch {
      // Never throw out of auth notification hook
    }
  }

  private needsProactiveRefresh(): boolean {
    if (!this.refreshToken || this.accessExpiresAt === null) return false;
    return this.now() >= this.accessExpiresAt - REFRESH_MARGIN_MS;
  }

  private async checkSignInRequired(res: Response): Promise<boolean> {
    try {
      const data = (await res.clone().json()) as { signIn?: unknown };
      if (data?.signIn === true) {
        await this.notifySignedOut("unauthenticated");
        return true;
      }
    } catch {
      // Ignore non-JSON 401 bodies
    }
    return false;
  }

  /** Refresh access + refresh tokens via single-flight lock so concurrent 401s share one rotation. */
  refreshSession(): Promise<RefreshOutcome> {
    if (this.signedOut) return Promise.resolve("signed_out");
    if (!this.refreshToken) return Promise.resolve("no_refresh_token");
    if (!this.renewing) {
      this.renewing = this.performRefresh().finally(() => {
        this.renewing = null;
      });
    }
    return this.renewing;
  }

  private async performRefresh(): Promise<RefreshOutcome> {
    const refresh = this.refreshToken;
    if (!refresh) return "no_refresh_token";

    // Independent timeout signal so caller aborts never sever in-flight refresh token rotation.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
    try {
      const res = await this.fetchFn(this.resolveUrl("/api/auth/refresh"), {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refresh }),
        signal: controller.signal,
      });

      if (res.status === 401) {
        let refused = false;
        try {
          const body = (await res.json()) as { ok?: unknown };
          refused = body?.ok === false;
        } catch {
          // Non-JSON 401 is treated as transient so refreshToken is preserved.
        }
        if (refused) {
          this.accessToken = null;
          this.refreshToken = null;
          this.accessExpiresAt = null;
          this.tokenEpoch += 1;
          await this.notifySignedOut("expired");
          return "signed_out";
        }
        return "transient_error";
      }

      if (!res.ok) {
        return "transient_error";
      }

      const reply = (await res.json()) as AuthReply;
      if (reply.ok === false) {
        this.accessToken = null;
        this.refreshToken = null;
        this.accessExpiresAt = null;
        this.tokenEpoch += 1;
        await this.notifySignedOut("expired");
        return "signed_out";
      }
      if (!reply.access || !reply.refresh) {
        return "transient_error";
      }

      const nextExpires = typeof reply.expires === "string" && reply.expires.trim().length > 0 ? reply.expires : null;
      this.accessToken = reply.access;
      this.refreshToken = reply.refresh;
      this.accessExpiresAt = parseExpiryMs(nextExpires);
      if (typeof reply.device === "number") this.deviceId = reply.device;
      this.tokenEpoch += 1;
      this.signedOut = false;
      this.signedOutNotified = false;

      if (this.onSessionRefreshed) {
        await Promise.resolve(
          this.onSessionRefreshed({
            accessToken: reply.access,
            refreshToken: reply.refresh,
            expires: nextExpires,
            deviceId: this.deviceId,
          }),
        ).catch(() => undefined);
      }
      return "refreshed";
    } catch {
      return "transient_error";
    } finally {
      clearTimeout(timer);
    }
  }

  resolveUrl(path: string, query?: QueryParams): string {
    if (/^https?:\/\//i.test(path)) {
      return path;
    }
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const u = new URL(`${this.baseUrl}${cleanPath}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          u.searchParams.set(k, String(v));
        }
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

  private async executeFetch(path: string, init: RequestInit & { query?: QueryParams; timeoutMs?: number } = {}): Promise<Response> {
    const { query, timeoutMs = 20_000, signal: externalSignal, headers: extraHeaders, ...rest } = init;
    const controller = new AbortController();
    const abort = () => controller.abort();
    externalSignal?.addEventListener("abort", abort, { once: true });
    const timer = timeoutMs > 0 ? setTimeout(abort, timeoutMs) : undefined;
    try {
      return await this.fetchFn(this.resolveUrl(path, query), {
        ...rest,
        headers: this.headers(extraHeaders as Record<string, string> | undefined),
        signal: controller.signal,
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      externalSignal?.removeEventListener("abort", abort);
    }
  }

  private async request(
    path: string,
    init: RequestInit & { query?: QueryParams; timeoutMs?: number; skipAuthRefresh?: boolean } = {},
  ): Promise<Response> {
    const { skipAuthRefresh, ...fetchInit } = init;

    if (!skipAuthRefresh) {
      if (this.signedOut) {
        throw new ApiError(401, "Sign in required");
      }
      if (this.renewing) {
        await this.renewing;
      } else if (this.needsProactiveRefresh()) {
        await this.refreshSession();
      }
      if (this.signedOut) {
        throw new ApiError(401, "Sign in required");
      }
    }

    const sentEpoch = this.tokenEpoch;
    let res = await this.executeFetch(path, fetchInit);

    if (res.status !== 401 || skipAuthRefresh || fetchInit.signal?.aborted) {
      return res;
    }

    if (this.tokenEpoch !== sentEpoch && this.accessToken) {
      res = await this.executeFetch(path, fetchInit);
      if (res.status === 401 && !fetchInit.signal?.aborted) {
        await this.checkSignInRequired(res);
      }
      return res;
    }

    const outcome = await this.refreshSession();
    if (outcome === "refreshed") {
      res = await this.executeFetch(path, fetchInit);
      if (res.status === 401 && !fetchInit.signal?.aborted) {
        await this.checkSignInRequired(res);
      }
      return res;
    }

    if (outcome === "no_refresh_token") {
      await this.checkSignInRequired(res);
    }

    return res;
  }

  async openStream(
    path: string,
    options: { query?: QueryParams; signal: AbortSignal; headers?: Record<string, string> },
  ): Promise<Response> {
    if (this.signedOut) {
      throw new ApiError(401, "Sign in required");
    }

    if (this.renewing) {
      await this.renewing;
    } else if (this.needsProactiveRefresh()) {
      await this.refreshSession();
    }

    if (this.signedOut) {
      throw new ApiError(401, "Sign in required");
    }

    const fetchOptions = {
      method: "GET",
      query: options.query,
      headers: { Accept: "text/event-stream", ...options.headers },
      signal: options.signal,
      timeoutMs: 0,
    };

    const sentEpoch = this.tokenEpoch;
    let res = await this.executeFetch(path, fetchOptions);

    if (res.status === 401 && !options.signal.aborted) {
      if (this.tokenEpoch !== sentEpoch && this.accessToken) {
        res = await this.executeFetch(path, fetchOptions);
        if (res.status === 401 && !options.signal.aborted) {
          await this.checkSignInRequired(res);
        }
      } else {
        const outcome = await this.refreshSession();
        if (outcome === "refreshed") {
          res = await this.executeFetch(path, fetchOptions);
          if (res.status === 401 && !options.signal.aborted) {
            await this.checkSignInRequired(res);
          }
        } else if (outcome === "no_refresh_token") {
          await this.checkSignInRequired(res);
        }
      }
    }

    if (!res.ok || !res.body) {
      throw await this.readError(res);
    }
    return res;
  }

  private async readError(res: Response): Promise<ApiError> {
    let detail = `HTTP ${res.status}`;
    let parsed: unknown;
    try {
      parsed = await res.json();
      if (parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string") {
        const msg = (parsed as { error: string }).error;
        if (msg) detail = msg;
      }
    } catch {
      // Keep status line when body is not JSON
    }
    return new ApiError(res.status, detail, parsed);
  }

  private async jsonRequest<T>(
    path: string,
    init: RequestInit & { query?: QueryParams; timeoutMs?: number; skipAuthRefresh?: boolean } = {},
  ): Promise<T> {
    const hasJsonBody = typeof init.body === "string";
    const res = await this.request(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(hasJsonBody ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!res.ok) {
      throw await this.readError(res);
    }
    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  private get<T>(
    path: string,
    query?: QueryParams,
    options?: { signal?: AbortSignal; timeoutMs?: number; skipAuthRefresh?: boolean },
  ): Promise<T> {
    return this.jsonRequest<T>(path, {
      method: "GET",
      query,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      skipAuthRefresh: options?.skipAuthRefresh,
    });
  }

  private post<T>(
    path: string,
    body?: unknown,
    options?: { query?: QueryParams; signal?: AbortSignal; timeoutMs?: number; skipAuthRefresh?: boolean },
  ): Promise<T> {
    return this.jsonRequest<T>(path, {
      method: "POST",
      query: options?.query,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      skipAuthRefresh: options?.skipAuthRefresh,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  private put<T>(path: string, body?: unknown, options?: { query?: QueryParams; signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
    return this.jsonRequest<T>(path, {
      method: "PUT",
      query: options?.query,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  private patch<T>(path: string, body?: unknown, options?: { query?: QueryParams; signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
    return this.jsonRequest<T>(path, {
      method: "PATCH",
      query: options?.query,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  private del<T>(path: string, query?: QueryParams, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
    return this.jsonRequest<T>(path, { method: "DELETE", query, signal: options?.signal, timeoutMs: options?.timeoutMs });
  }

  // ---------------------------------------------------------------------------
  // Health, Auth, Pairing, Setup
  // ---------------------------------------------------------------------------

  health(signal?: AbortSignal): Promise<HealthResponse> {
    return this.get<HealthResponse>("/health", undefined, { signal, timeoutMs: 5_000, skipAuthRefresh: true });
  }

  connectProbe(nonce: string, kind = "local"): Promise<ConnectProbeResponse> {
    return this.get<ConnectProbeResponse>("/api/connect/probe", { nonce, kind }, { timeoutMs: 8_000, skipAuthRefresh: true });
  }

  linkStatement(req: LinkStatementRequest): Promise<SignedLink> {
    return this.post<SignedLink>("/api/connect/link-statement", req);
  }

  authStatus(): Promise<AuthStatus> {
    return this.get<AuthStatus>("/api/auth/status", undefined, { skipAuthRefresh: true });
  }

  pair(req: PairRequest): Promise<AuthReply> {
    return this.post<AuthReply>("/api/auth/pair", req, { skipAuthRefresh: true });
  }

  refreshAuth(refreshToken: string): Promise<AuthReply> {
    return this.post<AuthReply>("/api/auth/refresh", { refresh: refreshToken }, { skipAuthRefresh: true });
  }

  mintPairingCode(): Promise<PairingCode> {
    return this.post<PairingCode>("/api/auth/pair/new", {});
  }

  getSetup(signal?: AbortSignal): Promise<SetupPage> {
    return this.get<SetupPage>("/api/setup", undefined, { signal });
  }

  // ---------------------------------------------------------------------------
  // State, Live SSE v3 & Theme
  // ---------------------------------------------------------------------------

  async getState(options?: {
    room?: number;
    etag?: string;
    looking?: boolean;
    signal?: AbortSignal;
  }): Promise<{ notModified: true; etag: string | null } | { notModified: false; etag: string | null; state: EmberhutState }> {
    const reqHeaders: Record<string, string> = { Accept: "application/json" };
    if (options?.etag) reqHeaders["If-None-Match"] = options.etag;
    if (options?.looking) reqHeaders[LOOKING_HEADER] = String(options.room ?? 1);

    const res = await this.request("/api/state", {
      method: "GET",
      query: { room: options?.room },
      headers: reqHeaders,
      signal: options?.signal,
      timeoutMs: 30_000,
    });
    const etag = res.headers.get("ETag");
    if (res.status === 304) return { notModified: true, etag };
    if (!res.ok) throw await this.readError(res);
    const state = (await res.json()) as EmberhutState;
    if (etag) {
      this.stateCache.set(state.room ?? options?.room ?? 1, { etag, state });
    }
    return { notModified: false, etag, state };
  }

  async getStateCached(room: number, looking: boolean, signal?: AbortSignal): Promise<EmberhutState> {
    const cached = this.stateCache.get(room);
    const res = await this.getState({ room, etag: cached?.etag, looking, signal });
    if (res.notModified && cached) {
      return cached.state;
    }
    if (!res.notModified) {
      return res.state;
    }
    throw new ApiError(304, "State not modified without cache entry");
  }

  resetStateCache(): void {
    this.stateCache.clear();
  }

  getTheme(): Promise<ThemePage> {
    return this.get<ThemePage>("/api/theme");
  }

  postTheme(change: ThemeChange): Promise<ThemePage> {
    return this.post<ThemePage>("/api/theme", change);
  }

  async followRoomLive(options: FollowRoomLiveOptions): Promise<void> {
    const { room, signal } = options;
    const baseRetryMs = Math.max(100, options.retryMs ?? SSE_RETRY_MIN_MS);
    const maxRetryMs = Math.max(baseRetryMs, options.maxRetryMs ?? SSE_RETRY_MAX_MS);
    const idleMs = options.idleMs ?? 45_000;
    let failures = 0;

    while (!signal.aborted && !this.signedOut) {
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
        const res = await this.openStream("/api/live", {
          query: { room, v: LIVE_STREAM_V3 },
          signal: idleController.signal,
        });
        if (!res.body) throw await this.readError(res);

        for await (const msg of parseSse(res.body, { onChunk: resetIdle, signal: idleController.signal })) {
          if (!connected) {
            connected = true;
            failures = 0;
            options.onConnection?.(true);
          }
          if (msg.event === SSE_EVENTS.APPROVALS) {
            try {
              const evt = JSON.parse(msg.data) as ApprovalsEvent;
              if (typeof evt.id === "number") options.onApprovals?.(evt);
            } catch {
              // Ignore malformed approval event
            }
            continue;
          }
          if (msg.event === SSE_EVENTS.ROOM_NOTIFICATIONS) {
            const evt = decodeRoomNotificationsEvent(msg.data);
            if (evt) options.onRoomNotifications?.(evt);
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
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          options.onAuthError?.(401);
        }
        if (!connected) {
          failures += 1;
        }
      } finally {
        clearTimeout(idleTimer);
        signal.removeEventListener("abort", abortIdle);
        idleController.abort();
      }

      if (connected) options.onConnection?.(false);
      if (signal.aborted || this.signedOut) return;

      const waitMs = failures === 0 ? baseRetryMs : Math.min(maxRetryMs, baseRetryMs * 2 ** (failures - 1));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, waitMs);
        signal.addEventListener("abort", done, { once: true });
        function done() {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Chat, History, Quoting, Pinning, Queue, Nodes, Traces
  // ---------------------------------------------------------------------------

  history(room: number, page: { before: number } | { after: number }, signal?: AbortSignal): Promise<ChatPage> {
    return this.get<ChatPage>("/api/history", { room, ...page }, { signal, timeoutMs: 30_000 });
  }

  postTalk(body: TalkRequest): Promise<TalkResult> {
    return this.post<TalkResult>(
      "/api/talk",
      {
        ...body,
        files: body.files.map(fileForSend),
      },
      { timeoutMs: 30_000 },
    );
  }

  steerThread(roomId: number, request: ThreadSteerRequest): Promise<ThreadSteerReply> {
    return this.post<ThreadSteerReply>(
      `/api/rooms/${roomId}/steer`,
      { ...request, files: request.files.map(fileForSend) },
      { timeoutMs: 30_000 },
    );
  }

  branchMessage(messageId: number, request: BranchTaskRequest): Promise<BranchTaskReply> {
    return this.post<BranchTaskReply>(`/api/messages/${messageId}/branch`, request, { timeoutMs: 30_000 });
  }

  pinMessage(messageId: number): Promise<PinMessageReply> {
    return this.post<PinMessageReply>(`/api/messages/${messageId}/pin`, {});
  }

  unpinMessage(messageId: number): Promise<PinMessageReply> {
    return this.del<PinMessageReply>(`/api/messages/${messageId}/pin`);
  }

  markSeen(room: number): Promise<Reply> {
    return this.post<Reply>("/api/seen", { room });
  }

  messageTrace(messageId: number, signal?: AbortSignal): Promise<MessageTrace> {
    return this.get<MessageTrace>(`/api/messages/${messageId}/trace`, undefined, { signal });
  }

  recordCall(action: "start" | "stop", room: number): Promise<Reply> {
    return this.post<Reply>("/api/calls/record", { action, room }, { timeoutMs: 40_000 });
  }

  roomCard(room: number): Promise<NodeCardResponse> {
    return this.get<NodeCardResponse>(`/api/rooms/${room}/card`);
  }

  setRoomCard(room: number, request: SetNodeCardRequest): Promise<NodeCard> {
    return this.put<NodeCard>(`/api/rooms/${room}/card`, request);
  }

  roomLinks(room: number): Promise<NodeLinksResponse> {
    return this.get<NodeLinksResponse>(`/api/rooms/${room}/links`);
  }

  setRoomLink(room: number, request: SetNodeLinkRequest): Promise<SetNodeLinkReply> {
    return this.post<SetNodeLinkReply>(`/api/rooms/${room}/links`, request);
  }

  dropRoomLink(room: number, linkId: number): Promise<DropNodeLinkReply> {
    return this.del<DropNodeLinkReply>(`/api/rooms/${room}/links/${linkId}`);
  }

  // ---------------------------------------------------------------------------
  // Files, Uploads, Voice Transcription, HTML Reports
  // ---------------------------------------------------------------------------

  async uploadFile(data: Blob | Uint8Array | ArrayBuffer, name: string, contentType = "application/octet-stream"): Promise<ChatFile> {
    const body = data instanceof Uint8Array ? new Uint8Array(data).buffer : data;
    const res = await this.request("/api/uploads", {
      method: "POST",
      query: { name },
      headers: {
        Accept: "application/json",
        "Content-Type": contentType,
      },
      body: body as BodyInit,
      timeoutMs: 600_000,
    });
    if (!res.ok) throw await this.readError(res);
    const reply = (await res.json()) as { ok?: boolean; file?: ChatFile };
    if (!reply.file) throw new ApiError(200, "Upload not stored");
    return reply.file;
  }

  async transcribeAudio(data: Blob | Uint8Array | ArrayBuffer, name: string, words: string[] = []): Promise<string> {
    const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
    const size = data instanceof Blob ? data.size : data.byteLength;
    if (size > MAX_AUDIO_BYTES) {
      throw new Error("Voice recording exceeds the 25 MB limit.");
    }

    const lower = name.toLowerCase();
    const inferredMime = lower.endsWith(".wav")
      ? "audio/wav"
      : lower.endsWith(".mp3")
        ? "audio/mpeg"
        : lower.endsWith(".m4a")
          ? "audio/mp4"
          : lower.endsWith(".ogg")
            ? "audio/ogg"
            : "audio/webm";
    const contentType = data instanceof Blob && data.type ? data.type : inferredMime;
    const body = data instanceof Uint8Array ? new Uint8Array(data).buffer : data;
    const res = await this.request("/api/transcribe", {
      method: "POST",
      query: { name, ...(words.length > 0 ? { words: words.join(", ") } : {}) },
      headers: {
        Accept: "application/json",
        "Content-Type": contentType,
      },
      body: body as BodyInit,
      timeoutMs: 60_000,
    });
    if (!res.ok) throw await this.readError(res);
    const reply = (await res.json()) as { text?: string };
    return reply.text ?? "";
  }

  async fetchBytes(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    const res = await this.request(path, { method: "GET", signal, timeoutMs: 60_000 });
    if (!res.ok) throw await this.readError(res);
    return res.arrayBuffer();
  }

  async fetchText(path: string, signal?: AbortSignal): Promise<string> {
    const res = await this.request(path, { method: "GET", signal, timeoutMs: 60_000 });
    if (!res.ok) throw await this.readError(res);
    return res.text();
  }

  // ---------------------------------------------------------------------------
  // Runtime, Models, Accounts, Switches, Settings
  // ---------------------------------------------------------------------------

  applySettings(change: SettingsChange): Promise<Reply & EmberhutState> {
    return this.post<Reply & EmberhutState>("/api/settings", change, { timeoutMs: 30_000 });
  }

  getEmberName(signal?: AbortSignal): Promise<EmberName> {
    return this.get<EmberName>("/api/ember/name", undefined, { signal });
  }

  renameEmber(name: string | null): Promise<EmberNameReply> {
    return this.post<EmberNameReply>("/api/ember/name", { name });
  }

  getEmberModel(signal?: AbortSignal): Promise<EmberModel> {
    return this.get<EmberModel>("/api/ember/model", undefined, { signal });
  }

  chooseEmberModel(change: EmberModelChange): Promise<EmberModel> {
    return this.post<EmberModel>("/api/ember/model", change);
  }

  getTasksModel(signal?: AbortSignal): Promise<TasksModel> {
    return this.get<TasksModel>("/api/tasks-model", undefined, { signal });
  }

  chooseTasksModel(change: TasksModelChange): Promise<TasksModel> {
    return this.post<TasksModel>("/api/tasks-model", change);
  }

  getRoomTarget(room: number, signal?: AbortSignal): Promise<RoomTargetPage> {
    return this.get<RoomTargetPage>(`/api/rooms/${room}/target`, undefined, { signal });
  }

  setRoomTarget(room: number, change: RoomTargetChange): Promise<RoomTargetPage> {
    return this.post<RoomTargetPage>(`/api/rooms/${room}/target`, change);
  }

  getRoomNotifications(room: number, signal?: AbortSignal): Promise<RoomNotificationPage> {
    return this.get<RoomNotificationPage>(`/api/rooms/${room}/notifications`, undefined, { signal });
  }

  patchRoomNotifications(room: number, patch: RoomNotificationPatch): Promise<RoomNotificationPage> {
    return this.patch<RoomNotificationPage>(`/api/rooms/${room}/notifications`, patch);
  }

  getRoomAccount(room: number, signal?: AbortSignal): Promise<RoomAccountPage> {
    return this.get<RoomAccountPage>(`/api/rooms/${room}/account`, undefined, { signal });
  }

  setRoomAccount(room: number, change: RoomAccountChange): Promise<RoomAccountPage> {
    return this.post<RoomAccountPage>(`/api/rooms/${room}/account`, change);
  }

  useAccount(account: string): Promise<AccountUseResult> {
    return this.post<AccountUseResult>("/api/accounts/use", { account });
  }

  checkUsage(): Promise<Reply> {
    return this.post<Reply>("/api/usage/check", {});
  }

  getFacts(signal?: AbortSignal): Promise<FactsPage> {
    return this.get<FactsPage>("/api/facts", undefined, { signal });
  }

  getSwitches(signal?: AbortSignal): Promise<SwitchPage> {
    return this.get<SwitchPage>("/api/switches", undefined, { signal });
  }

  setSwitch(action: SwitchAction): Promise<SwitchPage> {
    return this.post<SwitchPage>("/api/switches", action, { timeoutMs: 30_000 });
  }

  getEnvironments(signal?: AbortSignal): Promise<EnvironmentsPage> {
    return this.get<EnvironmentsPage>("/api/environments", undefined, { signal, timeoutMs: 30_000 });
  }

  checkEnvironment(id: string, kind: string): Promise<EnvironmentsPage> {
    return this.post<EnvironmentsPage>("/api/environments/check", { id, kind }, { timeoutMs: 60_000 });
  }

  chromeAction(action: ChromeAction): Promise<ChromeReply> {
    return this.post<ChromeReply>("/api/chrome", action);
  }

  // ---------------------------------------------------------------------------
  // Tasks & Saved Views (Phase 3 ready)
  // ---------------------------------------------------------------------------

  async listTasks(query: TasksQuery = {}): Promise<Issue[]> {
    const page = await this.get<TasksPage>("/api/tasks", {
      q: query.q ?? "",
      limit: query.limit,
      project: query.project,
      closed: query.closed ? 1 : undefined,
      archived: query.archived ? 1 : undefined,
      area: query.area,
      status: query.status?.join(","),
      owner: query.owner,
    });
    return page.tasks;
  }

  getTask(id: number, signal?: AbortSignal): Promise<TaskPage> {
    return this.get<TaskPage>(`/api/tasks/${id}`, undefined, { signal });
  }

  renameTask(id: number, title: string): Promise<Issue> {
    return this.patch<Issue>(`${TASK_PATH}${id}`, { title });
  }

  messageTask(id: number, request: TaskMessageRequest): Promise<TaskMessageResult> {
    return this.post<TaskMessageResult>(
      `/api/tasks/${id}/message`,
      { text: request.text, files: request.files.map(fileForSend) },
      { timeoutMs: 30_000 },
    );
  }

  queryTasks(request: TaskQueryRequest, signal?: AbortSignal): Promise<TaskQueryAnswer> {
    return this.post<TaskQueryAnswer>("/api/tasks/query", request, { signal });
  }

  parseTaskFilter(text: string, quick: boolean, signal?: AbortSignal): Promise<ParsedFilter> {
    return this.post<ParsedFilter>("/api/tasks/parse", { text, quick }, { signal, timeoutMs: quick ? 10_000 : 30_000 });
  }

  async listTaskViews(signal?: AbortSignal): Promise<TaskView[]> {
    const page = await this.get<TaskViews>("/api/task-views", undefined, { signal });
    return page.views;
  }

  saveTaskView(view: NewTaskView): Promise<TaskView> {
    return this.post<TaskView>("/api/task-views", view);
  }

  updateTaskView(id: string, patch: TaskViewPatch): Promise<TaskView> {
    return this.patch<TaskView>(`/api/task-views/${encodeURIComponent(id)}`, patch);
  }

  async deleteTaskView(id: string): Promise<void> {
    await this.del<Reply>(`/api/task-views/${encodeURIComponent(id)}`);
  }

  // ---------------------------------------------------------------------------
  // Sessions & Approvals (Phase 3 ready)
  // ---------------------------------------------------------------------------

  async listSessions(filter: { task?: number; room?: number; direct?: boolean } = {}): Promise<RunnerSession[]> {
    const page = await this.get<{ sessions: RunnerSession[] }>("/api/runner/sessions", {
      task: filter.task,
      room: filter.room,
      direct: filter.direct ? 1 : undefined,
    });
    return page.sessions;
  }

  startSession(request: NewSessionRequest): Promise<NewSessionResult> {
    return this.post<NewSessionResult>(
      "/api/runner/sessions",
      { ...request, files: request.files.map(fileForSend) },
      { timeoutMs: 60_000 },
    );
  }

  sessionTranscript(id: string, page: { after: number; limit?: number; agent?: string }): Promise<SessionTranscript> {
    return this.get<SessionTranscript>(`/api/runner/sessions/${encodeURIComponent(id)}/transcript`, page, { timeoutMs: 30_000 });
  }

  sendToSession(id: string, text: string, files: ChatFile[] = []): Promise<SessionSendResult> {
    return this.post<SessionSendResult>(
      `/api/runner/sessions/${encodeURIComponent(id)}/send`,
      { text, files: files.map(fileForSend) },
      { timeoutMs: 30_000 },
    );
  }

  interruptSession(id: string): Promise<Reply & { running?: boolean }> {
    return this.post(`/api/runner/sessions/${encodeURIComponent(id)}/interrupt`, {});
  }

  stopSession(id: string): Promise<Reply & { running?: boolean }> {
    return this.post(`/api/runner/sessions/${encodeURIComponent(id)}/stop`, {});
  }

  sessionSettings(id: string, settings: SessionSettings): Promise<Reply & { session: SessionHead }> {
    return this.post(`/api/runner/sessions/${encodeURIComponent(id)}/settings`, settings);
  }

  moveSessionToTask(id: string, task: number): Promise<SessionMoved> {
    return this.post<SessionMoved>(`/api/runner/sessions/${encodeURIComponent(id)}/${SESSION_TASK_ROUTE}`, { task });
  }

  trackSession(id: string, request: TrackSessionRequest): Promise<TrackSessionReply> {
    return this.post<TrackSessionReply>(`/api/runner/sessions/${encodeURIComponent(id)}/track`, request, { timeoutMs: 30_000 });
  }

  listFolders<P extends string | undefined>(machine: RunnerMachine, path?: P): Promise<P extends string ? FolderListing : FolderRoots> {
    return this.get("/api/runner/folders", { machine, path }, { timeoutMs: 30_000 });
  }

  listBranches(machine: RunnerMachine, cwd: string): Promise<Branches> {
    return this.get<Branches>("/api/runner/branches", { machine, cwd }, { timeoutMs: 30_000 });
  }

  externalThreadActivity(machine: string, thread: string): Promise<ExternalThreadActivity> {
    return this.get<ExternalThreadActivity>(EXTERNAL_THREAD_ACTIVITY_PATH, { machine, thread }, { timeoutMs: 30_000 });
  }

  async listApprovals(query: ApprovalsQuery = {}, signal?: AbortSignal): Promise<Approval[]> {
    const page = await this.get<ApprovalsPage>("/api/approvals", { state: query.state, agent: query.agent }, { signal });
    return page.approvals;
  }

  async getApproval(id: number, signal?: AbortSignal): Promise<Approval> {
    const reply = await this.get<ApprovalReply>(`/api/approvals/${id}`, undefined, { signal });
    return reply.approval;
  }

  async decideApproval(id: number, decision: ApprovalDecision, payloadHash: string, reason?: string): Promise<Approval> {
    const reply = await this.post<ApprovalReply>(`/api/approvals/${id}/decision`, {
      decision,
      payloadHash,
      ...(reason ? { reason } : {}),
    });
    return reply.approval;
  }

  async withdrawApproval(id: number, reason?: string): Promise<Approval> {
    const reply = await this.post<ApprovalReply>(`/api/approvals/${id}/withdraw`, reason ? { reason } : {});
    return reply.approval;
  }

  // ---------------------------------------------------------------------------
  // Phase 4 Domains (Machines, Jobs, Scheduled, Calendar, Notes, Party, Dark, Browser, Agents)
  // ---------------------------------------------------------------------------

  listMachines(signal?: AbortSignal, options: { history?: boolean } = {}): Promise<MachinesPage> {
    return this.get<MachinesPage>("/api/machines", options.history === false ? { history: 0 } : undefined, { signal });
  }

  listJobs(signal?: AbortSignal, options: { fresh?: boolean } = {}): Promise<JobsPage> {
    return this.get<JobsPage>("/api/jobs", options.fresh ? { fresh: 1 } : undefined, { signal });
  }

  stopJob(action: JobAction | { id: string }): Promise<JobsPage | Reply> {
    return this.post<JobsPage | Reply>("/api/jobs/stop", { id: action.id }, { timeoutMs: 30_000 });
  }

  clearJob(id: string): Promise<JobsPage | Reply> {
    return this.post<JobsPage | Reply>("/api/jobs/clear", { id }, { timeoutMs: 30_000 });
  }

  listRunners(signal?: AbortSignal): Promise<RunnersPage> {
    return this.get<RunnersPage>("/api/runners", undefined, { signal });
  }

  createRunnerCode(server?: string | null): Promise<RunnerCode> {
    return this.post<RunnerCode>("/api/runners/codes", server ? { server } : {});
  }

  deleteRunner(name: string): Promise<Reply> {
    return this.del<Reply>(`/api/runners/${encodeURIComponent(name)}`);
  }

  getAccounts(signal?: AbortSignal): Promise<{ accounts: ClaudeAccount[]; assistantAccount: AssistantAccount }> {
    return this.get("/api/accounts", undefined, { signal });
  }

  getFactForgetPreview(id: string, signal?: AbortSignal): Promise<ForgetPreview> {
    return this.get<ForgetPreview>("/api/facts/forget", { id }, { signal });
  }

  async exportMemory(signal?: AbortSignal): Promise<ArrayBuffer> {
    return this.fetchBytes("/api/memory/export", signal);
  }

  joinWaitlist(list: string): Promise<WaitlistEntry> {
    return this.put<WaitlistEntry>(`/api/waitlist/${encodeURIComponent(list)}`, undefined);
  }

  getLoopReport(signal?: AbortSignal): Promise<LoopReport> {
    return this.get<LoopReport>("/api/loop", undefined, { signal });
  }

  createAgent(request: NewAgentRequest): Promise<AgentPage> {
    return this.post<AgentPage>("/api/agents", request);
  }

  deleteAgent(id: string): Promise<AgentsPage> {
    return this.del<AgentsPage>(`/api/agents/${encodeURIComponent(id)}`);
  }

  async followPartyLive(options: {
    partyId: number;
    signal: AbortSignal;
    onConnection?: (connected: boolean) => void;
    onEvent?: (event: PartyEvent) => void;
    onError?: (status: number | null, message: string) => void;
  }): Promise<void> {
    const delays = [2_000, 4_000, 8_000, 16_000, 30_000];
    let failures = 0;

    while (!options.signal.aborted && !this.signedOut) {
      let connected = false;
      try {
        const res = await this.openStream(`/api/parties/${options.partyId}/live`, {
          signal: options.signal,
        });
        if (!res.body) throw await this.readError(res);
        for await (const msg of parseSse(res.body, { signal: options.signal })) {
          if (!connected) {
            connected = true;
            failures = 0;
            options.onConnection?.(true);
          }
          try {
            const parsed = JSON.parse(msg.data) as PartyEvent;
            options.onEvent?.(parsed);
          } catch {
            // Ignore malformed party frame
          }
        }
      } catch (err) {
        if (options.signal.aborted) return;
        const status = err instanceof ApiError ? err.status : null;
        const msg = err instanceof Error ? err.message : "Reconnecting…";
        options.onError?.(status, msg);
        if (this.signedOut || (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429 && status !== 401)) {
          return;
        }
        failures += 1;
      } finally {
        if (connected) options.onConnection?.(false);
      }

      if (options.signal.aborted || this.signedOut) return;
      const waitMs = delays[Math.min(failures, delays.length - 1)] ?? 30_000;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, waitMs);
        options.signal.addEventListener("abort", done, { once: true });
        function done() {
          clearTimeout(timer);
          options.signal.removeEventListener("abort", done);
          resolve();
        }
      });
    }
  }

  async streamDarkMessage(text: string, options: { signal?: AbortSignal; onEvent: (evt: DarkEvent) => void }): Promise<void> {
    const res = await this.request("/api/dark", {
      method: "POST",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: options.signal,
      timeoutMs: 120_000,
    });
    if (!res.ok || !res.body) {
      throw await this.readError(res);
    }
    for await (const msg of parseSse(res.body, { signal: options.signal })) {
      try {
        const evt = JSON.parse(msg.data) as DarkEvent;
        options.onEvent(evt);
      } catch {
        // Ignore malformed dark frame
      }
    }
  }

  async fetchBrowserFrame(signal?: AbortSignal): Promise<Blob | null> {
    const res = await this.request("/api/browser/frame.jpg", {
      method: "GET",
      headers: { "Cache-Control": "no-store" },
      signal,
      timeoutMs: 10_000,
    });
    if (res.status === 404) return null;
    if (!res.ok) throw await this.readError(res);
    return res.blob();
  }

  listScheduled(signal?: AbortSignal): Promise<ScheduledPage> {
    return this.get<ScheduledPage>("/api/scheduled", undefined, { signal });
  }

  getCalendar(from: string, to: string, signal?: AbortSignal): Promise<CalendarPage> {
    return this.get<CalendarPage>("/api/calendar", { from, to }, { signal, timeoutMs: 30_000 });
  }

  listNotes(signal?: AbortSignal): Promise<NotesPage> {
    return this.get<NotesPage>("/api/notes", undefined, { signal });
  }

  saveNote(note: NoteSave): Promise<NoteSaved> {
    return this.post<NoteSaved>("/api/notes", note);
  }

  listParties(signal?: AbortSignal): Promise<PartiesPage> {
    return this.get<PartiesPage>("/api/parties", undefined, { signal });
  }

  getParty(id: number, signal?: AbortSignal): Promise<PartyPage> {
    return this.get<PartyPage>(`/api/parties/${id}`, undefined, { signal });
  }

  startParty(request: NewPartyRequest): Promise<PartyReply> {
    return this.post<PartyReply>("/api/parties", request, { timeoutMs: 30_000 });
  }

  sayInParty(id: number, text: string, kind: "say" | "steer"): Promise<PartyReply> {
    return this.post<PartyReply>(`/api/parties/${id}/say`, { text, kind });
  }

  pauseParty(id: number): Promise<PartyReply> {
    return this.post<PartyReply>(`/api/parties/${id}/pause`, {});
  }

  resumeParty(id: number): Promise<PartyReply> {
    return this.post<PartyReply>(`/api/parties/${id}/resume`, {});
  }

  stopParty(id: number): Promise<PartyReply> {
    return this.post<PartyReply>(`/api/parties/${id}/stop`, {});
  }

  setPartyCaps(id: number, caps: { maxTurns?: number; maxTokens?: number }): Promise<PartyReply> {
    return this.post<PartyReply>(`/api/parties/${id}/caps`, caps);
  }

  deleteParty(id: number): Promise<Reply> {
    return this.post<Reply>(`/api/parties/${id}/delete`, {});
  }

  getDarkRoom(signal?: AbortSignal): Promise<DarkRoom> {
    return this.get<DarkRoom>("/api/dark", undefined, { signal });
  }

  sendDarkMessage(text: string): Promise<Response> {
    return this.request("/api/dark", {
      method: "POST",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      timeoutMs: 120_000,
    });
  }

  clearDarkRoom(): Promise<Reply> {
    return this.del<Reply>("/api/dark");
  }

  browserSession(device: string): Promise<BrowserSession> {
    return this.get<BrowserSession>("/api/browser/session", { device });
  }

  browserInput(input: BrowserInput): Promise<BrowserInfo> {
    return this.post<BrowserInfo>("/api/browser/input", input);
  }

  async browserUpload(data: Blob | Uint8Array | ArrayBuffer, name: string): Promise<BrowserInfo> {
    const body = data instanceof Uint8Array ? new Uint8Array(data).buffer : data;
    const res = await this.request("/api/browser/upload", {
      method: "POST",
      query: { name },
      headers: { Accept: "application/json", "Content-Type": "application/octet-stream" },
      body: body as BodyInit,
      timeoutMs: 120_000,
    });
    if (!res.ok) throw await this.readError(res);
    return (await res.json()) as BrowserInfo;
  }

  async listAgents(signal?: AbortSignal): Promise<Agent[]> {
    const page = await this.get<AgentsPage>("/api/agents", undefined, { signal });
    return page.agents;
  }

  getAgent(id: string, signal?: AbortSignal): Promise<AgentPage> {
    return this.get<AgentPage>(`/api/agents/${encodeURIComponent(id)}`, undefined, { signal });
  }

  updateAgent(id: string, change: AgentChange): Promise<AgentPage> {
    return this.patch<AgentPage>(`/api/agents/${encodeURIComponent(id)}`, change);
  }

  replaceAgentPolicies(id: string, request: PoliciesRequest): Promise<AgentPage> {
    return this.put<AgentPage>(`/api/agents/${encodeURIComponent(id)}/policies`, request);
  }

  async listApprovers(signal?: AbortSignal): Promise<Approver[]> {
    const page = await this.get<ApproversPage>("/api/approvers", undefined, { signal });
    return page.approvers;
  }

  createApprover(approver: Approver): Promise<Approver> {
    return this.post<Approver>("/api/approvers", approver);
  }

  updateApprover(id: string, change: ApproverChange): Promise<Approver> {
    return this.patch<Approver>(`/api/approvers/${encodeURIComponent(id)}`, change);
  }

  async deleteApprover(id: string): Promise<Approver[]> {
    const page = await this.del<ApproversPage>(`/api/approvers/${encodeURIComponent(id)}`);
    return page.approvers;
  }

  getTrustedRequesters(signal?: AbortSignal): Promise<TrustedRequestersPage> {
    return this.get<TrustedRequestersPage>("/api/trusted-requesters", undefined, { signal });
  }

  replaceTrustedRequesters(request: TrustedRequestersPage): Promise<TrustedRequestersPage> {
    return this.put<TrustedRequestersPage>("/api/trusted-requesters", request);
  }

  getAgentProvider(signal?: AbortSignal): Promise<AgentProvider> {
    return this.get<AgentProvider>("/api/agent/provider", undefined, { signal });
  }

  saveAgentProvider(request: ProviderRequest): Promise<AgentProvider> {
    return this.put<AgentProvider>("/api/agent/provider", request, { timeoutMs: 30_000 });
  }

  forgetAgentProvider(): Promise<AgentProvider> {
    return this.del<AgentProvider>("/api/agent/provider");
  }

  testAgentProvider(request: ProviderRequest, timeoutMs = 30_000): Promise<ProviderTest> {
    return this.post<ProviderTest>("/api/agent/provider/test", request, { timeoutMs });
  }
}

export type { AnchorThread };
