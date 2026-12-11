import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMsg } from "@/api";
import { fakeApi, json } from "@/test/fakes";
import { createTalkStore, delivered, lostNote } from "./talk";

const msg = (id: number, text: string, mine = true): ChatMsg => ({ id, mine, text, time: "10:00" });

function setup(chat: ChatMsg[] = [msg(5, "earlier")]) {
  const { api, server } = fakeApi();
  const sent: number[] = [];
  const store = createTalkStore({ api, chat: () => chat, onSent: (room) => sent.push(room), lostMs: 45_000 });
  return { api, server, store, sent, chat };
}

describe("talk store", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the text, its files and the quote, and holds it until OpenSecond answers", async () => {
    const { server, store, sent } = setup();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    const file = { name: "a.png", url: "/uploads/a.png", kind: "image" as const, path: "/srv/uploads/a.png" };
    await store.getState().send(3, { text: "  look at this ", files: [file], reply: { id: 5, mine: true, text: "earlier" } });
    expect(server.to("/api/talk")[0]?.body).toEqual({
      text: "look at this",
      files: [file],
      room: 3,
      replyTo: 5,
      quotes: [{ messageId: 5 }],
    });
    expect(store.getState().pending[3]).toMatchObject({ text: "look at this", after: 5, note: null, failed: false });
    expect(sent).toEqual([3]);
  });

  it("sends replyQuote only for quoted excerpts, includes it on thread steer, and keeps it on retry", async () => {
    const { server, store } = setup();
    server.on("POST", "/api/talk", () => json(500, { error: "temporary failure" }));
    await store.getState().send(4, {
      text: "check this clause",
      files: [],
      reply: { id: 5, mine: false, text: "exact highlighted phrase", quoted: true },
    });
    expect(server.to("/api/talk")[0]?.body).toEqual({
      text: "check this clause",
      files: [],
      room: 4,
      replyTo: 5,
      replyQuote: "exact highlighted phrase",
      quotes: [{ messageId: 5, excerpt: "exact highlighted phrase" }],
    });

    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    await store.getState().retry(4);
    expect(server.to("/api/talk")[1]?.body).toEqual({
      text: "check this clause",
      files: [],
      room: 4,
      replyTo: 5,
      replyQuote: "exact highlighted phrase",
      quotes: [{ messageId: 5, excerpt: "exact highlighted phrase" }],
    });

    server.on("POST", "/api/rooms/9/steer", () => json(200, { ok: true, room: 9, task: 12, message: 105, to: "worker", queued: false }));
    await store.getState().send(9, {
      text: "steer excerpt",
      files: [],
      reply: { id: 5, mine: false, text: "highlighted line", quoted: true },
      isThread: true,
    });
    expect(server.to("/api/rooms/9/steer")[0]?.body).toEqual({
      text: "steer excerpt",
      files: [],
      replyTo: 5,
      replyQuote: "highlighted line",
      quotes: [{ messageId: 5, excerpt: "highlighted line" }],
    });
  });

  it("sends multi-quote arrays, populates pending quotes & legacy reply, and preserves all quotes on retry", async () => {
    const { server, store } = setup([msg(5, "first message"), msg(8, "second message", false)]);
    const quotes = [
      { id: 5, mine: true, text: "clause one", quoted: true },
      { id: 5, mine: true, text: "clause two", quoted: true },
      { id: 8, mine: false, text: "second message" },
    ];
    server.on("POST", "/api/talk", () => json(500, { error: "offline" }));
    await store.getState().send(3, {
      text: "replying to all three",
      files: [],
      quotes,
    });

    const expectedWire = {
      replyTo: 5,
      replyQuote: "clause one",
      quotes: [{ messageId: 5, excerpt: "clause one" }, { messageId: 5, excerpt: "clause two" }, { messageId: 8 }],
    };
    expect(server.to("/api/talk")[0]?.body).toEqual({
      text: "replying to all three",
      files: [],
      room: 3,
      ...expectedWire,
    });
    expect(store.getState().pending[3]).toMatchObject({
      reply: quotes[0],
      quotes,
      failed: true,
    });

    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    await store.getState().retry(3);
    expect(server.to("/api/talk")[1]?.body).toEqual({
      text: "replying to all three",
      files: [],
      room: 3,
      ...expectedWire,
    });

    server.on("POST", "/api/rooms/11/steer", () => json(500, { error: "busy" }));
    await store.getState().send(11, {
      text: "steer multi",
      files: [],
      quotes,
      isThread: true,
    });
    server.on("POST", "/api/rooms/11/steer", () => json(200, { ok: true, room: 11, task: 4, message: 200, to: "worker", queued: false }));
    await store.getState().retry(11);
    expect(server.to("/api/rooms/11/steer")[1]?.body).toEqual({
      text: "steer multi",
      files: [],
      ...expectedWire,
    });
  });

  it("lets go of a message queued behind the running turn: the tray shows it, not a bubble", async () => {
    const { server, store, sent } = setup();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true, queued: 31 }));
    await store.getState().send(1, { text: "and then the docs", files: [] });
    expect(store.getState().pending[1]).toBeUndefined();
    expect(sent).toEqual([1]);
    vi.advanceTimersByTime(60_000);
    expect(store.getState().pending[1]).toBeUndefined();
  });

  it("lets go when nothing is started", async () => {
    const { server, store } = setup();
    server.on("POST", "/api/talk", () => json(200, { ok: true }));
    await store.getState().send(1, { text: "fine", files: [] });
    expect(store.getState().pending[1]).toBeUndefined();
  });

  it("shows why it wasn't sent, and sends the same again on retry", async () => {
    const { server, store } = setup();
    server.on("POST", "/api/talk", () => json(500, { error: "disk full" }));
    await store.getState().send(1, { text: "hi", files: [] });
    expect(store.getState().pending[1]).toMatchObject({ note: "Not sent: disk full", failed: true });
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    await store.getState().retry(1);
    expect(server.to("/api/talk")).toHaveLength(2);
    expect(store.getState().pending[1]).toMatchObject({ text: "hi", failed: false, note: null });
  });

  it("calls a send lost after 45 s without its copy, but not once it arrived", async () => {
    const { server, store, chat } = setup();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    await store.getState().send(1, { text: "one", files: [] });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(store.getState().pending[1]).toMatchObject({ note: lostNote, failed: true });

    await store.getState().send(2, { text: "two", files: [] });
    chat.push(msg(6, "two"));
    await vi.advanceTimersByTimeAsync(45_000);
    expect(store.getState().pending[2]?.failed).toBe(false);
  });

  it("ignores an empty message, and forgets on request", async () => {
    const { server, store } = setup();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    await store.getState().send(1, { text: "   ", files: [] });
    expect(server.to("/api/talk")).toHaveLength(0);
    await store.getState().send(1, { text: "x", files: [] });
    store.getState().forget(1);
    expect(store.getState().pending[1]).toBeUndefined();
  });

  it("routes thread composer sends through /api/rooms/{id}/steer, clears when queued, and retries on the steer endpoint", async () => {
    const { server, store, sent } = setup();
    server.on("POST", "/api/rooms/9/steer", () => json(200, { ok: true, room: 9, task: 12, message: 101, to: "worker", queued: false }));
    await store.getState().send(9, { text: "steer it", files: [], reply: { id: 5, mine: true, text: "earlier" }, isThread: true });
    expect(server.to("/api/talk")).toHaveLength(0);
    expect(server.to("/api/rooms/9/steer")[0]?.body).toEqual({
      text: "steer it",
      files: [],
      replyTo: 5,
      quotes: [{ messageId: 5 }],
    });
    expect(store.getState().pending[9]).toMatchObject({ text: "steer it", after: 5, failed: false, isThread: true });
    expect(sent).toEqual([9]);

    server.on("POST", "/api/rooms/9/steer", () => json(200, { ok: true, room: 9, task: 12, message: 102, to: "worker", queued: true }));
    await store.getState().send(9, { text: "queued steer", files: [], isThread: true });
    expect(store.getState().pending[9]).toBeUndefined();

    server.on("POST", "/api/rooms/9/steer", () => json(500, { error: "worker busy" }));
    await store.getState().send(9, { text: "retry me", files: [], isThread: true });
    expect(store.getState().pending[9]).toMatchObject({ note: "Not sent: worker busy", failed: true, isThread: true });

    server.on("POST", "/api/rooms/9/steer", () => json(200, { ok: true, room: 9, task: 12, message: 103, to: "worker", queued: false }));
    await store.getState().retry(9);
    expect(server.to("/api/talk")).toHaveLength(0);
    expect(server.to("/api/rooms/9/steer")).toHaveLength(4);
    expect(store.getState().pending[9]).toMatchObject({ text: "retry me", failed: false, note: null });
  });
});

describe("delivered", () => {
  it("is your own newer message with the same words", () => {
    const pending = { text: "ok", files: [], reply: null, quotes: [], after: 5, note: null, failed: false };
    expect(delivered(pending, [msg(4, "ok")])).toBe(false);
    expect(delivered(pending, [msg(6, "ok", false)])).toBe(false);
    expect(delivered(pending, [msg(6, "ok")])).toBe(true);
  });
});
