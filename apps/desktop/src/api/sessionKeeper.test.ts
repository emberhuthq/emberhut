// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, OpenSecondApiClient } from "./client.ts";
import { SessionKeeper, type KeptTokens } from "./sessionKeeper.ts";

const BASE = "http://127.0.0.1:18990";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SIGN_IN = { error: "sign in", signIn: true };
const RENEWED = { ok: true, status: 200, access: "acc-2", refresh: "ref-2", device: 13, expires: "2026-12-03T18:00:00Z" };
const REFUSED = { ok: false, status: 401, error: "The refresh token is not current: sign in again" };

interface Hut {
  fetchImpl: typeof fetch;
  calls: Array<{ path: string; auth: string | null; body: unknown }>;
  refreshes: () => number;
}

/** A hut that refuses acc-1 with `signIn: true`, takes acc-2, and answers a refresh with `refreshReply`. */
function hut(refreshReply: () => Promise<Response>, ok: (path: string) => Response = () => json(200, { appearance: "dark" })): Hut {
  const calls: Hut["calls"] = [];
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const auth = new Headers(init?.headers).get("Authorization");
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path: url.pathname, auth, body });
    if (url.pathname === "/api/auth/refresh") return refreshReply();
    if (auth === "Bearer acc-2") return Promise.resolve(ok(url.pathname));
    return Promise.resolve(json(401, SIGN_IN));
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, refreshes: () => calls.filter((c) => c.path === "/api/auth/refresh").length };
}

function keeperFor(h: Hut, extra: Partial<ConstructorParameters<typeof SessionKeeper>[0]> = {}) {
  return new SessionKeeper({
    baseUrl: BASE,
    tokens: { accessToken: "acc-1", refreshToken: "ref-1", deviceId: 13 },
    fetchImpl: h.fetchImpl,
    ...extra,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a request refused for a stale session", () => {
  it("renews the session once, keeps the turned-over tokens, and goes again", async () => {
    const h = hut(() => Promise.resolve(json(200, RENEWED)));
    const renewed: KeptTokens[] = [];
    const keeper = keeperFor(h, { onRenewed: (t) => renewed.push(t) });
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeper, fetchImpl: h.fetchImpl });

    await expect(client.getTheme()).resolves.toEqual({ appearance: "dark" });

    expect(h.calls.map((c) => `${c.path} ${c.auth ?? "-"}`)).toEqual([
      "/api/theme Bearer acc-1",
      "/api/auth/refresh -",
      "/api/theme Bearer acc-2",
    ]);
    expect(h.calls[1]?.body).toEqual({ refresh: "ref-1" });
    expect(renewed).toEqual([{ accessToken: "acc-2", refreshToken: "ref-2", deviceId: 13, expires: "2026-12-03T18:00:00Z" }]);
    expect(client.getAccessToken()).toBe("acc-2");
  });

  it("sends one renewal for requests refused together", async () => {
    let release: (res: Response) => void = () => undefined;
    const h = hut(() => new Promise<Response>((resolve) => (release = resolve)));
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeperFor(h), fetchImpl: h.fetchImpl });

    const all = Promise.all([client.getTheme(), client.getTheme(), client.getTheme()]);
    await vi.waitFor(() => expect(h.refreshes()).toBe(1));
    release(json(200, RENEWED));
    await expect(all).resolves.toHaveLength(3);
    expect(h.refreshes()).toBe(1);
  });

  it("leaves a 401 without signIn alone: the device isn't let in, the session isn't stale", async () => {
    const h = hut(() => Promise.resolve(json(200, RENEWED)));
    const fetchImpl = vi.fn(() => Promise.resolve(json(401, { error: "not on the allowed network" }))) as unknown as typeof fetch;
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeperFor(h), fetchImpl });

    await expect(client.getTheme()).rejects.toBeInstanceOf(ApiError);
    expect(h.refreshes()).toBe(0);
  });

  it("signs out once when the hut refuses the refresh token, and asks no more", async () => {
    const h = hut(() => Promise.resolve(json(401, REFUSED)));
    const onSignedOut = vi.fn();
    const keeper = keeperFor(h, { onSignedOut });
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeper, fetchImpl: h.fetchImpl });

    await expect(client.getTheme()).rejects.toMatchObject({ status: 401 });
    await expect(client.getTheme()).rejects.toMatchObject({ status: 401 });

    expect(keeper.isSignedOut()).toBe(true);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(h.refreshes()).toBe(1);
  });

  it("keeps the refresh token when the hut can't be reached, and tries again next time", async () => {
    let reachable = false;
    const h = hut(() => (reachable ? Promise.resolve(json(200, RENEWED)) : Promise.reject(new TypeError("fetch failed"))));
    const keeper = keeperFor(h);
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeper, fetchImpl: h.fetchImpl });

    await expect(client.getTheme()).rejects.toMatchObject({ status: 401 });
    expect(keeper.isSignedOut()).toBe(false);

    reachable = true;
    await expect(client.getTheme()).resolves.toEqual({ appearance: "dark" });
    expect(h.refreshes()).toBe(2);
  });

  it("signs out without asking when there is no refresh token", async () => {
    const h = hut(() => Promise.resolve(json(200, RENEWED)));
    const keeper = new SessionKeeper({ baseUrl: BASE, tokens: { accessToken: "acc-1" }, fetchImpl: h.fetchImpl });
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeper, fetchImpl: h.fetchImpl });

    await expect(client.getTheme()).rejects.toMatchObject({ status: 401 });
    expect(keeper.isSignedOut()).toBe(true);
    expect(h.refreshes()).toBe(0);
  });
});

