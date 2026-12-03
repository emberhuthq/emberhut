import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmberhutState, RoomNotificationPrefs } from "@/api/types.ts";
import type { EmberhutBridge, NotificationPayload } from "@/shared/ipc.ts";
import {
  applyRoomNotificationPatchLocal,
  buildRoomNotificationPatch,
  effectiveNotificationMode,
  evaluateRoomNotification,
  formatMuteRemaining,
  shouldDeliverRoomNotification,
  validateBadgeColor,
  validateBadgeGlyph,
  validateCustomTitle,
  validateImagePath,
} from "./roomNotifications.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function sseResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const frame of frames) {
        ctrl.enqueue(encoder.encode(frame));
      }
      ctrl.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "emberhut");
});

describe("Room notification policy, validation & patch diffing", () => {
  it("evaluates mode, mutedUntil expiry, importance, quiet hours bypass, and preview redaction", () => {
    const nowMs = 1_800_000_000_000;
    const nowSecs = Math.floor(nowMs / 1000);

    // Default: delivers normal and important
    expect(effectiveNotificationMode(null, nowMs)).toBe("all");
    expect(shouldDeliverRoomNotification(null, "normal", nowMs)).toBe(true);
    expect(shouldDeliverRoomNotification(null, "important", nowMs)).toBe(true);

    // Important only: suppresses normal chat replies, delivers urgent/needs-you
    const importantPrefs: RoomNotificationPrefs = {
      mode: "important",
      priority: "time_sensitive",
      sound: "chime",
      preview: "full",
      customTitle: "Ops Escalations",
      icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
    };
    expect(
      evaluateRoomNotification({
        prefs: importantPrefs,
        importance: "normal",
        roomId: 2,
        roomName: "Backend",
        body: "Routine reply",
        nowMs,
      }),
    ).toBeNull();

    const urgentAllowed = evaluateRoomNotification({
      prefs: importantPrefs,
      importance: "important",
      roomId: 2,
      roomName: "Backend",
      eventTitle: "Approval requested",
      body: "Deploy release artifact",
      quietHoursActive: true, // time_sensitive breaks through Quiet Hours
      nowMs,
    });
    expect(urgentAllowed).toEqual({
      title: "Ops Escalations · Approval requested",
      body: "Deploy release artifact",
      silent: false,
      urgency: "critical",
      sound: "chime",
      priority: "time_sensitive",
      icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
    });

    // Muted with future mutedUntil suppresses even important; expired mutedUntil auto-unmutes to all
    const mutedTimed: RoomNotificationPrefs = {
      mode: "muted",
      mutedUntil: nowSecs + 3600,
      priority: "normal",
      sound: "default",
      preview: "full",
    };
    expect(effectiveNotificationMode(mutedTimed, nowMs)).toBe("muted");
    expect(shouldDeliverRoomNotification(mutedTimed, "important", nowMs)).toBe(false);
    expect(formatMuteRemaining(mutedTimed, nowMs)).toBe("1h left");

    const afterExpiryMs = (nowSecs + 3601) * 1000;
    expect(effectiveNotificationMode(mutedTimed, afterExpiryMs)).toBe("all");
    expect(shouldDeliverRoomNotification(mutedTimed, "normal", afterExpiryMs)).toBe(true);

    // Preview privacy modes + silent sound + passive urgency
    const roomOnlyPrefs: RoomNotificationPrefs = {
      mode: "all",
      priority: "passive",
      sound: "silent",
      preview: "room_only",
      customTitle: "Build Room",
      icon: { kind: "badge", glyph: "🛠️", color: "#2563EB" },
    };
    expect(
      evaluateRoomNotification({
        prefs: roomOnlyPrefs,
        importance: "normal",
        roomId: 3,
        roomName: "Ignored",
        body: "Secret details",
        nowMs,
      }),
    ).toEqual({
      title: "Build Room",
      body: "New message",
      silent: true,
      urgency: "low",
      sound: "silent",
      priority: "passive",
      icon: { kind: "badge", glyph: "🛠️", color: "#2563EB" },
    });

    const hiddenPrefs: RoomNotificationPrefs = {
      ...roomOnlyPrefs,
      preview: "hidden",
    };
    expect(
      evaluateRoomNotification({
        prefs: hiddenPrefs,
        importance: "normal",
        roomId: 3,
        roomName: "Sensitive Room",
        body: "Secret details",
        nowMs,
      }),
    ).toEqual({
      title: "Emberhut",
      body: "New message",
      silent: true,
      urgency: "low",
      sound: "silent",
      priority: "passive",
      icon: null,
    });
  });

  it("validates customTitle, badge glyph/color, and safe relative image paths matching server rules", () => {
    expect(validateCustomTitle("   ")).toEqual({ ok: true, value: null });
    expect(validateCustomTitle("Production   Ops")).toEqual({ ok: true, value: "Production Ops" });
    expect(validateCustomTitle("Line1\nLine2").ok).toBe(false);
    expect(validateCustomTitle("a".repeat(81)).ok).toBe(false);

    expect(validateBadgeGlyph("🔥")).toEqual({ ok: true, value: "🔥" });
    expect(validateBadgeGlyph("👩‍💻").ok).toBe(true); // 1 grapheme cluster
    expect(validateBadgeGlyph("").ok).toBe(false);
    expect(validateBadgeGlyph("ABCDE").ok).toBe(false);

    expect(validateBadgeColor("#e0501e")).toEqual({ ok: true, value: "#E0501E" });
    expect(validateBadgeColor("E0501E").ok).toBe(false);

    expect(validateImagePath("avatars/ops.png")).toEqual({ ok: true, value: "avatars/ops.png" });
    expect(validateImagePath("avatars/../secret.png").ok).toBe(false);
    expect(validateImagePath("/etc/passwd.png").ok).toBe(false);
    expect(validateImagePath("~/pic.png").ok).toBe(false);
    expect(validateImagePath("avatars/.hidden.png").ok).toBe(false);
    expect(validateImagePath("avatars/pic.png?x=1").ok).toBe(false);
    expect(validateImagePath("avatars/notes.txt").ok).toBe(false);
    expect(validateImagePath("a/b/c/d/e.png").ok).toBe(false);
  });

  it("builds minimal patches with null clears and applies patches locally", () => {
    const current: RoomNotificationPrefs = {
      mode: "muted",
      mutedUntil: 1_800_003_600,
      priority: "time_sensitive",
      sound: "chime",
      preview: "room_only",
      customTitle: "Ops",
      icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
    };
    const draft: RoomNotificationPrefs = {
      mode: "all",
      priority: "time_sensitive",
      sound: "chime",
      preview: "full",
      icon: null,
    };

    const patch = buildRoomNotificationPatch(current, draft);
    expect(patch).toEqual({
      mode: "all",
      mutedUntil: null,
      preview: "full",
      customTitle: null,
      icon: null,
    });

    const applied = applyRoomNotificationPatchLocal(2, current, patch, 1_800_000_000_000);
    expect(applied.effectiveMode).toBe("all");
    expect(applied.notifications).toEqual({
      mode: "all",
      priority: "time_sensitive",
      sound: "chime",
      preview: "full",
    });
  });
});

