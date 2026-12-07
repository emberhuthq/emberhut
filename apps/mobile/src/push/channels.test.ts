import { describe, expect, it, vi } from "vitest";
import { createDialect, parseDialect, type RoomRow } from "@/api";
import {
  ANDROID_BASE_CHANNELS,
  buildBaseAndroidChannels,
  buildRoomChannelSpec,
  channelIdForPrefs,
  createAndroidChannelSyncState,
  roomChannelId,
  syncBaseAndroidChannels,
  syncRoomAndroidChannels,
  type AndroidChannelSpec,
} from "./channels";
import { parsePushMetadata, parseRoomIconMetadata, roomLinkFromMetadata } from "./metadata";

describe("Android notification channels", () => {
  it("registers all 9 canonical channels matching the server FCM channel IDs", () => {
    expect(ANDROID_BASE_CHANNELS.map((c) => c.id)).toEqual([
      "emberhut",
      "emberhut_passive",
      "emberhut_urgent",
      "emberhut_silent",
      "emberhut_chime",
      "emberhut_ember",
      "emberhut_pulse",
      "emberhut_glass",
      "emberhut_knock",
    ]);

    expect(channelIdForPrefs({ sound: "default", priority: "normal" })).toBe("emberhut");
    expect(channelIdForPrefs({ sound: "default", priority: "passive" })).toBe("emberhut_passive");
    expect(channelIdForPrefs({ sound: "default", priority: "time_sensitive" })).toBe("emberhut_urgent");
    expect(channelIdForPrefs({ sound: "silent", priority: "time_sensitive" })).toBe("emberhut_silent");
    expect(channelIdForPrefs({ sound: "chime", priority: "normal" })).toBe("emberhut_chime");
    expect(channelIdForPrefs({ sound: "ember", priority: "normal" })).toBe("emberhut_ember");
    expect(channelIdForPrefs({ sound: "pulse", priority: "normal" })).toBe("emberhut_pulse");
    expect(channelIdForPrefs({ sound: "glass", priority: "normal" })).toBe("emberhut_glass");
    expect(channelIdForPrefs({ sound: "knock", priority: "normal" })).toBe("emberhut_knock");

    // Preset channels keep native expo-notifications sound as "default" (or null for silent) without triggering missing raw-resource errors.
    const silent = ANDROID_BASE_CHANNELS.find((c) => c.id === "emberhut_silent");
    const chime = ANDROID_BASE_CHANNELS.find((c) => c.id === "emberhut_chime");
    expect(silent?.sound).toBeNull();
    expect(silent?.soundPreset).toBeNull();
    expect(chime?.sound).toBe("default");
    expect(chime?.soundPreset).toBe("chime");
  });

  it("rewrites channel IDs when a wire dialect is active", () => {
    // Dialect pairs are [server, app].
    const words = createDialect(parseDialect(JSON.stringify({ words: [["acme", "emberhut"]], prefixes: [["acme_", "emberhut_"]] })));
    const channels = buildBaseAndroidChannels(words);
    expect(channels[0]?.id).toBe("acme");
    expect(channels[1]?.id).toBe("acme_passive");
    expect(channelIdForPrefs({ sound: "ember", priority: "normal" }, words)).toBe("acme_ember");
    expect(roomChannelId(4, words)).toBe("acme_room_4");
  });

  it("builds per-room Android channels and deduplicates/deletes cleanly on sync", async () => {
    const cache = createAndroidChannelSyncState();
    const setChannel = vi.fn(async (_spec: AndroidChannelSpec) => undefined);
    const deleteChannel = vi.fn(async (_id: string) => undefined);

    await syncBaseAndroidChannels(setChannel, undefined, cache);
    expect(setChannel).toHaveBeenCalledTimes(9);
    await syncBaseAndroidChannels(setChannel, undefined, cache);
    expect(setChannel).toHaveBeenCalledTimes(9);

    const rooms: Pick<RoomRow, "id" | "name" | "notifications">[] = [
      { id: 1, name: "Main", notifications: null },
      {
        id: 2,
        name: "Ops",
        notifications: {
          mode: "important",
          priority: "time_sensitive",
          sound: "chime",
          preview: "full",
          customTitle: "Prod Ops",
          icon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
        },
      },
      {
        id: 5,
        name: "Quiet",
        notifications: {
          mode: "muted",
          mutedUntil: null,
          priority: "normal",
          sound: "default",
          preview: "hidden",
        },
      },
    ];

    const opsSpec = buildRoomChannelSpec(rooms[1]!, rooms[1]!.notifications!);
    expect(opsSpec).toEqual({
      id: "emberhut_room_2",
      name: "Prod Ops",
      description: "Notifications for Ops",
      importance: "max",
      soundPreset: "chime",
      sound: "default",
      enableVibrate: true,
      bypassDnd: true,
      lightColor: "#E0501E",
    });

    const quietSpec = buildRoomChannelSpec(rooms[2]!, rooms[2]!.notifications!);
    expect(quietSpec).toMatchObject({
      id: "emberhut_room_5",
      importance: "low",
      soundPreset: null,
      sound: null,
      enableVibrate: false,
      bypassDnd: false,
    });

    setChannel.mockClear();
    await syncRoomAndroidChannels(rooms, setChannel, deleteChannel, cache);
    expect(setChannel).toHaveBeenCalledTimes(2);
    expect(deleteChannel).not.toHaveBeenCalled();

    // Unchanged state makes zero native calls.
    await syncRoomAndroidChannels(rooms, setChannel, deleteChannel, cache);
    expect(setChannel).toHaveBeenCalledTimes(2);

    // Reverting room 5 back to defaults deletes its room-specific channel.
    await syncRoomAndroidChannels([rooms[0]!, rooms[1]!, { id: 5, name: "Quiet", notifications: null }], setChannel, deleteChannel, cache);
    expect(deleteChannel).toHaveBeenCalledWith("emberhut_room_5");
  });
});

