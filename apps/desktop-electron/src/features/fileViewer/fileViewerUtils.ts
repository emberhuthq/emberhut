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
