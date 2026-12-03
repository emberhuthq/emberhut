// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { ApiError, EmberhutApiClient, fileForSend } from "./client.ts";
import { FailoverController } from "./failover.ts";

function urlString(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function parseJsonBody(body: RequestInit["body"]): unknown {
  return typeof body === "string" ? (JSON.parse(body) as unknown) : undefined;
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("EmberhutApiClient Phase 2 endpoints", () => {
  it("sends replyQuote, mode, and normalized files in POST /api/talk", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Headers }> = [];
    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990/",
      accessToken: "tok-123",
      fetchImpl: (input, init) => {
        const reqHeaders = new Headers(init?.headers);
        calls.push({
          url: urlString(input),
          method: init?.method ?? "GET",
          body: parseJsonBody(init?.body),
          headers: reqHeaders,
        });
        return Promise.resolve(jsonResponse(200, { ok: true, started: true, id: 88 }));
      },
    });

    const res = await client.postTalk({
      room: 2,
      text: "Follow up on this excerpt",
      replyTo: 42,
      replyQuote: "Quoted snippet",
      mode: "interrupt",
      files: [{ name: "spec.md", url: "/uploads/spec.md", kind: "file" }],
    });

    expect(res.id).toBe(88);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("http://127.0.0.1:18990/api/talk");
    expect(calls[0]?.headers.get("Authorization")).toBe("Bearer tok-123");
    expect(calls[0]?.body).toEqual({
      room: 2,
      text: "Follow up on this excerpt",
      replyTo: 42,
      replyQuote: "Quoted snippet",
      mode: "interrupt",
      files: [{ name: "spec.md", url: "/uploads/spec.md", kind: "file", path: "" }],
    });
    expect(fileForSend({ name: "a", url: "/u", kind: "image" })).toEqual({ name: "a", url: "/u", kind: "image", path: "" });
  });

  it("pins and unpins messages and parses pinned list", async () => {
    const entry = {
      id: 42,
      mine: true,
      at: "2026-12-03T06:00:00Z",
      pinnedAt: "2026-12-03T06:01:00Z",
      text: "Checklist summary",
      file: null,
    };
    const seen: string[] = [];
    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      fetchImpl: (input, init) => {
        const key = `${init?.method ?? "GET"} ${new URL(urlString(input)).pathname}`;
        seen.push(key);
        if (key === "POST /api/messages/42/pin") return Promise.resolve(jsonResponse(200, { ok: true, room: 1, pinned: [entry] }));
        if (key === "DELETE /api/messages/42/pin") return Promise.resolve(jsonResponse(200, { ok: true, room: 1, pinned: [] }));
        return Promise.resolve(jsonResponse(404, { error: "not found" }));
      },
    });

    const pinned = await client.pinMessage(42);
    expect(pinned.pinned).toHaveLength(1);
    expect(pinned.pinned[0]?.id).toBe(42);

    const unpinned = await client.unpinMessage(42);
    expect(unpinned.pinned).toHaveLength(0);
    expect(seen).toEqual(["POST /api/messages/42/pin", "DELETE /api/messages/42/pin"]);
  });

  it("handles queueCancel, queueRunNow, busySendMode settings and ETag 304 caching", async () => {
    const requests: Array<{ path: string; headers: Headers; body: unknown }> = [];
    let stateCalls = 0;
    const sampleState = {
      on: true,
      busy: true,
      unread: false,
      pending: 0,
      chat: [],
      earlier: false,
      room: 1,
      busySendMode: "queue",
      queued: [{ id: 55, text: "Next check", at: "2026-12-03T06:05:00Z" }],
    };

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      fetchImpl: (input, init) => {
        const u = new URL(urlString(input));
        const headers = new Headers(init?.headers);
        const body = parseJsonBody(init?.body);
        requests.push({ path: `${u.pathname}${u.search}`, headers, body });

        if (u.pathname === "/api/state") {
          stateCalls += 1;
          if (stateCalls === 1) {
            return Promise.resolve(jsonResponse(200, sampleState, { ETag: '"etag-v1"' }));
          }
          expect(headers.get("If-None-Match")).toBe('"etag-v1"');
          expect(headers.get("X-Emberhut-Looking")).toBe("1");
          return Promise.resolve(new Response(null, { status: 304, headers: { ETag: '"etag-v1"' } }));
        }
        if (u.pathname === "/api/settings") {
          return Promise.resolve(jsonResponse(200, { ok: true, ...sampleState, busySendMode: "interrupt" }));
        }
        if (u.pathname === "/api/history") {
          return Promise.resolve(jsonResponse(200, { chat: [] }));
        }
        return Promise.resolve(jsonResponse(400, { error: "Unexpected call" }));
      },
    });

    const first = await client.getStateCached(1, true);
    expect(first.queued).toHaveLength(1);
    const second = await client.getStateCached(1, true);
    expect(second).toBe(first);

    await client.applySettings({ busySendMode: "interrupt" });
    await client.applySettings({ queueCancel: { room: 1, message: 55 } });
    await client.applySettings({ queueRunNow: { room: 1, message: 56 } });
    await client.history(1, { before: 100 });

    expect(requests.map((r) => r.body).filter(Boolean)).toEqual([
      { busySendMode: "interrupt" },
      { queueCancel: { room: 1, message: 55 } },
      { queueRunNow: { room: 1, message: 56 } },
    ]);
    expect(requests.some((r) => r.path === "/api/history?room=1&before=100")).toBe(true);
  });

  it("throws typed ApiError with server message", async () => {
    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      fetchImpl: () => Promise.resolve(jsonResponse(400, { error: "Message too long" })),
    });
    await expect(client.postTalk({ room: 1, text: "hi", files: [] })).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "Message too long",
    } satisfies Partial<ApiError>);
  });
});

