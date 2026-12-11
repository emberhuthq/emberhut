import crypto from "node:crypto";
import type { HtmlPreviewRegistration } from "../src/shared/ipc.ts";
import { HTML_PREVIEW_CONTENT_SECURITY_POLICY, HTML_PREVIEW_PROTOCOL, HTML_PREVIEW_SCHEME } from "../src/shared/netPolicy.ts";

/** Upper bound for a single HTML document registered for preview (20 MiB). */
export const MAX_HTML_PREVIEW_BYTES = 20 * 1024 * 1024;
/** Maximum concurrent HTML previews held in memory before oldest eviction. */
export const MAX_HTML_PREVIEW_ENTRIES = 16;
/** Aggregate memory cap across all active HTML preview entries (48 MiB). */
export const MAX_HTML_PREVIEW_TOTAL_BYTES = 48 * 1024 * 1024;
/** Canonical path served on each ephemeral `opensecond-preview://<token>` origin. */
export const HTML_PREVIEW_INDEX_PATH = "/index.html";

const PREVIEW_TOKEN_RE = /^[0-9a-f]{16,64}$/;

export interface HtmlPreviewStoreOptions {
  maxEntries?: number;
  maxItemBytes?: number;
  maxTotalBytes?: number;
  generateToken?: () => string;
}

/** Bounded in-memory store mapping opaque per-render tokens to HTML documents served on isolated origins. */
export class HtmlPreviewStore {
  private readonly entries = new Map<string, { html: string; bytes: number }>();
  private readonly maxEntries: number;
  private readonly maxItemBytes: number;
  private readonly maxTotalBytes: number;
  private readonly generateToken: () => string;
  private totalBytes = 0;

  constructor(options: HtmlPreviewStoreOptions = {}) {
    this.maxEntries = options.maxEntries ?? MAX_HTML_PREVIEW_ENTRIES;
    this.maxItemBytes = options.maxItemBytes ?? MAX_HTML_PREVIEW_BYTES;
    this.maxTotalBytes = options.maxTotalBytes ?? MAX_HTML_PREVIEW_TOTAL_BYTES;
    this.generateToken = options.generateToken ?? (() => crypto.randomBytes(16).toString("hex"));
  }

  get size(): number {
    return this.entries.size;
  }

  get byteSize(): number {
    return this.totalBytes;
  }

  /** Stores an HTML document under a fresh capability token, evicting oldest entries when capacity is reached. */
  register(html: string): HtmlPreviewRegistration {
    if (typeof html !== "string") {
      throw new Error("HTML preview content must be a string.");
    }
    const bytes = Buffer.byteLength(html, "utf8");
    if (bytes > this.maxItemBytes) {
      throw new Error(`HTML preview content exceeds ${this.maxItemBytes} byte limit.`);
    }

    while (this.entries.size >= this.maxEntries || (this.entries.size > 0 && this.totalBytes + bytes > this.maxTotalBytes)) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.release(oldest.value);
    }

    let token = "";
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate = this.generateToken();
      if (PREVIEW_TOKEN_RE.test(candidate) && !this.entries.has(candidate)) {
        token = candidate;
        break;
      }
    }
    if (!token) {
      throw new Error("Could not allocate a unique HTML preview token.");
    }

    this.entries.set(token, { html, bytes });
    this.totalBytes += bytes;
    return {
      token,
      url: `${HTML_PREVIEW_SCHEME}://${token}${HTML_PREVIEW_INDEX_PATH}`,
    };
  }

  /** Returns stored HTML for a valid token, or `null` if unknown or released. */
  get(token: string): string | null {
    if (!PREVIEW_TOKEN_RE.test(token)) return null;
    return this.entries.get(token)?.html ?? null;
  }

  /** Releases a previously registered HTML preview entry. */
  release(token: string): boolean {
    if (!PREVIEW_TOKEN_RE.test(token)) return false;
    const existing = this.entries.get(token);
    if (!existing) return false;
    this.entries.delete(token);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
    return true;
  }

  /** Drops all active HTML preview entries and resets memory accounting. */
  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }
}

/** Validates and extracts the opaque preview token from an `opensecond-preview://<token>/index.html` URL. */
export function extractPreviewTokenFromUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== HTML_PREVIEW_PROTOCOL) return null;
  if (parsed.pathname !== HTML_PREVIEW_INDEX_PATH) return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  return PREVIEW_TOKEN_RE.test(host) ? host : null;
}

/** Serves an isolated preview response locked down by `HTML_PREVIEW_CONTENT_SECURITY_POLICY`. */
export function handleHtmlPreviewRequest(store: HtmlPreviewStore, request: { url: string; method?: string }): Response {
  const baseHeaders = {
    "Content-Security-Policy": HTML_PREVIEW_CONTENT_SECURITY_POLICY,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  const method = (request.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: {
        ...baseHeaders,
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  const token = extractPreviewTokenFromUrl(request.url);
  const html = token ? store.get(token) : null;
  if (html === null) {
    return new Response("Preview not found", {
      status: 404,
      headers: {
        ...baseHeaders,
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  return new Response(method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}
