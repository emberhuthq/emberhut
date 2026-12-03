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
