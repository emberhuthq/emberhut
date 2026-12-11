import { describe, expect, it } from "vitest";
import type { Approval, PickerPage, PoolWrite, RegistryInstallReply } from "@/api";
import {
  demoFailoverHistory,
  demoPools,
  demoPreferences,
  demoProviders,
  demoRegistryInstance,
  demoRegistryPage,
} from "@/features/providers/fixtures";
import { json, fakeApi } from "@/test/fakes";

describe("the providers endpoints", () => {
  it("reads every instance on every device", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/providers", () => json(200, demoProviders));
    expect(await api.providers.list()).toEqual(demoProviders);
    expect(server.to("/api/providers")[0]!.method).toBe("GET");
  });

  it("patches one instance on its device, the names escaped", async () => {
    const { server, api } = fakeApi();
    const answer = { ...demoProviders.instances[1]!, enabled: false };
    server.on("PATCH", "/api/providers/Home%20(PC)/personal", () => json(200, answer));
    expect(await api.providers.patch("Home (PC)", "personal", { enabled: false })).toEqual(answer);
    const sent = server.sent.find((r) => r.method === "PATCH")!;
    expect(sent.url.pathname).toBe("/api/providers/Home%20(PC)/personal");
    expect(sent.headers["content-type"]).toBe("application/json");
    expect(sent.body).toEqual({ enabled: false });
  });

  it("throws the server's sentence for a change it refuses", async () => {
    const { server, api } = fakeApi();
    server.on("PATCH", "/api/providers/server/personal", () => json(400, { ok: false, error: "A label is 1 to 60 characters." }));
    await expect(api.providers.patch("server", "personal", { label: "" })).rejects.toMatchObject({
      status: 400,
      message: "A label is 1 to 60 characters.",
    });
  });

  it("adds a provider with POST, the id and secrets in the body", async () => {
    const { server, api } = fakeApi();
    const made = { ...demoProviders.instances[1]!, id: "work-api", driver: "http", label: "Work API" };
    server.on("POST", "/api/providers", () => json(201, made));
    const body = {
      device: "Home (PC)",
      id: "work-api",
      driver: "http",
      label: "Work API",
      config: { endpoint: "api", apiKey: "sk-test" },
      env: [{ name: "TEAM_TOKEN", value: "t0ken", sensitive: true }],
    };
    expect(await api.providers.create(body)).toEqual(made);
    const sent = server.to("/api/providers").find((r) => r.method === "POST")!;
    expect(sent.body).toEqual(body);
  });

  it("writes a whole instance with PUT and removes one with DELETE", async () => {
    const { server, api } = fakeApi();
    const answer = { ...demoProviders.instances[2]!, label: "Team API" };
    server.on("PUT", "/api/providers/Home%20(PC)/team", () => json(200, answer));
    server.on("DELETE", "/api/providers/Home%20(PC)/team", () => new Response(null, { status: 204 }));
    expect(await api.providers.write("Home (PC)", "team", { label: "Team API", config: { apiKey: "" } })).toEqual(answer);
    await api.providers.remove("Home (PC)", "team");
    const [put, del] = server.to("/api/providers/Home%20(PC)/team");
    expect(put!.method).toBe("PUT");
    expect(put!.body).toEqual({ label: "Team API", config: { apiKey: "" } });
    expect(del!.method).toBe("DELETE");
  });

  it("reads a room's picker and sends a selection or the favourites with PUT", async () => {
    const { server, api } = fakeApi();
    const page: PickerPage = { instances: [], favorites: [], ceiling: "auto" };
    server.on("GET", "/api/rooms/7/picker", () => json(200, page));
    server.on("PUT", "/api/rooms/7/picker", () => json(200, page));
    expect(await api.providers.picker(7)).toEqual(page);
    const selection = { instanceId: "personal", model: "model-large", options: [{ id: "effort", value: "high" }], mode: "auto" };
    await api.providers.changePicker(7, { selection });
    await api.providers.changePicker(7, { favorites: [{ instanceId: "acp", model: "agent-pro" }] });
    const puts = server.to("/api/rooms/7/picker").filter((r) => r.method === "PUT");
    expect(puts.map((r) => r.body)).toEqual([{ selection }, { favorites: [{ instanceId: "acp", model: "agent-pro" }] }]);
  });

  it("throws the server's sentence when the id is taken", async () => {
    const { server, api } = fakeApi();
    server.on("POST", "/api/providers", () => json(409, { ok: false, error: "Home (PC) already has a provider team." }));
    await expect(api.providers.create({ device: "Home (PC)", id: "team", driver: "claude", label: "Team" })).rejects.toMatchObject({
      status: 409,
      message: "Home (PC) already has a provider team.",
    });
  });

  it("queries the ACP registry with search, device, limit and refresh parameters", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/acp-registry", () => json(200, demoRegistryPage));
    expect(await api.providers.registry()).toEqual(demoRegistryPage);
    await api.providers.registry({ q: "amp", device: "Home (PC)", limit: 25, refresh: true });
    const calls = server.to("/api/acp-registry");
    expect(calls[0]!.url.search).toBe("");
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({
      q: "amp",
      device: "Home (PC)",
      limit: "25",
      refresh: "true",
    });
  });

  it("requests install approval and retries with approvalId on POST /api/providers/{device}/registry", async () => {
    const { server, api } = fakeApi();
    const pendingApproval: Approval = {
      id: 42,
      agent: "main",
      kind: "install_agent",
      target: "Home (PC)",
      summary: "Install Amp v0.13.0",
      payloadHash: "ab".repeat(32),
      approver: "owner",
      waitsOnOwner: true,
      state: "pending",
      createdAt: "2026-12-10T10:00:00Z",
    };
    const needApproval: RegistryInstallReply = { status: "approval_required", approval: pendingApproval };
    const installedReply: RegistryInstallReply = { status: "installed", instance: demoRegistryInstance };
    server.on("POST", "/api/providers/Home%20(PC)/registry", (req) => {
      const body = req.body as { approvalId?: number };
      return body.approvalId === 42 ? json(201, installedReply) : json(202, needApproval);
    });
    const first = await api.providers.installRegistry("Home (PC)", { agentId: "amp-acp", version: "0.13.0", sandbox: "auto" });
    expect(first).toEqual(needApproval);
    const second = await api.providers.installRegistry("Home (PC)", {
      agentId: "amp-acp",
      version: "0.13.0",
      sandbox: "auto",
      approvalId: 42,
    });
    expect(second).toEqual(installedReply);
    const sent = server.to("/api/providers/Home%20(PC)/registry");
    expect(sent).toHaveLength(2);
    expect(sent[0]!.body).toEqual({ agentId: "amp-acp", version: "0.13.0", sandbox: "auto" });
    expect(sent[1]!.body).toEqual({ agentId: "amp-acp", version: "0.13.0", sandbox: "auto", approvalId: 42 });
  });

  it("sends update requests to POST /api/providers/{device}/{id}/update", async () => {
    const { server, api } = fakeApi();
    const updated: RegistryInstallReply = { status: "installed", instance: demoRegistryInstance };
    server.on("POST", "/api/providers/Home%20(PC)/amp-acp/update", () => json(200, updated));
    expect(
      await api.providers.updateRegistry("Home (PC)", "amp-acp", {
        version: "0.13.0",
        sandbox: "bwrap",
        approvalId: 77,
      }),
    ).toEqual(updated);
    const sent = server.to("/api/providers/Home%20(PC)/amp-acp/update");
    expect(sent[0]!.method).toBe("POST");
    expect(sent[0]!.body).toEqual({ version: "0.13.0", sandbox: "bwrap", approvalId: 77 });
  });

  it("reads, creates, updates, and deletes failover pools", async () => {
    const { server, api } = fakeApi();
    const pool = demoPools.pools[0]!;
    server.on("GET", "/api/pools", () => json(200, demoPools));
    server.on("GET", "/api/pools/home-claude", () => json(200, pool));
    server.on("POST", "/api/pools", () => json(201, pool));
    server.on("PUT", "/api/pools/home-claude", () => json(200, { ...pool, label: "Updated Pool" }));
    server.on("DELETE", "/api/pools/home-claude", () => new Response(null, { status: 204 }));

    expect(await api.providers.pools()).toEqual(demoPools);
    expect(await api.providers.pool("home-claude")).toEqual(pool);

    const write: PoolWrite = {
      label: "Home Claude",
      continuationFamily: "claude",
      driver: "claude",
      device: "Home (PC)",
      enabled: true,
      defaultCooldownSecs: 3600,
      relinkOnFailover: true,
      members: [{ instanceId: "personal", device: "Home (PC)", order: 0, enabled: true }],
    };
    expect(await api.providers.createPool(write)).toEqual(pool);
    expect((await api.providers.updatePool("home-claude", { ...write, label: "Updated Pool" })).label).toBe("Updated Pool");
    await api.providers.deletePool("home-claude");

    expect(server.to("/api/pools").map((r) => r.method)).toEqual(["GET", "POST"]);
    expect(server.to("/api/pools/home-claude").map((r) => r.method)).toEqual(["GET", "PUT", "DELETE"]);
  });

  it("queries failover history and synced preferences, and supports startAfresh + modelOrder in picker", async () => {
    const { server, api } = fakeApi();
    server.on("GET", "/api/pools/failover-history", () => json(200, demoFailoverHistory));
    server.on("GET", "/api/providers/preferences", () => json(200, demoPreferences));
    server.on("PUT", "/api/providers/preferences", (req) => json(200, req.body));
    server.on("PUT", "/api/rooms/7/picker", () => json(200, { instances: [], favorites: [], ceiling: "auto" }));

    expect(await api.providers.failoverHistory({ pool: "home-claude", instance: "personal", limit: 20, before: 50 })).toEqual(
      demoFailoverHistory,
    );
    const histParams = Object.fromEntries(server.to("/api/pools/failover-history")[0]!.url.searchParams);
    expect(histParams).toEqual({ pool: "home-claude", instance: "personal", limit: "20", before: "50" });

    expect(await api.providers.preferences()).toEqual(demoPreferences);
    expect(await api.providers.savePreferences(demoPreferences)).toEqual(demoPreferences);

    await api.providers.changePicker(7, {
      modelOrder: { personal: ["m2", "m1"] },
      hiddenModels: [{ instanceId: "personal", model: "m3" }],
      startAfresh: true,
    });
    expect(server.to("/api/rooms/7/picker")[0]!.body).toEqual({
      modelOrder: { personal: ["m2", "m1"] },
      hiddenModels: [{ instanceId: "personal", model: "m3" }],
      startAfresh: true,
    });
  });
});