describe("push notification metadata parsing", () => {
  it("parses badge & image room_icon from both APNs objects and FCM JSON strings", () => {
    expect(parseRoomIconMetadata({ kind: "badge", glyph: "🔥", color: "#e0501e" })).toEqual({
      kind: "badge",
      glyph: "🔥",
      color: "#E0501E",
    });
    expect(parseRoomIconMetadata('{"kind":"image","path":"avatars/ops.png"}')).toEqual({
      kind: "image",
      path: "avatars/ops.png",
    });
    expect(parseRoomIconMetadata('{"kind":"image","path":"../escape.png"}')).toBeNull();
    expect(parseRoomIconMetadata("not json")).toBeNull();
  });

  it("parses geometry room_icon with and without a tint", () => {
    expect(parseRoomIconMetadata({ kind: "geometry", shape: "Orbit" })).toEqual({ kind: "geometry", shape: "orbit" });
    expect(parseRoomIconMetadata('{"kind":"geometry","shape":"hex","color":"#5b74a8"}')).toEqual({
      kind: "geometry",
      shape: "hex",
      color: "#5B74A8",
    });
    expect(parseRoomIconMetadata({ kind: "geometry", shape: "circle" })).toBeNull();
    expect(parseRoomIconMetadata({ kind: "geometry", shape: "hex", color: "teal" })).toBeNull();
    expect(parseRoomIconMetadata({ kind: "geometry" })).toBeNull();
  });

  it("extracts room metadata from FCM remoteMessage.data and APNs trigger.payload", () => {
    const fcmMeta = parsePushMetadata(
      {},
      {
        type: "push",
        remoteMessage: {
          data: {
            room_id: "2",
            room_name: "Production Ops",
            room_icon: '{"kind":"badge","glyph":"🔥","color":"#E0501E"}',
            channel_id: "emberhut_chime",
            thread: "room-2",
            priority: "time_sensitive",
            sound: "chime",
          },
        },
      },
    );
    expect(fcmMeta).toEqual({
      link: null,
      roomId: 2,
      roomName: "Production Ops",
      roomIcon: { kind: "badge", glyph: "🔥", color: "#E0501E" },
      channelId: "emberhut_chime",
      thread: "room-2",
      priority: "time_sensitive",
      sound: "chime",
    });
    expect(roomLinkFromMetadata(fcmMeta)).toBe("emberhut://chat?room=2");

    const apnsMeta = parsePushMetadata(null, {
      type: "push",
      payload: {
        aps: { alert: { title: "Ops", body: "Done" }, "interruption-level": "passive" },
        link: "emberhut://chat?room=5",
        room_id: 5,
        room_name: "Alerts",
        room_icon: { kind: "image", path: "avatars/ops.png" },
      },
    });
    expect(apnsMeta).toMatchObject({
      link: "emberhut://chat?room=5",
      roomId: 5,
      roomName: "Alerts",
      roomIcon: { kind: "image", path: "avatars/ops.png" },
    });
    expect(roomLinkFromMetadata(apnsMeta)).toBe("emberhut://chat?room=5");
  });
});
