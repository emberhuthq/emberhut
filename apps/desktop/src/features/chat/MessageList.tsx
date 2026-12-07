import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatMsg, Live, QueuedMessage } from "@/api/types.ts";
import { parseDeepLink, type DesktopRoute } from "@/app/routes.ts";
import { Button, EmptyState, IconButton, Icon, type IconName } from "@/design-system/index.ts";
import { listSidebarRooms } from "@/features/shell/sidebarRooms.ts";
import { EmberMark } from "@/ui/EmberMark.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { ConnectionMode, FailedOutgoing, ReplyTarget } from "@/state/workspaceStore.ts";
import { EventBatch } from "./EventBatch.tsx";
import { buildRows, type Row } from "./eventRows.ts";
import { LiveTurnView } from "./LiveTurnView.tsx";
import { MessageBubble, isHtmlReportTarget } from "./MessageBubble.tsx";
import { readDomMessageSelection, type DomMessageSelection } from "./quoteSelection.ts";

export interface MessageListProps {
  roomId: number;
  roomName: string;
  authorLabel: string;
  messages: readonly ChatMsg[];
  pinnedIds: ReadonlySet<number>;
  queued: readonly QueuedMessage[];
  liveTurn: Live | null;
  failedSends: readonly FailedOutgoing[];
  hasEarlier: boolean;
  loadingEarlier: boolean;
  jumpRequest: { room: number; messageId: number; seq: number } | null;
  onClearJumpRequest: () => void;
  onLoadEarlier: () => Promise<void>;
  onReply: (target: ReplyTarget) => void;
  onJumpToMessage: (messageId: number) => void;
  onPinToggle: (messageId: number, currentlyPinned: boolean) => Promise<void>;
  onRetryFailed: (localId: string) => void;
  onDismissFailed: (localId: string) => void;
  onOpenReport: (title: string, url: string) => void;
  onOpenTrace: (messageId: number) => void;
  onBranchAsTask?: (message: ChatMsg) => void;
  onExplainSimply?: (prompt: string) => void;
  onNavigate: (route: DesktopRoute) => void;
  onOpenExternal: (url: string) => void;
  onConnectHut: () => void;
  onStarterPrompt?: (prompt: string) => void;
  connectionMode?: ConnectionMode;
  isMac: boolean;
}

export interface WelcomeStarterChip {
  id: string;
  icon: IconName;
  label: string;
  prompt: string;
}

export const MAIN_ROOM_STARTER_CHIPS: readonly WelcomeStarterChip[] = [
  {
    id: "plan-day",
    icon: "calendar",
    label: "Plan my day",
    prompt: "Help me prioritize my top 3 tasks for today and draft a calm focus schedule.",
  },
  {
    id: "summarize-doc",
    icon: "file-text",
    label: "Summarize a file or note",
    prompt: "I want to share notes or a document — ask me to paste or drop it, then summarize the key points and action items.",
  },
  {
    id: "draft-reply",
    icon: "square-pen",
    label: "Draft a clear reply",
    prompt: "Help me write a concise, thoughtful reply to a message or email. Ask me for the context and tone.",
  },
  {
    id: "explore-code",
    icon: "code",
    label: "Review or explain code",
    prompt: "Help me understand or debug a piece of code — ask me what I am working on and what looks off.",
  },
];

