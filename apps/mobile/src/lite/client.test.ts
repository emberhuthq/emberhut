import { describe, expect, it } from "vitest";
import { DEFAULT_OPENSECOND_LITE_URL, EMBER_LITE_MODEL } from "@/config/lite";
import { createLiteClient, extractCompletionText, LiteError } from "./client";

describe("Ember Lite client", () => {
  it("sends Bearer JWT, model ember-lite, and recent stateless history", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createLiteClient({
      url: DEFAULT_OPENSECOND_LITE_URL,
      getToken: async () => "jwt-token-123",
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ choices: [{ message: { content: "Hi from Ember Lite!" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const reply = await client.complete([
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi there" },
      { role: "user", content: "Summarize my options" },
    ]);

    expect(reply).toBe("Hi from Ember Lite!");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://lite.opensecond.ai/v1/chat/completions");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer jwt-token-123");
    const sent = JSON.parse(String(calls[0]!.init.body)) as {
      model: string;
      stream: boolean;
      messages: { role: string; content: string }[];
    };
    expect(sent.model).toBe(EMBER_LITE_MODEL);
    expect(sent.stream).toBe(false);
    expect(sent.messages[0]!.role).toBe("system");
    expect(sent.messages.slice(1)).toEqual([
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi there" },
      { role: "user", content: "Summarize my options" },
    ]);
  });

  it("rejects with auth error when no Clerk JWT is available", async () => {
    const client = createLiteClient({
      url: DEFAULT_OPENSECOND_LITE_URL,
      getToken: async () => null,
      fetch: async () => {
        throw new Error("should not call fetch");
      },
    });

    await expect(client.complete([{ role: "user", content: "Hello" }])).rejects.toMatchObject({
      name: "LiteError",
      kind: "auth",
    });
  });

  it("maps 401, 429, 500, empty response, and network failures cleanly", async () => {
    const forResponse = (status: number, body: unknown) =>
      createLiteClient({
        url: DEFAULT_OPENSECOND_LITE_URL,
        getToken: async () => "jwt",
        fetch: async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "Content-Type": "application/json" },
          }),
      });

    await expect(
      forResponse(401, { error: { message: "Expired token" } }).complete([{ role: "user", content: "Hi" }]),
    ).rejects.toMatchObject({ kind: "auth", message: "Expired token", status: 401 });

    await expect(forResponse(429, {}).complete([{ role: "user", content: "Hi" }])).rejects.toMatchObject({
      kind: "rateLimit",
      status: 429,
    });

    await expect(forResponse(503, {}).complete([{ role: "user", content: "Hi" }])).rejects.toMatchObject({
      kind: "server",
      status: 503,
    });

    await expect(
      forResponse(200, { choices: [{ message: { content: "   " } }] }).complete([{ role: "user", content: "Hi" }]),
    ).rejects.toBeInstanceOf(LiteError);

    const offline = createLiteClient({
      url: DEFAULT_OPENSECOND_LITE_URL,
      getToken: async () => "jwt",
      fetch: async () => {
        throw new TypeError("Network request failed");
      },
    });
    await expect(offline.complete([{ role: "user", content: "Hi" }])).rejects.toMatchObject({ kind: "network" });
  });

  it("extracts text arrays as well as plain string choices", () => {
    expect(
      extractCompletionText({
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "Part 1 " },
                { type: "text", text: "Part 2" },
              ],
            },
          },
        ],
      }),
    ).toBe("Part 1 Part 2");
  });
});
