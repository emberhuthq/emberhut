import { marked, type Token, type Tokens } from "marked";
import { Fragment, useMemo, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import { CodeBlock } from "./CodeBlock.tsx";

export interface MarkdownProps {
  source: string;
  onOpenLink?: (href: string) => void;
  inverted?: boolean;
  taskRefs?: boolean;
  resolveTaskTitle?: (taskId: number) => string | undefined;
  className?: string;
}

interface InlineRenderContext {
  onOpenLink?: (href: string) => void;
  inverted: boolean;
  taskRefs: boolean;
  resolveTaskTitle?: (taskId: number) => string | undefined;
}

const ALLOWED_URL_RE = /^(https?:\/\/|mailto:|emberhut:\/\/|\/|#)/i;
const TASK_REF_BEFORE_BLOCKED_RE = /[\p{L}\p{N}_/-]/u;
const TASK_REF_RE = /(?:OT|T)-(\d+)(?![\p{L}\p{N}_])/gu;

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (ALLOWED_URL_RE.test(trimmed)) return trimmed;
  return null;
}

function renderTextWithTaskRefs(text: string, keyPrefix: string, ctx: InlineRenderContext): ReactNode {
  if (!ctx.taskRefs) return text;
  const matcher = new RegExp(TASK_REF_RE.source, "gu");
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of text.matchAll(matcher)) {
    const idx = match.index;
    if (idx === undefined) continue;
    const before = idx > 0 ? text[idx - 1]! : "";
    if (before && TASK_REF_BEFORE_BLOCKED_RE.test(before)) continue;

    const rawId = match[1];
    if (!rawId) continue;
    const taskId = Number.parseInt(rawId, 10);
    if (!Number.isFinite(taskId) || taskId <= 0) continue;

    if (idx > cursor) {
      nodes.push(text.slice(cursor, idx));
    }
    const href = `emberhut://task/${taskId}`;
    const taskTitle = ctx.resolveTaskTitle?.(taskId);
    nodes.push(
      <a
        key={`${keyPrefix}-task-${idx}`}
        href={href}
        title={taskTitle ?? undefined}
        data-testid={`task-ref-${taskId}`}
        onClick={(e) => {
          if (!ctx.onOpenLink) return;
          e.preventDefault();
          ctx.onOpenLink(href);
        }}
        className={cn(
          "inline-flex items-baseline rounded-[5px] px-1 py-[0.5px] font-mono text-[0.9em] font-medium no-underline transition-colors duration-150",
          ctx.inverted
            ? "bg-white/15 text-current underline decoration-current/55 underline-offset-2 hover:bg-white/25"
            : "bg-[var(--eh-accent-soft)] text-[var(--eh-accent)] underline-offset-2 hover:bg-[var(--eh-accent)]/20 hover:underline",
        )}
      >
        {match[0]}
      </a>,
    );
    cursor = idx + match[0].length;
  }

  if (nodes.length === 0) return text;
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function renderInline(tokens: readonly Token[], keyPrefix: string, ctx: InlineRenderContext): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          return <Fragment key={key}>{renderInline(t.tokens, key, ctx)}</Fragment>;
        }
        return <Fragment key={key}>{renderTextWithTaskRefs(t.text, key, ctx)}</Fragment>;
      }
      case "strong": {
        const t = token as Tokens.Strong;
        return (
          <strong key={key} className="font-semibold">
            {renderInline(t.tokens, key, ctx)}
          </strong>
        );
      }
      case "em": {
        const t = token as Tokens.Em;
        return (
          <em key={key} className="italic">
            {renderInline(t.tokens, key, ctx)}
          </em>
        );
      }
      case "del": {
        const t = token as Tokens.Del;
        return (
          <del key={key} className="line-through opacity-75">
            {renderInline(t.tokens, key, ctx)}
          </del>
        );
      }
      case "codespan": {
        const t = token as Tokens.Codespan;
        return (
          <code
            key={key}
            className={cn(
              "rounded-[5px] px-1.5 py-0.5 font-mono text-[0.88em]",
              ctx.inverted
                ? "bg-black/15 text-current"
                : "border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] text-[var(--eh-text)]",
            )}
          >
            {t.text}
          </code>
        );
      }
      case "br":
        return <br key={key} />;
      case "escape": {
        const t = token as Tokens.Escape;
        return <Fragment key={key}>{t.text}</Fragment>;
      }
      case "link": {
        const t = token as Tokens.Link;
        const href = safeHref(t.href);
        const label = t.tokens.length > 0 ? renderInline(t.tokens, key, { ...ctx, taskRefs: false }) : t.text;
        if (!href) {
          return <span key={key}>{label}</span>;
        }
        return (
          <a
            key={key}
            href={href}
            title={t.title ?? undefined}
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!ctx.onOpenLink) return;
              e.preventDefault();
              ctx.onOpenLink(href);
            }}
            className={cn(
              "underline decoration-[1.5px] underline-offset-2 transition-opacity hover:opacity-80",
              ctx.inverted ? "text-current" : "text-[var(--eh-accent)]",
            )}
          >
            {label}
          </a>
        );
      }
      case "image": {
        const t = token as Tokens.Image;
        return (
          <span key={key} className="italic opacity-80">
            [{t.text || "image"}]
          </span>
        );
      }
      case "html": {
        const t = token as Tokens.HTML;
        return <Fragment key={key}>{t.text}</Fragment>;
      }
      default:
        return <Fragment key={key}>{"raw" in token && typeof token.raw === "string" ? token.raw : ""}</Fragment>;
    }
  });
}