describe("FailoverController", () => {
  it("switches to fallback after repeated primary failures and only returns on explicit tryPrimary()", async () => {
    let primaryUp = false;
    let fallbackUp = true;
    const onChange = vi.fn();

    const ctrl = new FailoverController({
      primary: { baseUrl: "http://primary.local:18990" },
      fallback: { baseUrl: "http://fallback.local:18990" },
      failureThreshold: 2,
      onChange,
      fetchImpl: (input) => {
        const url = urlString(input);
        if (url.startsWith("http://primary.local:18990")) {
          return primaryUp ? Promise.resolve(jsonResponse(200, { ok: true })) : Promise.reject(new Error("ECONNREFUSED"));
        }
        return fallbackUp ? Promise.resolve(jsonResponse(200, { ok: true })) : Promise.reject(new Error("ECONNREFUSED"));
      },
    });

    await ctrl.checkOnce();
    expect(ctrl.getSnapshot().role).toBe("primary");
    expect(ctrl.getSnapshot().health).toBe("degraded");

    await ctrl.checkOnce();
    expect(ctrl.getSnapshot().role).toBe("fallback");
    expect(ctrl.getSnapshot().health).toBe("healthy");

    // Primary recovers in background: must stay on fallback automatically until user asks.
    primaryUp = true;
    await ctrl.checkOnce();
    expect(ctrl.getSnapshot().role).toBe("fallback");

    // Explicit tryPrimary switches back cleanly.
    const manual = await ctrl.tryPrimary();
    expect(manual.switched).toBe(true);
    expect(manual.snapshot.role).toBe("primary");
    expect(onChange).toHaveBeenCalled();
    fallbackUp = false;
    ctrl.stop();
  });
});

