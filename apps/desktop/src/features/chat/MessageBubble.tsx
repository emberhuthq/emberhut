import { useCallback, useState } from "react";
import type { ChatFile, ChatMsg, MessageRef } from "@/api/types.ts";
import { parseDeepLink, type DesktopRoute } from "@/app/routes.ts";
import { Badge, ContextMenu, IconButton, LivingEmberMark, Markdown, cn, useToast, type MenuEntry, Icon } from "@/design-system/index.ts";
import type { ReplyTarget } from "@/state/workspaceStore.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { MessageAttachments } from "./MessageAttachments.tsx";
import { EventBatch } from "./EventBatch.tsx";
import { isRollup } from "./eventRows.ts";
import { buildExtraMessageMenuEntries, formatForPasting } from "./messageExtraActions.ts";
import { QuoteCard } from "./QuoteCard.tsx";
import { canQuoteMessage, readDomMessageSelection } from "./quoteSelection.ts";
import { messageQuotesOf } from "./quoteTargets.ts";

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
  onBranchAsTask?: (message: ChatMsg) => void;
  onExplainSimply?: (prompt: string) => void;
  onNavigate: (route: DesktopRoute) => void;
  onOpenExternal: (url: string) => void;
}

/** Editorial chat turn row: calm open-canvas markdown for assistant replies and refined warm bubbles for user prompts. */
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
  onBranchAsTask,
  onExplainSimply,
  onNavigate,
  onOpenExternal,
}: MessageBubbleProps) {
  const store = useWorkspaceStoreApi();
  const issues = useWorkspace((s) => s.state?.issues);
  const { pushToast } = useToast();
  const [copied, setCopied] = useState(false);
  const resolveTaskTitle = useCallback((taskId: number) => issues?.find((issue) => issue.id === taskId)?.title, [issues]);

  if (message.event && !isRollup(message)) {
    return <EventBatch text={message.text} noticer={authorLabel} ids={[message.id]} isHighlighted={isHighlighted} />;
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
    if (ref.kind === "thread") {
      if (typeof ref.task === "number") {
        onNavigate({ kind: "task", taskId: ref.task });
        return;
      }
      if (typeof ref.room === "number") {
        onNavigate({ kind: "room", roomId: ref.room });
        return;
      }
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
      navigator.clipboard.writeText(formatForPasting(message.text)).catch(() => undefined);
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
        icon: <Icon name="quote" className="h-3.5 w-3.5" />,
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
        icon: <Icon name="reply" className="h-3.5 w-3.5" />,
        onSelect: replyWhole,
      },
      {
        id: "pin",
        label: isPinned ? "Unpin message" : "Pin message",
        icon: isPinned ? <Icon name="pin-off" className="h-3.5 w-3.5" /> : <Icon name="pin" className="h-3.5 w-3.5" />,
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
        icon: <Icon name="copy" className="h-3.5 w-3.5" />,
        onSelect: copyFullText,
      },
    );
    if (message.trace) {
      entries.push({
        id: "trace",
        label: "Inspect turn trace",
        icon: <Icon name="activity" className="h-3.5 w-3.5" />,
        onSelect: () => onOpenTrace(message.id),
      });
    }
    entries.push(
      ...buildExtraMessageMenuEntries({
        message,
        onCopyLink: (url) => {
          if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(url).catch(() => undefined);
          }
          pushToast({ title: "Link copied", tone: "info" });
        },
        onExplainSimply,
        onBranchAsTask,
      }),
    );
    return entries;
  };

  const quoteItems = messageQuotesOf(message);
  const sharedQuoteBlock = quoteItems.length > 0 && (
    <div
      data-testid={`reply-quotes-${message.id}`}
      className="flex max-w-full min-w-0 flex-nowrap items-stretch gap-2 overflow-x-auto pb-0.5 [scrollbar-width:thin]"
    >
      {quoteItems.map((quote, index) => (
        <QuoteCard
          key={`${quote.id}-${index}`}
          text={quote.text}
          surface={message.mine ? "user-bubble" : "assistant"}
          testId={index === 0 ? `reply-quote-${message.id}` : `reply-quote-${message.id}-${index}`}
          ariaLabel={`Jump to replied message: ${quote.text.slice(0, 80)}`}
          onClick={() => onJumpToMessage(quote.id)}
        />
      ))}
    </div>
  );

  const sharedAttachments = (
    <MessageAttachments
      files={message.files}
      xReplies={message.xReplies}
      mine={message.mine}
      onOpenFile={handleFileClick}
      onOpenExternal={onOpenExternal}
    />
  );

  const sharedRefs = message.refs && message.refs.length > 0 && (
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {message.refs.map((ref, idx) => (
        <button
          key={`${ref.label}-${idx}`}
          type="button"
          onClick={() => handleRefClick(ref)}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/70 px-2.5 py-1 text-[12px] font-medium text-[var(--eh-accent)] transition-colors duration-150 hover:border-[var(--eh-border)] hover:bg-[var(--eh-hover)]"
        >
          <Icon name="file-code" className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{ref.title ?? ref.label}</span>
          <Icon name="arrow-up-right" className="h-3 w-3 shrink-0 opacity-75" />
        </button>
      ))}
    </div>
  );

  const sharedThreads = message.threads && message.threads.length > 0 && (
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {message.threads.map((t) => (
        <button
          key={`${t.task}-${t.room}`}
          type="button"
          data-testid={`anchor-thread-${t.task}`}
          onClick={() => onNavigate({ kind: "task", taskId: t.task })}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]/70 px-2.5 py-1 text-[12px] text-[var(--eh-text)] transition-colors duration-150 hover:border-[var(--eh-border)] hover:bg-[var(--eh-hover)]"
        >
          <Icon
            name={t.status === "working" ? "loader" : "git-branch"}
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              t.status === "working" ? "animate-spin text-[var(--eh-info)]" : "text-[var(--eh-accent)]",
            )}
            aria-hidden="true"
          />
          <span className="font-mono text-[11px] font-semibold text-[var(--eh-text-muted)]">{t.key}</span>
          <span className="max-w-[200px] truncate font-medium">{t.title}</span>
          <Badge tone={t.status === "working" ? "info" : t.status === "waiting" ? "accent" : t.status === "done" ? "success" : "neutral"}>
            {t.status}
          </Badge>
          {typeof t.planTotal === "number" && t.planTotal > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-[var(--eh-text-faint)]">
              {t.planDone ?? 0}/{t.planTotal}
            </span>
          )}
          <span className="text-[11px] text-[var(--eh-text-muted)]">
            {t.replies} {t.replies === 1 ? "reply" : "replies"}
          </span>
          {(t.unread ?? 0) > 0 && <Badge tone="accent">{t.unread}</Badge>}
        </button>
      ))}
    </div>
  );

  const quickActionButtons = (
    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
      <IconButton
        size="sm"
        variant="ghost"
        aria-label="Reply to message"
        tooltip="Reply"
        icon={<Icon name="reply" className="h-3.5 w-3.5" />}
        onClick={replyWhole}
      />
      <IconButton
        size="sm"
        variant="ghost"
        aria-label={isPinned ? "Unpin message" : "Pin message"}
        tooltip={isPinned ? "Unpin" : "Pin"}
        icon={isPinned ? <Icon name="pin-off" className="h-3.5 w-3.5" /> : <Icon name="pin" className="h-3.5 w-3.5" />}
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
        icon={
          copied ? <Icon name="check" className="h-3.5 w-3.5 text-[var(--eh-success)]" /> : <Icon name="copy" className="h-3.5 w-3.5" />
        }
        onClick={copyFullText}
      />
      {onBranchAsTask && (
        <IconButton
          size="sm"
          variant="ghost"
          aria-label="Branch as task"
          tooltip="Branch as task"
          icon={<Icon name="git-branch" className="h-3.5 w-3.5" />}
          onClick={() => onBranchAsTask(message)}
        />
      )}
    </div>
  );

  if (message.mine) {
    return (
      <ContextMenu items={buildMenuItems} aria-label="Message actions">
        <div
          data-message-id={message.id}
          data-chat-role="user"
          data-testid={`chat-message-${message.id}`}
          className={cn(
            "group flex flex-col items-end gap-1 rounded-[12px] py-0.5 transition-all duration-200",
            isHighlighted && "bg-[var(--eh-accent-soft)] px-2 ring-2 ring-[var(--eh-accent)]",
          )}
        >
          <div className="flex max-w-[78%] min-w-0 items-end gap-1.5">
            {quickActionButtons}
            <div className="flex min-w-0 flex-col gap-2 rounded-[18px] rounded-br-[6px] border border-[var(--eh-bubble-mine-edge)] bg-[var(--eh-bubble-mine)] px-4 py-2.5 text-[14px] leading-[1.58] text-[var(--eh-on-bubble-mine)] shadow-[var(--eh-shadow-xs)]">
              {sharedQuoteBlock}
              <Markdown
                source={message.text}
                onOpenLink={handleLink}
                taskRefs
                resolveTaskTitle={resolveTaskTitle}
                className="text-[14px] leading-[1.58]"
              />
              {sharedAttachments}
              {sharedRefs}
              {sharedThreads}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 px-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
            {isPinned && (
              <Badge tone="accent" variant="soft" data-testid={`pinned-badge-${message.id}`}>
                <Icon name="pin" weight="fill" className="mr-1 h-2.5 w-2.5" />
                Pinned
              </Badge>
            )}
            {isQueued && (
              <Badge tone="warn" variant="soft" data-testid={`queued-badge-${message.id}`}>
                Queued
              </Badge>
            )}
            <span className="opacity-70 transition-opacity duration-150 group-hover:opacity-100">{message.time}</span>
          </div>
        </div>
      </ContextMenu>
    );
  }

  return (
    <ContextMenu items={buildMenuItems} aria-label="Message actions">
      <div
        data-message-id={message.id}
        data-chat-role="assistant"
        data-testid={`chat-message-${message.id}`}
        className={cn(
          "group flex w-full flex-col items-start gap-1.5 rounded-[12px] py-1 transition-all duration-200",
          isHighlighted && "bg-[var(--eh-accent-soft)] px-2.5 ring-2 ring-[var(--eh-accent)]",
        )}
      >
        <div className="flex w-full items-center gap-2">
          <LivingEmberMark size={15} state="idle" />
          <span className="text-[12.5px] font-semibold tracking-[-0.01em] text-[var(--eh-text)]">{authorLabel}</span>
          <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{message.time}</span>
          {message.rollup && (
            <Badge
              tone={
                message.rollup.trigger === "done"
                  ? "success"
                  : message.rollup.trigger === "blocked" || message.rollup.trigger === "ask"
                    ? "warn"
                    : "accent"
              }
              variant="soft"
              data-testid={`rollup-badge-${message.id}`}
            >
              {`Roll-up · ${message.rollup.key} · ${message.rollup.trigger}`}
            </Badge>
          )}
          {isPinned && (
            <Badge tone="accent" variant="soft" data-testid={`pinned-badge-${message.id}`}>
              <Icon name="pin" weight="fill" className="mr-1 h-2.5 w-2.5" />
              Pinned
            </Badge>
          )}
          {isQueued && (
            <Badge tone="warn" variant="soft" data-testid={`queued-badge-${message.id}`}>
              Queued
            </Badge>
          )}
        </div>

        <div className="flex w-full min-w-0 flex-col gap-2 text-[var(--eh-text)]">
          {sharedQuoteBlock}
          <Markdown source={message.text} onOpenLink={handleLink} taskRefs resolveTaskTitle={resolveTaskTitle} />
          {sharedAttachments}
          {sharedRefs}
          {sharedThreads}
        </div>

        <div data-testid={`message-footer-${message.id}`} className="flex items-center gap-1.5 pt-0.5">
          {message.trace && (
            <button
              type="button"
              data-testid={`message-trace-${message.id}`}
              onClick={() => onOpenTrace(message.id)}
              className="-ml-1.5 inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--eh-text-faint)] transition-colors duration-150 hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
            >
              <Icon name="activity" className="h-3 w-3" />
              <span>{message.trace.steps} steps</span>
            </button>
          )}
          {quickActionButtons}
        </div>
      </div>
    </ContextMenu>
  );
}
