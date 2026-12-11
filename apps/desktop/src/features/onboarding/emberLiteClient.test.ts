import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EMBER_LITE_URL,
  EMBER_LITE_MODEL,
  EmberLiteClient,
  EmberLiteError,
  buildEmberLiteProviderRequest,
  normalizeQuotaPayload,
  resolveEmberLiteUrls,
  summarizeEmberLiteQuota,
} from "./emberLiteClient.ts";

const originalLiteEnv = process.env.OPENSECOND_LITE_URL;

afterEach(() => {
  if (originalLiteEnv === undefined) {
    delete process.env.OPENSECOND_LITE_URL;
  } else {
    process.env.OPENSECOND_LITE_URL = originalLiteEnv;
  }
});

describe("emberLiteClient", () => {
  it("resolves default, custom full endpoint, /v1 base, and origin URLs while rejecting insecure non-loopback HTTP", () => {
    delete process.env.OPENSECOND_LITE_URL;
    expect(resolveEmberLiteUrls()).toEqual({
      baseUrl: "https://lite.opensecond.ai/v1",
      chatCompletionsUrl: DEFAULT_EMBER_LITE_URL,
      quotaUrl: "https://lite.opensecond.ai/v1/quota",
    });

    process.env.OPENSECOND_LITE_URL = "http://127.0.0.1:4100/v1";
    expect(resolveEmberLiteUrls()).toEqual({
      baseUrl: "http://127.0.0.1:4100/v1",
      chatCompletionsUrl: "http://127.0.0.1:4100/v1/chat/completions",
      quotaUrl: "http://127.0.0.1:4100/v1/quota",
    });

    expect(resolveEmberLiteUrls("https://lite.example.com")).toEqual({
      baseUrl: "https://lite.example.com/v1",
      chatCompletionsUrl: "https://lite.example.com/v1/chat/completions",
      quotaUrl: "https://lite.example.com/v1/quota",
    });

    expect(() => resolveEmberLiteUrls("http://lite.example.com/v1/chat/completions")).toThrow(EmberLiteError);
    expect(() => resolveEmberLiteUrls("https://user:pass@lite.example.com/v1")).toThrow(EmberLiteError);
  });

  it("sends Clerk Bearer JWT with model ember-lite and parses chat completions and multipart text", async () => {
    const requests: Array<{ url: string; method: string; auth: string | null; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn<typeof fetch>((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      requests.push({ url, method: init?.method ?? "GET", auth: headers.get("Authorization"), body });
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: "cmpl-1",
            model: EMBER_LITE_MODEL,
            choices: [
              {
                message: {
                  content: [
                    { type: "text", text: "Hello from " },
                    { type: "text", text: "Ember Lite!" },
                  ],
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    const client = new EmberLiteClient({
      endpointUrl: "https://lite.example.com/v1/chat/completions",
      getToken: () => Promise.resolve("clerk-jwt-123"),
      fetchImpl,
    });

    const reply = await client.chatCompletion({
      messages: [{ role: "user", content: "Hi there" }],
      temperature: 0.4,
      maxTokens: 256,
    });

    expect(requests).toEqual([
      {
        url: "https://lite.example.com/v1/chat/completions",
        method: "POST",
        auth: "Bearer clerk-jwt-123",
        body: {
          model: "ember-lite",
          messages: [{ role: "user", content: "Hi there" }],
          temperature: 0.4,
          max_tokens: 256,
          stream: false,
        },
      },
    ]);
    expect(reply).toEqual({
      id: "cmpl-1",
      model: "ember-lite",
      content: "Hello from Ember Lite!",
      finishReason: "stop",
      usage: { promptTokens: 12, completionTokens: 5, totalTokens: 17 },
    });
  });

  it("streams OpenAI-compatible SSE chunks until [DONE]", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"First "}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"second"}}]}\n\ndata: [DONE]\n'));
        controller.close();
      },
    });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response(stream, { status: 200 })));

    const client = new EmberLiteClient({
      getToken: () => Promise.resolve("clerk-jwt-stream"),
      fetchImpl,
    });

    const parts: string[] = [];
    for await (const delta of client.streamChatCompletion({ messages: [{ role: "user", content: "Stream" }] })) {
      parts.push(delta);
    }
    expect(parts.join("")).toBe("First second");
  });

  it("checks /v1/quota, computes nearingLimit and exhausted states, and maps auth/quota HTTP errors", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ used: 42, limit: 50, remaining: 8, resets_at: "2026-12-08T00:00:00Z", tier: "free" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Daily quota exhausted", code: "quota_exceeded" } }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "120" },
        }),
      );

    const client = new EmberLiteClient({
      endpointUrl: "https://lite.example.com/v1/chat/completions",
      getToken: () => Promise.resolve("clerk-jwt-quota"),
      fetchImpl,
    });

    const quota = await client.getQuota();
    expect(quota).toEqual({
      used: 42,
      limit: 50,
      remaining: 8,
      usedRatio: 0.84,
      resetsAt: "2026-12-08T00:00:00Z",
      tier: "free",
      nearingLimit: true,
      exhausted: false,
    });
    expect(summarizeEmberLiteQuota(quota).tone).toBe("warn");
    expect(summarizeEmberLiteQuota(quota).nudge).toContain("Claude, OpenAI, Gemini, or Ollama");

    await expect(client.chatCompletion({ messages: [{ role: "user", content: "Hello" }] })).rejects.toMatchObject({
      name: "EmberLiteError",
      status: 429,
      code: "quota_exceeded",
      retryAfterSec: 120,
      isQuotaExhausted: true,
    });

    const noTokenClient = new EmberLiteClient({ getToken: () => Promise.resolve(null), fetchImpl });
    await expect(noTokenClient.getQuota()).rejects.toMatchObject({
      name: "EmberLiteError",
      status: 401,
      isAuthError: true,
    });

    const exhausted = normalizeQuotaPayload({ used: 50, limit: 50, remaining: 0 });
    expect(exhausted.exhausted).toBe(true);
    expect(summarizeEmberLiteQuota(exhausted).tone).toBe("danger");

    expect(buildEmberLiteProviderRequest({ endpointUrl: "https://lite.example.com/v1/chat/completions", bearerToken: "jwt-1" })).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://lite.example.com/v1",
      model: "ember-lite",
      apiKey: "jwt-1",
    });
  });
});
