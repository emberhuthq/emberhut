export type ExportFormat = "pdf" | "html" | "md";

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "head", "meta", "link", "iframe", "object", "embed"]);

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "ul",
]);

const HEADING_TAGS: Record<string, number> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};

/** Sanitizes a report title or filename into a cross-platform filename stem without `.html`/`.htm`. */
export function sanitizeExportStem(raw: string): string {
  const trimmed = raw.trim();
  const isPathOrHtml = /^(?:\/|[a-zA-Z]:[\\/])/.test(trimmed) || /\.html?$/i.test(trimmed);
  const leaf = isPathOrHtml ? (trimmed.split(/[\\/]/).pop() ?? trimmed) : trimmed;
  const withoutHtml = leaf.replace(/\.html?$/i, "");
  const replaced = Array.from(withoutHtml, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || '<>:"/\\|?*'.includes(ch) ? "-" : ch;
  }).join("");
  const collapsed = replaced
    .replace(/-{2,}/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 120)
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  return collapsed || "report";
}

/** Derives a sanitized export filename with the requested `.pdf`, `.html`, or `.md` extension. */
export function deriveExportFilename(title: string, format: ExportFormat): string {
  const stem = sanitizeExportStem(title);
  if (stem.toLowerCase().endsWith(`.${format}`)) {
    return stem;
  }
  return `${stem}.${format}`;
}

function longestBacktickRun(text: string): number {
  let max = 0;
  let current = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "`") {
      current += 1;
      if (current > max) max = current;
    } else {
      current = 0;
    }
  }
  return max;
}

function collapseInlineWhitespace(text: string): string {
  return text.replace(/[\t\r\n ]+/g, " ");
}

function escapeLinkDestination(href: string): string {
  return href.trim().replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function isSafeLinkHref(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return false;
  return !trimmed.startsWith("javascript:") && !trimmed.startsWith("vbscript:");
}

function wrapInlineMarker(raw: string, marker: string): string {
  if (!raw.trim()) return raw.length > 0 ? " " : "";
  const leading = raw.match(/^\s*/)?.[0] ?? "";
  const trailing = raw.match(/\s*$/)?.[0] ?? "";
  const inner = raw.trim();
  return `${leading}${marker}${inner}${marker}${trailing}`;
}

function extractSvgLabel(svg: Element, doc: Document): string {
  const titleText = svg.querySelector("title")?.textContent?.trim();
  if (titleText) return collapseInlineWhitespace(titleText);

  const ariaLabel = svg.getAttribute("aria-label")?.trim();
  if (ariaLabel) return collapseInlineWhitespace(ariaLabel);

  const descText = svg.querySelector("desc")?.textContent?.trim();
  if (descText) return collapseInlineWhitespace(descText);

  const labelledBy = svg.getAttribute("aria-labelledby")?.trim();
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() ?? "")
      .filter(Boolean);
    if (parts.length > 0) return collapseInlineWhitespace(parts.join(" "));
  }
  return "";
}

