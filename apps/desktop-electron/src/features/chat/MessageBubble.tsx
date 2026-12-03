import { Activity, ArrowUpRight, Check, Copy, FileCode2, FileText, Pin, PinOff, Quote, Reply } from "lucide-react";
import { useState } from "react";
import type { ChatFile, ChatMsg, MessageRef } from "@/api/types.ts";
import { parseDeepLink, type DesktopRoute } from "@/app/routes.ts";
import { Badge, ContextMenu, IconButton, Markdown, cn, useToast, type MenuEntry } from "@/design-system/index.ts";
import type { ReplyTarget } from "@/state/workspaceStore.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { canQuoteMessage, readDomMessageSelection } from "./quoteSelection.ts";

export function isHtmlReportTarget(href: string): boolean {
  const clean = href.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return clean.endsWith(".html") || clean.endsWith(".htm") || href.startsWith("preview://");
}

export interface MessageBubbleProps {
  message: ChatMsg;
  authorLabel: string;
  isPinned: boolean;
  isQueued: boolean;
  isHighlighted: boolean;
  onReply: (target: ReplyTarget) => void;
  onJumpToMessage: (messageId: number) => void;
  onPinToggle: (messageId: number, currentlyPinned: boolean) => Promise<void>;
  onOpenReport: (title: string, url: string) => void;
  onOpenTrace: (messageId: number) => void;
  onNavigate: (route: DesktopRoute) => void;
  onOpenExternal: (url: string) => void;
}