/** Virtualized message list supporting pagination, jump-to highlight, LiveTurnV3 tail, and floating Quote selection pill. */
export function MessageList({
  roomId,
  roomName,
  authorLabel,
  messages,
  pinnedIds,
  queued,
  liveTurn,
  failedSends,
  hasEarlier,
  loadingEarlier,
  jumpRequest,
  onClearJumpRequest,
  onLoadEarlier,
  onReply,
  onJumpToMessage,
  onPinToggle,
  onRetryFailed,
  onDismissFailed,
  onOpenReport,
  onOpenTrace,
  onBranchAsTask,
  onExplainSimply,
  onNavigate,
  onOpenExternal,
  onConnectHut,
  onStarterPrompt,
  connectionMode = "preview",
  isMac,
}: MessageListProps) {
  const store = useWorkspaceStoreApi();
  const issues = useWorkspace((s) => s.state?.issues);
  const rooms = useWorkspace((s) => s.state?.rooms);
  const agents = useWorkspace((s) => s.state?.agents);
  const resolveTaskTitle = useCallback((taskId: number) => issues?.find((issue) => issue.id === taskId)?.title, [issues]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [selectionQuote, setSelectionQuote] = useState<DomMessageSelection | null>(null);
  const [sendingChipId, setSendingChipId] = useState<string | null>(null);

  const mainRoomId = useMemo(() => {
    if (!rooms || rooms.length === 0) return 1;
    const { mainRoom } = listSidebarRooms(rooms, agents);
    return mainRoom?.id ?? 1;
  }, [rooms, agents]);
  const isMainRoom = roomId === mainRoomId;

  const queuedIds = new Set(queued.map((q) => q.id));
  const rows = useMemo(() => buildRows(messages), [messages]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (idx) => (rows[idx]?.kind === "events" ? 32 : 116),
    initialRect: { width: 780, height: 640 },
    overscan: 6,
    getItemKey: (idx) => rows[idx]?.key ?? idx,
  });

  // Update active DOM text selection pill on pointer/keyboard release inside the message stream.
  const refreshSelection = useCallback(() => {
    const sel = readDomMessageSelection(scrollRef.current);
    if (!sel) {
      setSelectionQuote(null);
      return;
    }
    const targetMsg = messages.find((m) => m.id === sel.messageId);
    if (!targetMsg || targetMsg.event) {
      setSelectionQuote(null);
      return;
    }
    setSelectionQuote(sel);
  }, [messages]);

  useEffect(() => {
    const onSelectionChange = () => refreshSelection();
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [refreshSelection]);

  // Support global Cmd/Ctrl+Shift+Q to quote the currently highlighted message text.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "q") {
        const active = readDomMessageSelection(scrollRef.current) ?? selectionQuote;
        if (!active) return;
        const target = messages.find((m) => m.id === active.messageId);
        if (!target || target.event) return;
        e.preventDefault();
        onReply({
          messageId: target.id,
          mine: target.mine,
          at: target.at,
          previewText: active.excerpt,
          quotedExcerpt: active.excerpt,
        });
        window.getSelection()?.removeAllRanges();
        setSelectionQuote(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [messages, onReply, selectionQuote]);

  // Stick to bottom on new arrivals, height changes, or container resize when already near bottom.
  const totalVirtualHeight = virtualizer.getTotalSize();
  const tailSignature = `${roomId}:${rows.length}:${messages.length}:${liveTurn?.text.length ?? 0}:${failedSends.length}:${totalVirtualHeight}`;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !atBottom) return;
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  }, [tailSignature, atBottom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !atBottom || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [atBottom]);

  // Jump-to-message scroll + temporary ring highlight.
  useEffect(() => {
    if (!jumpRequest || jumpRequest.room !== roomId) return undefined;
    const idx = rows.findIndex((row) =>
      row.kind === "message" ? row.msg.id === jumpRequest.messageId : row.ids.includes(jumpRequest.messageId),
    );
    if (idx < 0) return undefined;

    virtualizer.scrollToIndex(idx, { align: "center" });
    setHighlightedId(jumpRequest.messageId);
    onClearJumpRequest();
    const timer = setTimeout(() => setHighlightedId(null), 2400);
    return () => clearTimeout(timer);
  }, [jumpRequest, roomId, rows, virtualizer, onClearJumpRequest]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(distanceFromBottom < 140);
    if (el.scrollTop < 48 && hasEarlier && !loadingEarlier) {
      onLoadEarlier().catch(() => undefined);
    }
  };

  const applySelectionQuote = () => {
    if (!selectionQuote) return;
    const target = messages.find((m) => m.id === selectionQuote.messageId);
    if (!target) return;
    onReply({
      messageId: target.id,
      mine: target.mine,
      at: target.at,
      previewText: selectionQuote.excerpt,
      quotedExcerpt: selectionQuote.excerpt,
    });
    window.getSelection()?.removeAllRanges();
    setSelectionQuote(null);
  };

  const handleStarterChipClick = async (chip: WelcomeStarterChip) => {
    if (sendingChipId) return;
    if (onStarterPrompt) {
      onStarterPrompt(chip.prompt);
      return;
    }
    if (connectionMode === "offline" || connectionMode === "signed_out") {
      store.getState().setDraft(roomId, chip.prompt);
      return;
    }
    setSendingChipId(chip.id);
    try {
      const sent = await store.getState().sendPrompt(roomId, chip.prompt);
      if (!sent) {
        store.getState().setDraft(roomId, chip.prompt);
      }
    } catch {
      store.getState().setDraft(roomId, chip.prompt);
    } finally {
      setSendingChipId(null);
    }
  };

  if (messages.length === 0 && !liveTurn && failedSends.length === 0) {
    if (isMainRoom) {
      return (
        <div className="flex flex-1 items-center justify-center overflow-y-auto bg-[var(--eh-surface)] px-6 py-10">
          <div data-testid="main-room-welcome" className="flex w-full max-w-[540px] flex-col items-center text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)]">
              <EmberMark variant="welcome" size={52} state="idle" alt={authorLabel} />
            </div>
            <h2 className="text-section-title font-semibold tracking-[-0.02em] text-[var(--eh-text)]">Hi, I&apos;m {authorLabel}</h2>
            <p className="mt-1.5 max-w-[400px] text-list leading-relaxed text-[var(--eh-text-muted)]">
              Start a conversation below, drop files to review, or pick a starter.
            </p>

            <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2" role="group" aria-label="Starter suggestions">
              {MAIN_ROOM_STARTER_CHIPS.map((chip) => {
                const busy = sendingChipId === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    data-starter-chip=""
                    data-testid={`welcome-starter-chip-${chip.id}`}
                    disabled={Boolean(sendingChipId)}
                    onClick={() => {
                      handleStarterChipClick(chip).catch(() => undefined);
                    }}
                    className="group flex items-start gap-2.5 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-3.5 py-3 text-left transition-colors hover:border-[var(--eh-accent)] hover:bg-[var(--eh-surface-hover)] disabled:opacity-60"
                  >
                    <Icon
                      name={chip.icon}
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eh-text-muted)] transition-colors group-hover:text-[var(--eh-accent)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-list font-medium text-[var(--eh-text)]">{busy ? "Sending…" : chip.label}</div>
                      <div className="mt-0.5 line-clamp-2 text-caption leading-snug text-[var(--eh-text-faint)]">{chip.prompt}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {connectionMode === "offline" && (
              <div className="mt-5">
                <Button variant="secondary" size="sm" onClick={onConnectHut}>
                  Reconnect to this computer
                </Button>
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--eh-surface)] px-6">
        <EmptyState
          icon={<EmberMark variant="compact" size={28} state="idle" />}
          title={roomName}
          description={`Start a conversation below, drop files to attach, or press ${isMac ? "⌘K" : "Ctrl+K"} to search.`}
          action={
            connectionMode === "offline" ? (
              <Button variant="secondary" size="sm" onClick={onConnectHut}>
                Reconnect to this computer
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  const renderBubble = (msg: ChatMsg) => (
    <MessageBubble
      message={msg}
      authorLabel={authorLabel}
      isPinned={Boolean(msg.pinned) || pinnedIds.has(msg.id)}
      isQueued={queuedIds.has(msg.id)}
      isHighlighted={highlightedId === msg.id}
      onReply={onReply}
      onJumpToMessage={onJumpToMessage}
      onPinToggle={onPinToggle}
      onOpenReport={onOpenReport}
      onOpenTrace={onOpenTrace}
      onBranchAsTask={onBranchAsTask}
      onExplainSimply={onExplainSimply}
      onNavigate={onNavigate}
      onOpenExternal={onOpenExternal}
    />
  );

  const renderRow = (row: Row) => {
    if (row.kind === "events") {
      return (
        <EventBatch
          text={row.text}
          noticer={authorLabel}
          ids={row.ids}
          isHighlighted={highlightedId !== null && row.ids.includes(highlightedId)}
        />
      );
    }
    return renderBubble(row.msg);
  };
  const pillTop = selectionQuote ? Math.max(56, selectionQuote.rect.top - 40) : 0;
  const pillLeft = selectionQuote
    ? Math.max(
        16,
        Math.min(
          selectionQuote.rect.left + selectionQuote.rect.width / 2 - 64,
          (typeof window !== "undefined" ? window.innerWidth : 1200) - 160,
        ),
      )
    : 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--eh-surface)]">
      {/* Floating Native Selection Quote Pill */}
      {selectionQuote && (
        <button
          type="button"
          data-testid="selection-quote-pill"
          style={{ top: `${pillTop}px`, left: `${pillLeft}px` }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={applySelectionQuote}
          className="fixed z-40 inline-flex items-center gap-1.5 rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] px-3 py-1 text-caption font-medium text-[var(--eh-text)] shadow-[var(--eh-shadow-md)] transition-transform hover:border-[var(--eh-accent)]"
        >
          <Icon name="quote" className="h-3 w-3 text-[var(--eh-accent)]" aria-hidden="true" />
          <span>Quote</span>
          <kbd className="font-mono text-micro text-[var(--eh-text-faint)]">{isMac ? "⌘⇧Q" : "Ctrl+Shift+Q"}</kbd>
        </button>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onMouseUp={refreshSelection}
        onKeyUp={refreshSelection}
        data-testid="chat-message-list"
        className="flex-1 overflow-y-auto px-5 pt-5 pb-6"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col">
          {/* Earlier History Pagination Button */}
          {hasEarlier && (
            <div className="mb-3 flex justify-center">
              <Button
                size="sm"
                variant="secondary"
                loading={loadingEarlier}
                iconLeft={<Icon name="history" className="h-3.5 w-3.5" />}
                onClick={() => {
                  onLoadEarlier().catch(() => undefined);
                }}
              >
                {loadingEarlier ? "Loading earlier…" : "Load earlier messages"}
              </Button>
            </div>
          )}

          {/* Virtualized Messages (or zero-height initial fallback before layout measurement) */}
          {virtualItems.length > 0 ? (
            <div style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative", width: "100%" }}>
              {virtualItems.map((vRow) => {
                const row = rows[vRow.index];
                if (!row) return null;
                return (
                  <div
                    key={vRow.key}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className={row.kind === "events" ? "pb-3.5" : "pb-5"}
                  >
                    {renderRow(row)}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {rows.slice(-40).map((row) => (
                <div key={row.key}>{renderRow(row)}</div>
              ))}
            </div>
          )}

          {/* Failed Outgoing Retry Cards */}
          {failedSends.map((failed) => (
            <div
              key={failed.localId}
              data-testid={`failed-send-${failed.localId}`}
              className="mt-2 flex items-center justify-between gap-3 self-end rounded-[12px] border border-[var(--eh-danger)] bg-[var(--eh-danger-soft)] px-3.5 py-2 text-caption text-[var(--eh-text)]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Icon name="alert-circle" className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" />
                <div className="min-w-0">
                  <div className="truncate font-medium">{failed.text}</div>
                  <div className="text-micro text-[var(--eh-danger)]">{failed.error}</div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  iconLeft={<Icon name="rotate-ccw" className="h-3 w-3" />}
                  onClick={() => onRetryFailed(failed.localId)}
                >
                  Retry
                </Button>
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label="Dismiss failed message"
                  icon={<Icon name="x" className="h-3.5 w-3.5" />}
                  onClick={() => onDismissFailed(failed.localId)}
                />
              </div>
            </div>
          ))}

          {/* Live Turn V3 Chronicle Spine + Streaming Reply */}
          {liveTurn && (
            <div className="mt-2">
              <LiveTurnView
                live={liveTurn}
                resolveTaskTitle={resolveTaskTitle}
                onOpenLink={(href) => {
                  if (isHtmlReportTarget(href)) {
                    onOpenReport(href.split("/").pop()?.split("?")[0] ?? "HTML Report", href);
                  } else if (href.startsWith("emberhut://")) {
                    const parsed = parseDeepLink(href);
                    if (parsed) {
                      onNavigate(parsed.route);
                      if (parsed.route.kind === "room" && parsed.draftText) {
                        store.getState().setDraft(parsed.route.roomId, parsed.draftText);
                      }
                    }
                  } else {
                    onOpenExternal(href);
                  }
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Scroll-to-latest pill when scrolled up */}
      {!atBottom && (
        <div className="pointer-events-none absolute right-6 bottom-3 z-20 flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            iconLeft={<Icon name="arrow-down" className="h-3.5 w-3.5" />}
            onClick={() => {
              const el = scrollRef.current;
              if (el) el.scrollTop = el.scrollHeight;
              setAtBottom(true);
            }}
            className="pointer-events-auto shadow-[var(--eh-shadow-md)]"
          >
            Latest
          </Button>
        </div>
      )}
    </div>
  );
}