function detectCodeLanguage(pre: Element): string {
  const codeEl = pre.querySelector("code");
  for (const el of [codeEl, pre]) {
    if (!el) continue;
    const cls = el.getAttribute("class") ?? "";
    const match = /(?:^|\s)(?:language|lang)-([a-z0-9_+#.-]+)/i.exec(cls);
    if (match?.[1]) return match[1];
    const dataLang = (el.getAttribute("data-lang") ?? el.getAttribute("data-language") ?? "").trim();
    if (dataLang) return dataLang;
  }
  return "";
}

function extractPreText(node: Node): string {
  if (node.nodeType === 3) {
    return node.nodeValue ?? "";
  }
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return "";
  if (tag === "br") return "\n";
  let out = "";
  for (const child of Array.from(el.childNodes)) {
    out += extractPreText(child);
  }
  return out;
}

function renderInlineCode(el: Element): string {
  const raw = (el.textContent ?? "").replace(/\r?\n/g, " ");
  if (!raw) return "";
  const ticks = "`".repeat(longestBacktickRun(raw) + 1);
  const needsPadding = raw.startsWith("`") || raw.endsWith("`") || (raw.startsWith(" ") && raw.endsWith(" ") && raw.trim().length > 0);
  return needsPadding ? `${ticks} ${raw} ${ticks}` : `${ticks}${raw}${ticks}`;
}

function renderInlineNodes(nodes: readonly Node[], doc: Document, inTableCell = false): string {
  let out = "";
  for (const node of nodes) {
    out += renderInlineNode(node, doc, inTableCell);
  }
  return out;
}

function renderInlineNode(node: Node, doc: Document, inTableCell = false): string {
  if (node.nodeType === 3) {
    return collapseInlineWhitespace(node.nodeValue ?? "");
  }
  if (node.nodeType !== 1) return "";

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return "";

  if (tag === "br") {
    return inTableCell ? " " : "  \n";
  }
  if (inTableCell && BLOCK_TAGS.has(tag)) {
    const inner = renderInlineNodes(Array.from(el.childNodes), doc, true).trim();
    return inner ? ` ${inner} ` : " ";
  }
  if (tag === "svg") {
    const label = extractSvgLabel(el, doc);
    return label ? `[Diagram: ${label}]` : "[Diagram]";
  }
  if (tag === "img") {
    const src = (el.getAttribute("src") ?? "").trim();
    const alt = collapseInlineWhitespace((el.getAttribute("alt") ?? "").trim());
    if (src.toLowerCase().startsWith("data:")) {
      return alt ? `[Image: ${alt}]` : "[Image]";
    }
    if (src) {
      return `![${alt.replace(/\]/g, "\\]")}](${escapeLinkDestination(src)})`;
    }
    return alt ? `[Image: ${alt}]` : "";
  }
  if (tag === "code" || tag === "kbd" || tag === "samp") {
    return renderInlineCode(el);
  }
  if (tag === "strong" || tag === "b") {
    return wrapInlineMarker(renderInlineNodes(Array.from(el.childNodes), doc, inTableCell), "**");
  }
  if (tag === "em" || tag === "i") {
    return wrapInlineMarker(renderInlineNodes(Array.from(el.childNodes), doc, inTableCell), "*");
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    return wrapInlineMarker(renderInlineNodes(Array.from(el.childNodes), doc, inTableCell), "~~");
  }
  if (tag === "a") {
    const inner = renderInlineNodes(Array.from(el.childNodes), doc, inTableCell);
    const href = (el.getAttribute("href") ?? "").trim();
    if (!isSafeLinkHref(href)) return inner;
    const safeHref = escapeLinkDestination(href);
    const text = inner.trim();
    if (!text) return `<${safeHref}>`;
    const leading = inner.match(/^\s*/)?.[0] ?? "";
    const trailing = inner.match(/\s*$/)?.[0] ?? "";
    return `${leading}[${text}](${safeHref})${trailing}`;
  }
  if (tag === "input" && el.getAttribute("type")?.toLowerCase() === "checkbox") {
    return (el as HTMLInputElement).checked ? "[x] " : "[ ] ";
  }

  return renderInlineNodes(Array.from(el.childNodes), doc, inTableCell);
}

function finalizeInlineSegment(raw: string): string {
  if (!raw.includes("\n")) {
    return raw.trim();
  }
  // Preserve `  \n` Markdown line breaks while trimming whitespace introduced around `<br>` in HTML source.
  return raw
    .split("  \n")
    .map((part) => part.trim())
    .join("  \n")
    .trim();
}

function renderTightListItemBody(nodes: readonly Node[], doc: Document): string {
  const parts: Array<{ text: string; isList: boolean }> = [];
  let inlineBuffer: Node[] = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    const text = finalizeInlineSegment(renderInlineNodes(inlineBuffer, doc));
    inlineBuffer = [];
    if (text) parts.push({ text, isList: false });
  };

  for (const node of nodes) {
    if (node.nodeType === 1 && SKIP_TAGS.has((node as Element).tagName.toLowerCase())) {
      continue;
    }
    if (isBlockNode(node)) {
      flushInline();
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      const rendered = renderBlockElement(el, doc).trim();
      if (rendered) parts.push({ text: rendered, isList: tag === "ul" || tag === "ol" });
    } else {
      inlineBuffer.push(node);
    }
  }
  flushInline();

  let out = "";
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (i === 0) {
      out = part.text;
    } else {
      const prev = parts[i - 1]!;
      const sep = part.isList && !prev.isList ? "\n" : "\n\n";
      out += `${sep}${part.text}`;
    }
  }
  return out;
}

