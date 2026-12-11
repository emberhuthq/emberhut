// @vitest-environment node
import { describe, expect, it } from "vitest";
import { HTML_PREVIEW_CONTENT_SECURITY_POLICY } from "../src/shared/netPolicy.ts";
import { extractPreviewTokenFromUrl, handleHtmlPreviewRequest, HtmlPreviewStore } from "./htmlPreview.ts";

describe("HtmlPreviewStore", () => {
  it("registers HTML under a random hex token URL and releases it cleanly", () => {
    const store = new HtmlPreviewStore();
    const html = "<!doctype html><html><body><script>window.__ok = true;</script></body></html>";
    const registration = store.register(html);

    expect(registration.token).toMatch(/^[0-9a-f]{32}$/);
    expect(registration.url).toBe(`opensecond-preview://${registration.token}/index.html`);
    expect(store.size).toBe(1);
    expect(store.byteSize).toBe(Buffer.byteLength(html, "utf8"));
    expect(store.get(registration.token)).toBe(html);

    expect(store.release(registration.token)).toBe(true);
    expect(store.size).toBe(0);
    expect(store.byteSize).toBe(0);
    expect(store.get(registration.token)).toBeNull();
    expect(store.release(registration.token)).toBe(false);
    expect(store.release("../bad-token")).toBe(false);
  });

  it("rejects non-string or oversized HTML payloads", () => {
    const store = new HtmlPreviewStore({ maxItemBytes: 32 });
    expect(() => store.register(123 as unknown as string)).toThrow("must be a string");
    expect(() => store.register("a".repeat(33))).toThrow("32 byte limit");
  });

  it("enforces bounded entry count and total byte capacity by evicting oldest entries", () => {
    let seq = 0;
    const store = new HtmlPreviewStore({
      maxEntries: 2,
      maxTotalBytes: 24,
      maxItemBytes: 24,
      generateToken: () => {
        seq += 1;
        return seq.toString(16).padStart(16, "0");
      },
    });

    const first = store.register("0123456789ab"); // 12 bytes
    const second = store.register("abcdefghijkl"); // 12 bytes (total 24)
    expect(store.size).toBe(2);
    expect(store.byteSize).toBe(24);

    // Adding 14 bytes exceeds 24-byte cap, evicting oldest (first)
    const third = store.register("zzzzzzzzzzzzzz"); // 14 bytes -> evicts first and second? 12+14=26>24 -> evicts both!
    expect(store.get(first.token)).toBeNull();
    expect(store.get(second.token)).toBeNull();
    expect(store.get(third.token)).toBe("zzzzzzzzzzzzzz");
    expect(store.size).toBe(1);
    expect(store.byteSize).toBe(14);

    // Adding small entries up to maxEntries=2 evicts oldest when 3rd arrives
    const fourth = store.register("small");
    expect(store.size).toBe(2);
    const fifth = store.register("tiny");
    expect(store.get(third.token)).toBeNull();
    expect(store.get(fourth.token)).toBe("small");
    expect(store.get(fifth.token)).toBe("tiny");

    store.clear();
    expect(store.size).toBe(0);
    expect(store.byteSize).toBe(0);
  });
});

describe("extractPreviewTokenFromUrl", () => {
  it("accepts canonical preview URLs with optional hash or query and rejects malformed paths", () => {
    const token = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}/index.html`)).toBe(token);
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token.toUpperCase()}/index.html#stage`)).toBe(token);
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}/index.html?view=1`)).toBe(token);

    expect(extractPreviewTokenFromUrl(`https://${token}/index.html`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}/favicon.ico`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}/../etc/passwd`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}/`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://user:pass@${token}/index.html`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://${token}:8080/index.html`)).toBeNull();
    expect(extractPreviewTokenFromUrl(`opensecond-preview://short/index.html`)).toBeNull();
    expect(extractPreviewTokenFromUrl("not a url")).toBeNull();
  });
});

describe("handleHtmlPreviewRequest", () => {
  it("serves registered HTML with isolated CSP and security headers, and fails closed otherwise", async () => {
    const store = new HtmlPreviewStore();
    const html =
      "<!doctype html><html><body><main id='stage'></main><script>document.getElementById('stage').textContent='ok'</script></body></html>";
    const { url, token } = store.register(html);

    const okRes = handleHtmlPreviewRequest(store, { url, method: "GET" });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(okRes.headers.get("content-security-policy")).toBe(HTML_PREVIEW_CONTENT_SECURITY_POLICY);
    expect(okRes.headers.get("cache-control")).toBe("no-store");
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(okRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await okRes.text()).toBe(html);

    const headRes = handleHtmlPreviewRequest(store, { url, method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-security-policy")).toBe(HTML_PREVIEW_CONTENT_SECURITY_POLICY);
    expect(await headRes.text()).toBe("");

    const postRes = handleHtmlPreviewRequest(store, { url, method: "POST" });
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get("content-security-policy")).toBe(HTML_PREVIEW_CONTENT_SECURITY_POLICY);
    expect(postRes.headers.get("x-content-type-options")).toBe("nosniff");

    const badPathRes = handleHtmlPreviewRequest(store, { url: `opensecond-preview://${token}/secret.js`, method: "GET" });
    expect(badPathRes.status).toBe(404);
    expect(badPathRes.headers.get("content-security-policy")).toBe(HTML_PREVIEW_CONTENT_SECURITY_POLICY);

    store.release(token);
    const releasedRes = handleHtmlPreviewRequest(store, { url, method: "GET" });
    expect(releasedRes.status).toBe(404);
    expect(releasedRes.headers.get("cache-control")).toBe("no-store");
  });
});
