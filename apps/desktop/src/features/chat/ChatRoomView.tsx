import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import type { ChatMsg, PinnedMessage, PluginDescriptor, QueuedMessage } from "@/api/types.ts";
import { cn, useToast, Icon } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { FailedOutgoing } from "@/state/workspaceStore.ts";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { AskHome } from "./agent/AskHome.tsx";
import { RoomAsks } from "./agent/RoomAsks.tsx";
import { Composer, classifyAttachmentKind } from "./Composer.tsx";
import { BranchTaskDialog } from "./BranchTaskDialog.tsx";
import { LivePlanDock } from "./LivePlanDock.tsx";
import { ROOM_ISLAND_CLEARANCE, RoomIsland } from "./RoomIsland.tsx";
import { useRoomIsland } from "./roomIslandStore.ts";
import { MessageList } from "./MessageList.tsx";
import { QueuedMessagesTray } from "./QueuedMessagesTray.tsx";
import { ReportSplitPane } from "./ReportSplitPane.tsx";
import { TraceDrawer } from "./TraceDrawer.tsx";

const EMPTY_MESSAGES: readonly ChatMsg[] = [];
const EMPTY_PINNED: readonly PinnedMessage[] = [];
const EMPTY_QUEUED: readonly QueuedMessage[] = [];
const EMPTY_FAILED: readonly FailedOutgoing[] = [];
const EMPTY_PLUGINS: readonly PluginDescriptor[] = [];
const FOCUS_INSPECTOR_OPEN_KEY = "opensecond:chat-focus-inspector";

function readFocusInspectorOpen(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(FOCUS_INSPECTOR_OPEN_KEY) === "true";
  } catch {
    return false;
  }
}

function writeFocusInspectorOpen(open: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FOCUS_INSPECTOR_OPEN_KEY, open ? "true" : "false");
    }
  } catch {
    // Ignore storage unavailability in restricted contexts.
  }
}

export interface ChatRoomViewProps {
  roomId: number;
  isMac: boolean;
  onOpenExternal: (url: string) => void;
}

