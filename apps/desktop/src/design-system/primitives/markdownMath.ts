import katex from "katex";
import { Marked, type Token, type TokenizerExtension } from "marked";

export interface MathBlockToken {
  type: "mathBlock";
  raw: string;
  text: string;
  displayMode: true;
}

export interface MathInlineToken {
  type: "mathInline";
  raw: string;
  text: string;
  displayMode: boolean;
}

export interface MathMatch {
  raw: string;
  text: string;
  displayMode: boolean;
}

const ASCII_ALNUM_RE = /[A-Za-z0-9]/;
const DIGIT_RE = /[0-9]/;
const WHITESPACE_RE = /\s/;
const BLOCK_MATH_START_RE = /^ {0,3}(?:\$\$|\\\[)/m;
const BLOCK_MATH_OPEN_RE = /^ {0,3}(\$\$|\\\[)/;
const TRAILING_WS_LINE_RE = /^[ \t]*(?:\r?\n|$)/;

const SVG_NS = "http://www.w3.org/2000/svg";
const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

const ALLOWED_HTML_TAGS = new Set(["span", "div"]);

const ALLOWED_SVG_TAGS = new Set(["svg", "path", "line", "rect", "g"]);

const ALLOWED_MATHML_TAGS = new Set([
  "math",
  "semantics",
  "mrow",
  "mi",
  "mn",
  "mo",
  "msup",
  "msub",
  "msubsup",
  "mfrac",
  "msqrt",
  "mroot",
  "mtable",
  "mtr",
  "mtd",
  "mtext",
  "mspace",
  "mover",
  "munder",
  "munderover",
  "mpadded",
  "mstyle",
  "menclose",
  "mfenced",
  "annotation",
]);

const DROP_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "foreignobject",
  "use",
  "animate",
  "set",
  "template",
  "noscript",
  "link",
  "meta",
  "form",
  "input",
  "textarea",
  "button",
  "a",
  "img",
  "video",
  "audio",
]);

const ALLOWED_ATTRS = new Map<string, string>([
  ["class", "class"],
  ["style", "style"],
  ["aria-hidden", "aria-hidden"],
  ["title", "title"],
  ["xmlns", "xmlns"],
  ["display", "display"],
  ["encoding", "encoding"],
  ["mathvariant", "mathvariant"],
  ["mathcolor", "mathcolor"],
  ["mathsize", "mathsize"],
  ["mathbackground", "mathbackground"],
  ["stretchy", "stretchy"],
  ["fence", "fence"],
  ["separator", "separator"],
  ["lspace", "lspace"],
  ["rspace", "rspace"],
  ["linethickness", "linethickness"],
  ["columnalign", "columnalign"],
  ["rowspacing", "rowspacing"],
  ["columnspacing", "columnspacing"],
  ["rowlines", "rowlines"],
  ["columnlines", "columnlines"],
  ["frame", "frame"],
  ["framespacing", "framespacing"],
  ["scriptlevel", "scriptlevel"],
  ["displaystyle", "displaystyle"],
  ["width", "width"],
  ["height", "height"],
  ["depth", "depth"],
  ["lquote", "lquote"],
  ["rquote", "rquote"],
  ["accent", "accent"],
  ["accentunder", "accentunder"],
  ["symmetric", "symmetric"],
  ["maxsize", "maxsize"],
  ["minsize", "minsize"],
  ["movablelimits", "movablelimits"],
  ["largeop", "largeop"],
  ["voffset", "voffset"],
  ["notation", "notation"],
  ["open", "open"],
  ["close", "close"],
  ["separators", "separators"],
  ["columnspan", "columnspan"],
  ["rowspan", "rowspan"],
  ["viewbox", "viewBox"],
  ["preserveaspectratio", "preserveAspectRatio"],
  ["d", "d"],
  ["x", "x"],
  ["y", "y"],
  ["x1", "x1"],
  ["y1", "y1"],
  ["x2", "x2"],
  ["y2", "y2"],
  ["stroke", "stroke"],
  ["stroke-width", "stroke-width"],
  ["fill", "fill"],
]);

