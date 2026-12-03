import { describe, expect, it } from "vitest";
import { decodeRoomNotificationsEvent, decodeRoomStreamEvent, parseSse } from "./sse.ts";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe("SSE parser and v3 event decoder", () => {
  it("parses LF, CRLF, CR frames, ping comments, and multi-line data", async () => {
    const stream = streamFromChunks([
      ": keepalive ping\r\n",
      'event: delta\r\nid: 7\r\ndata: {"turn":1,',
      '"seq":2}\r\n\r\nevent: message\ndata: first line\ndata: second line\n\n',
    ]);

    const messages = [];
    for await (const msg of parseSse(stream)) {
      messages.push(msg);
    }

    expect(messages).toEqual([
      { event: "delta", id: "7", data: '{"turn":1,"seq":2}' },
      { event: "message", id: "7", data: "first line\nsecond line" },
    ]);
  });

  it("decodes v3 live stream events cleanly and ignores invalid JSON", () => {
    const delta = decodeRoomStreamEvent("delta", JSON.stringify({ turn: 4, seq: 12, text: "Hello" }));
    expect(delta).toEqual({ kind: "delta", payload: { turn: 4, seq: 12, text: "Hello" } });

    const plan = decodeRoomStreamEvent(
      "plan",
      JSON.stringify({ turn: 4, seq: 13, items: [{ id: "1", title: "Verify", status: "in_progress" }] }),
    );
    expect(plan?.kind).toBe("plan");

    const sub = decodeRoomStreamEvent(
      "subagent",
      JSON.stringify({ turn: 4, seq: 14, subagents: [{ id: "a1", role: "Auditor", status: "running" }] }),
    );
    expect(sub?.kind).toBe("subagent");

    expect(decodeRoomStreamEvent("delta", "{invalid")).toBeUndefined();
    expect(decodeRoomStreamEvent("unknown", "{}")).toBeUndefined();
  });

  it("decodes room_notifications SSE payloads for badge and image icons and rejects invalid frames", () => {
    const badgeEvt = decodeRoomNotificationsEvent(
      JSON.stringify({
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
      }),
    );
    expect(badgeEvt?.room).toBe(2);
    expect(badgeEvt?.notifications.icon).toEqual({ kind: "badge", glyph: "🔥", color: "#E0501E" });

    const imageEvt = decodeRoomNotificationsEvent(
      JSON.stringify({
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
      }),
    );
    expect(imageEvt?.notifications.icon).toEqual({ kind: "image", path: "avatars/ops.png" });

    expect(decodeRoomNotificationsEvent("{bad")).toBeUndefined();
    expect(decodeRoomNotificationsEvent(JSON.stringify({ room: "2" }))).toBeUndefined();
    expect(decodeRoomNotificationsEvent(JSON.stringify({ room: 2, notifications: {} }))).toBeUndefined();
  });
});
