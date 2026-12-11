// @vitest-environment node
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_CONTENT_SECURITY_POLICY,
  HTML_PREVIEW_CONTENT_SECURITY_POLICY,
  HTML_PREVIEW_PROTOCOL,
  isAppRequestAllowed,
  isHtmlPreviewUrl,
  isPlainTrafficHost,
} from "./netPolicy.ts";

function metaCsp(): string {
  const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const match = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html);
  if (!match?.[1]) throw new Error("index.html has no CSP meta tag");
  return match[1];
}

function directive(policy: string, name: string): string[] {
  const found = policy
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .find(([n]) => n === name);
  return found ? found.slice(1) : [];
}

describe("app content security policy", () => {
  it("index.html's meta tag is the same policy the main process sends as a header", () => {
    expect(metaCsp()).toBe(APP_CONTENT_SECURITY_POLICY);
  });

  it("lets the app reach a hut over plain http and ws, allows isolated preview frames, and keeps main scripts strictly self", () => {
    // A sealed Home (opensecond-home:) is served by the main process: the app's calls, images and media reach it too.
    expect(directive(APP_CONTENT_SECURITY_POLICY, "connect-src")).toEqual(["'self'", "http:", "https:", "ws:", "wss:", "opensecond-home:"]);
    expect(directive(APP_CONTENT_SECURITY_POLICY, "img-src")).toContain("http:");
    expect(directive(APP_CONTENT_SECURITY_POLICY, "img-src")).toContain("opensecond-home:");
    expect(directive(APP_CONTENT_SECURITY_POLICY, "media-src")).toContain("opensecond-home:");
    expect(directive(APP_CONTENT_SECURITY_POLICY, "script-src")).toEqual(["'self'"]);
    expect(directive(APP_CONTENT_SECURITY_POLICY, "frame-src")).toContain(HTML_PREVIEW_PROTOCOL);
    expect(directive(APP_CONTENT_SECURITY_POLICY, "object-src")).toEqual(["'none'"]);
  });

  it("locks down the isolated HTML preview protocol CSP while enabling self-contained inline scripts and styles", () => {
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "default-src")).toEqual(["'none'"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "script-src")).toEqual(["'unsafe-inline'"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "style-src")).toEqual(["'unsafe-inline'"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "img-src")).toEqual(["data:", "blob:"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "font-src")).toEqual(["data:"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "media-src")).toEqual(["data:", "blob:"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "connect-src")).toEqual(["'none'"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "form-action")).toEqual(["'none'"]);
    expect(directive(HTML_PREVIEW_CONTENT_SECURITY_POLICY, "base-uri")).toEqual(["'none'"]);
  });
});

describe("plain traffic from the app window", () => {
  it("goes to loopback, private and local hosts", () => {
    for (const url of [
      "http://127.0.0.1:8787/api/rooms",
      "http://localhost:5173/",
      "http://10.0.0.5:8787/api/tasks",
      "http://172.16.0.5/",
      "http://192.168.1.10:8787/api/events",
      "http://100.64.0.5:8787/api/tasks",
      "http://hut.local:8787/",
      "http://[::1]:8787/",
      "http://[fd7a:115c:a1e0::1]:8787/",
      "http://[::ffff:192.168.1.11]:8787/",
      "ws://100.64.0.5:8787/api/live",
    ]) {
      expect(isAppRequestAllowed(url), url).toBe(true);
    }
  });

  it("doesn't go to a public host", () => {
    for (const url of [
      "http://8.8.8.8/",
      "http://172.32.0.1/",
      "http://100.128.0.1/",
      "http://100.63.255.255/",
      "http://192.169.0.1/",
      "http://example.com/",
      "http://localhost.example.com/",
      "http://hut.local.example.com/",
      "http://[2001:db8::1]/",
      "http://[::ffff:8.8.8.8]/",
      "ws://example.com/live",
      "not a url",
    ]) {
      expect(isAppRequestAllowed(url), url).toBe(false);
    }
  });

  it("leaves encrypted and in-app requests alone", () => {
    for (const url of [
      "https://example.com/",
      "wss://example.com/live",
      "file:///app/index.html",
      "data:image/png;base64,AA==",
      "blob:file:///abc",
      "opensecond-preview://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/index.html",
    ]) {
      expect(isAppRequestAllowed(url), url).toBe(true);
    }
  });

  it("recognizes isolated HTML preview URLs only by the preview protocol", () => {
    expect(isHtmlPreviewUrl("opensecond-preview://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/index.html")).toBe(true);
    expect(isHtmlPreviewUrl("http://127.0.0.1:8787/")).toBe(false);
    expect(isHtmlPreviewUrl("https://example.com/")).toBe(false);
    expect(isHtmlPreviewUrl("file:///app/index.html")).toBe(false);
    expect(isHtmlPreviewUrl("data:text/html,<h1>hi</h1>")).toBe(false);
    expect(isHtmlPreviewUrl("blob:file:///abc")).toBe(false);
    expect(isHtmlPreviewUrl("not a url")).toBe(false);
  });

  it("matches the server's rule for a hut's host name", () => {
    expect(isPlainTrafficHost("LOCALHOST")).toBe(true);
    expect(isPlainTrafficHost("Hut.Local")).toBe(true);
    expect(isPlainTrafficHost("local")).toBe(false);
    expect(isPlainTrafficHost("0.0.0.0")).toBe(false);
  });
});
