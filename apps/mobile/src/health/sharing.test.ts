import { describe, expect, it, vi } from "vitest";
import { healthLine } from "@/features/settings/healthLine";
import { createSessionStore } from "@/state/session";
import { fakeApi, fixedAddress, json, tokens } from "@/test/fakes";
import { readOf } from "./read";
import {
  changeEvery,
  createHealthStore,
  foregroundEvery,
  healthDays,
  why,
  type HealthKept,
  type HealthPlatform,
  type HealthRead,
} from "./sharing";

const day = { date: "2026-10-12", steps: 9120, sleepMin: 431, workouts: [{ type: "Walking", min: 22, at: "07:40" }] };

/**
 * A phone as Share Health sees it: Health's permission sheet (answered, or refused to show), the days it reads (or a
 * locked phone, or reads that all fail), and Health's change events, each waiting for `handled()`.
 */
function standIn(reads: () => HealthRead | Promise<HealthRead> = () => ({ kind: "days", days: [day] })) {
  let listener: (() => void) | null = null;
  const platform = {
    requestAccess: vi.fn(async () => undefined),
    read: vi.fn(async (_days: number) => reads()),
    watch: vi.fn(),
    unwatch: vi.fn(),
    onChange: (l: () => void) => {
      listener = l;
      return () => (listener = null);
    },
    handled: vi.fn(),
    timeZone: () => "Europe/Paris",
  } satisfies HealthPlatform;
  return { platform, change: () => listener?.() };
}

