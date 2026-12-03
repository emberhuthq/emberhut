import { ArrowLeft, Bell, BellOff, BellRing, Info, Minus, PanelLeft, Search, Square, X } from "lucide-react";
import { useState } from "react";
import type { PinnedMessage } from "@/api/types.ts";
import { routeTitle } from "@/app/routes.ts";
import { Badge, IconButton, cn } from "@/design-system/index.ts";
import { PinnedMessagesBar } from "@/features/chat/PinnedMessagesBar.tsx";
import { RoomIconBadge } from "@/features/notifications/RoomIconBadge.tsx";
import { RoomNotificationModal } from "@/features/notifications/RoomNotificationModal.tsx";
import type { PlatformInfo } from "@/shared/ipc.ts";
import { effectiveNotificationMode, formatMuteRemaining, isDefaultRoomNotificationPrefs } from "@/state/roomNotifications.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { ThemePopover } from "./ThemePopover.tsx";

const EMPTY_PINNED: readonly PinnedMessage[] = [];

function goalDotColor(goal: number | null | undefined): string {
  if (!goal || goal < 1) return "var(--eh-text-faint)";
  const idx = ((goal - 1) % 7) + 1;
  return `var(--eh-goal-${idx})`;
}

export interface WorkspaceHeaderProps {
  isMac: boolean;
  platform?: PlatformInfo;
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
}

