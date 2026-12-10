import { describe, expect, it } from "vitest";
import { demoProviders } from "@/features/providers/fixtures";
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
});