function setup(options: { reads?: () => HealthRead | Promise<HealthRead>; kept?: HealthKept | null; health?: () => Response } = {}) {
  const { server, auth, api, clock } = fakeApi();
  server.on("POST", "/api/auth/pair", () => json(200, tokens(1, clock.now)));
  server.on("POST", "/api/health", options.health ?? (() => json(200, { ok: true, saved: 1 })));
  const session = createSessionStore({ auth, api, address: fixedAddress(), device: { name: "iPhone", model: "iPhone" } });
  const phone = standIn(options.reads);
  let kept: HealthKept | null = options.kept ?? null;
  let time = Date.parse("2026-10-12T09:00:00Z");
  const health = createHealthStore({
    platform: phone.platform,
    send: (upload) => api.healthData.send(upload),
    session,
    keep: {
      load: async () => kept,
      save: async (next) => {
        kept = next;
      },
    },
    now: () => time,
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const signIn = async () => {
    await session.getState().start();
    await session.getState().pair("4F7K-92QX");
    await settle();
  };
  return {
    health,
    phone,
    settle,
    signIn,
    kept: () => kept,
    later: (ms: number) => (time += ms),
    sent: () => server.to("/api/health").map((r) => r.body),
  };
}

describe("Share Health", () => {
  it("sends nothing while off", async () => {
    const { health, signIn, sent, phone } = setup();
    await health.getState().start();
    await signIn();
    await health.getState().sync();
    expect(phone.platform.watch).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it("turned on asks Health, listens for its changes and sends two weeks of days with the phone's zone", async () => {
    const { health, signIn, sent, phone, kept } = setup();
    await signIn();
    await health.getState().turnOn();
    expect(phone.platform.requestAccess).toHaveBeenCalledOnce();
    expect(phone.platform.watch).toHaveBeenCalledOnce();
    expect(phone.platform.read).toHaveBeenCalledWith(healthDays);
    expect(sent()).toEqual([{ days: [day], tz: "Europe/Paris" }]);
    expect(health.getState()).toMatchObject({ on: true, error: null, sending: false });
    expect(kept()).toEqual({ on: true, sentAt: Date.parse("2026-10-12T09:00:00Z") });
  });

  it("stays off and says so when Health refuses to show its sheet", async () => {
    const { health, signIn, sent, phone, kept } = setup();
    phone.platform.requestAccess.mockRejectedValueOnce(new Error("Health isn't set up"));
    await signIn();
    await health.getState().turnOn();
    expect(phone.platform.watch).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(health.getState()).toMatchObject({ on: false, error: "Health didn't allow it: Health isn't set up" });
    expect(kept()?.on).toBe(false);
  });

  it("kept on across launches listens again at start and sends once signed in", async () => {
    const { health, signIn, sent, phone } = setup({ kept: { on: true, sentAt: null } });
    await health.getState().start();
    expect(phone.platform.watch).toHaveBeenCalledOnce();
    await signIn();
    expect(sent()).toEqual([{ days: [day], tz: "Europe/Paris" }]);
  });

  it("tells the server why when Health gives no days, and Settings says it too", async () => {
    const { health, signIn, sent } = setup({ reads: () => ({ kind: "days", days: [] }) });
    await signIn();
    await health.getState().turnOn();
    expect(sent()).toEqual([{ days: [], why: why.empty, tz: "Europe/Paris" }]);
    expect(health.getState().error).toBe(why.empty);
    expect(health.getState().sentAt).toBeNull();
  });

  it("tells the server when every read fails, keeping the phone's reason on the phone", async () => {
    const { health, signIn, sent } = setup({
      reads: () => {
        throw new Error("Protected health data is inaccessible");
      },
    });
    await signIn();
    await health.getState().turnOn();
    expect(sent()).toEqual([{ days: [], why: why.unreadable, tz: "Europe/Paris" }]);
    expect(health.getState().error).toBe("Health couldn't be read: Protected health data is inaccessible");
  });

  it("sends nothing while the phone is locked, and says nothing is wrong", async () => {
    const { health, signIn, sent } = setup({ reads: () => ({ kind: "locked" }) });
    await signIn();
    await health.getState().turnOn();
    expect(sent()).toEqual([]);
    expect(health.getState()).toMatchObject({ on: true, error: null, sentAt: null });
  });

  it("says why when the server doesn't take the days, and keeps the last time it did", async () => {
    const { health, signIn } = setup({ health: () => json(500, { error: "database error" }) });
    await signIn();
    await health.getState().turnOn();
    expect(health.getState().error).toMatch(/^Not sent: /);
    expect(health.getState().sentAt).toBeNull();
  });

  it("sends on Health's change at most every few minutes, and lets Health go each time", async () => {
    const { health, signIn, sent, phone, settle, later } = setup();
    await signIn();
    await health.getState().turnOn();
    phone.change();
    await settle();
    expect(sent()).toHaveLength(1);
    expect(phone.platform.handled).toHaveBeenCalledOnce();
    later(changeEvery);
    phone.change();
    await settle();
    await settle();
    expect(sent()).toHaveLength(2);
    expect(phone.platform.handled).toHaveBeenCalledTimes(2);
  });

  it("coming to the front sends only when the last send is half an hour old", async () => {
    const { health, signIn, sent, later } = setup();
    await signIn();
    await health.getState().turnOn();
    later(foregroundEvery - 1);
    await health.getState().sync(foregroundEvery);
    expect(sent()).toHaveLength(1);
    later(1);
    await health.getState().sync(foregroundEvery);
    expect(sent()).toHaveLength(2);
  });

  it("Health's changes arriving together make one send", async () => {
    const { health, signIn, sent, phone, settle } = setup({ kept: { on: true, sentAt: null } });
    await health.getState().start();
    phone.change();
    phone.change();
    phone.change();
    await settle();
    await signIn();
    await settle();
    expect(sent()).toHaveLength(1);
  });

  it("turned off stops listening and tells the server sharing is off", async () => {
    const { health, signIn, sent, phone, kept } = setup();
    await signIn();
    await health.getState().turnOn();
    await health.getState().turnOff();
    expect(phone.platform.unwatch).toHaveBeenCalledOnce();
    expect(sent().at(-1)).toEqual({ days: [], why: why.off, tz: "Europe/Paris" });
    expect(kept()?.on).toBe(false);
  });

  it("without Apple Health is unavailable and can't be turned on", async () => {
    const { server, auth, api } = fakeApi();
    const session = createSessionStore({ auth, api, address: fixedAddress(), device: { name: "Pixel", model: "Pixel" } });
    const health = createHealthStore({
      platform: null,
      send: (upload) => api.healthData.send(upload),
      session,
      keep: { load: async () => null, save: async () => undefined },
    });
    await health.getState().turnOn();
    expect(health.getState()).toMatchObject({ available: false, on: false, error: "This phone has no Apple Health" });
    expect(server.to("/api/health")).toEqual([]);
  });
});

describe("a read of Health", () => {
  it("reads the days, a locked phone and reads that all failed", () => {
    expect(readOf(JSON.stringify({ days: [day, { steps: 1 }, null] }))).toEqual({ kind: "days", days: [day] });
    expect(readOf('{"locked":true}')).toEqual({ kind: "locked" });
    expect(readOf('{"days":null}')).toEqual({ kind: "unreadable" });
  });
});

describe("the Share Health row", () => {
  const now = new Date("2026-10-12T09:00:00Z");
  it("says what is shared, when it last went up and why it didn't", () => {
    expect(healthLine(false, false, null, null, now)).toMatch(/^Off: /);
    expect(healthLine(true, true, null, null, now)).toBe("Sending…");
    expect(healthLine(true, false, now.getTime() - 5 * 60_000, null, now)).toBe("On: last sent 5 min ago");
    expect(healthLine(true, false, null, why.empty, now)).toBe(why.empty);
  });
});