function renderListItem(li: Element, doc: Document, marker: string): string {
  const indent = " ".repeat(marker.length);
  const childNodes = Array.from(li.childNodes);

  let taskPrefix = "";
  const firstMeaningful = childNodes.find((n) => !(n.nodeType === 3 && !(n.nodeValue ?? "").trim()));
  let skipLeadingCheckbox = false;
  if (
    firstMeaningful &&
    firstMeaningful.nodeType === 1 &&
    (firstMeaningful as Element).tagName.toLowerCase() === "input" &&
    (firstMeaningful as Element).getAttribute("type")?.toLowerCase() === "checkbox"
  ) {
    taskPrefix = (firstMeaningful as HTMLInputElement).checked ? "[x] " : "[ ] ";
    skipLeadingCheckbox = true;
  }

  const filtered = skipLeadingCheckbox ? childNodes.filter((n) => n !== firstMeaningful) : childNodes;
  const hasExplicitParagraphs = filtered.some((n) => n.nodeType === 1 && (n as Element).tagName.toLowerCase() === "p");
  const body = hasExplicitParagraphs ? renderBlockSequence(filtered, doc).trim() : renderTightListItemBody(filtered, doc);
  if (!body && !taskPrefix) {
    return marker.trimEnd();
  }

  const fullBody = taskPrefix ? (body ? `${taskPrefix}${body}` : taskPrefix.trimEnd()) : body;
  const lines = fullBody.split("\n");
  return lines
    .map((line, index) => {
      if (index === 0) return `${marker}${line}`;
      return line.length === 0 ? "" : `${indent}${line}`;
    })
    .join("\n");
}

function renderList(listEl: Element, doc: Document): string {
  const isOrdered = listEl.tagName.toLowerCase() === "ol";
  const parsedStart = Number.parseInt(listEl.getAttribute("start") ?? "1", 10);
  const start = Number.isFinite(parsedStart) ? parsedStart : 1;

  const items: string[] = [];
  let index = 0;
  for (const child of Array.from(listEl.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === "li") {
      const marker = isOrdered ? `${start + index}. ` : "- ";
      items.push(renderListItem(child, doc, marker));
      index += 1;
    } else if (tag === "ul" || tag === "ol") {
      const nested = renderList(child, doc);
      if (nested) {
        items.push(
          nested
            .split("\n")
            .map((line) => (line.length === 0 ? "" : `  ${line}`))
            .join("\n"),
        );
      }
    }
  }
  if (items.length === 0) return "";
  const hasMultilineSpacing = items.some((item) => item.includes("\n\n"));
  return items.join(hasMultilineSpacing ? "\n\n" : "\n");
}