function renderBlocks(tokens: readonly Token[], keyPrefix: string, ctx: InlineRenderContext): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "space":
        return null;
      case "heading": {
        const t = token as Tokens.Heading;
        const content = renderInline(t.tokens, key, ctx);
        const headingClass =
          t.depth === 1
            ? "mt-3 mb-1.5 text-[18px] font-bold tracking-[-0.02em]"
            : t.depth === 2
              ? "mt-3 mb-1.5 text-[15.5px] font-semibold tracking-[-0.015em]"
              : "mt-2.5 mb-1 text-[14px] font-semibold";
        const Tag = `h${Math.min(Math.max(t.depth, 1), 6)}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        return (
          <Tag key={key} className={headingClass}>
            {content}
          </Tag>
        );
      }
      case "paragraph": {
        const t = token as Tokens.Paragraph;
        return (
          <p key={key} className="my-2 leading-[1.68] first:mt-0 last:mb-0">
            {renderInline(t.tokens, key, ctx)}
          </p>
        );
      }
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          return (
            <p key={key} className="my-2 leading-[1.68] first:mt-0 last:mb-0">
              {renderInline(t.tokens, key, ctx)}
            </p>
          );
        }
        return (
          <p key={key} className="my-2 leading-[1.68] first:mt-0 last:mb-0">
            {renderTextWithTaskRefs(t.text, key, ctx)}
          </p>
        );
      }
      case "code": {
        const t = token as Tokens.Code;
        return <CodeBlock key={key} code={t.text} language={t.lang} />;
      }
      case "blockquote": {
        const t = token as Tokens.Blockquote;
        return (
          <blockquote
            key={key}
            className={cn(
              "my-2.5 border-l-2 pl-3.5 text-[14px] italic",
              ctx.inverted ? "border-current/50 opacity-90" : "border-[var(--eh-border)] text-[var(--eh-text-muted)]",
            )}
          >
            {renderBlocks(t.tokens, key, ctx)}
          </blockquote>
        );
      }
      case "list": {
        const t = token as Tokens.List;
        const ListTag = t.ordered ? "ol" : "ul";
        return (
          <ListTag
            key={key}
            start={t.ordered && typeof t.start === "number" ? t.start : undefined}
            className={cn("my-2 flex flex-col gap-1.5 pl-5", t.ordered ? "list-decimal" : "list-disc")}
          >
            {t.items.map((item, itemIdx) => (
              <li key={`${key}-li-${itemIdx}`} className={cn("leading-[1.62]", item.task && "list-none -ml-5 flex items-start gap-2")}>
                {item.task && (
                  <input
                    type="checkbox"
                    checked={Boolean(item.checked)}
                    readOnly
                    aria-label="Task list item"
                    className="mt-1 h-3.5 w-3.5 rounded accent-[var(--eh-accent)]"
                  />
                )}
                <div className="min-w-0 flex-1">{renderBlocks(item.tokens, `${key}-li-${itemIdx}`, ctx)}</div>
              </li>
            ))}
          </ListTag>
        );
      }
      case "table": {
        const t = token as Tokens.Table;
        return (
          <div key={key} className="my-2.5 overflow-x-auto rounded-[10px] border border-[var(--eh-border-subtle)]">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="bg-[var(--eh-surface-raised)]/60 text-[12px] font-semibold text-[var(--eh-text)]">
                <tr>
                  {t.header.map((cell, cIdx) => (
                    <th
                      key={`${key}-th-${cIdx}`}
                      style={{ textAlign: cell.align ?? undefined }}
                      className="border-b border-[var(--eh-border-subtle)] px-3 py-2"
                    >
                      {renderInline(cell.tokens, `${key}-th-${cIdx}`, ctx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`} className="border-b border-[var(--eh-border-subtle)] last:border-b-0">
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${key}-td-${rIdx}-${cIdx}`}
                        style={{ textAlign: cell.align ?? undefined }}
                        className="px-3 py-2 text-[var(--eh-text)]"
                      >
                        {renderInline(cell.tokens, `${key}-td-${rIdx}-${cIdx}`, ctx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "hr":
        return <hr key={key} className="my-3 border-0 border-t border-[var(--eh-border-subtle)]" />;
      case "html": {
        const t = token as Tokens.HTML;
        return (
          <pre key={key} className="my-1.5 whitespace-pre-wrap font-mono text-[12.5px] opacity-85">
            {t.text}
          </pre>
        );
      }
      default:
        return null;
    }
  });
}

/** AST-rendered GFM Markdown with native DOM text selection and zero raw HTML injection. */
export function Markdown({ source, onOpenLink, inverted = false, taskRefs = false, resolveTaskTitle, className }: MarkdownProps) {
  const tokens = useMemo(() => marked.lexer(source, { gfm: true, breaks: true }), [source]);
  const ctx: InlineRenderContext = { onOpenLink, inverted, taskRefs, resolveTaskTitle };

  return <div className={cn("select-text break-words text-[14.5px] leading-[1.68]", className)}>{renderBlocks(tokens, "md", ctx)}</div>;
}
