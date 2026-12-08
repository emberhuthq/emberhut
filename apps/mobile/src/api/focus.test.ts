import { describe, expect, it } from "vitest";
import { createApi, LITE_TOKEN_HEADER, type EngineSetupJob, type FocusConfigView } from "@/api";
import { fakeApi, json } from "@/test/fakes";

const status = {
  mode: "auto_lite" as const,
  configuredMode: "auto_lite" as const,
  label: "Auto · Ember Lite",
  perceiveReady: false,
  structuredConfigured: false,
  abstainedTurns: 0,
};
const config: FocusConfigView = {
  mode: "auto_lite",
  liteUrl: "https://lite.emberhut.com/v1/chat/completions",
  signedIn: true,
  customKeySaved: false,
  setByServer: false,
  perceiveReady: false,
  status,
};

describe("Focus's endpoints", () => {
  it("reads, saves and tests how Focus reads messages", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/plugins/focus/config", () => json(200, config));
    server.on("PUT", "/api/plugins/focus/config", () => json(200, { ...config, mode: "custom_endpoint" }));
    server.on("POST", "/api/plugins/focus/test", () => json(200, { ok: true, mode: "auto_lite", message: "It read it.", latencyMs: 840 }));

    expect(await api.focus.config()).toEqual(config);
    const update = { mode: "custom_endpoint" as const, customUrl: "https://example.com/v1", customModel: "m", customKey: "k" };
    expect((await api.focus.setConfig(update)).mode).toBe("custom_endpoint");
    expect(server.to("/api/plugins/focus/config")[1]).toMatchObject({ method: "PUT", body: update });
    expect(await api.focus.test()).toMatchObject({ ok: true, message: "It read it." });
    expect(server.to("/api/plugins/focus/test")[0]!.body).toEqual({});
  });

  it("hands Home the sign-in token, and null on signing out", async () => {
    const { server, api } = fakeApi();
    server.on("PUT", "/api/account/lite-token", (request) =>
      json(200, { signedIn: (request.body as { token: string | null }).token !== null }),
    );
    expect(await api.focus.putLiteToken("jwt-1")).toEqual({ signedIn: true });
    expect(await api.focus.putLiteToken(null)).toEqual({ signedIn: false });
    expect(server.to("/api/account/lite-token").map((r) => r.body)).toEqual([{ token: "jwt-1" }, { token: null }]);
  });
});

describe("a message with the sign-in token", () => {
  it("carries it in its header when there is one, and no header when not", async () => {
    const { server, http } = fakeApi();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    let token: string | null = "jwt-2";
    const api = createApi(http, { liteToken: async () => token });
    await api.chat.talk({ text: "hi", files: [], room: 1 });
    token = null;
    await api.chat.talk({ text: "again", files: [], room: 1 });
    const [first, second] = server.to("/api/talk");
    expect(first!.headers[LITE_TOKEN_HEADER.toLowerCase()]).toBe("jwt-2");
    expect(second!.headers[LITE_TOKEN_HEADER.toLowerCase()]).toBeUndefined();
  });

  it("still goes when the token can't be read", async () => {
    const { server, http } = fakeApi();
    server.on("POST", "/api/talk", () => json(200, { ok: true, started: true }));
    const api = createApi(http, { liteToken: () => Promise.reject(new Error("no account")) });
    expect(await api.chat.talk({ text: "hi", files: [], room: 1 })).toEqual({ ok: true, started: true });
  });
});

describe("engine setup's endpoints", () => {
  it("starts a job on the device and reads it back", async () => {
    const { server, api } = fakeApi();
    const job: EngineSetupJob = {
      jobId: "j1",
      machine: "ws",
      deviceLabel: "Workstation",
      engine: "acp",
      state: "running",
      steps: [],
      startedAt: "2026-12-09T10:00:00Z",
    };
    server.on("POST", "/api/runners/ws/setup-engine", () => json(200, job));
    server.on("GET", "/api/runners/ws/setup-engine/j1", () => json(200, { ...job, state: "ready" }));
    expect(await api.engineSetup.start("ws", "acp")).toEqual(job);
    expect(server.to("/api/runners/ws/setup-engine")[0]!.body).toEqual({ engine: "acp" });
    expect((await api.engineSetup.job("ws", "j1")).state).toBe("ready");
  });
});