function readCellAlignment(cell: Element): string {
  const attr = (cell.getAttribute("align") ?? "").trim().toLowerCase();
  const style = cell.getAttribute("style") ?? "";
  const styleMatch = /text-align\s*:\s*(left|center|right)/i.exec(style);
  const align = styleMatch?.[1]?.toLowerCase() ?? attr;
  if (align === "left") return ":---";
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

function collectTableRows(tableEl: Element): { headerRow: Element | null; bodyRows: Element[] } {
  const theadRows: Element[] = [];
  const bodyRows: Element[] = [];
  const tfootRows: Element[] = [];

  for (const child of Array.from(tableEl.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === "thead") {
      for (const row of Array.from(child.children)) {
        if (row.tagName.toLowerCase() === "tr") theadRows.push(row);
      }
    } else if (tag === "tbody") {
      for (const row of Array.from(child.children)) {
        if (row.tagName.toLowerCase() === "tr") bodyRows.push(row);
      }
    } else if (tag === "tfoot") {
      for (const row of Array.from(child.children)) {
        if (row.tagName.toLowerCase() === "tr") tfootRows.push(row);
      }
    } else if (tag === "tr") {
      bodyRows.push(child);
    }
  }

  const allBody = [...bodyRows, ...tfootRows];
  if (theadRows.length > 0) {
    return { headerRow: theadRows[0] ?? null, bodyRows: [...theadRows.slice(1), ...allBody] };
  }
  if (allBody.length > 0) {
    return { headerRow: allBody[0] ?? null, bodyRows: allBody.slice(1) };
  }
  return { headerRow: null, bodyRows: [] };
}

function renderTable(tableEl: Element, doc: Document): string {
  const captionEl = Array.from(tableEl.children).find((c) => c.tagName.toLowerCase() === "caption");
  const captionText = captionEl ? finalizeInlineSegment(renderInlineNodes(Array.from(captionEl.childNodes), doc, true)) : "";

  const { headerRow, bodyRows } = collectTableRows(tableEl);
  if (!headerRow) {
    return renderBlockSequence(Array.from(tableEl.childNodes), doc);
  }

  const extractRowCells = (row: Element): Element[] =>
    Array.from(row.children).filter((c) => {
      const t = c.tagName.toLowerCase();
      return t === "th" || t === "td";
    });

  const renderCellText = (cell: Element): string => {
    const inline = renderInlineNodes(Array.from(cell.childNodes), doc, true);
    return inline.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
  };

  const headerCellEls = extractRowCells(headerRow);
  const bodyRowCellEls = bodyRows.map(extractRowCells);
  const colCount = Math.max(headerCellEls.length, ...bodyRowCellEls.map((r) => r.length), 0);
  if (colCount === 0) return "";

  const padRow = (cells: string[]): string[] => {
    const padded = [...cells];
    while (padded.length < colCount) padded.push("");
    return padded;
  };

  const headerCells = padRow(headerCellEls.map(renderCellText));
  const alignments: string[] = [];
  for (let i = 0; i < colCount; i += 1) {
    const headerCell = headerCellEls[i];
    const firstBodyCell = bodyRowCellEls[0]?.[i];
    alignments.push(readCellAlignment(headerCell ?? firstBodyCell ?? headerRow));
  }

  const lines = [`| ${headerCells.join(" | ")} |`, `| ${alignments.join(" | ")} |`];
  for (const rowCells of bodyRowCellEls) {
    const rendered = padRow(rowCells.map(renderCellText));
    lines.push(`| ${rendered.join(" | ")} |`);
  }

  const tableMd = lines.join("\n");
  return captionText ? `*${captionText}*\n\n${tableMd}` : tableMd;
}

function renderFigure(figureEl: Element, doc: Document): string {
  const captionEls = Array.from(figureEl.children).filter((c) => c.tagName.toLowerCase() === "figcaption");
  const captionText = captionEls
    .map((c) => finalizeInlineSegment(renderInlineNodes(Array.from(c.childNodes), doc)))
    .filter(Boolean)
    .join(" ")
    .trim();

  const bodyNodes = Array.from(figureEl.childNodes).filter((n) => {
    if (n.nodeType !== 1) return true;
    return (n as Element).tagName.toLowerCase() !== "figcaption";
  });

  const directSvg = figureEl.querySelector("svg");
  const hasPrimaryNonSvgMedia = Boolean(figureEl.querySelector("img, table, pre"));
  if (directSvg && !hasPrimaryNonSvgMedia) {
    const svgLabel = extractSvgLabel(directSvg, doc);
    if (captionText) {
      if (svgLabel && svgLabel.toLowerCase() !== captionText.toLowerCase()) {
        return `[Diagram: ${svgLabel}]\n\n*${captionText}*`;
      }
      return `[Diagram: ${captionText}]`;
    }
    return svgLabel ? `[Diagram: ${svgLabel}]` : "[Diagram]";
  }

  const bodyMd = renderBlockSequence(bodyNodes, doc).trim();
  if (bodyMd && captionText) {
    return `${bodyMd}\n\n*${captionText}*`;
  }
  if (captionText) {
    return `*${captionText}*`;
  }
  return bodyMd;
}

function renderBlockElement(el: Element, doc: Document): string {
  const tag = el.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return "";

  const headingLevel = HEADING_TAGS[tag];
  if (headingLevel !== undefined) {
    const text = finalizeInlineSegment(renderInlineNodes(Array.from(el.childNodes), doc, true))
      .replace(/\s+/g, " ")
      .trim();
    return text ? `${"#".repeat(headingLevel)} ${text}` : "";
  }

  if (tag === "hr") {
    return "---";
  }

  if (tag === "pre") {
    const lang = detectCodeLanguage(el);
    const raw = extractPreText(el).replace(/\r\n/g, "\n").replace(/^\n/, "").replace(/\n+$/, "");
    const fence = "`".repeat(Math.max(3, longestBacktickRun(raw) + 1));
    return `${fence}${lang}\n${raw}\n${fence}`;
  }

  if (tag === "blockquote") {
    const inner = renderBlockSequence(Array.from(el.childNodes), doc).trim();
    if (!inner) return "";
    return inner
      .split("\n")
      .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
      .join("\n");
  }

  if (tag === "ul" || tag === "ol") {
    return renderList(el, doc);
  }

  if (tag === "table") {
    return renderTable(el, doc);
  }

  if (tag === "figure") {
    return renderFigure(el, doc);
  }

  if (tag === "svg") {
    const label = extractSvgLabel(el, doc);
    return label ? `[Diagram: ${label}]` : "[Diagram]";
  }

  if (tag === "dt") {
    const term = finalizeInlineSegment(renderInlineNodes(Array.from(el.childNodes), doc));
    return term ? `**${term}**` : "";
  }

  if (tag === "dd") {
    const def = renderBlockSequence(Array.from(el.childNodes), doc).trim();
    return def ? `: ${def}` : "";
  }

  if (tag === "p" || tag === "figcaption" || tag === "summary") {
    return finalizeInlineSegment(renderInlineNodes(Array.from(el.childNodes), doc));
  }

  return renderBlockSequence(Array.from(el.childNodes), doc);
}

function isBlockNode(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (BLOCK_TAGS.has(tag)) return true;
  if (tag === "svg") {
    const parentTag = el.parentElement?.tagName.toLowerCase() ?? "";
    return parentTag !== "p" && parentTag !== "span" && parentTag !== "a";
  }
  return false;
}

function renderBlockSequence(nodes: readonly Node[], doc: Document): string {
  const blocks: string[] = [];
  let inlineBuffer: Node[] = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    const text = finalizeInlineSegment(renderInlineNodes(inlineBuffer, doc));
    inlineBuffer = [];
    if (text) blocks.push(text);
  };

  for (const node of nodes) {
    if (node.nodeType === 1 && SKIP_TAGS.has((node as Element).tagName.toLowerCase())) {
      continue;
    }
    if (isBlockNode(node)) {
      flushInline();
      const rendered = renderBlockElement(node as Element, doc).trim();
      if (rendered) blocks.push(rendered);
    } else {
      inlineBuffer.push(node);
    }
  }
  flushInline();

  return blocks.join("\n\n");
}

