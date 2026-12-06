import { useState, type DragEvent } from "react";
import type { ChatMsg, PinnedMessage, QueuedMessage } from "@/api/types.ts";
import { useToast, Icon } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { FailedOutgoing } from "@/state/workspaceStore.ts";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { Composer, classifyAttachmentKind } from "./Composer.tsx";
import { BranchTaskDialog } from "./BranchTaskDialog.tsx";
import { LivePlanDock } from "./LivePlanDock.tsx";
import { MessageList } from "./MessageList.tsx";
import { QueuedMessagesTray } from "./QueuedMessagesTray.tsx";
import { ReportSplitPane } from "./ReportSplitPane.tsx";
import { TraceDrawer } from "./TraceDrawer.tsx";

const EMPTY_MESSAGES: readonly ChatMsg[] = [];
const EMPTY_PINNED: readonly PinnedMessage[] = [];
const EMPTY_QUEUED: readonly QueuedMessage[] = [];
const EMPTY_FAILED: readonly FailedOutgoing[] = [];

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

  const [dragOver, setDragOver] = useState(false);
  const [branchingMessage, setBranchingMessage] = useState<ChatMsg | null>(null);

  const room = state?.rooms?.find((r) => r.id === roomId) ?? state?.rooms?.[0];
  const roomName = room?.name ?? (roomId === 1 ? "Emberhut" : `Room #${roomId}`);
  const roomAgent = state?.agents?.find((a) => a.id !== "main" && a.room === roomId);
  const authorLabel = roomAgent?.name ?? state?.emberName?.name ?? "Ember";
  const isWorking = Boolean(liveTurn || (state?.room === roomId && state.busy));
  const pinnedIds = new Set(pinned.map((p) => p.id));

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
          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-[16px] border-2 border-dashed border-[var(--eh-accent)] bg-[var(--eh-surface-popover)]/95 text-[var(--eh-text)]">
              <Icon name="upload" className="h-6 w-6 text-[var(--eh-accent)]" />
              <span className="text-[14px] font-semibold">Drop files to attach to {roomName}</span>
            </div>
          )}

          <MessageList
            roomId={roomId}
            roomName={roomName}
            authorLabel={authorLabel}
            messages={messages}
            pinnedIds={pinnedIds}
            queued={queued}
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
            onNavigate={(target) => store.getState().navigate(target)}
            onOpenExternal={onOpenExternal}
            onConnectHut={() => store.getState().navigate({ kind: "connect" })}
            connectionMode={connectionMode}
            isMac={isMac}
          />

          {liveTurn?.plan && liveTurn.plan.length > 0 && <LivePlanDock items={liveTurn.plan} />}

          <QueuedMessagesTray
            queued={queued}
            onRunNow={(id) => store.getState().runQueuedNow(roomId, id)}
            onCancel={(id) => store.getState().cancelQueued(roomId, id)}
          />

          <Composer roomId={roomId} roomName={roomName} isMac={isMac} isWorking={isWorking} voiceSupported={state?.voice !== false} />

          <TraceDrawer />

          <BranchTaskDialog message={branchingMessage} onClose={() => setBranchingMessage(null)} />
        </div>
        <PluginSlot
          slot="chat.rightRail"
          context={{ roomId }}
          className="w-[300px] shrink-0 overflow-y-auto border-l border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-3"
        />
      </div>
    </ReportSplitPane>
  );
}
