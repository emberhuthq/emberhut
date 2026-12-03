import {
  ArrowUp,
  CalendarClock,
  CheckSquare,
  Cpu,
  Inbox,
  MoreHorizontal,
  Palette,
  Paperclip,
  PlugZap,
  Server,
  Sparkles,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ChatMsg, EmberhutState, Live, RoomRow } from "@/api/types.ts";
import {
  Badge,
  Button,
  Chip,
  DropdownMenu,
  EmptyState,
  IconButton,
  ListRow,
  LivingEmberMark,
  Markdown,
  Section,
  SplitPane,
  Surface,
  Textarea,
  Tooltip,
  cn,
  useToast,
} from "@/design-system/index.ts";
import type { HutStatusSnapshot, PickedFile } from "@/shared/ipc.ts";
import type { AppRoute } from "./TitleBar.tsx";

const PREVIEW_ROOMS: readonly RoomRow[] = [
  { id: 1, name: "Emberhut", unread: 1, needs: 2, busy: false, active: true, goal: 1 },
  { id: 2, name: "Desktop Shell", unread: 0, needs: 0, busy: false, active: true, goal: 2 },
  { id: 3, name: "Design System", unread: 0, needs: 0, busy: false, active: true, goal: 4 },
  { id: 4, name: "Local Hut Runtime", unread: 0, needs: 0, busy: false, active: true, goal: 3 },
];

const PREVIEW_MESSAGES: readonly ChatMsg[] = [
  {
    id: 101,
    mine: true,
    time: "09:40",
    text: "Verify the Electron sidecar boundary and design tokens before we port the full chat stream.",
  },
  {
    id: 102,
    mine: false,
    time: "09:41",
    text: `Here is the verified Phase 1 layout inside the single \`BrowserWindow\` shell:

- **Design System synced:** \`Paper\` dark & light tokens map 1:1 from \`GET /api/theme\` with zero hardcoded component hex literals.
- **Rust hut sidecar:** \`emberhut-server\` manages SQLite, Recall, MCP, and agent turns over loopback HTTP/SSE (\`/api/live?v=3\`).
- **Native selection & reports:** Markdown prose, tables, and code blocks use native DOM ranges and selectable blocks.

\`\`\`ts
const status = await window.emberhut.hut.status();
if (status.running && status.url) {
  console.info("Hut ready at", status.url);
}
\`\`\``,
  },
  {
    id: 103,
    mine: true,
    time: "09:42",
    text: "Great — keep the GPUI app completely untouched until Phase 5 parity cutover.",
  },
];

function goalDotColor(goal: number | null | undefined): string {
  if (!goal || goal < 1) return "var(--eh-text-faint)";
  const idx = ((goal - 1) % 7) + 1;
  return `var(--eh-goal-${idx})`;
}

export interface WorkspaceShellProps {
  sidebarOpen: boolean;
  sidebarWidth: number;
  onSidebarWidthChange: (width: number) => void;
  hutStatus: HutStatusSnapshot | null;
  liveState: EmberhutState | null;
  liveTurn: Live | null;
  connectedUrl: string | null;
  onNavigateRoute: (route: AppRoute) => void;
  onSendMessage?: (room: number, text: string) => Promise<void>;
  onSelectRoom?: (roomId: number) => void;
  onPickFiles: () => Promise<PickedFile[]>;
  onOpenExternal: (url: string) => void;
}