describe("following a room's live stream", () => {
  it("stops, instead of polling, once the hut refuses the refresh token", async () => {
    const h = hut(() => Promise.resolve(json(401, REFUSED)));
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeperFor(h), fetchImpl: h.fetchImpl });

    await client.followRoomLive({ room: 1, signal: new AbortController().signal, retryMs: 5 });

    expect(h.calls.map((c) => c.path)).toEqual(["/api/live", "/api/auth/refresh"]);
  });

  it("reconnects at once with a renewed session", async () => {
    const h = hut(
      () => Promise.resolve(json(200, RENEWED)),
      () => new Response("event: message\ndata: null\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    const client = new OpenSecondApiClient({ baseUrl: BASE, auth: keeperFor(h), fetchImpl: h.fetchImpl });
    const ctrl = new AbortController();
    const onConnection = vi.fn((connected: boolean) => {
      if (connected) ctrl.abort();
    });

    await client.followRoomLive({ room: 1, signal: ctrl.signal, retryMs: 60_000, onConnection });

    expect(h.calls.map((c) => `${c.path} ${c.auth ?? "-"}`)).toEqual([
      "/api/live Bearer acc-1",
      "/api/auth/refresh -",
      "/api/live Bearer acc-2",
    ]);
  });

  it("waits longer after each failure in a row, up to a limit", async () => {
    vi.useFakeTimers();
    const at: number[] = [];
    const fetchImpl = vi.fn(() => {
      at.push(Date.now());
      return Promise.resolve(json(503, { error: "down" }));
    }) as unknown as typeof fetch;
    const client = new OpenSecondApiClient({ baseUrl: BASE, accessToken: "acc-1", fetchImpl });
    const ctrl = new AbortController();
    const done = client.followRoomLive({ room: 1, signal: ctrl.signal, retryMs: 1_000, maxRetryMs: 8_000 });

    await vi.advanceTimersByTimeAsync(40_000);
    ctrl.abort();
    await done;

    const gaps = at.slice(1).map((t, i) => t - (at[i] ?? 0));
    expect(gaps.slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 8_000, 8_000]);
  });
});