describe("WorkspaceStore SSE room_notifications sync & native Electron dispatch", () => {
  it("syncs SSE room_notifications into store state and honors per-room rules on chat_message & needs_you", async () => {
    const sentNotifications: NotificationPayload[] = [];
    Object.defineProperty(window, "emberhut", {
      configurable: true,
      value: {
        shell: {
          notify: (payload: NotificationPayload) => {
            sentNotifications.push(payload);
            return Promise.resolve();
          },
          setBadge: () => Promise.resolve(),
          openExternal: () => Promise.resolve(true),
          requestMicrophone: () => Promise.resolve("granted"),
        },
        cache: {
          readWorkspace: () => Promise.resolve(null),
          writeWorkspace: () => Promise.resolve(),
          readRoom: () => Promise.resolve(null),
          writeRoom: () => Promise.resolve(),
          clearServer: () => Promise.resolve(),
          clearAll: () => Promise.resolve(),
        },
      } satisfies Partial<EmberhutBridge>,
    });

    // Simulate inactive window so incoming chat messages trigger desktop notifications
    vi.spyOn(document, "hasFocus").mockReturnValue(false);

    let statePollCount = 0;
    let releaseSecondSseFrame!: () => void;
    const secondFrameGate = new Promise<void>((resolve) => {
      releaseSecondSseFrame = resolve;
    });

    const baseState: EmberhutState = {
      on: true,
      busy: false,
      unread: false,
      pending: 0,
      room: 2,
      chat: [],
      earlier: false,
      rooms: [
        { id: 1, name: "Emberhut", unread: 0, needs: 0, busy: false, active: true },
        { id: 2, name: "Backend", unread: 0, needs: 0, busy: false, active: true, project: 10 },
      ],
      working: [],
      approvals: [],
    };

    const sseEncoder = new TextEncoder();
    const sseStream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const roomNotifEvent = JSON.stringify({
          room: 2,
          notifications: {
            mode: "all",
            priority: "time_sensitive",
            sound: "silent",
            preview: "room_only",
            customTitle: "Prod Ops",
            icon: { kind: "badge", glyph: "⚡", color: "#E0501E" },
          },
          effectiveMode: "all",
          updatedAt: "2026-12-03T12:00:00Z",
        });
        ctrl.enqueue(sseEncoder.encode(`event: room_notifications\ndata: ${roomNotifEvent}\n\n`));

        await secondFrameGate;
        const chatEvent = JSON.stringify({
          turn: 10,
          message: {
            id: 901,
            mine: false,
            time: "12:01",
            at: "2026-12-03T12:01:00Z",
            text: "Sensitive stack trace details",
          },
        });
        ctrl.enqueue(sseEncoder.encode(`event: chat_message\ndata: ${chatEvent}\n\n`));
        ctrl.close();
      },
    });

    const store = createWorkspaceStore({
      demoMode: null,
      initialRoute: { kind: "room", roomId: 2 },
      fetchImpl: (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const path = new URL(url).pathname;
        if (path === "/health") return Promise.resolve(jsonResponse(200, { ok: true }));
        if (path === "/api/theme") return Promise.resolve(jsonResponse(200, { appearance: "dark", preset: "ember", emberTint: "ember" }));
        if (path === "/api/ember/model") {
          return Promise.resolve(
            jsonResponse(200, {
              default: { provider: "claude", model: "claude-sonnet-4-5" },
              label: "Claude Sonnet 4.5",
              options: [],
              rooms: [],
            }),
          );
        }
        if (path === "/api/rooms/2/target") {
          return Promise.resolve(
            jsonResponse(200, {
              room: 2,
              target: "auto",
              current: { label: "Server", online: true, own: false },
              pinnable: false,
              huts: [],
              unavailable: [],
            }),
          );
        }
        if (path === "/api/rooms/2/account") {
          return Promise.resolve(
            jsonResponse(200, {
              room: 2,
              provider: "claude",
              own: null,
              defaultMode: "auto",
              defaultLabel: "Auto",
              current: { own: false, label: "Auto" },
              accounts: [],
            }),
          );
        }
        if (path === "/api/state") {
          statePollCount += 1;
          if (statePollCount === 1) return Promise.resolve(jsonResponse(200, baseState));
          return Promise.resolve(
            jsonResponse(200, {
              ...baseState,
              working: [
                {
                  id: "task-77",
                  kind: "task",
                  task: 77,
                  pid: 10,
                  title: "Confirm production cutover",
                  who: "assistant",
                  state: "needs_you",
                },
              ],
            }),
          );
        }
        if (path === "/api/live") {
          return Promise.resolve(new Response(sseStream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
        }
        return Promise.resolve(sseResponse([]));
      },
    });

    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990" });

    // Wait for SSE room_notifications event to sync into store
    await vi.waitFor(() => {
      expect(store.getState().roomNotificationsByRoom[2]?.customTitle).toBe("Prod Ops");
    });
    expect(store.getState().state?.rooms?.find((r) => r.id === 2)?.notifications?.sound).toBe("silent");
    expect(store.getState().state?.roomNotifications?.icon).toEqual({ kind: "badge", glyph: "⚡", color: "#E0501E" });

    // Trigger chat_message SSE frame and verify preview/sound/urgency/icon rules are applied
    releaseSecondSseFrame();
    await vi.waitFor(() => {
      expect(sentNotifications.length).toBe(1);
    });
    expect(sentNotifications[0]).toMatchObject({
      title: "Prod Ops",
      body: "New message",
      deepLink: "emberhut://room/2",
      silent: true,
      urgency: "critical",
      icon: { kind: "badge", glyph: "⚡", color: "#E0501E" },
    });

    // Now mute room 2 and verify polled needs_you alert is suppressed
    store.getState().applyRoomNotificationsEvent({
      room: 2,
      notifications: { mode: "muted", priority: "normal", sound: "default", preview: "full" },
      effectiveMode: "muted",
      updatedAt: "2026-12-03T12:02:00Z",
    });
    await store.getState().refreshRoomState(2);
    expect(sentNotifications.length).toBe(1);

    store.getState().dispose();
  });
});
