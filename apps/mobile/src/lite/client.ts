import { reasonOf } from "@/api/errors";
import { readJson, timeoutSignal, type Fetch } from "@/api/fetch";
import { EMBER_LITE_MODEL } from "@/config/lite";

export type LiteErrorKind = "auth" | "rateLimit" | "network" | "server";

/** Error returned by the stateless Ember Lite completions client. */
export class LiteError extends Error {
  constructor(
    readonly kind: LiteErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LiteError";
  }
}

export type LiteRole = "user" | "assistant";

export interface LiteMessageInput {
  role: LiteRole;
  content: string;
}

export const EMBER_LITE_SYSTEM_PROMPT =
  "You are Ember Lite, OpenSecond's fast mobile assistant. Your user's Home computer is offline or not linked yet, " +
  "so you have no access to local files, tools, calendar, email, or background tasks right now. Be concise, helpful, " +
  "and honest about that limit, and remind them they can capture notes or tasks to sync when Home is online.";

const MAX_LITE_HISTORY = 16;

export interface LiteClientDeps {
  url: string;
  fetch: Fetch;
  getToken: () => Promise<string | null>;
  timeoutMs?: number;
}

export interface LiteClient {
  complete: (history: readonly LiteMessageInput[], signal?: AbortSignal) => Promise<string>;
}

/** Extracts text from an OpenAI-compatible chat completion response body. */
export function extractCompletionText(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0];
  if (typeof first !== "object" || first === null) return null;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) return null;
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) =>
        typeof part === "object" && part !== null && typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : "",
      )
      .join("")
      .trim();
    return joined === "" ? null : joined;
  }
  return null;
}

function errorDetail(body: unknown): string | undefined {
  const flat = reasonOf(body);
  if (flat) return flat;
  if (typeof body !== "object" || body === null) return undefined;
  const err = (body as { error?: unknown }).error;
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim() !== "") return msg.trim();
  }
  if (typeof (body as { message?: unknown }).message === "string") {
    const msg = (body as { message: string }).message.trim();
    if (msg !== "") return msg;
  }
  return undefined;
}

/** Creates a stateless chat-completions client targeting `OPENSECOND_LITE_URL` with Clerk Bearer JWT auth. */
export function createLiteClient({ url, fetch, getToken, timeoutMs = 30_000 }: LiteClientDeps): LiteClient {
  return {
    async complete(history, outerSignal) {
      const token = await getToken();
      if (!token || token.trim() === "") {
        throw new LiteError("auth", "Sign in to your opensecond.ai account to chat with Ember Lite.");
      }

      const recent = history
        .filter((m) => m.content.trim() !== "")
        .slice(-MAX_LITE_HISTORY)
        .map((m) => ({ role: m.role, content: m.content.trim() }));

      const timeout = timeoutSignal(timeoutMs, outerSignal);
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${token.trim()}`,
          },
          body: JSON.stringify({
            model: EMBER_LITE_MODEL,
            messages: [{ role: "system", content: EMBER_LITE_SYSTEM_PROMPT }, ...recent],
            stream: false,
          }),
          signal: timeout.signal,
        });
      } catch {
        throw new LiteError("network", "Can't reach Ember Lite. Check your connection.");
      } finally {
        timeout.done();
      }

      const body = await readJson(response);
      if (!response.ok) {
        const detail = errorDetail(body);
        if (response.status === 401 || response.status === 403) {
          throw new LiteError("auth", detail ?? "Sign in to your opensecond.ai account to use Ember Lite.", response.status);
        }
        if (response.status === 429) {
          throw new LiteError("rateLimit", detail ?? "Ember Lite is busy right now. Try again in a moment.", response.status);
        }
        if (response.status >= 500) {
          throw new LiteError("server", detail ?? "Ember Lite is temporarily unavailable.", response.status);
        }
        throw new LiteError("server", detail ?? `Ember Lite failed (${response.status}).`, response.status);
      }

      const text = extractCompletionText(body);
      if (text === null) {
        throw new LiteError("server", "Ember Lite sent an empty reply.", response.status);
      }
      return text;
    },
  };
}