const ALLOWED_STYLE_PROPS = new Set([
  "height",
  "min-height",
  "max-height",
  "width",
  "min-width",
  "max-width",
  "top",
  "bottom",
  "left",
  "right",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border",
  "border-width",
  "border-style",
  "border-color",
  "border-top",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "border-right",
  "border-right-width",
  "border-right-style",
  "border-right-color",
  "border-bottom",
  "border-bottom-width",
  "border-bottom-style",
  "border-bottom-color",
  "border-left",
  "border-left-width",
  "border-left-style",
  "border-left-color",
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "font-style",
  "vertical-align",
  "position",
  "display",
  "transform",
  "opacity",
  "line-height",
  "text-align",
]);

const UNSAFE_STYLE_VALUE_RE = /url\s*\(|expression\s*\(|@import|javascript:|vbscript:|-moz-binding|behavior\s*:/i;
const UNSAFE_ATTR_VALUE_RE = /javascript:|vbscript:|data:/i;

const MAX_CACHE_ENTRIES = 256;
const mathHtmlCache = new Map<string, { html: string; fallback: boolean }>();

/** Counts consecutive backslashes immediately preceding `index`. */
export function countPrecedingBackslashes(src: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && src[i] === "\\"; i -= 1) {
    count += 1;
  }
  return count;
}

function findClosingBackticks(src: string, afterOpen: number, tickCount: number): number {
  let i = afterOpen;
  while (i < src.length) {
    if (src[i] === "`") {
      let run = 0;
      while (i + run < src.length && src[i + run] === "`") {
        run += 1;
      }
      if (run === tickCount) return i + run;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

/**
 * Matches inline or embedded display math at `pos` while enforcing strict Pandoc/KaTeX
 * currency boundaries, single-line `$...$` scoping, and unclosed-delimiter streaming safety.
 */
export function matchInlineMathAt(src: string, pos: number, prevChar: string): MathMatch | null {
  if (pos >= src.length) return null;
  if (countPrecedingBackslashes(src, pos) % 2 !== 0) return null;

  // 1. Display math $$...$$
  if (src.startsWith("$$", pos)) {
    let j = pos + 2;
    while (j < src.length) {
      if (src[j] === "\\") {
        j += 2;
        continue;
      }
      if (src.startsWith("$$", j)) {
        const inner = src.slice(pos + 2, j);
        if (inner.trim().length === 0) return null;
        return {
          raw: src.slice(pos, j + 2),
          text: inner.trim(),
          displayMode: true,
        };
      }
      j += 1;
    }
    return null;
  }

  // 2. Display math \[...\]
  if (src.startsWith("\\[", pos)) {
    let j = pos + 2;
    while (j < src.length) {
      if (src[j] === "\\") {
        if (src[j + 1] === "]") {
          const inner = src.slice(pos + 2, j);
          if (inner.trim().length === 0) return null;
          return {
            raw: src.slice(pos, j + 2),
            text: inner.trim(),
            displayMode: true,
          };
        }
        j += 2;
        continue;
      }
      j += 1;
    }
    return null;
  }

  // 3. Inline math \(...\)
  if (src.startsWith("\\(", pos)) {
    let j = pos + 2;
    while (j < src.length) {
      if (src[j] === "\n" && src[j + 1] === "\n") return null;
      if (src[j] === "\\") {
        if (src[j + 1] === ")") {
          const inner = src.slice(pos + 2, j);
          if (inner.trim().length === 0) return null;
          return {
            raw: src.slice(pos, j + 2),
            text: inner,
            displayMode: false,
          };
        }
        j += 2;
        continue;
      }
      j += 1;
    }
    return null;
  }

  // 4. Inline math $...$ with strict currency protection
  if (src[pos] !== "$" || src[pos + 1] === "$" || prevChar === "$") return null;
  if (prevChar !== "" && ASCII_ALNUM_RE.test(prevChar)) return null;

  const afterOpen = src[pos + 1];
  if (afterOpen === undefined || WHITESPACE_RE.test(afterOpen)) return null;

  let j = pos + 1;
  while (j < src.length) {
    const ch = src[j]!;
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "`") {
      return null;
    }
    if (ch === "$") {
      // Never scan past the first unescaped `$` so currency values cannot pair with later math.
      if (src[j + 1] === "$") return null;
      if (j === pos + 1) return null;
      const beforeClose = src[j - 1]!;
      if (WHITESPACE_RE.test(beforeClose)) return null;
      const afterClose = src[j + 1] ?? "";
      if (afterClose !== "" && DIGIT_RE.test(afterClose)) return null;
      const inner = src.slice(pos + 1, j);
      if (inner.trim().length === 0) return null;
      return {
        raw: src.slice(pos, j + 1),
        text: inner,
        displayMode: false,
      };
    }
    j += 1;
  }

  return null;
}

/** Finds the byte index of the next valid inline math expression outside inline codespans. */
export function findNextInlineMathIndex(src: string): number | undefined {
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "`" && countPrecedingBackslashes(src, i) % 2 === 0) {
      let run = 0;
      while (i + run < src.length && src[i + run] === "`") {
        run += 1;
      }
      const closeEnd = findClosingBackticks(src, i + run, run);
      if (closeEnd !== -1) {
        i = closeEnd;
        continue;
      }
      i += run;
      continue;
    }

    if (ch === "$" || (ch === "\\" && (src[i + 1] === "(" || src[i + 1] === "["))) {
      const prev = i > 0 ? src[i - 1]! : "";
      if (matchInlineMathAt(src, i, prev) !== null) {
        return i;
      }
    }

    if (ch === "\\") {
      i += 2;
      continue;
    }

    i += 1;
  }
  return undefined;
}

/** Masks valid inline math spans (outside codespans) with safe ASCII so `_`, `*`, `~` never split math. */
function maskInlineMathForEmphasis(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "`" && countPrecedingBackslashes(src, i) % 2 === 0) {
      let run = 0;
      while (i + run < src.length && src[i + run] === "`") {
        run += 1;
      }
      const closeEnd = findClosingBackticks(src, i + run, run);
      if (closeEnd !== -1) {
        out += src.slice(i, closeEnd);
        i = closeEnd;
        continue;
      }
      out += src.slice(i, i + run);
      i += run;
      continue;
    }

    if (ch === "$" || (ch === "\\" && (src[i + 1] === "(" || src[i + 1] === "["))) {
      const prev = i > 0 ? src[i - 1]! : "";
      const matched = matchInlineMathAt(src, i, prev);
      if (matched) {
        out += "a".repeat(matched.raw.length);
        i += matched.raw.length;
        continue;
      }
    }

    if (ch === "\\") {
      const step = Math.min(2, src.length - i);
      out += src.slice(i, i + step);
      i += step;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function matchBlockMath(src: string): MathBlockToken | undefined {
  const openMatch = BLOCK_MATH_OPEN_RE.exec(src);
  if (!openMatch) return undefined;

  const opener = openMatch[1]!;
  const openEnd = openMatch[0].length;
  const isBrackets = opener === "\\[";

  let j = openEnd;
  while (j < src.length) {
    if (src[j] === "\\") {
      if (isBrackets && src[j + 1] === "]") {
        const tailMatch = TRAILING_WS_LINE_RE.exec(src.slice(j + 2));
        if (!tailMatch) return undefined;
        const inner = src.slice(openEnd, j).trim();
        if (inner.length === 0) return undefined;
        return {
          type: "mathBlock",
          raw: src.slice(0, j + 2 + tailMatch[0].length),
          text: inner,
          displayMode: true,
        };
      }
      j += 2;
      continue;
    }

    if (!isBrackets && src.startsWith("$$", j)) {
      const tailMatch = TRAILING_WS_LINE_RE.exec(src.slice(j + 2));
      if (!tailMatch) return undefined;
      const inner = src.slice(openEnd, j).trim();
      if (inner.length === 0) return undefined;
      return {
        type: "mathBlock",
        raw: src.slice(0, j + 2 + tailMatch[0].length),
        text: inner,
        displayMode: true,
      };
    }

    j += 1;
  }

  return undefined;
}

const mathBlockExtension: TokenizerExtension = {
  name: "mathBlock",
  level: "block",
  start(src: string) {
    const match = BLOCK_MATH_START_RE.exec(src);
    return match ? match.index : undefined;
  },
  tokenizer(src: string) {
    return matchBlockMath(src);
  },
};

const mathInlineExtension: TokenizerExtension = {
  name: "mathInline",
  level: "inline",
  start(src: string) {
    return findNextInlineMathIndex(src);
  },
  tokenizer(src: string, tokens: Token[]) {
    const prevToken = tokens.at(-1);
    const prevRaw = prevToken && "raw" in prevToken && typeof prevToken.raw === "string" ? prevToken.raw : "";
    const prevChar = prevRaw.slice(-1);
    const matched = matchInlineMathAt(src, 0, prevChar);
    if (!matched) return undefined;
    const token: MathInlineToken = {
      type: "mathInline",
      raw: matched.raw,
      text: matched.text,
      displayMode: matched.displayMode,
    };
    return token;
  },
};

/** Isolated GFM + math lexer instance so global `marked` defaults remain untouched. */
export const markdownLexer = new Marked({ gfm: true, breaks: true });
markdownLexer.use({
  extensions: [mathBlockExtension, mathInlineExtension],
  hooks: {
    emStrongMask(src: string) {
      return maskInlineMathForEmphasis(src);
    },
  },
});

function sanitizeStyle(rawStyle: string): string {
  const safeDecls: string[] = [];
  for (const decl of rawStyle.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!prop || !val) continue;
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (UNSAFE_STYLE_VALUE_RE.test(val)) continue;
    safeDecls.push(`${prop}:${val}`);
  }
  return safeDecls.join(";");
}

function createAllowedElement(doc: Document, lowerTag: string): Element | null {
  if (ALLOWED_HTML_TAGS.has(lowerTag)) return doc.createElement(lowerTag);
  if (ALLOWED_SVG_TAGS.has(lowerTag)) return doc.createElementNS(SVG_NS, lowerTag);
  if (ALLOWED_MATHML_TAGS.has(lowerTag)) return doc.createElementNS(MATHML_NS, lowerTag);
  return null;
}

function sanitizeChildNodes(sourceParent: Node, targetParent: Node, doc: Document): void {
  for (const child of Array.from(sourceParent.childNodes)) {
    if (child.nodeType === 3) {
      targetParent.appendChild(doc.createTextNode(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== 1) continue;

    const el = child as Element;
    const lowerTag = el.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(lowerTag)) continue;

    const cleanEl = createAllowedElement(doc, lowerTag);
    if (!cleanEl) {
      sanitizeChildNodes(el, targetParent, doc);
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const lowerAttr = attr.name.toLowerCase();
      if (
        lowerAttr.startsWith("on") ||
        lowerAttr === "href" ||
        lowerAttr === "xlink:href" ||
        lowerAttr === "src" ||
        lowerAttr === "srcdoc"
      ) {
        continue;
      }
      const canonicalAttr = ALLOWED_ATTRS.get(lowerAttr);
      if (!canonicalAttr) continue;
      if (lowerAttr === "style") {
        const cleanStyle = sanitizeStyle(attr.value);
        if (cleanStyle) cleanEl.setAttribute("style", cleanStyle);
        continue;
      }
      if (UNSAFE_ATTR_VALUE_RE.test(attr.value)) continue;
      cleanEl.setAttribute(canonicalAttr, attr.value);
    }

    sanitizeChildNodes(el, cleanEl, doc);
    targetParent.appendChild(cleanEl);
  }
}

/**
 * Defense-in-depth DOM allowlist sanitizer over KaTeX output.
 * Never returns raw markup if DOMParser is unavailable or if unsafe elements leak.
 */
export function sanitizeKatexHtml(rawHtml: string): string {
  if (!rawHtml || typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const container = doc.createElement("div");
  sanitizeChildNodes(doc.body, container, doc);
  return container.innerHTML;
}

/**
 * Renders LaTeX math offline via KaTeX with `trust: false`, `throwOnError: false`,
 * and DOM allowlist sanitization, caching recent expressions.
 */
export function renderMathToSafeHtml(latex: string, displayMode: boolean): { html: string; fallback: boolean } {
  const cacheKey = `${displayMode ? "D" : "I"}:${latex}`;
  const cached = mathHtmlCache.get(cacheKey);
  if (cached) return cached;

  let result: { html: string; fallback: boolean };
  try {
    const rawHtml = katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: "ignore",
      errorColor: "currentColor",
      maxSize: 10,
      maxExpand: 1000,
      output: "htmlAndMathml",
    });
    const sanitized = sanitizeKatexHtml(rawHtml);
    result = sanitized ? { html: sanitized, fallback: false } : { html: "", fallback: true };
  } catch {
    result = { html: "", fallback: true };
  }

  if (mathHtmlCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = mathHtmlCache.keys().next().value;
    if (oldestKey !== undefined) mathHtmlCache.delete(oldestKey);
  }
  mathHtmlCache.set(cacheKey, result);
  return result;
}
