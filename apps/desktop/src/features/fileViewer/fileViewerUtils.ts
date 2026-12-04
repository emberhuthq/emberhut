export const VIEWER_TEXT_MAX_CHARS = 1024 * 1024;
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 6.0;

export type SyntaxTokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "type";

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

const KEYWORDS = new Set([
  "import",
  "export",
  "from",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "async",
  "await",
  "type",
  "interface",
  "enum",
  "class",
  "extends",
  "implements",
  "new",
  "try",
  "catch",
  "finally",
  "throw",
  "fn",
  "pub",
  "struct",
  "impl",
  "def",
  "true",
  "false",
  "null",
  "undefined",
]);

const TOKEN_RE =
  /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Z][A-Za-z0-9_]*\b|\b[a-z_][A-Za-z0-9_]*\b)/g;

/** Lightweight pure-TypeScript syntax tokenizer using semantic CSS token styling (zero hardcoded hex). */
export function tokenizeCodeLine(line: string): SyntaxToken[] {
  const out: SyntaxToken[] = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      out.push({ kind: "plain", text: line.slice(lastIndex, match.index) });
    }
    const token = match[0];
    let kind: SyntaxTokenKind = "plain";
    if (token.startsWith("//") || token.startsWith("#")) kind = "comment";
    else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) kind = "string";
    else if (/^\d/.test(token)) kind = "number";
    else if (KEYWORDS.has(token)) kind = "keyword";
    else if (/^[A-Z]/.test(token)) kind = "type";

    out.push({ kind, text: token });
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    out.push({ kind: "plain", text: line.slice(lastIndex) });
  }
  return out.length > 0 ? out : [{ kind: "plain", text: "" }];
}

export function clampZoom(next: number, minZoom = ZOOM_MIN): number {
  return Math.max(minZoom, Math.min(ZOOM_MAX, Number(next.toFixed(2))));
}

export function truncateForViewer(raw: string): { text: string; truncated: boolean } {
  if (raw.length <= VIEWER_TEXT_MAX_CHARS) {
    return { text: raw, truncated: false };
  }
  return { text: raw.slice(0, VIEWER_TEXT_MAX_CHARS), truncated: true };
}

/** Injects a `color-scheme` style tag without displacing a leading `<!doctype html>` into Quirks Mode. */
export function injectColorSchemeStyle(rawHtml: string, scheme: "light" | "dark"): string {
  const schemeStyle = `<style>:root{color-scheme:${scheme};}</style>`;
  if (/<head\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head\b[^>]*>/i, (match) => `${match}${schemeStyle}`);
  }
  if (/<html\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${schemeStyle}</head>`);
  }
  if (/<!doctype\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<!doctype\b[^>]*>/i, (match) => `${match}${schemeStyle}`);
  }
  return `${schemeStyle}${rawHtml}`;
}

/** Infers a standard MIME type from a filename or URL for saving and previewing attachments. */
export function inferFileMimeType(name: string): string {
  const clean = name.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  if (clean.endsWith(".pdf")) return "application/pdf";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".heic")) return "image/heic";
  if (clean.endsWith(".heif")) return "image/heif";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".mp4")) return "video/mp4";
  if (clean.endsWith(".webm")) return "video/webm";
  if (clean.endsWith(".zip")) return "application/zip";
  if (clean.endsWith(".html") || clean.endsWith(".htm")) return "text/html";
  if (clean.endsWith(".json")) return "application/json";
  if (clean.endsWith(".md")) return "text/markdown";
  return "application/octet-stream";
}

/** Encodes raw bytes to a base64 `data:` URL in fixed chunks to avoid call-stack overflow on large binaries. */
export function bytesToBase64DataUrl(input: ArrayBuffer | Uint8Array, mimeType: string): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const CHUNK_SIZE = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}
