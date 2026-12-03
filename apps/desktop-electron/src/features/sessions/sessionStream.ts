import { ApiError, EmberhutApiClient } from "@/api/client.ts";
import { parseSse } from "@/api/sse.ts";
import type { SessionHead, SessionLiveEvent, SessionStep } from "@/api/types.ts";

export interface LiveSessionState {
  head: SessionHead | null;
  steps: SessionStep[];
  streamingText: string;
  streamingTurn: string | null;
  thinkingText: string;
  thinkingTurn: string | null;
  thinkSince: string | null;
  tokens: number | null;
}

export function createInitialSessionState(head: SessionHead | null = null, events: readonly SessionStep[] = []): LiveSessionState {
  return {
    head,
    steps: [...events],
    streamingText: "",
    streamingTurn: head?.turn ?? null,
    thinkingText: "",
    thinkingTurn: null,
    thinkSince: null,
    tokens: head?.tokens ?? null,
  };
}

/** Decodes an SSE frame from `/api/runner/sessions/{id}/live` whether typed by `event:` or payload `.type`. */
export function decodeSessionLiveEvent(eventName: string, rawData: string): SessionLiveEvent | null {
  if (!rawData) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  const kind = typeof obj.type === "string" ? obj.type : eventName;

  switch (kind) {
    case "head": {
      const session = (obj.session ?? obj) as SessionHead;
      return session && typeof session.id === "string" ? { type: "head", session } : null;
    }
    case "step": {
      const step = (obj.step ?? obj) as SessionStep;
      return step && typeof step.seq === "number" ? { type: "step", step } : null;
    }
    case "delta": {
      if (typeof obj.text !== "string") return null;
      return {
        type: "delta",
        turn: typeof obj.turn === "string" ? obj.turn : "",
        text: obj.text,
        ...(obj.start === true ? { start: true as const } : {}),
      };
    }
    case "think": {
      if (typeof obj.text !== "string") return null;
      return {
        type: "think",
        turn: typeof obj.turn === "string" ? obj.turn : "",
        text: obj.text,
        ...(obj.start === true ? { start: true as const } : {}),
        ...(typeof obj.since === "string" ? { since: obj.since } : {}),
      };
    }
    case "tokens": {
      if (typeof obj.tokens !== "number") return null;
      return {
        type: "tokens",
        turn: typeof obj.turn === "string" ? obj.turn : "",
        tokens: obj.tokens,
      };
    }
    default:
      return null;
  }
}

/** Pure state transition applying one decoded `SessionLiveEvent` onto the live viewer transcript. */
export function reduceSessionStream(prev: LiveSessionState, event: SessionLiveEvent): LiveSessionState {
  switch (event.type) {
    case "head": {
      const mergedHead: SessionHead = prev.head
        ? {
            ...prev.head,
            ...event.session,
            // Preserve first-load enrichments when sparse updates omit them
            accountName: event.session.accountName ?? prev.head.accountName,
            tasks: event.session.tasks ?? prev.head.tasks,
          }
        : event.session;
      return {
        ...prev,
        head: mergedHead,
        tokens: event.session.tokens ?? prev.tokens,
        ...(!event.session.running ? { streamingText: "", thinkingText: "", thinkSince: null } : {}),
      };
    }
    case "step": {
      const existsIdx = prev.steps.findIndex((s) => s.seq === event.step.seq);
      const nextSteps =
        existsIdx >= 0
          ? prev.steps.map((s, idx) => (idx === existsIdx ? event.step : s))
          : [...prev.steps, event.step].sort((a, b) => a.seq - b.seq);
      const endsStreaming =
        event.step.kind === "assistant" && (!prev.streamingTurn || !event.step.turn || event.step.turn === prev.streamingTurn);
      return {
        ...prev,
        steps: nextSteps,
        ...(endsStreaming ? { streamingText: "", thinkingText: "", thinkSince: null } : {}),
      };
    }
    case "delta": {
      const reset = event.start || (Boolean(event.turn) && event.turn !== prev.streamingTurn);
      return {
        ...prev,
        streamingTurn: event.turn || prev.streamingTurn,
        streamingText: reset ? event.text : `${prev.streamingText}${event.text}`,
      };
    }
    case "think": {
      const reset = event.start || (Boolean(event.turn) && event.turn !== prev.thinkingTurn);
      return {
        ...prev,
        thinkingTurn: event.turn || prev.thinkingTurn,
        thinkingText: reset ? event.text : `${prev.thinkingText}${event.text}`,
        thinkSince: event.since ?? (reset ? new Date().toISOString() : prev.thinkSince),
      };
    }
    case "tokens": {
      return {
        ...prev,
        tokens: event.tokens,
        head: prev.head ? { ...prev.head, tokens: event.tokens } : prev.head,
      };
    }
  }
}

export interface FollowSessionLiveOptions {
  baseUrl: string;
  accessToken?: string | null;
  client?: EmberhutApiClient;
  sessionId: string;
  after?: number;
  agentId?: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  retryMs?: number;
  maxRetryMs?: number;
  onEvent: (event: SessionLiveEvent) => void;
  onConnection?: (connected: boolean) => void;
}

/** Connects to `/api/runner/sessions/{id}/live` via SSE with refresh-aware reconnect and backoff. */
export async function followSessionLive(options: FollowSessionLiveOptions): Promise<void> {
  const { baseUrl, accessToken, sessionId, signal } = options;
  const client =
    options.client ??
    new EmberhutApiClient({
      baseUrl,
      accessToken,
      fetchImpl: options.fetchImpl,
    });
  const baseRetryMs = Math.max(100, options.retryMs ?? 2_000);
  const maxRetryMs = Math.max(baseRetryMs, options.maxRetryMs ?? 30_000);
  let lastSeq = options.after ?? 0;
  let failures = 0;

  while (!signal.aborted && !client.isSignedOut()) {
    let connected = false;
    const query: Record<string, string | number | undefined> = { after: lastSeq };
    if (options.agentId) query.agent = options.agentId;

    try {
      const res = await client.openStream(`/api/runner/sessions/${encodeURIComponent(sessionId)}/live`, {
        query,
        signal,
      });
      if (!res.body) throw new ApiError(res.status, "Missing session stream body");

      for await (const msg of parseSse(res.body, { signal })) {
        if (!connected) {
          connected = true;
          failures = 0;
          options.onConnection?.(true);
        }
        const decoded = decodeSessionLiveEvent(msg.event, msg.data);
        if (decoded) {
          if (decoded.type === "step") {
            lastSeq = Math.max(lastSeq, decoded.step.seq);
          }
          options.onEvent(decoded);
        }
      }
    } catch (err) {
      if (client.isSignedOut()) return;
      if (err instanceof ApiError && err.status === 401 && !client.getRefreshToken()) {
        return;
      }
      if (!connected) {
        failures += 1;
      }
    } finally {
      if (connected) options.onConnection?.(false);
    }

    if (signal.aborted || client.isSignedOut()) return;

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