/** Unified 40px native drag header: collapsed sidebar restore, room/page title, quiet inline pins, search trigger, and appearance popover. */
export function WorkspaceHeader({ isMac, platform, onMinimize, onToggleMaximize, onClose }: WorkspaceHeaderProps) {
  const store = useWorkspaceStoreApi();
  const route = useWorkspace((s) => s.route);
  const canGoBack = useWorkspace((s) => s.history.length > 0);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const state = useWorkspace((s) => s.state);
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const pinned = useWorkspace((s) => s.pinnedByRoom[activeRoom] ?? EMPTY_PINNED);
  const liveTurn = useWorkspace((s) => s.liveTurn);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const roomNotificationsByRoom = useWorkspace((s) => s.roomNotificationsByRoom);
  const [notifModalOpen, setNotifModalOpen] = useState(false);

  const isRoom = route.kind === "room";
  const room = state?.rooms?.find((r) => r.id === activeRoom) ?? state?.rooms?.[0];
  const roomNotifPrefs = isRoom ? (roomNotificationsByRoom[activeRoom] ?? room?.notifications ?? state?.roomNotifications ?? null) : null;
  const effNotifMode = effectiveNotificationMode(roomNotifPrefs);
  const muteRemaining = formatMuteRemaining(roomNotifPrefs);
  const hasCustomNotifPrefs = Boolean(roomNotifPrefs && !isDefaultRoomNotificationPrefs(roomNotifPrefs));
  const notifTooltip =
    effNotifMode === "muted"
      ? `Notifications: Muted${muteRemaining ? ` (${muteRemaining})` : ""}`
      : effNotifMode === "important"
        ? "Notifications: Important only"
        : "Notifications: All messages";
  const isWorking = Boolean(liveTurn || (state?.room === activeRoom && state.busy));
  const titleText = isRoom ? (room?.name ?? `Room #${activeRoom}`) : routeTitle(route, state);

  const isWin = Boolean(platform?.isElectron && platform.platform === "win32");
  const isLinuxElectron = Boolean(platform?.isElectron && platform.platform === "linux");
  const sidebarShortcut = isMac ? "⌃⌘S" : "Ctrl+Shift+S";

  const degradedBadge =
    connectionMode === "signed_out"
      ? { label: "Sign in required", tone: "danger" as const }
      : connectionMode === "offline"
        ? { label: "Offline", tone: "danger" as const }
        : connectionMode === "reconnecting"
          ? { label: "Reconnecting…", tone: "warn" as const }
          : connectionMode === "fallback"
            ? { label: "Fallback", tone: "warn" as const }
            : null;

  return (
    <header
      className={cn(
        "eh-drag-region flex h-10 shrink-0 select-none items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-3.5",
        isWin && "pr-[140px]",
      )}
    >
      <div className="eh-no-drag flex min-w-0 items-center gap-2">
        {!sidebarOpen && (
          <>
            {isMac && <div className="w-[72px] shrink-0" aria-hidden="true" />}
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Show sidebar"
              tooltip="Show sidebar"
              shortcut={sidebarShortcut}
              onClick={() => store.getState().toggleSidebar()}
              icon={<PanelLeft className="h-4 w-4" />}
            />
          </>
        )}

        {canGoBack && (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Back"
            tooltip={`Back (${isMac ? "⌘[" : "Ctrl+["})`}
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={() => store.getState().goBack()}
          />
        )}

        {isRoom && roomNotifPrefs?.icon ? (
          <RoomIconBadge icon={roomNotifPrefs.icon} roomName={titleText} size="xs" />
        ) : isRoom && room?.goal ? (
          <span aria-hidden="true" style={{ backgroundColor: goalDotColor(room.goal) }} className="h-2 w-2 shrink-0 rounded-full" />
        ) : null}

        <h2 className="truncate text-[13.5px] font-semibold tracking-[-0.012em] text-[var(--eh-text)]">{titleText}</h2>

        {isRoom && pinned.length > 0 && (
          <PinnedMessagesBar
            roomId={activeRoom}
            pinned={pinned}
            variant="pill"
            onJumpToMessage={(messageId) => {
              store
                .getState()
                .jumpToMessage(activeRoom, messageId)
                .catch(() => undefined);
            }}
            onUnpinMessage={(messageId) => store.getState().unpinMessage(activeRoom, messageId)}
          />
        )}

        {isRoom && isWorking && (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--eh-text-muted)]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--eh-accent)]" aria-hidden="true" />
            <span className="hidden sm:inline">Working…</span>
          </span>
        )}

        {degradedBadge && (
          <div className="flex items-center gap-1.5">
            <Badge tone={degradedBadge.tone} dot>
              {degradedBadge.label}
            </Badge>
            {connectionMode === "signed_out" && (
              <button
                type="button"
                onClick={() => store.getState().navigate({ kind: "connect" })}
                className="text-[11.5px] font-medium text-[var(--eh-accent)] hover:underline"
              >
                Sign in
              </button>
            )}
          </div>
        )}
      </div>

      <div className="eh-no-drag flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label="Search workspace"
          data-testid="titlebar-spotlight-trigger"
          onClick={() => store.getState().setSpotlightOpen(true)}
          className="inline-flex h-7 items-center gap-1.5 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-bg)]/80 px-2 text-[12px] text-[var(--eh-text-faint)] transition-colors duration-150 hover:border-[var(--eh-border)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text-muted)]"
        >
          <Search className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Search…</span>
          <kbd className="hidden rounded border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-1 py-0.5 font-mono text-[10px] leading-none sm:inline">
            {isMac ? "⌘K" : "Ctrl+K"}
          </kbd>
        </button>

        {isRoom && (
          <>
            <IconButton
              size="sm"
              variant="ghost"
              data-testid="room-notifications-trigger"
              aria-label="Room notification settings"
              tooltip={notifTooltip}
              onClick={() => setNotifModalOpen(true)}
              icon={
                <span className="relative inline-flex items-center justify-center">
                  {effNotifMode === "muted" ? (
                    <BellOff className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />
                  ) : effNotifMode === "important" ? (
                    <BellRing className="h-3.5 w-3.5 text-[var(--eh-accent)]" />
                  ) : (
                    <Bell className="h-3.5 w-3.5" />
                  )}
                  {hasCustomNotifPrefs && effNotifMode !== "muted" && (
                    <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-[var(--eh-accent)]" />
                  )}
                </span>
              }
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Room node card & links"
              tooltip="Node card & links"
              icon={<Info className="h-3.5 w-3.5" />}
              onClick={() => store.getState().navigate({ kind: "nodeDetails", roomId: activeRoom })}
            />
          </>
        )}

        <ThemePopover />

        {isLinuxElectron && (
          <div className="ml-1 flex items-center gap-0.5 border-l border-[var(--eh-border-subtle)] pl-1.5">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Minimize window"
              onClick={onMinimize}
              icon={<Minus className="h-3.5 w-3.5" />}
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={platform?.isMaximized ? "Restore window" : "Maximize window"}
              onClick={onToggleMaximize}
              icon={<Square className="h-3 w-3" />}
            />
            <IconButton size="sm" variant="ghost" aria-label="Close window" onClick={onClose} icon={<X className="h-3.5 w-3.5" />} />
          </div>
        )}
      </div>

      {isRoom && <RoomNotificationModal roomId={activeRoom} open={notifModalOpen} onOpenChange={setNotifModalOpen} />}
    </header>
  );
}