/** Primary desktop workspace preview: resizable sidebar + live/preview chat stage + composer. */
export function WorkspaceShell({
  sidebarOpen,
  sidebarWidth,
  onSidebarWidthChange,
  hutStatus,
  liveState,
  liveTurn,
  connectedUrl,
  onNavigateRoute,
  onSendMessage,
  onSelectRoom,
  onPickFiles,
  onOpenExternal,
}: WorkspaceShellProps) {
  const { pushToast } = useToast();
  const [previewRoom, setPreviewRoom] = useState(1);
  const [previewMessages, setPreviewMessages] = useState<readonly ChatMsg[]>(PREVIEW_MESSAGES);
  const [draft, setDraft] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<PickedFile[]>([]);
  const [showEmptyPreview, setShowEmptyPreview] = useState(false);
  const [sending, setSending] = useState(false);

  const isLive = Boolean(connectedUrl && liveState);
  const rooms = liveState?.rooms?.length ? liveState.rooms : PREVIEW_ROOMS;
  const listedRooms = rooms.filter((r) => r.id !== 1);
  const activeRoomId = liveState?.room ?? previewRoom;
  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? rooms[0]!;
  const emberName = liveState?.emberName?.name ?? "Your ember";
  const needsTotal = liveState?.needs?.total ?? (isLive ? 0 : 2);
  const messages = isLive ? (liveState?.chat ?? []) : previewMessages;

  const handleRoomPick = (roomId: number) => {
    setShowEmptyPreview(false);
    if (isLive && onSelectRoom) {
      onSelectRoom(roomId);
    } else {
      setPreviewRoom(roomId);
    }
  };

  const handleAttach = () => {
    onPickFiles()
      .then((files) => {
        if (files.length > 0) {
          setAttachedFiles((prev) => [...prev, ...files]);
        } else {
          pushToast({
            title: "File picker ready",
            description: "Native Electron file selection attaches files directly to the composer.",
            tone: "info",
          });
        }
      })
      .catch(() => undefined);
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      if (isLive && onSendMessage) {
        await onSendMessage(activeRoom.id, trimmed);
      } else {
        const nextMsg: ChatMsg = {
          id: Date.now(),
          mine: true,
          time: "Now",
          text: trimmed,
        };
        setPreviewMessages((prev) => [...prev, nextMsg]);
        setShowEmptyPreview(false);
      }
      setDraft("");
      setAttachedFiles([]);
    } catch (err) {
      pushToast({
        title: "Failed to send message",
        description: err instanceof Error ? err.message : "Unknown error",
        tone: "danger",
      });
    } finally {
      setSending(false);
    }
  };

  const sidebar = (
    <div className="flex h-full flex-col bg-[var(--eh-sidebar-bg)] text-[var(--eh-text)]">
      {/* Top Ember Identity Row */}
      <div className="px-2.5 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1">
          <ListRow
            className="flex-1"
            title={emberName}
            subtitle={liveTurn?.doing ?? (isLive ? "Connected · Ready" : "Preview · Paper Theme")}
            leading={<LivingEmberMark size={20} state={liveTurn ? "working" : "idle"} />}
            unread={!isLive || Boolean(rooms[0]?.unread)}
            selected={activeRoom.id === 1 && !showEmptyPreview}
            onClick={() => handleRoomPick(1)}
          />
          <DropdownMenu
            align="end"
            aria-label="Assistant menu"
            items={[
              {
                id: "connect",
                label: isLive ? "Connection settings" : "Connect to hut…",
                icon: <PlugZap className="h-3.5 w-3.5" />,
                onSelect: () => onNavigateRoute("connect"),
              },
              {
                id: "gallery",
                label: "Design System Gallery",
                icon: <Palette className="h-3.5 w-3.5" />,
                onSelect: () => onNavigateRoute("gallery"),
              },
            ]}
            trigger={({ toggle, ...aria }) => (
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Assistant options"
                onClick={toggle}
                icon={<MoreHorizontal className="h-3.5 w-3.5" />}
                {...aria}
              />
            )}
          />
        </div>
      </div>

      {/* Scrollable Navigation */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-2">
        <div className="flex flex-col gap-0.5">
          <ListRow
            title="Needs you"
            compact
            leading={<Inbox className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            trailing={
              needsTotal > 0 ? (
                <Badge tone="accent" variant="solid">
                  {needsTotal}
                </Badge>
              ) : undefined
            }
            onClick={() =>
              pushToast({
                title: "Needs you arrives in Phase 3",
                description: "Decision board & inline asks follow the flagship Phase 2 chat rollout.",
                tone: "info",
              })
            }
          />
          <ListRow
            title="Tasks"
            compact
            leading={<CheckSquare className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => pushToast({ title: "Tasks board arrives in Phase 3", tone: "info" })}
          />
          <ListRow
            title="Scheduled"
            compact
            leading={<CalendarClock className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => pushToast({ title: "Scheduled jobs arrive in Phase 4", tone: "info" })}
          />
          <ListRow
            title="Huts"
            compact
            leading={<Server className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => onNavigateRoute("connect")}
          />
        </div>

        <Section title="Rooms" count={listedRooms.length} collapsible>
          {listedRooms.map((room, index) => (
            <ListRow
              key={room.id}
              compact
              title={room.name}
              selected={room.id === activeRoom.id}
              unread={room.unread > 0}
              leading={<span aria-hidden="true" style={{ backgroundColor: goalDotColor(room.goal) }} className="h-2 w-2 rounded-full" />}
              trailing={index < 9 ? <span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">⌘{index + 1}</span> : undefined}
              onClick={() => handleRoomPick(room.id)}
            />
          ))}
        </Section>
      </div>

      {/* Footer Status Strip */}
      <div className="border-t border-[var(--eh-border-subtle)] p-2.5">
        <div className="flex items-center justify-between gap-2 rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-2.5 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[12px] font-medium text-[var(--eh-text)]">
                {hutStatus?.running ? "Local Hut" : isLive ? "Remote Server" : "Shell Preview"}
              </span>
              <span className="truncate font-mono text-[10.5px] text-[var(--eh-text-faint)]">
                {connectedUrl ?? (hutStatus?.url || "127.0.0.1:18990")}
              </span>
            </div>
          </div>
          <Badge tone={hutStatus?.running || isLive ? "success" : "neutral"} dot>
            {hutStatus?.running || isLive ? "Live" : "Idle"}
          </Badge>
        </div>
      </div>
    </div>
  );

  let timelineContent: ReactNode;
  if (showEmptyPreview || messages.length === 0) {
    timelineContent = (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<Sparkles className="h-5 w-5 text-[var(--eh-accent)]" />}
          title={`Start talking in ${activeRoom.name}`}
          description="Send a message below, connect a running emberhut-server, or switch to the Design System Gallery to inspect every primitive."
          action={
            <Button variant="primary" size="sm" onClick={() => setShowEmptyPreview(false)}>
              Show Preview Conversation
            </Button>
          }
          secondaryAction={
            <Button variant="secondary" size="sm" onClick={() => onNavigateRoute("connect")}>
              Connect Hut
            </Button>
          }
        />
      </div>
    );
  } else {
    timelineContent = (
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-4 px-6 py-6">
        {messages.map((msg) => (
          <div key={msg.id} className={cn("flex flex-col gap-1", msg.mine ? "items-end" : "items-start")}>
            <div
              className={cn(
                "max-w-[84%] rounded-[14px] px-4 py-2.5 text-[13.5px] shadow-[var(--eh-shadow-sm)]",
                msg.mine
                  ? "bg-[var(--eh-bubble-mine)] text-[var(--eh-on-bubble-mine)]"
                  : "border border-[var(--eh-bubble-theirs-edge)] bg-[var(--eh-bubble-theirs)] text-[var(--eh-text)]",
              )}
            >
              <Markdown source={msg.text} inverted={msg.mine} onOpenLink={onOpenExternal} />
            </div>
            <span className="px-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
              {msg.mine ? "You" : emberName} · {msg.time}
            </span>
          </div>
        ))}

        {liveTurn && (
          <div className="flex flex-col items-start gap-1">
            <Surface elevation="raised" radius="md" padding="sm" className="max-w-[84%] px-4 py-3">
              <div className="mb-1.5 flex items-center gap-2 text-[12px] font-medium text-[var(--eh-info)]">
                <LivingEmberMark size={16} state="working" />
                <span>{liveTurn.doing ?? "Working…"}</span>
              </div>
              {liveTurn.text && <Markdown source={liveTurn.text} onOpenLink={onOpenExternal} />}
            </Surface>
          </div>
        )}
      </div>
    );
  }

  return (
    <SplitPane
      side="left"
      widthPx={sidebarWidth}
      onWidthChange={onSidebarWidthChange}
      minPx={190}
      maxPx={420}
      defaultPx={260}
      minOtherPx={420}
      collapsed={!sidebarOpen}
      paneLabel="Resize workspace sidebar"
      pane={sidebar}
      className="flex-1 bg-[var(--eh-surface)]"
      contentClassName="bg-[var(--eh-surface)]"
    >
      {/* Room Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            style={{ backgroundColor: goalDotColor(activeRoom.goal) }}
            className="h-2.5 w-2.5 shrink-0 rounded-full"
          />
          <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--eh-text)]">{activeRoom.name}</h2>
          <Badge tone={isLive ? "info" : "neutral"} dot>
            {isLive ? "SSE v3 Live" : "Phase 1 Shell Preview"}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setShowEmptyPreview((v) => !v)}>
            {showEmptyPreview ? "Show Thread" : "Empty State"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onNavigateRoute("gallery")}>
            Design System
          </Button>
        </div>
      </div>

      {/* Chat Messages Area */}
      <div className="flex flex-1 flex-col overflow-y-auto bg-[var(--eh-surface)]">{timelineContent}</div>

      {/* Composer */}
      <div className="shrink-0 bg-[var(--eh-surface)] px-5 pt-2 pb-4">
        <div className="mx-auto flex w-full max-w-[780px] flex-col gap-2 rounded-[16px] border border-[var(--eh-border)] bg-[var(--eh-bg)] p-2 shadow-[var(--eh-shadow-sm)] focus-within:border-[var(--eh-accent)] focus-within:ring-2 focus-within:ring-[var(--eh-focus-ring)]">
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-1.5 pt-1">
              {attachedFiles.map((file, idx) => (
                <Chip
                  key={`${file.path}-${idx}`}
                  label={file.name}
                  onRemove={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                  removeLabel={`Remove ${file.name}`}
                />
              ))}
            </div>
          )}
          <div className="flex items-end gap-2 px-0.5">
            <Tooltip content="Attach files">
              <IconButton
                size="md"
                variant="ghost"
                aria-label="Attach files"
                onClick={handleAttach}
                icon={<Paperclip className="h-4 w-4" />}
              />
            </Tooltip>
            <Textarea
              aria-label={`Message ${activeRoom.name}`}
              placeholder={isLive ? `Message ${activeRoom.name}…` : `Try typing a preview message in ${activeRoom.name}…`}
              rows={1}
              maxRows={6}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onSubmitEnter={() => {
                handleSend().catch(() => undefined);
              }}
              className="flex-1 [&_textarea]:min-h-[32px] [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-1 [&_textarea]:py-[6px] [&_textarea]:leading-[20px] [&_textarea]:focus:ring-0"
            />
            <Button
              size="md"
              variant="primary"
              disabled={!draft.trim() || sending}
              loading={sending}
              aria-label="Send message"
              onClick={() => {
                handleSend().catch(() => undefined);
              }}
              iconLeft={<ArrowUp className="h-3.5 w-3.5" />}
            >
              Send
            </Button>
          </div>
        </div>
      </div>
    </SplitPane>
  );
}