/** Complete flagship chat workspace view combining pinned bar, virtualized list, LiveTurnV3, queue, composer, and HTML report pane. */
export function ChatRoomView({ roomId, isMac, onOpenExternal }: ChatRoomViewProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();

  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const messages = useWorkspace((s) => s.roomMessages[roomId] ?? EMPTY_MESSAGES);
  const pinned = useWorkspace((s) => s.pinnedByRoom[roomId] ?? EMPTY_PINNED);
  const queued = useWorkspace((s) => s.queuedByRoom[roomId] ?? EMPTY_QUEUED);
  const liveTurn = useWorkspace((s) => s.liveTurn);
  const failedSends = useWorkspace((s) => s.failedSends[roomId] ?? EMPTY_FAILED);
  const hasEarlier = useWorkspace((s) => Boolean(s.roomHasEarlier[roomId]));
  const loadingEarlier = useWorkspace((s) => Boolean(s.loadingEarlier[roomId]));
  const jumpRequest = useWorkspace((s) => s.jumpRequest);
  const plugins = useWorkspace((s) => s.plugins ?? EMPTY_PLUGINS);

  const [dragOver, setDragOver] = useState(false);
  const [branchingMessage, setBranchingMessage] = useState<ChatMsg | null>(null);
  const [focusInspectorOpen, setFocusInspectorOpen] = useState<boolean>(() => readFocusInspectorOpen());
  const [focusCreateRequested, setFocusCreateRequested] = useState(false);

  const hasRightRailPlugin = plugins.some(
    (p) => p.enabled && Array.isArray(p.uiSlots) && p.uiSlots.some((slot) => slot.slot === "chat.rightRail"),
  );

  const toggleFocusInspector = useCallback((nextOpen: boolean) => {
    writeFocusInspectorOpen(nextOpen);
    setFocusInspectorOpen(nextOpen);
    if (!nextOpen) {
      setFocusCreateRequested(false);
    }
  }, []);

  useEffect(() => {
    const handler = (evt: Event) => {
      const custom = evt as CustomEvent<{ roomId?: number; openCreate?: boolean }>;
      if (!custom.detail?.roomId || custom.detail.roomId === roomId) {
        toggleFocusInspector(true);
        if (custom.detail?.openCreate) {
          setFocusCreateRequested(true);
        }
      }
    };
    window.addEventListener("opensecond:focus-rail-open", handler);
    return () => window.removeEventListener("opensecond:focus-rail-open", handler);
  }, [roomId, toggleFocusInspector]);

  const room = state?.rooms?.find((r) => r.id === roomId) ?? state?.rooms?.[0];
  const roomName = room?.name ?? (roomId === 1 ? "OpenSecond" : `Room #${roomId}`);
  const roomAgent = state?.agents?.find((a) => a.id !== "main" && a.room === roomId);
  const authorLabel = roomAgent?.name ?? state?.emberName?.name ?? "Ember";
  const isWorking = Boolean(liveTurn || (state?.room === roomId && state.busy));
  const pinnedIds = new Set(pinned.map((p) => p.id));
  const isEmptyRoom = messages.length === 0 && !liveTurn && failedSends.length === 0;
  const hasIsland = useRoomIsland(roomId).visible;
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Suggestions, templates and card escapes only ever prefill the composer; sending stays with the user.
  const prefillComposer = useCallback(
    (text: string) => {
      store.getState().setDraft(roomId, text);
      requestAnimationFrame(() => {
        const el = composerInputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(text.length, text.length);
      });
    },
    [store, roomId],
  );

  const composer = (
    <Composer
      roomId={roomId}
      roomName={roomName}
      isMac={isMac}
      isWorking={isWorking}
      voiceSupported={state?.voice !== false}
      variant={isEmptyRoom ? "stacked" : "compact"}
      inputRef={composerInputRef}
    />
  );

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      if (!dragOver) setDragOver(true);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      store
        .getState()
        .uploadAndAttach(roomId, file, file.name, classifyAttachmentKind(file.name, file.type), file.type || undefined)
        .catch(() => undefined);
    }
  };

  return (
    <ReportSplitPane onOpenExternal={onOpenExternal}>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          onDragOver={handleDragOver}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]"
        >
          {hasRightRailPlugin && (
            <div className="pointer-events-none absolute top-2.5 right-3 z-20 flex justify-end">
              <button
                type="button"
                data-testid="chat-inspector-toggle"
                aria-expanded={focusInspectorOpen}
                aria-label={focusInspectorOpen ? "Hide Focus rail" : "Show Focus rail"}
                onClick={() => toggleFocusInspector(!focusInspectorOpen)}
                className={cn(
                  "pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-caption font-medium shadow-xs backdrop-blur-xs transition-colors",
                  focusInspectorOpen
                    ? "border-[var(--eh-accent)]/40 bg-[var(--eh-accent-soft)] text-[var(--eh-accent-text)]"
                    : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)]/90 text-[var(--eh-text-muted)] hover:border-[var(--eh-border)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]",
                )}
              >
                <Icon name="layers" className="h-3.5 w-3.5 shrink-0" />
                <span>Focus</span>
              </button>
            </div>
          )}

          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-[16px] border-2 border-dashed border-[var(--eh-accent)] bg-[var(--eh-surface-popover)]/95 text-[var(--eh-text)]">
              <Icon name="upload" className="h-6 w-6 text-[var(--eh-accent)]" />
              <span className="text-body font-semibold">Drop files to attach to {roomName}</span>
            </div>
          )}

          <RoomIsland roomId={roomId} roomName={roomName} />

          {isEmptyRoom ? (
            <AskHome
              roomId={roomId}
              roomName={roomName}
              onPrefill={prefillComposer}
              composer={
                <>
                  <RoomAsks roomId={roomId} onPrefill={prefillComposer} />
                  {composer}
                </>
              }
            />
          ) : (
            <>
              <MessageList
                roomId={roomId}
                roomName={roomName}
                authorLabel={authorLabel}
                messages={messages}
                pinnedIds={pinnedIds}
                liveTurn={liveTurn}
                failedSends={failedSends}
                hasEarlier={hasEarlier}
                loadingEarlier={loadingEarlier}
                jumpRequest={jumpRequest}
                onClearJumpRequest={() => store.getState().clearJumpRequest()}
                onLoadEarlier={() => store.getState().loadEarlier(roomId)}
                onReply={(target) => store.getState().addReplyTarget(roomId, target)}
                onJumpToMessage={(messageId) => {
                  store
                    .getState()
                    .jumpToMessage(roomId, messageId)
                    .catch(() => undefined);
                }}
                onPinToggle={async (messageId, currentlyPinned) => {
                  if (currentlyPinned) {
                    await store.getState().unpinMessage(roomId, messageId);
                  } else {
                    await store.getState().pinMessage(roomId, messageId);
                  }
                }}
                onRetryFailed={(localId) => {
                  store
                    .getState()
                    .retryFailedSend(roomId, localId)
                    .catch((err) => {
                      pushToast({ title: "Retry failed", description: err instanceof Error ? err.message : "Error", tone: "danger" });
                    });
                }}
                onDismissFailed={(localId) => store.getState().dismissFailedSend(roomId, localId)}
                onOpenReport={(title, url) => {
                  store
                    .getState()
                    .openReport(title, url)
                    .catch(() => undefined);
                }}
                onOpenTrace={(messageId) => {
                  store
                    .getState()
                    .openTrace(messageId)
                    .catch(() => undefined);
                }}
                onBranchAsTask={(msg) => setBranchingMessage(msg)}
                onExplainSimply={(prompt) => {
                  store
                    .getState()
                    .sendPrompt(roomId, prompt)
                    .catch((err) => {
                      pushToast({
                        title: "Could not send explanation request",
                        description: err instanceof Error ? err.message : "Error",
                        tone: "danger",
                      });
                    });
                }}
                onQuickReply={(messageId, text) => {
                  store.getState().dropQuickReplies(roomId, messageId);
                  store
                    .getState()
                    .sendPrompt(roomId, text)
                    .catch((err) => {
                      pushToast({ title: "Could not send", description: err instanceof Error ? err.message : "Error", tone: "danger" });
                    });
                }}
                onNavigate={(target) => store.getState().navigate(target)}
                onOpenExternal={onOpenExternal}
                onConnectHut={() => store.getState().navigate({ kind: "connect" })}
                connectionMode={connectionMode}
                isMac={isMac}
                topClearance={hasIsland ? ROOM_ISLAND_CLEARANCE : undefined}
              />

              {liveTurn?.plan && liveTurn.plan.length > 0 && <LivePlanDock items={liveTurn.plan} />}

              <QueuedMessagesTray
                queued={queued}
                onRunNow={(id) => store.getState().runQueuedNow(roomId, id)}
                onCancel={(id) => store.getState().cancelQueued(roomId, id)}
                onEdit={(id, text) => store.getState().editQueued(roomId, id, text)}
              />

              <RoomAsks roomId={roomId} onPrefill={prefillComposer} />

              {composer}
            </>
          )}

          <TraceDrawer />

          <BranchTaskDialog message={branchingMessage} onClose={() => setBranchingMessage(null)} />
        </div>
        {focusInspectorOpen && (
          <PluginSlot
            slot="chat.rightRail"
            context={{
              roomId,
              forceExpanded: true,
              openCreate: focusCreateRequested,
              onClose: () => toggleFocusInspector(false),
            }}
            className="flex h-full min-h-0 shrink-0 overflow-hidden"
          />
        )}
      </div>
    </ReportSplitPane>
  );
}
