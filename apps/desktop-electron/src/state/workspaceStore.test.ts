// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmberhutApiClient } from "@/api/client.ts";
import { followSessionLive } from "@/features/sessions/sessionStream.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function requestPath(input: RequestInfo | URL): string {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  return new URL(url).pathname;
}

describe("workspaceStore session refresh & signed-out lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes on 401 during connect and persists rotated tokens into credentials vault", async () => {
    const serverUrl = "http://127.0.0.1:19801";
    const encoder = new TextEncoder();
    let refreshCount = 0;

    const store = createWorkspaceStore({
      demoMode: null,
      fetchImpl: (input, init) => {
        const path = requestPath(input);
        const auth = new Headers(init?.headers).get("Authorization");
        if (path === "/health") return Promise.resolve(jsonResponse(200, { ok: true }));
        if (path === "/api/auth/refresh") {
          refreshCount += 1;
          return Promise.resolve(
            jsonResponse(200, {
              ok: true,
              access: "access-rotated",
              refresh: "refresh-rotated",
              device: 13,
              expires: new Date(Date.now() + 600_000).toISOString(),
            }),
          );
        }
        if (auth !== "Bearer access-rotated") {
          return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
        }
        if (path === "/api/state") {
          return Promise.resolve(
            jsonResponse(200, {
              room: 1,
              rooms: [{ id: 1, name: "Main", kind: "main", unread: 0, busy: false }],
              chat: [],
            }),
          );
        }
        if (path === "/api/theme") {
          return Promise.resolve(jsonResponse(200, { appearance: "dark", preset: "ember", emberTint: "ember" }));
        }
        if (path === "/api/ember/model") {
          return Promise.resolve(jsonResponse(200, { default: { provider: "claude", model: "sonnet" }, options: [], rooms: [] }));
        }
        if (path === "/api/rooms/1/target") {
          return Promise.resolve(
            jsonResponse(200, {
              room: 1,
              target: "auto",
              current: { label: "Server", online: true, own: false },
              pinnable: false,
              huts: [],
              unavailable: [],
            }),
          );
        }
        if (path === "/api/rooms/1/account") {
          return Promise.resolve(
            jsonResponse(200, {
              room: 1,
              provider: "claude",
              own: null,
              defaultMode: "auto",
              defaultLabel: "Auto",
              current: { own: false, label: "Auto" },
              accounts: [],
            }),
          );
        }
        if (path === "/api/live") {
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode("event: message\ndata: null\n\n"));
            },
          });
          return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
        }
        return Promise.resolve(jsonResponse(404, { error: "unexpected" }));
      },
    });

    try {
      await store.getState().connect({
        primaryUrl: serverUrl,
        accessToken: "access-expired",
        session: {
          serverUrl,
          accessToken: "access-expired",
          refreshToken: "refresh-initial",
          deviceId: 13,
          expires: new Date(Date.now() + 300_000).toISOString(),
        },
      });

      const state = store.getState();
      expect(refreshCount).toBe(1);
      expect(state.connectionMode).toBe("live");
      expect(state.session?.accessToken).toBe("access-rotated");
      expect(state.session?.refreshToken).toBe("refresh-rotated");
      const persisted = await getDesktopBridge().credentials.getSession(serverUrl);
      expect(persisted?.accessToken).toBe("access-rotated");
      expect(persisted?.refreshToken).toBe("refresh-rotated");
    } finally {
      store.getState().dispose();
    }
  });

  it("transitions to signed_out, clears credentials, and halts all /api/state & /api/live polling on 401 ok:false", async () => {
    vi.useFakeTimers();
    const serverUrl = "http://127.0.0.1:19802";
    await getDesktopBridge().credentials.setSession({
      serverUrl,
      accessToken: "access-expired",
      refreshToken: "refresh-revoked",
      deviceId: 13,
      expires: new Date(Date.now() + 300_000).toISOString(),
    });

    let stateCalls = 0;
    let liveCalls = 0;
    let refreshCalls = 0;

    const store = createWorkspaceStore({
      demoMode: null,
      fetchImpl: (input) => {
        const path = requestPath(input);
        if (path === "/health") return Promise.resolve(jsonResponse(200, { ok: true }));
        if (path === "/api/auth/refresh") {
          refreshCalls += 1;
          return Promise.resolve(jsonResponse(401, { ok: false, error: "Session revoked." }));
        }
        if (path === "/api/state") {
          stateCalls += 1;
          return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
        }
        if (path === "/api/live") {
          liveCalls += 1;
          return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
        }
        return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
      },
    });

    try {
      await store.getState().connect({
        primaryUrl: serverUrl,
        accessToken: "access-expired",
        session: {
          serverUrl,
          accessToken: "access-expired",
          refreshToken: "refresh-revoked",
          deviceId: 13,
          expires: new Date(Date.now() + 300_000).toISOString(),
        },
      });

      expect(store.getState().connectionMode).toBe("signed_out");
      expect(store.getState().session).toBeNull();
      expect(refreshCalls).toBe(1);
      expect(stateCalls).toBe(1);
      expect(liveCalls).toBe(0);
      expect(await getDesktopBridge().credentials.getSession(serverUrl)).toBeNull();

      // Advance fake timers well beyond 10s poll & 15s failover intervals: zero additional polls may run.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(refreshCalls).toBe(1);
      expect(stateCalls).toBe(1);
      expect(liveCalls).toBe(0);
    } finally {
      store.getState().dispose();
    }
  });

  it("stops followSessionLive when shared client signs out on permanent refresh failure", async () => {
    let sessionLiveCalls = 0;
    let refreshCalls = 0;
    const ctrl = new AbortController();

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:19803",
      accessToken: "expired-access",
      refreshToken: "revoked-refresh",
      expires: Date.now() + 300_000,
      fetchImpl: (input) => {
        const path = requestPath(input);
        if (path === "/api/auth/refresh") {
          refreshCalls += 1;
          return Promise.resolve(jsonResponse(401, { ok: false, error: "Revoked" }));
        }
        sessionLiveCalls += 1;
        return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
      },
    });

    await followSessionLive({
      baseUrl: "http://127.0.0.1:19803",
      client,
      sessionId: "sess-1",
      signal: ctrl.signal,
      retryMs: 100,
      onEvent: () => undefined,
    });

    expect(sessionLiveCalls).toBe(1);
    expect(refreshCalls).toBe(1);
    expect(client.isSignedOut()).toBe(true);
  });
});
