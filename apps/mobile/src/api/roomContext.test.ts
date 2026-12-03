import { describe, expect, it } from "vitest";
import { followRoomLive, type RoomContextEvent, type RoomContextUsage } from "@/api";
import { fakeApi, streamBody } from "@/test/fakes";

const sse = (body: ReadableStream<Uint8Array>) => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 2));
  expect(check()).toBe(true);
}

describe("room_context SSE stream", () => {
  it("delivers valid room_context updates and resets, while ignoring malformed payloads", async () => {
    const { server, http } = fakeApi();
    const streams: ReturnType<typeof streamBody>[] = [];
    server.on("GET", "/api/live", () => {
      const s = streamBody();
      streams.push(s);
      return sse(s.body);
    });

    const received: RoomContextEvent[] = [];
    const controller = new AbortController();
    const done = followRoomLive(http, 1, () => undefined, {
      signal: controller.signal,
      retryMs: 5,
      onRoomContext: (event) => received.push(event),
    });

    await until(() => streams.length === 1);
    streams[0]!.write('event: room_context\ndata: {"bad":true}\n\n');
    streams[0]!.write('event: room_context\ndata: {"room":1,"context":{"usedTokens":100}}\n\n');
    streams[0]!.write("event: room_context\ndata: not-json\n\n");

    const usage: RoomContextUsage = {
      usedTokens: 64_000,
      maxTokens: 200_000,
      percent: 32,
      inputTokens: 4_000,
      cacheReadTokens: 56_000,
      cacheWriteTokens: 4_000,
      model: "claude-sonnet-4-6",
      estimated: false,
      updatedAt: "2026-12-03T12:00:00.000Z",
    };
    streams[0]!.write(`event: room_context\ndata: ${JSON.stringify({ room: 1, context: usage })}\n\n`);
    streams[0]!.write('event: room_context\ndata: {"room":1,"context":null}\n\n');
    streams[0]!.write('event: room_context\ndata: {"room":2}\n\n');

    await until(() => received.length === 3);
    controller.abort();
    await done;

    expect(received).toEqual([
      { room: 1, context: usage },
      { room: 1, context: null },
      { room: 2, context: null },
    ]);
  });
});