describe("EmberhutApiClient per-room notifications & SSE live sync", () => {
  it("fetches and patches /api/rooms/{id}/notifications preserving null clears and omitting undefined keys", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; auth: string | null }> = [];
    const samplePage = {
      room: 2,
      notifications: {
        mode: "important",
        priority: "time_sensitive",
        sound: "chime",
        preview: "room_only",
        customTitle: "Production Ops",
        icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
      },
      effectiveMode: "important",
      updatedAt: "2026-12-03T11:30:00.000Z",
    };

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "tok-room",
      fetchImpl: (input, init) => {
        const headers = new Headers(init?.headers);
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        calls.push({ url: urlString(input), method, body, auth: headers.get("Authorization") });
        if (method === "GET") {
          return Promise.resolve(jsonResponse(200, samplePage));
        }
        return Promise.resolve(
          jsonResponse(200, {
            room: 2,
            notifications: {
              mode: "muted",
              mutedUntil: 1800003600,
              priority: "normal",
              sound: "default",
              preview: "full",
              icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
            },
            effectiveMode: "muted",
            updatedAt: "2026-12-03T11:35:00.000Z",
          }),
        );
      },
    });

    const fetched = await client.getRoomNotifications(2);
    expect(fetched.effectiveMode).toBe("important");
    expect(fetched.notifications.customTitle).toBe("Production Ops");

    const patched = await client.patchRoomNotifications(2, {
      mode: "muted",
      mutedUntil: 1800003600,
      customTitle: null,
      icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
    });
    expect(patched.effectiveMode).toBe("muted");
    expect(patched.notifications.mutedUntil).toBe(1800003600);

    expect(calls[0]).toEqual({
      url: "http://127.0.0.1:18990/api/rooms/2/notifications",
      method: "GET",
      body: undefined,
      auth: "Bearer tok-room",
    });
    expect(calls[1]).toEqual({
      url: "http://127.0.0.1:18990/api/rooms/2/notifications",
      method: "PATCH",
      body: {
        mode: "muted",
        mutedUntil: 1800003600,
        customTitle: null,
        icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
      },
      auth: "Bearer tok-room",
    });
  });

  it("delivers room_notifications SSE frames to onRoomNotifications and ignores malformed frames", async () => {
    const controller = new AbortController();
    const events: unknown[] = [];
    const encoder = new TextEncoder();

    const validPayload = JSON.stringify({
      room: 5,
      notifications: {
        mode: "muted",
        mutedUntil: 1800003600,
        priority: "passive",
        sound: "silent",
        preview: "hidden",
        icon: { kind: "image", path: "avatars/ops.png" },
      },
      effectiveMode: "muted",
      updatedAt: "2026-12-03T11:35:00.000Z",
    });

    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(encoder.encode(`event: room_notifications\ndata: {bad-json\n\n`));
        ctrl.enqueue(encoder.encode(`event: room_notifications\ndata: ${validPayload}\n\n`));
        ctrl.close();
      },
    });

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      fetchImpl: () => Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })),
    });

    await client.followRoomLive({
      room: 5,
      signal: controller.signal,
      retryMs: 5,
      onRoomNotifications: (evt) => {
        events.push(evt);
        controller.abort();
      },
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      room: 5,
      effectiveMode: "muted",
      notifications: {
        mode: "muted",
        sound: "silent",
        preview: "hidden",
        icon: { kind: "image", path: "avatars/ops.png" },
      },
    });
  });

  it("refreshes on 401 and retries /api/state while persisting rotated session", async () => {
    const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
    const refreshedSessions: unknown[] = [];
    const rotatedExpiry = new Date(Date.now() + 600_000).toISOString();

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "expired-access",
      refreshToken: "refresh-1",
      expires: new Date(Date.now() + 300_000).toISOString(),
      onSessionRefreshed: (session) => {
        refreshedSessions.push(session);
      },
      fetchImpl: (input, init) => {
        const url = urlString(input);
        const path = new URL(url).pathname;
        const headers = new Headers(init?.headers);
        const auth = headers.get("Authorization");
        calls.push({ url: path, auth, body: parseJsonBody(init?.body) });

        if (path === "/api/auth/refresh") {
          return Promise.resolve(
            jsonResponse(200, {
              ok: true,
              access: "fresh-access",
              refresh: "refresh-2",
              device: 13,
              expires: rotatedExpiry,
            }),
          );
        }
        if (path === "/api/state") {
          if (auth !== "Bearer fresh-access") {
            return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
          }
          return Promise.resolve(
            jsonResponse(200, {
              room: 1,
              rooms: [{ id: 1, name: "Main", kind: "main", unread: 0, busy: false }],
              chat: [],
            }),
          );
        }
        return Promise.resolve(jsonResponse(404, { error: "unexpected" }));
      },
    });

    const reply = await client.getState({ room: 1 });
    expect(reply.notModified).toBe(false);
    if (!reply.notModified) {
      expect(reply.state.room).toBe(1);
    }
    expect(client.getAccessToken()).toBe("fresh-access");
    expect(client.getRefreshToken()).toBe("refresh-2");
    expect(refreshedSessions).toEqual([
      {
        accessToken: "fresh-access",
        refreshToken: "refresh-2",
        expires: rotatedExpiry,
        deviceId: 13,
      },
    ]);
    expect(calls.filter((c) => c.url === "/api/auth/refresh")).toHaveLength(1);
    expect(calls.filter((c) => c.url === "/api/state").map((c) => c.auth)).toEqual(["Bearer expired-access", "Bearer fresh-access"]);
  });

  it("shares a single refresh flight when /api/state and /api/live concurrently hit 401", async () => {
    let refreshCount = 0;
    const stateAuths: Array<string | null> = [];
    const liveAuths: Array<string | null> = [];
    const encoder = new TextEncoder();
    const ctrl = new AbortController();

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "expired-access",
      refreshToken: "refresh-1",
      expires: Date.now() + 300_000,
      fetchImpl: async (input, init) => {
        const path = new URL(urlString(input)).pathname;
        const auth = new Headers(init?.headers).get("Authorization");
        if (path === "/api/auth/refresh") {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          return jsonResponse(200, {
            ok: true,
            access: "fresh-shared",
            refresh: "refresh-2",
            device: 13,
            expires: new Date(Date.now() + 600_000).toISOString(),
          });
        }
        if (path === "/api/state") {
          stateAuths.push(auth);
          if (auth !== "Bearer fresh-shared") {
            return jsonResponse(401, { error: "Sign in first.", signIn: true });
          }
          return jsonResponse(200, { room: 1, rooms: [], chat: [] });
        }
        if (path === "/api/live") {
          liveAuths.push(auth);
          if (auth !== "Bearer fresh-shared") {
            return jsonResponse(401, { error: "Sign in first.", signIn: true });
          }
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode("event: message\ndata: null\n\n"));
              c.close();
            },
          });
          return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
        }
        return jsonResponse(404, { error: "unexpected" });
      },
    });

    const [stateReply] = await Promise.all([
      client.getState({ room: 1 }),
      client.followRoomLive({
        room: 1,
        signal: ctrl.signal,
        retryMs: 100,
        onLegacyLive: () => ctrl.abort(),
      }),
    ]);

    expect(stateReply.notModified).toBe(false);
    expect(refreshCount).toBe(1);
    expect(stateAuths).toEqual(["Bearer expired-access", "Bearer fresh-shared"]);
    expect(liveAuths).toEqual(["Bearer expired-access", "Bearer fresh-shared"]);
  });

  it("proactively refreshes before sending requests when expiry is within 60s margin", async () => {
    const order: string[] = [];
    const nowMs = 1_000_000;
    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "near-expiry",
      refreshToken: "refresh-1",
      expires: new Date(nowMs + 30_000).toISOString(),
      now: () => nowMs,
      fetchImpl: (input, init) => {
        const path = new URL(urlString(input)).pathname;
        const auth = new Headers(init?.headers).get("Authorization");
        order.push(`${path}:${auth ?? "none"}`);
        if (path === "/api/auth/refresh") {
          return Promise.resolve(
            jsonResponse(200, {
              ok: true,
              access: "proactive-fresh",
              refresh: "refresh-2",
              device: 13,
              expires: new Date(nowMs + 600_000).toISOString(),
            }),
          );
        }
        return Promise.resolve(jsonResponse(200, { room: 1, rooms: [], chat: [] }));
      },
    });

    await client.getState({ room: 1 });
    expect(order).toEqual(["/api/auth/refresh:none", "/api/state:Bearer proactive-fresh"]);
  });

  it("stops followRoomLive immediately when /api/auth/refresh permanently returns 401 ok:false", async () => {
    let liveCalls = 0;
    let refreshCalls = 0;
    const signedOutReasons: string[] = [];
    const ctrl = new AbortController();

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "expired-access",
      refreshToken: "revoked-refresh",
      expires: Date.now() + 300_000,
      onSignedOut: (reason) => {
        signedOutReasons.push(reason);
      },
      fetchImpl: (input) => {
        const path = new URL(urlString(input)).pathname;
        if (path === "/api/live") {
          liveCalls += 1;
          return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
        }
        if (path === "/api/auth/refresh") {
          refreshCalls += 1;
          return Promise.resolve(jsonResponse(401, { ok: false, error: "Session revoked." }));
        }
        return Promise.resolve(jsonResponse(404, { error: "unexpected" }));
      },
    });

    await client.followRoomLive({ room: 1, signal: ctrl.signal, retryMs: 100 });
    expect(liveCalls).toBe(1);
    expect(refreshCalls).toBe(1);
    expect(signedOutReasons).toEqual(["expired"]);
    expect(client.isSignedOut()).toBe(true);
    expect(client.getRefreshToken()).toBeNull();
    await expect(client.getState({ room: 1 })).rejects.toThrow(ApiError);
    expect(liveCalls).toBe(1);
  });

  it("preserves refreshToken on transient 503 refresh failure and backs off exponentially", async () => {
    vi.useFakeTimers();
    try {
      let liveCalls = 0;
      let refreshCalls = 0;
      const signedOutReasons: string[] = [];
      const encoder = new TextEncoder();
      const ctrl = new AbortController();

      const client = new EmberhutApiClient({
        baseUrl: "http://127.0.0.1:18990",
        accessToken: "expired-access",
        refreshToken: "refresh-1",
        expires: Date.now() + 300_000,
        onSignedOut: (reason) => {
          signedOutReasons.push(reason);
        },
        fetchImpl: (input, init) => {
          const path = new URL(urlString(input)).pathname;
          const auth = new Headers(init?.headers).get("Authorization");
          if (path === "/api/auth/refresh") {
            refreshCalls += 1;
            if (refreshCalls < 3) {
              return Promise.resolve(jsonResponse(503, { error: "Server restarting" }));
            }
            return Promise.resolve(
              jsonResponse(200, {
                ok: true,
                access: "recovered-access",
                refresh: "refresh-2",
                device: 13,
                expires: new Date(Date.now() + 600_000).toISOString(),
              }),
            );
          }
          if (path === "/api/live") {
            liveCalls += 1;
            if (auth !== "Bearer recovered-access") {
              return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
            }
            const stream = new ReadableStream<Uint8Array>({
              start(c) {
                c.enqueue(encoder.encode("event: message\ndata: null\n\n"));
                c.close();
              },
            });
            return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
          }
          return Promise.resolve(jsonResponse(404, { error: "unexpected" }));
        },
      });

      const done = client.followRoomLive({
        room: 1,
        signal: ctrl.signal,
        retryMs: 100,
        maxRetryMs: 800,
        onLegacyLive: () => ctrl.abort(),
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(liveCalls).toBe(1);
      expect(refreshCalls).toBe(1);
      expect(client.getRefreshToken()).toBe("refresh-1");

      // First failure waits base retryMs (100ms)
      await vi.advanceTimersByTimeAsync(100);
      expect(liveCalls).toBe(2);
      expect(refreshCalls).toBe(2);

      // Second failure backs off to 200ms (still not retried after 100ms)
      await vi.advanceTimersByTimeAsync(100);
      expect(liveCalls).toBe(2);
      await vi.advanceTimersByTimeAsync(100);
      await done;

      // 3 initial /api/live attempts (each hitting 401 before refresh) + 1 successful retry after refresh #3
      expect(liveCalls).toBe(4);
      expect(refreshCalls).toBe(3);
      expect(client.isSignedOut()).toBe(false);
      expect(signedOutReasons).toEqual([]);
      expect(client.getAccessToken()).toBe("recovered-access");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops followRoomLive on 401 signIn:true when no refreshToken is stored", async () => {
    let liveCalls = 0;
    const signedOutReasons: string[] = [];
    const authErrors: number[] = [];
    const ctrl = new AbortController();

    const client = new EmberhutApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "stale-only",
      onSignedOut: (reason) => {
        signedOutReasons.push(reason);
      },
      fetchImpl: () => {
        liveCalls += 1;
        return Promise.resolve(jsonResponse(401, { error: "Sign in first.", signIn: true }));
      },
    });

    await client.followRoomLive({
      room: 1,
      signal: ctrl.signal,
      retryMs: 100,
      onAuthError: (status) => {
        authErrors.push(status);
      },
    });

    expect(liveCalls).toBe(1);
    expect(authErrors).toEqual([401]);
    expect(signedOutReasons).toEqual(["unauthenticated"]);
    expect(client.isSignedOut()).toBe(true);
  });
});
