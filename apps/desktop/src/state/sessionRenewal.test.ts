import { afterEach, describe, expect, it, vi } from "vitest";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { buildPreviewState } from "./previewFixtures.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";

const HUT = "http://192.168.1.10:18990";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A hut that refuses acc-1 as stale and serves acc-2; `refreshReply` answers POST /api/auth/refresh. */
function hut(refreshReply: () => Response) {
  const paths: string[] = [];
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    paths.push(url.pathname);
    if (url.pathname === "/api/auth/refresh") return Promise.resolve(refreshReply());
    if (url.pathname === "/health") return Promise.resolve(json(200, { ok: true }));
    if (new Headers(init?.headers).get("Authorization") !== "Bearer acc-2")
      return Promise.resolve(json(401, { error: "sign in", signIn: true }));
    if (url.pathname === "/api/state") return Promise.resolve(json(200, buildPreviewState(1, null)));
    if (url.pathname === "/api/live") return new Promise<Response>(() => undefined); // held open
    return Promise.resolve(json(200, { ok: true }));
  }) as unknown as typeof fetch;
  return { fetchImpl, paths, count: (path: string) => paths.filter((p) => p === path).length };
}

const SESSION = { serverUrl: HUT, accessToken: "acc-1", refreshToken: "ref-1", deviceId: 13 };

afterEach(() => {
  vi.useRealTimers();
});

describe("the workspace's session with its hut", () => {
  it("renews an expired access token, keeps the new tokens, and stays live", async () => {
    const h = hut(() =>
      json(200, { ok: true, status: 200, access: "acc-2", refresh: "ref-2", device: 13, expires: "2026-12-03T18:00:00Z" }),
    );
    const store = createWorkspaceStore({ fetchImpl: h.fetchImpl, demoMode: null });

    await store.getState().connect({ primaryUrl: HUT, accessToken: "acc-1", session: SESSION });

    expect(h.count("/api/auth/refresh")).toBe(1);
    expect(store.getState().session).toMatchObject({ accessToken: "acc-2", refreshToken: "ref-2", expires: "2026-12-03T18:00:00Z" });
    expect(await getDesktopBridge().credentials.getSession(HUT)).toMatchObject({ accessToken: "acc-2", refreshToken: "ref-2" });
    expect(store.getState().connectionMode).not.toBe("signed_out");
    expect(store.getState().state).not.toBeNull();
    store.getState().dispose();
  });

  it("stops polling and shows the device as signed out when the hut refuses the refresh token", async () => {
    await getDesktopBridge().credentials.setSession(SESSION);
    const h = hut(() => json(401, { ok: false, status: 401, error: "The refresh token is not current: sign in again" }));
    const store = createWorkspaceStore({ fetchImpl: h.fetchImpl, demoMode: null });

    await store.getState().connect({ primaryUrl: HUT, accessToken: "acc-1", session: SESSION });

    expect(store.getState().connectionMode).toBe("signed_out");
    expect(h.count("/api/auth/refresh")).toBe(1);
    await vi.waitFor(async () => expect(await getDesktopBridge().credentials.getSession(HUT)).toBeNull());

    // Nothing polls /api/state or /api/live while signed out.
    vi.useFakeTimers();
    const before = h.paths.length;
    await vi.advanceTimersByTimeAsync(120_000);
    await store.getState().refreshRoomState();
    expect(h.paths.slice(before)).toEqual([]);
    store.getState().dispose();
  });
});
