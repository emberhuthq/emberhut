import { describe, expect, it } from "vitest";
import type { EmberModel } from "@/api";
import { json, fakeApi } from "@/test/fakes";

const opus = { provider: "claude", model: "claude-opus-5-5" } as const;
const neon = { provider: "gemini", model: "gemini-pro-orchestrator-neon" } as const;
const answer: EmberModel = {
  default: opus,
  label: "Claude Opus 5.5",
  options: [
    { ...opus, label: "Claude Opus 5.5", accounts: ["first", "second"], available: true },
    { ...neon, label: "Gemini Neon", accounts: ["A plan"], available: false, why: "Its plan's limit was reached" },
  ],
  rooms: [
    { room: 1, name: "Main", current: opus, label: "Claude Opus 5.5" },
    { room: 3, name: "Garden", own: neon, current: neon, label: "Gemini Neon" },
  ],
};

describe("the ember's model endpoints", () => {
  it("reads the default, the options and every room's", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/ember/model", () => json(200, answer));
    expect(await api.ember.model()).toEqual(answer);
    expect(server.to("/api/ember/model")[0]!.method).toBe("GET");
  });

  it("posts a room's own, a room back to the default, and a new default", async () => {
    const { server, api } = fakeApi();
    server.on("POST", "/api/ember/model", () => json(200, answer));
    expect(await api.ember.chooseModel({ room: 3, choice: neon })).toEqual(answer);
    await api.ember.chooseModel({ room: 3, choice: null });
    await api.ember.chooseModel({ choice: opus });
    const sent = server.to("/api/ember/model");
    expect(sent.map((r) => [r.method, r.headers["content-type"]])).toEqual(Array(3).fill(["POST", "application/json"]));
    expect(sent.map((r) => r.body)).toEqual([{ room: 3, choice: neon }, { room: 3, choice: null }, { choice: opus }]);
  });

  it("throws the server's sentence for a choice it refuses", async () => {
    const { server, api } = fakeApi();
    server.on("POST", "/api/ember/model", () => json(400, { ok: false, error: "That model isn't one of the options." }));
    await expect(api.ember.chooseModel({ choice: { provider: "claude", model: "nope" } })).rejects.toMatchObject({
      status: 400,
      message: "That model isn't one of the options.",
    });
  });
});
