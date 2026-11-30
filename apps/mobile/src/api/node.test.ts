import { describe, expect, it } from "vitest";
import { fakeApi, json } from "@/test/fakes";

describe("node graph endpoints", () => {
  it("reads and updates node cards and sideways links", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/rooms/2/card", () =>
      json(200, { room: 2, card: { room: 2, summary: "API spec", updatedAt: "2026-11-30T08:00:00Z" } }),
    );
    server.on("PUT", "/api/rooms/2/card", (req) => {
      const body = req.body as { summary: string };
      return json(200, { room: 2, summary: body.summary, updatedAt: "2026-11-30T08:01:00Z" });
    });
    server.on("GET", "/api/rooms/2/links", () => json(200, { room: 2, links: [] }));
    server.on("POST", "/api/rooms/2/links", (req) => {
      const body = req.body as { to: number; kind: "depends_on"; note?: string };
      return json(200, {
        ok: true,
        link: {
          id: 9,
          from: 2,
          to: body.to,
          peer: body.to,
          peerName: "Web",
          kind: body.kind,
          direction: "outgoing",
          note: body.note ?? null,
          createdAt: "2026-11-30T08:01:00Z",
          updatedAt: "2026-11-30T08:01:00Z",
        },
      });
    });
    server.on("DELETE", "/api/rooms/2/links/9", () => json(200, { ok: true }));

    const gotCard = await api.chat.roomCard(2);
    expect(gotCard.card?.summary).toBe("API spec");

    const savedCard = await api.chat.setRoomCard(2, { summary: "Updated spec" });
    expect(savedCard.summary).toBe("Updated spec");

    const listed = await api.chat.roomLinks(2);
    expect(listed.links).toEqual([]);

    const linked = await api.chat.setRoomLink(2, { to: 3, kind: "depends_on", note: "Wait for API" });
    expect(linked.link.id).toBe(9);
    expect(linked.link.peerName).toBe("Web");

    const dropped = await api.chat.dropRoomLink(2, 9);
    expect(dropped.ok).toBe(true);
  });

  it("propagates server errors on card and link mutations", async () => {
    const { server, api } = fakeApi();
    server.on("POST", "/api/rooms/2/links", () => json(400, { error: "Cycle detected" }));
    await expect(api.chat.setRoomLink(2, { to: 1, kind: "depends_on" })).rejects.toMatchObject({ status: 400 });
  });
});