function normalizeMarkdownWhitespace(raw: string): string {
  const lines = raw.split("\n");
  const out: string[] = [];
  let fenceLen = 0;
  let blankRun = 0;

  for (const line of lines) {
    const fenceMatch = /^(`{3,})/.exec(line.trimStart());
    if (fenceLen === 0 && fenceMatch?.[1]) {
      fenceLen = fenceMatch[1].length;
      blankRun = 0;
      out.push(line);
      continue;
    }
    if (fenceLen > 0) {
      out.push(line);
      if (fenceMatch?.[1] && fenceMatch[1].length >= fenceLen && line.trim() === fenceMatch[1]) {
        fenceLen = 0;
      }
      continue;
    }

    if (line.trim() === "") {
      blankRun += 1;
      if (blankRun <= 1 && out.length > 0) {
        out.push("");
      }
      continue;
    }

    blankRun = 0;
    const preservedHardBreak = line.endsWith("  ");
    const cleaned = line.replace(/[ \t]+$/, "");
    out.push(preservedHardBreak ? `${cleaned}  ` : cleaned);
  }

  return out.join("\n").trim();
}

function fallbackStripHtml(html: string, title?: string): string {
  const stripped = html
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote|pre)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
  const cleanTitle = title?.trim();
  if (cleanTitle && !stripped.startsWith(`# ${cleanTitle}`)) {
    return stripped ? `# ${cleanTitle}\n\n${stripped}` : `# ${cleanTitle}`;
  }
  return stripped;
}

/** Converts an HTML report or document into clean GitHub-Flavored Markdown without external dependencies. */
export function htmlToMarkdown(html: string, title?: string): string {
  if (typeof DOMParser === "undefined") {
    return fallbackStripHtml(html, title);
  }

  const parser = new DOMParser();
  const withoutNoscript = html.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "");
  const doc = parser.parseFromString(withoutNoscript, "text/html");
  const body = doc.body;
  if (!body) {
    return title?.trim() ? `# ${title.trim()}` : "";
  }

  const converted = renderBlockSequence(Array.from(body.childNodes), doc);
  const normalized = normalizeMarkdownWhitespace(converted);

  const cleanTitle = title?.trim();
  const hasH1 = Array.from(body.querySelectorAll("h1")).some((h) => (h.textContent ?? "").trim().length > 0);
  if (cleanTitle && !hasH1) {
    return normalized ? `# ${cleanTitle}\n\n${normalized}` : `# ${cleanTitle}`;
  }
  return normalized;
}