/** Single chat row (or centered server event), supporting quoting, pinning, refs, traces, and HTML reports. */
export function MessageBubble({
  message,
  authorLabel,
  isPinned,
  isQueued,
  isHighlighted,
  onReply,
  onJumpToMessage,
  onPinToggle,
  onOpenReport,
  onOpenTrace,
  onNavigate,
  onOpenExternal,
}: MessageBubbleProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const [copied, setCopied] = useState(false);

  if (message.event) {
    return (
      <div data-message-id={message.id} className="my-1.5 flex items-center justify-center px-4">
        <span className="rounded-full border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3 py-0.5 text-[11.5px] text-[var(--eh-text-faint)]">
          {message.text} · {message.time}
        </span>
      </div>
    );
  }

  const handleLink = (href: string) => {
    if (isHtmlReportTarget(href)) {
      const label = href.split("/").pop()?.split("?")[0] ?? "HTML Report";
      onOpenReport(label, href);
      return;
    }
    if (href.startsWith("emberhut://")) {
      const parsed = parseDeepLink(href);
      if (parsed) {
        onNavigate(parsed.route);
        if (parsed.route.kind === "room" && parsed.draftText) {
          store.getState().setDraft(parsed.route.roomId, parsed.draftText);
        }
      }
      return;
    }
    onOpenExternal(href);
  };

  const handleRefClick = (ref: MessageRef) => {
    if ((ref.kind === "report" || (ref.url && isHtmlReportTarget(ref.url))) && ref.url) {
      onOpenReport(ref.title ?? ref.label, ref.url);
      return;
    }
    if (ref.kind === "task" && typeof ref.task === "number") {
      onNavigate({ kind: "task", taskId: ref.task });
      return;
    }
    if (ref.kind === "thread" && typeof ref.room === "number") {
      onNavigate({ kind: "room", roomId: ref.room });
      return;
    }
    if (ref.url) {
      onOpenExternal(ref.url);
    }
  };

  const handleFileClick = (file: ChatFile) => {
    if (isHtmlReportTarget(file.url) || file.name.toLowerCase().endsWith(".html")) {
      onOpenReport(file.name, file.url);
      return;
    }
    store.getState().openFileViewer(file, "modal");
  };

  const copyFullText = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(message.text).catch(() => undefined);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const replyWhole = () => {
    onReply({
      messageId: message.id,
      mine: message.mine,
      at: message.at,
      previewText: message.text.replace(/\s+/g, " ").trim().slice(0, 160),
      quotedExcerpt: null,
    });
  };

  const buildMenuItems = (): MenuEntry[] => {
    const entries: MenuEntry[] = [];
    const activeSelection = canQuoteMessage(message) ? readDomMessageSelection() : null;
    if (activeSelection && activeSelection.messageId === message.id) {
      entries.push({
        id: "quote-selection",
        label: "Quote selection",
        icon: <Quote className="h-3.5 w-3.5" />,
        shortcut: "⌘⇧Q",
        onSelect: () => {
          onReply({
            messageId: message.id,
            mine: message.mine,
            at: message.at,
            previewText: activeSelection.excerpt,
            quotedExcerpt: activeSelection.excerpt,
          });
          window.getSelection()?.removeAllRanges();
        },
      });
    }
    entries.push(
      {
        id: "reply",
        label: "Reply",
        icon: <Reply className="h-3.5 w-3.5" />,
        onSelect: replyWhole,
      },
      {
        id: "pin",
        label: isPinned ? "Unpin message" : "Pin message",
        icon: isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />,
        onSelect: () => {
          onPinToggle(message.id, isPinned).catch((err) => {
            pushToast({
              title: isPinned ? "Failed to unpin message" : "Failed to pin message",
              description: err instanceof Error ? err.message : "Request failed",
              tone: "danger",
            });
          });
        },
      },
      {
        id: "copy",
        label: "Copy message text",
        icon: <Copy className="h-3.5 w-3.5" />,
        onSelect: copyFullText,
      },
    );
    if (message.trace) {
      entries.push({
        id: "trace",
        label: "Inspect turn trace",
        icon: <Activity className="h-3.5 w-3.5" />,
        onSelect: () => onOpenTrace(message.id),
      });
    }
    return entries;
  };

  return (
    <ContextMenu items={buildMenuItems} aria-label="Message actions">
      <div
        data-message-id={message.id}
        data-testid={`chat-message-${message.id}`}
        className={cn(
          "group flex flex-col gap-1 rounded-[12px] px-1.5 py-1 transition-all duration-300",
          message.mine ? "items-end" : "items-start",
          isHighlighted && "bg-[var(--eh-accent-soft)] ring-2 ring-[var(--eh-accent)]",
        )}
      >
        <div className="relative flex max-w-[85%] items-start gap-2">
          {!message.mine && <div className="hidden" />}

          <div
            className={cn(
              "flex min-w-0 flex-col gap-2 rounded-[14px] px-4 py-2.5 text-[13.5px] shadow-[var(--eh-shadow-sm)]",
              message.mine
                ? "bg-[var(--eh-bubble-mine)] text-[var(--eh-on-bubble-mine)]"
                : "border border-[var(--eh-bubble-theirs-edge)] bg-[var(--eh-bubble-theirs)] text-[var(--eh-text)]",
            )}
          >
            {/* Quoted Excerpt or Reply Reference */}
            {message.reply && (
              <button
                type="button"
                onClick={() => onJumpToMessage(message.reply!.id)}
                data-testid={`reply-quote-${message.id}`}
                className={cn(
                  "flex flex-col gap-0.5 rounded-[8px] border-l-2 px-2.5 py-1.5 text-left transition-opacity hover:opacity-85",
                  message.mine
                    ? "border-white/55 bg-black/15 text-current"
                    : "border-[var(--eh-accent)] bg-[var(--eh-surface-raised)] text-[var(--eh-text-muted)]",
                )}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                  {message.reply.quoted && <Quote className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  <span>
                    {message.reply.quoted
                      ? `Quoted ${message.reply.mine ? "you" : authorLabel}`
                      : `Replying to ${message.reply.mine ? "you" : authorLabel}`}
                  </span>
                  <ArrowUpRight className="ml-auto h-3 w-3 shrink-0 opacity-70" />
                </div>
                <p className={cn("line-clamp-3 text-[12px] leading-[1.45]", message.reply.quoted && "italic")}>{message.reply.text}</p>
              </button>
            )}

            {/* Message Prose */}
            <Markdown source={message.text} inverted={message.mine} onOpenLink={handleLink} />

            {/* File Attachments */}
            {message.files && message.files.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {message.files.map((file, idx) => (
                  <button
                    key={`${file.url}-${idx}`}
                    type="button"
                    onClick={() => handleFileClick(file)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-[8px] border px-2 py-1 text-[11.5px] font-medium transition-opacity hover:opacity-85",
                      message.mine
                        ? "border-white/25 bg-black/15 text-current"
                        : "border-[var(--eh-border)] bg-[var(--eh-surface-raised)] text-[var(--eh-text)]",
                    )}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[200px] truncate">{file.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* References & Report Chips */}
            {message.refs && message.refs.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {message.refs.map((ref, idx) => (
                  <button
                    key={`${ref.label}-${idx}`}
                    type="button"
                    onClick={() => handleRefClick(ref)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      message.mine
                        ? "border-white/25 bg-black/15 text-current hover:bg-black/25"
                        : "border-[var(--eh-border)] bg-[var(--eh-surface-raised)] text-[var(--eh-accent)] hover:bg-[var(--eh-hover)]",
                    )}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{ref.title ?? ref.label}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 opacity-75" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Hover Quick Actions */}
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Reply to message"
              tooltip="Reply"
              icon={<Reply className="h-3.5 w-3.5" />}
              onClick={replyWhole}
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={isPinned ? "Unpin message" : "Pin message"}
              tooltip={isPinned ? "Unpin" : "Pin"}
              icon={isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              onClick={() => {
                onPinToggle(message.id, isPinned).catch((err) => {
                  pushToast({
                    title: isPinned ? "Failed to unpin" : "Failed to pin",
                    description: err instanceof Error ? err.message : "Request failed",
                    tone: "danger",
                  });
                });
              }}
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Copy message"
              tooltip={copied ? "Copied" : "Copy"}
              icon={copied ? <Check className="h-3.5 w-3.5 text-[var(--eh-success)]" /> : <Copy className="h-3.5 w-3.5" />}
              onClick={copyFullText}
            />
          </div>
        </div>

        {/* Footer Metadata + Pinned/Queued/Trace Badges */}
        <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
          <span>
            {message.mine ? "You" : authorLabel} · {message.time}
          </span>
          {isPinned && (
            <Badge tone="accent" variant="soft" data-testid={`pinned-badge-${message.id}`}>
              <Pin className="mr-1 h-2.5 w-2.5" />
              Pinned
            </Badge>
          )}
          {isQueued && (
            <Badge tone="warn" variant="soft" data-testid={`queued-badge-${message.id}`}>
              Queued
            </Badge>
          )}
          {message.trace && (
            <button
              type="button"
              onClick={() => onOpenTrace(message.id)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--eh-text-muted)] transition-colors hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
            >
              <Activity className="h-3 w-3" />
              <span>{message.trace.steps} steps</span>
            </button>
          )}
        </div>
      </div>
    </ContextMenu>
  );
}
