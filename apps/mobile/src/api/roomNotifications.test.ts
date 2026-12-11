import { describe, expect, it } from "vitest";
import {
  followRoomLive,
  type OpenSecondState,
  type RoomNotificationPage,
  type RoomNotificationPatch,
  type RoomNotificationsEvent,
} from "@/api";
import { fakeApi, json, streamBody } from "@/test/fakes";

const sse = (body: ReadableStream<Uint8Array>) => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 2));
  expect(check()).toBe(true);
}

describe("roomNotifications API client", () => {
  it("fetches GET /api/rooms/{id}/notifications and parses badge & image variants", async () => {
    const { server, api } = fakeApi();
    const page: RoomNotificationPage = {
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
    server.on("GET", "/api/rooms/2/notifications", () => json(200, page));

    const result = await api.roomNotifications.getRoomNotifications(2);
    expect(result).toEqual(page);
    expect(server.to("/api/rooms/2/notifications")).toHaveLength(1);
  });

  it("sends PATCH /api/rooms/{id}/notifications including explicit null clears", async () => {
    const { server, api } = fakeApi();
    const reply: RoomNotificationPage = {
      room: 5,
      notifications: {
        mode: "all",
        priority: "normal",
        sound: "ember",
        preview: "full",
      },
      effectiveMode: "all",
      updatedAt: "2026-12-03T12:00:00.000Z",
    };
    server.on("PATCH", "/api/rooms/5/notifications", () => json(200, reply));

    const patch: RoomNotificationPatch = {
      mode: "all",
      mutedUntil: null,
      sound: "ember",
      customTitle: null,
      icon: null,
    };
    const result = await api.roomNotifications.patchRoomNotifications(5, patch);
    expect(result).toEqual(reply);

    const sent = server.to("/api/rooms/5/notifications");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe("PATCH");
    expect(sent[0]?.body).toEqual({
      mode: "all",
      mutedUntil: null,
      sound: "ember",
      customTitle: null,
      icon: null,
    });
  });

  it("surfaces 400 and 404 server errors cleanly", async () => {
    const { server, api } = fakeApi();
    server.on("PATCH", "/api/rooms/2/notifications", () => json(400, { ok: false, error: "icon.color: hex colour like #3366FF" }));
    server.on("GET", "/api/rooms/999/notifications", () => json(404, { ok: false, error: "No such room" }));

    await expect(
      api.roomNotifications.patchRoomNotifications(2, { icon: { kind: "badge", glyph: "🔥", color: "red" } }),
    ).rejects.toMatchObject({
      status: 400,
      message: "icon.color: hex colour like #3366FF",
    });
    await expect(api.roomNotifications.getRoomNotifications(999)).rejects.toMatchObject({
      status: 404,
      message: "No such room",
    });
  });

  it("hydrates roomNotifications and rooms[].notifications from /api/state", async () => {
    const { server, api } = fakeApi();
    const statePayload = {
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
      roomNotifications: {
        mode: "important",
        priority: "time_sensitive",
        sound: "chime",
        preview: "room_only",
        customTitle: "Ops",
        icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
      },
      rooms: [
        { id: 1, name: "Main", unread: 0, needs: 0, busy: false, active: true },
        {
          id: 2,
          name: "Backend",
          unread: 0,
          needs: 0,
          busy: false,
          active: true,
          notifications: {
            mode: "important",
            priority: "time_sensitive",
            sound: "chime",
            preview: "room_only",
            customTitle: "Ops",
            icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
          },
        },
        {
          id: 5,
          name: "Alerts",
          unread: 0,
          needs: 0,
          busy: false,
          active: true,
          notifications: {
            mode: "muted",
            mutedUntil: 1800003600,
            priority: "passive",
            sound: "silent",
            preview: "hidden",
            icon: { kind: "image", path: "avatars/ops.png" },
          },
        },
      ],
    } as unknown as OpenSecondState;

    server.on("GET", "/api/state", () => json(200, statePayload));

    const fetched = await api.state.get({ room: 2, looking: true });
    expect(fetched.roomNotifications?.customTitle).toBe("Ops");
    expect(fetched.rooms?.[1]?.notifications?.icon).toEqual({ kind: "badge", glyph: "🔥", color: "#E0501E" });
    expect(fetched.rooms?.[2]?.notifications?.icon).toEqual({ kind: "image", path: "avatars/ops.png" });
  });

  it("delivers room_notifications SSE events in followRoomLive and ignores malformed payloads", async () => {
    const { server, http } = fakeApi();
    const streams: ReturnType<typeof streamBody>[] = [];
    server.on("GET", "/api/live", () => {
      const s = streamBody();
      streams.push(s);
      return sse(s.body);
    });

    const received: RoomNotificationsEvent[] = [];
    const controller = new AbortController();
    const done = followRoomLive(http, 1, () => undefined, {
      signal: controller.signal,
      retryMs: 5,
      onRoomNotifications: (event) => received.push(event),
    });

    await until(() => streams.length === 1);
    streams[0]!.write('event: room_notifications\ndata: {"bad":true}\n\n');
    streams[0]!.write("event: room_notifications\ndata: not-json\n\n");
    const eventPayload: RoomNotificationsEvent = {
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
      updatedAt: "2026-12-03T12:15:00.000Z",
    };
    streams[0]!.write(`event: room_notifications\ndata: ${JSON.stringify(eventPayload)}\n\n`);

    await until(() => received.length === 1);
    controller.abort();
    await done;

    expect(received).toEqual([eventPayload]);
  });
});
