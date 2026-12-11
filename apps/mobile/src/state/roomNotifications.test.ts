import { describe, expect, it } from "vitest";
import type { OpenSecondState, RoomNotificationPage, RoomNotificationsEvent } from "@/api";
import { DEFAULT_ROOM_NOTIFICATION_PREFS } from "@/features/notifications/model";
import { applyRoomNotificationsToState, createRoomNotificationsStore, selectRoomNotificationPrefs } from "@/state/roomNotifications";

function baseState(overrides: Partial<OpenSecondState> = {}): OpenSecondState {
  return {
    on: true,
    busy: false,
    push: true,
    unread: false,
    pending: 0,
    checkins: [],
    did: [],
    chat: [],
    earlier: false,
    room: 2,
    rooms: [
      { id: 1, name: "Main", unread: 0, needs: 0, busy: false, active: true },
      { id: 2, name: "Ops", unread: 0, needs: 0, busy: false, active: true },
      { id: 3, name: "Design", unread: 0, needs: 0, busy: false, active: true },
    ],
    ...overrides,
  };
}

describe("roomNotifications store & state sync", () => {
  it("hydrates from /api/state and drops rooms reverted to defaults", () => {
    const store = createRoomNotificationsStore();

    store.getState().hydrateFromState(
      baseState({
        room: 2,
        roomNotifications: {
          mode: "important",
          priority: "time_sensitive",
          sound: "chime",
          preview: "room_only",
          customTitle: "Ops Alert",
          icon: { kind: "badge", glyph: "🔥", color: "#e0501e" },
        },
        rooms: [
          { id: 1, name: "Main", unread: 0, needs: 0, busy: false, active: true },
          {
            id: 2,
            name: "Ops",
            unread: 0,
            needs: 0,
            busy: false,
            active: true,
            notifications: {
              mode: "important",
              priority: "time_sensitive",
              sound: "chime",
              preview: "room_only",
              customTitle: "Ops Alert",
              icon: { kind: "badge", glyph: "🔥", color: "#e0501e" },
            },
          },
          {
            id: 3,
            name: "Design",
            unread: 0,
            needs: 0,
            busy: false,
            active: true,
            notifications: { mode: "muted", priority: "normal", sound: "silent", preview: "full" },
          },
        ],
      }),
    );

    expect(selectRoomNotificationPrefs(store.getState(), 1)).toEqual(DEFAULT_ROOM_NOTIFICATION_PREFS);
    expect(selectRoomNotificationPrefs(store.getState(), 2)).toEqual({
      mode: "important",
      mutedUntil: null,
      priority: "time_sensitive",
      sound: "chime",
      preview: "room_only",
      customTitle: "Ops Alert",
      icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
    });
    expect(store.getState().byRoom[3]?.mode).toBe("muted");

    const before = store.getState();
    store.getState().hydrateFromState(
      baseState({
        room: 2,
        roomNotifications: before.byRoom[2],
        rooms: [
          { id: 1, name: "Main", unread: 0, needs: 0, busy: false, active: true },
          { id: 2, name: "Ops", unread: 0, needs: 0, busy: false, active: true, notifications: before.byRoom[2] },
          { id: 3, name: "Design", unread: 0, needs: 0, busy: false, active: true, notifications: before.byRoom[3] },
        ],
      }),
    );
    expect(store.getState()).toBe(before);

    // Room 3 reverted to defaults on another device.
    store.getState().hydrateFromState(baseState({ room: 1, roomNotifications: null }));
    expect(store.getState().byRoom[3]).toBeUndefined();
    expect(store.getState().byRoom[2]).toBeUndefined();
  });

  it("applies SSE room_notifications events and PATCH replies and resets cleanly", () => {
    const store = createRoomNotificationsStore();

    const sseEvent: RoomNotificationsEvent = {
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
      updatedAt: "2026-12-03T12:00:00.000Z",
    };
    store.getState().applyUpdate(sseEvent);
    expect(store.getState().byRoom[5]).toMatchObject({
      mode: "muted",
      mutedUntil: 1800003600,
      icon: { kind: "image", path: "avatars/ops.png" },
    });
    expect(store.getState().updatedAtByRoom[5]).toBe("2026-12-03T12:00:00.000Z");

    const resetReply: RoomNotificationPage = {
      room: 5,
      notifications: { mode: "all", priority: "normal", sound: "default", preview: "full" },
      effectiveMode: "all",
      updatedAt: "2026-12-03T12:05:00.000Z",
    };
    store.getState().applyUpdate(resetReply);
    expect(store.getState().byRoom[5]).toBeUndefined();

    store.getState().applyUpdate(sseEvent);
    store.getState().reset();
    expect(store.getState().byRoom).toEqual({});
    expect(store.getState().updatedAtByRoom).toEqual({});
  });

  it("patches cached OpenSecondState entries immutably for active room and switcher rows", () => {
    const initial = baseState({ room: 2 });
    const update: RoomNotificationsEvent = {
      room: 2,
      notifications: {
        mode: "important",
        priority: "time_sensitive",
        sound: "knock",
        preview: "room_only",
        customTitle: "Prod",
      },
      effectiveMode: "important",
      updatedAt: "2026-12-03T12:10:00.000Z",
    };

    const next = applyRoomNotificationsToState(initial, update);
    expect(next).not.toBe(initial);
    expect(next?.roomNotifications?.sound).toBe("knock");
    expect(next?.rooms?.find((r) => r.id === 2)?.notifications?.customTitle).toBe("Prod");

    // Same update again returns identical object reference.
    expect(applyRoomNotificationsToState(next, update)).toBe(next);

    // Reverting to defaults clears notifications on both row and active room.
    const reverted = applyRoomNotificationsToState(next, {
      room: 2,
      notifications: DEFAULT_ROOM_NOTIFICATION_PREFS,
      effectiveMode: "all",
      updatedAt: "2026-12-03T12:11:00.000Z",
    });
    expect(reverted?.roomNotifications).toBeNull();
    expect(reverted?.rooms?.find((r) => r.id === 2)?.notifications).toBeNull();
  });

  it("reads one store state as the same object each time, as useStore's snapshot must", () => {
    // useStore hands the selector to useSyncExternalStore: a new object per read of an unchanged store re-rendered the
    // chat screen until React gave up ("Maximum update depth exceeded"), a crash at launch on every paired phone.
    const store = createRoomNotificationsStore();
    const fromServer = { mode: "muted", priority: "normal", sound: "silent", preview: "full" } as const;
    const snapshot = (room: number, fallback?: typeof fromServer | null) => selectRoomNotificationPrefs(store.getState(), room, fallback);

    expect(snapshot(1)).toBe(snapshot(1));
    expect(snapshot(1, null)).toBe(snapshot(1));
    expect(snapshot(1, fromServer)).toBe(snapshot(1, fromServer));
    expect(snapshot(1, fromServer)).toMatchObject({ mode: "muted", sound: "silent" });

    store.getState().applyUpdate({ room: 2, notifications: { ...fromServer }, effectiveMode: "muted", updatedAt: "2026-01-01T00:00:00Z" });
    expect(snapshot(2)).toBe(snapshot(2, fromServer));
    expect(snapshot(2)).toBe(store.getState().byRoom[2]);
  });
});
