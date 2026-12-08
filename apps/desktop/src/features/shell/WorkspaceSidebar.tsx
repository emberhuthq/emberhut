import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { PHASE_ROUTE_META, routeKey, type DesktopRoute } from "@/app/routes.ts";
import {
  Badge,
  Button,
  ContextMenu,
  DropdownMenu,
  IconButton,
  Input,
  ListRow,
  LivingEmberMark,
  Tooltip,
  cn,
  Icon,
  type ListRowProps,
} from "@/design-system/index.ts";
import { RoomIconBadge } from "@/features/notifications/RoomIconBadge.tsx";
import { RoomNotificationModal } from "@/features/notifications/RoomNotificationModal.tsx";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { effectiveNotificationMode } from "@/state/roomNotifications.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { agentSubtitle, isArchived, isPaused, listSidebarRooms } from "./sidebarRooms.ts";
import { SystemHealthPopover } from "./SystemHealthPopover.tsx";
import { useShellCounts } from "./useShellCounts.ts";

const GROUP_KEY_PREFIX = "emberhut:sidebar-group:";

function readGroupOpen(id: string, fallback: boolean): boolean {
  try {
    const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(GROUP_KEY_PREFIX + id);
    return stored === null ? fallback : stored === "true";
  } catch {
    return fallback;
  }
}

function writeGroupOpen(id: string, open: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(GROUP_KEY_PREFIX + id, open ? "true" : "false");
  } catch {
    // Ignore storage unavailability in restricted contexts.
  }
}

interface SidebarGroupProps {
  id: string;
  title: string;
  count?: number;
  defaultOpen?: boolean;
  action?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}

/** A quiet sidebar group: a sentence-case label that folds its rows away (its open state is remembered). */
function SidebarGroup({ id, title, count, defaultOpen = true, action, children, "data-testid": testId }: SidebarGroupProps) {
  const [open, setOpen] = useState(() => readGroupOpen(id, defaultOpen));
  return (
    <section data-testid={testId} className="flex flex-col">
      <div className="group/label flex h-[28px] items-center justify-between gap-2 pr-1 pl-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            writeGroupOpen(id, !open);
            setOpen(!open);
          }}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-[var(--eh-radius-sm)] text-left text-caption font-medium text-[var(--eh-text-tertiary)] transition-colors hover:text-[var(--eh-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
        >
          <span className="truncate">{title}</span>
          {count !== undefined && count > 0 && <span className="tabular-nums opacity-70">{count}</span>}
          <Icon
            name="chevron-right"
            aria-hidden="true"
            className={cn(
              "h-3 w-3 shrink-0 opacity-0 transition-[transform,opacity] duration-150 group-hover/label:opacity-100",
              open && "rotate-90",
            )}
          />
        </button>
        {action && <div className="flex shrink-0 items-center">{action}</div>}
      </div>
      {open && <div className="flex flex-col gap-px">{children}</div>}
    </section>
  );
}

/** A 32px sidebar row (rows with a second line grow to fit it). */
function NavRow({ subtitle, className, ...rest }: ListRowProps) {
  return <ListRow subtitle={subtitle} className={cn(subtitle ? undefined : "h-[32px]", className)} {...rest} />;
}

/**
 * The trailing count beside a row: a quiet number; when it waits on you, a 6px amber dot and the number in a small
 * focal-accent pill (one of the four places the accent shows).
 */
function Count({ value, waiting = false, testId }: { value: number; waiting?: boolean; testId?: string }) {
  if (value <= 0) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      {waiting && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--eh-status-warning)]" />}
      <span
        data-testid={testId}
        className={cn(
          "text-caption tabular-nums",
          waiting
            ? "rounded-full bg-[var(--eh-focal-soft)] px-1.5 font-semibold text-[var(--eh-focal-text)]"
            : "text-[var(--eh-text-tertiary)]",
        )}
      >
        {value}
      </span>
    </span>
  );
}

const ICON = "h-3.5 w-3.5 text-[var(--eh-text-muted)]";

export interface WorkspaceSidebarProps {
  isMac: boolean;
}

/**
 * The open sidebar (244px): the ember's menu, a flat primary group (Chat, Needs You, Tasks), Rooms, then quiet folded
 * groups (Work, Vault, Tools) and a quiet footer that only speaks up when the connection is degraded.
 */
export function WorkspaceSidebar({ isMac }: WorkspaceSidebarProps) {
  const store = useWorkspaceStoreApi();
  const state = useWorkspace((s) => s.state);
  const route = useWorkspace((s) => s.route);
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const liveTurn = useWorkspace((s) => s.liveTurn);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const failover = useWorkspace((s) => s.failover);
  const lastError = useWorkspace((s) => s.lastError);
  const roomNotificationsByRoom = useWorkspace((s) => s.roomNotificationsByRoom);
  const showAllSidebarSections = useWorkspace((s) => s.showAllSidebarSections);
  const { openTaskCount, delegatedCount, myTasksCount, runningDelegated, pendingApprovals, needsCount } = useShellCounts();

  const [roomFilter, setRoomFilter] = useState("");
  const [iconRoomId, setIconRoomId] = useState<number | null>(null);
  const [retryingPrimary, setRetryingPrimary] = useState(false);
  const navContainerRef = useRef<HTMLDivElement | null>(null);

  const isDegraded =
    connectionMode === "offline" || connectionMode === "reconnecting" || connectionMode === "fallback" || connectionMode === "signed_out";
  const rooms = useMemo(() => state?.rooms ?? [], [state?.rooms]);
  const { mainRoom, regularRooms, agentRooms } = useMemo(() => listSidebarRooms(rooms, state?.agents), [rooms, state?.agents]);
  const mainRoomId = mainRoom?.id ?? 1;
  const filteredRooms = useMemo(() => {
    const q = roomFilter.trim().toLowerCase();
    if (!q) return regularRooms;
    return regularRooms.filter((r) => r.name.toLowerCase().includes(q));
  }, [regularRooms, roomFilter]);

  const projects = state?.projects ?? [];
  const goals = state?.goals ?? [];
  const activeRouteKey = routeKey(route);

  const emberName = state?.emberName?.name?.trim() || "Ember";
  const emberBusy = Boolean(liveTurn || mainRoom?.busy);

  const handleNavKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    const container = navContainerRef.current;
    if (!container) return;
    const buttons = Array.from(container.querySelectorAll<HTMLElement>("button:not([disabled])"));
    if (buttons.length === 0) return;
    const idx = buttons.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    const nextIdx = e.key === "ArrowDown" ? (idx < 0 ? 0 : (idx + 1) % buttons.length) : idx <= 0 ? buttons.length - 1 : idx - 1;
    buttons[nextIdx]?.focus();
  };

  const navigateTo = (target: DesktopRoute) => {
    store.getState().navigate(target);
  };

  const modKey = isMac ? "⌘" : "Ctrl+";

  const degradedLabel =
    connectionMode === "fallback"
      ? "Fallback"
      : connectionMode === "reconnecting"
        ? "Reconnecting…"
        : connectionMode === "signed_out"
          ? "Signed out"
          : "Offline";
  const degradedTone = connectionMode === "offline" || connectionMode === "signed_out" ? ("danger" as const) : ("warn" as const);

  const mainPrefs = mainRoom ? (roomNotificationsByRoom[mainRoom.id] ?? mainRoom.notifications ?? null) : null;
  const mainMuted = effectiveNotificationMode(mainPrefs) === "muted";
  const mutedIcon = <Icon name="bell-off" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-label="Muted" />;

  const withEmberRow = (
    <NavRow
      data-testid="sidebar-nav-with-agent"
      title={`With ${emberName}`}
      selected={route.kind === "tasks" && route.owner === "assistant"}
      leading={<Icon name="flame" className={ICON} />}
      trailing={
        delegatedCount > 0 || runningDelegated ? (
          <span className="inline-flex items-center gap-1.5">
            {runningDelegated && (
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--eh-status-success)]" title="Active agent work" />
            )}
            {delegatedCount > 0 && <span className="text-caption tabular-nums text-[var(--eh-text-tertiary)]">{delegatedCount}</span>}
          </span>
        ) : undefined
      }
      onClick={() => navigateTo({ kind: "tasks", owner: "assistant" })}
    />
  );
  const approvalsRow = (
    <NavRow
      data-testid="sidebar-nav-approvals"
      title="Approvals"
      selected={route.kind === "approvals" || route.kind === "approval"}
      leading={<Icon name="shield-check" className={ICON} />}
      trailing={<Count value={pendingApprovals} waiting />}
      onClick={() => navigateTo({ kind: "approvals" })}
    />
  );

  return (
    <div
      ref={navContainerRef}
      onKeyDown={handleNavKeyDown}
      data-testid="workspace-sidebar"
      className="flex h-full flex-col pt-[9px] text-[var(--eh-text)]"
    >
      {/* Identity row: lines up with the panel's 46px header. */}
      <div className="eh-drag-region flex h-[46px] shrink-0 select-none items-center justify-between gap-1.5 border-b border-[var(--eh-border-light)] px-2.5">
        <div className="eh-no-drag flex min-w-0 flex-1 items-center gap-1">
          {isMac && <div className="w-[64px] shrink-0" aria-hidden="true" />}
          <DropdownMenu
            align="start"
            aria-label="Workspace actions"
            items={[
              {
                id: "spotlight",
                label: "Search Workspace…",
                icon: <Icon name="search" className="h-3.5 w-3.5" />,
                shortcut: `${modKey}K`,
                onSelect: () => store.getState().setSpotlightOpen(true),
              },
              {
                id: "quick-note",
                label: "Quick Note",
                icon: <Icon name="sticky-note" className="h-3.5 w-3.5" />,
                shortcut: isMac ? "⇧⌘N" : "Ctrl+Shift+N",
                onSelect: () => store.getState().setQuickNoteOpen(true),
              },
              {
                id: "machines",
                label: "Devices",
                icon: <Icon name="laptop" className="h-3.5 w-3.5" />,
                onSelect: () => navigateTo({ kind: "machines" }),
              },
              {
                id: "settings",
                label: "Settings…",
                icon: <Icon name="settings" className="h-3.5 w-3.5" />,
                shortcut: `${modKey},`,
                onSelect: () => navigateTo({ kind: "settings" }),
              },
            ]}
            trigger={({ toggle, ...aria }) => (
              <button
                type="button"
                aria-label="Workspace menu"
                onClick={toggle}
                className="flex h-[32px] min-w-0 items-center gap-2 rounded-[var(--eh-radius-row)] px-2 text-left transition-colors duration-150 hover:bg-[var(--eh-nav-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-focus-ring)]"
                {...aria}
              >
                <LivingEmberMark size={18} state={emberBusy ? "working" : "idle"} />
                <span className="truncate text-body font-semibold tracking-[-0.015em] text-[var(--eh-text)]">{emberName}</span>
                <Icon name="chevron-down" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />
              </button>
            )}
          />
        </div>

        <div className="eh-no-drag shrink-0">
          <IconButton
            size="md"
            variant="ghost"
            aria-label="Collapse sidebar"
            tooltip="Collapse sidebar"
            shortcut={`${modKey}B`}
            onClick={() => store.getState().toggleSidebar()}
            icon={<Icon name="panel-left" className="h-[18px] w-[18px]" />}
          />
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-2 pt-2 pb-3">
        {/* Primary: flat, no label. */}
        <div className="flex flex-col gap-px">
          <NavRow
            data-testid="sidebar-nav-home"
            title={showAllSidebarSections ? (mainRoom?.name ?? emberName) : "Chat"}
            leading={
              !emberBusy && mainPrefs?.icon ? (
                <RoomIconBadge icon={mainPrefs.icon} roomName={mainRoom?.name ?? emberName} roomKey={String(mainRoomId)} size="xs" />
              ) : (
                <LivingEmberMark size={16} state={emberBusy ? "working" : "idle"} />
              )
            }
            unread={Boolean(mainRoom?.unread)}
            selected={route.kind === "room" && activeRoom === mainRoomId}
            trailing={mainMuted ? mutedIcon : undefined}
            onClick={() => store.getState().selectRoom(mainRoomId)}
          />
          <NavRow
            data-testid="sidebar-nav-needs"
            title="Needs You"
            selected={activeRouteKey === "needs"}
            leading={<Icon name="inbox" className={ICON} />}
            trailing={<Count value={needsCount} waiting testId="sidebar-needs-badge" />}
            onClick={() => navigateTo({ kind: "needs" })}
          />
          {showAllSidebarSections && withEmberRow}
          <NavRow
            data-testid="sidebar-nav-tasks"
            title={showAllSidebarSections ? "My Tasks" : "Tasks"}
            selected={
              (route.kind === "tasks" && (showAllSidebarSections ? route.owner !== "assistant" : true)) ||
              route.kind === "task" ||
              route.kind === "session"
            }
            leading={<Icon name="check-square" className={ICON} />}
            trailing={<Count value={showAllSidebarSections ? myTasksCount : openTaskCount} />}
            onClick={() => navigateTo(showAllSidebarSections ? { kind: "tasks", owner: "owner" } : { kind: "tasks" })}
          />
          {showAllSidebarSections && approvalsRow}
        </div>

        {(showAllSidebarSections || regularRooms.length > 0) && (
          <SidebarGroup id="rooms" title="Rooms" count={regularRooms.length} data-testid="sidebar-rooms-section">
            {regularRooms.length > 5 && (
              <div className="mb-1 px-0.5">
                <Input
                  value={roomFilter}
                  onChange={(e) => setRoomFilter(e.target.value)}
                  placeholder="Filter rooms…"
                  aria-label="Filter rooms"
                  leading={<Icon name="search" className="h-3 w-3" />}
                  onClear={() => setRoomFilter("")}
                  inputSize="sm"
                  className="text-caption"
                />
              </div>
            )}
            {filteredRooms.map((room) => {
              const roomPrefs = roomNotificationsByRoom[room.id] ?? room.notifications ?? null;
              const isMuted = effectiveNotificationMode(roomPrefs) === "muted";
              return (
                <ContextMenu
                  key={room.id}
                  aria-label={`${room.name} actions`}
                  items={[
                    {
                      id: "room-icon",
                      label: "Room icon & notifications…",
                      icon: <Icon name="palette" className="h-3.5 w-3.5" />,
                      onSelect: () => setIconRoomId(room.id),
                    },
                  ]}
                >
                  <NavRow
                    data-testid={`sidebar-room-${room.id}`}
                    title={room.name}
                    subtitle={isPaused(room) ? "Paused" : undefined}
                    selected={route.kind === "room" && room.id === activeRoom}
                    unread={room.unread > 0}
                    leading={
                      room.busy ? (
                        <LivingEmberMark size={14} state="working" />
                      ) : (
                        <RoomIconBadge icon={roomPrefs?.icon} roomName={room.name} roomKey={String(room.id)} size="xs" />
                      )
                    }
                    trailing={
                      isMuted || room.needs > 0 ? (
                        <span className="flex items-center gap-1.5">
                          {isMuted && mutedIcon}
                          <Count value={room.needs} waiting />
                        </span>
                      ) : undefined
                    }
                    onClick={() => store.getState().selectRoom(room.id)}
                  />
                </ContextMenu>
              );
            })}
          </SidebarGroup>
        )}

        {agentRooms.length > 0 && (
          <SidebarGroup
            id="external-agents"
            title="External Agents"
            count={agentRooms.length}
            data-testid="sidebar-external-agents-section"
            action={
              <button
                type="button"
                data-testid="sidebar-manage-agents"
                onClick={() => navigateTo({ kind: "settings", pane: "agents" })}
                className="rounded-[var(--eh-radius-sm)] px-1.5 py-0.5 text-caption text-[var(--eh-text-tertiary)] hover:bg-[var(--eh-nav-hover)] hover:text-[var(--eh-text)]"
              >
                Manage
              </button>
            }
          >
            {agentRooms.map(({ room, agent }) => {
              const roomPrefs = roomNotificationsByRoom[room.id] ?? room.notifications ?? null;
              const isMuted = effectiveNotificationMode(roomPrefs) === "muted";
              const isOff = !agent.enabled;
              const isQuiet = isOff || isPaused(room) || isArchived(room);
              const hasUnread = room.unread > 0 && !isQuiet;
              const badgeCount = Math.max(room.needs, agent.pendingApprovals);
              return (
                <NavRow
                  key={agent.id}
                  data-testid={`sidebar-agent-room-${room.id}`}
                  title={room.name}
                  subtitle={agentSubtitle(agent, room)}
                  selected={route.kind === "room" && room.id === activeRoom}
                  unread={hasUnread}
                  className={isOff ? "opacity-65" : undefined}
                  leading={
                    room.busy ? (
                      <LivingEmberMark size={14} state="working" />
                    ) : roomPrefs?.icon ? (
                      <RoomIconBadge icon={roomPrefs.icon} roomName={room.name} roomKey={String(room.id)} size="xs" />
                    ) : (
                      <Icon name="bot" className={ICON} aria-hidden="true" />
                    )
                  }
                  trailing={
                    <div className="flex items-center gap-1.5">
                      {isMuted && mutedIcon}
                      {room.unread > 0 && !isQuiet && (
                        <span
                          data-testid={`sidebar-agent-unread-${room.id}`}
                          className="rounded-full bg-[var(--eh-focal-soft)] px-1.5 text-caption font-semibold tabular-nums text-[var(--eh-focal-text)]"
                        >
                          {room.unread}
                        </span>
                      )}
                      {!isQuiet && <Count value={badgeCount} waiting />}
                    </div>
                  }
                  onClick={() => store.getState().selectRoom(room.id)}
                />
              );
            })}
          </SidebarGroup>
        )}

        {showAllSidebarSections && !state?.ui?.hideProjects && projects.length > 0 && (
          <SidebarGroup id="projects" title="Projects" count={projects.length} defaultOpen={false}>
            {projects.map((p) => (
              <NavRow
                key={p.id}
                title={p.name}
                selected={route.kind === "project" && route.projectId === p.id}
                leading={<Icon name="folder-kanban" className={ICON} />}
                trailing={<Count value={p.open} />}
                onClick={() => navigateTo({ kind: "project", projectId: p.id })}
              />
            ))}
          </SidebarGroup>
        )}

        {showAllSidebarSections && !state?.ui?.hideGoals && goals.length > 0 && (
          <SidebarGroup id="goals" title="Goals" count={goals.length} defaultOpen={false}>
            {goals.map((g) => (
              <NavRow
                key={g.id}
                title={g.short ?? g.title}
                selected={route.kind === "goal" && route.goalId === g.id}
                leading={<Icon name="target" className={ICON} />}
                onClick={() => navigateTo({ kind: "goal", goalId: g.id })}
              />
            ))}
          </SidebarGroup>
        )}

        {showAllSidebarSections && <PluginSlot slot="sidebar.section" context={{ route, activeRoom }} />}

        <SidebarGroup id="work" title="Work" defaultOpen={false} data-testid="sidebar-work-group">
          {!showAllSidebarSections && (
            <>
              {withEmberRow}
              {approvalsRow}
            </>
          )}
          <NavRow
            title="Projects"
            selected={route.kind === "projects" || route.kind === "project"}
            leading={<Icon name="folder-kanban" className={ICON} />}
            trailing={<Count value={projects.length} />}
            onClick={() => navigateTo({ kind: "projects" })}
          />
          <NavRow
            title="Goals"
            selected={route.kind === "goals" || route.kind === "goal"}
            leading={<Icon name="target" className={ICON} />}
            trailing={<Count value={goals.length} />}
            onClick={() => navigateTo({ kind: "goals" })}
          />
          <NavRow
            title={PHASE_ROUTE_META.people.label}
            selected={route.kind === "people" || route.kind === "person"}
            leading={<Icon name="users" className={ICON} />}
            onClick={() => navigateTo({ kind: "people" })}
          />
          <NavRow
            title={PHASE_ROUTE_META.report.label}
            selected={route.kind === "report"}
            leading={<Icon name="compass" className={ICON} />}
            onClick={() => navigateTo({ kind: "report" })}
          />
        </SidebarGroup>

        <SidebarGroup id="vault" title="Vault" defaultOpen={false} data-testid="sidebar-vault-group">
          <NavRow
            data-testid="sidebar-nav-memory"
            title="Memory"
            selected={route.kind === "settings" && route.pane === "aboutYou"}
            leading={<Icon name="heart-handshake" className={ICON} />}
            onClick={() => navigateTo({ kind: "settings", pane: "aboutYou" })}
          />
          <NavRow
            data-testid="sidebar-nav-connections"
            title="Connections"
            selected={(route.kind === "settings" && route.pane === "connections") || route.kind === "environment"}
            leading={<Icon name="plug-zap" className={ICON} />}
            onClick={() => navigateTo({ kind: "settings", pane: "connections" })}
          />
          <NavRow
            data-testid="sidebar-nav-agents"
            title="Agents"
            selected={route.kind === "settings" && route.pane === "agents"}
            leading={<Icon name="bot" className={ICON} />}
            onClick={() => navigateTo({ kind: "settings", pane: "agents" })}
          />
          <NavRow
            data-testid="sidebar-nav-machines"
            title="Devices"
            selected={route.kind === "machines"}
            leading={<Icon name="laptop" className={ICON} />}
            onClick={() => navigateTo({ kind: "machines" })}
          />
          <NavRow
            data-testid="sidebar-nav-activity"
            title="Activity"
            selected={route.kind === "jobs" || route.kind === "job" || route.kind === "scheduled"}
            leading={<Icon name="activity" className={ICON} />}
            onClick={() => navigateTo({ kind: "jobs" })}
          />
        </SidebarGroup>

        <SidebarGroup id="tools" title="Tools" defaultOpen={false} data-testid="sidebar-tools-group">
          <NavRow
            title={PHASE_ROUTE_META.calendar.label}
            selected={route.kind === "calendar"}
            leading={<Icon name="calendar" className={ICON} />}
            onClick={() => navigateTo({ kind: "calendar" })}
          />
          <NavRow
            data-testid="sidebar-nav-diary"
            title={PHASE_ROUTE_META.diary.label}
            selected={route.kind === "diary"}
            leading={<Icon name="notebook-pen" className={ICON} />}
            onClick={() => navigateTo({ kind: "diary" })}
          />
          <NavRow
            title={PHASE_ROUTE_META.note.label}
            selected={route.kind === "note"}
            leading={<Icon name="sticky-note" className={ICON} />}
            onClick={() => navigateTo({ kind: "note" })}
          />
          <NavRow
            title={PHASE_ROUTE_META.dark.label}
            selected={route.kind === "dark"}
            leading={<Icon name="moon-star" className={ICON} />}
            onClick={() => navigateTo({ kind: "dark" })}
          />
          <NavRow
            title={PHASE_ROUTE_META.browser.label}
            selected={route.kind === "browser"}
            leading={<Icon name="globe" className={ICON} />}
            onClick={() => navigateTo({ kind: "browser" })}
          />
        </SidebarGroup>
      </div>

      {/* Quiet footer: Settings and a health dot; a status line only when the connection is degraded. */}
      <div className="shrink-0 border-t border-[var(--eh-border-light)] px-2 pt-1.5 pb-2">
        {isDegraded && (
          <div className="mb-1 flex flex-col gap-1.5 rounded-[var(--eh-radius-row)] bg-[var(--eh-control-fill)] px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <Tooltip content={(connectionMode === "signed_out" ? lastError : failover?.lastError) ?? degradedLabel}>
                <Badge tone={degradedTone} dot>
                  {degradedLabel}
                </Badge>
              </Tooltip>
              <button
                type="button"
                onClick={() => navigateTo({ kind: "connect" })}
                className="text-caption font-medium text-[var(--eh-text-secondary)] hover:text-[var(--eh-text)] hover:underline"
              >
                {connectionMode === "signed_out" ? "Pair again" : "Switch device"}
              </button>
            </div>
            {connectionMode === "fallback" && (
              <Button
                size="sm"
                variant="secondary"
                loading={retryingPrimary}
                iconLeft={<Icon name="refresh" className="h-3 w-3" />}
                onClick={() => {
                  setRetryingPrimary(true);
                  store
                    .getState()
                    .tryPrimary()
                    .catch(() => undefined)
                    .finally(() => setRetryingPrimary(false));
                }}
              >
                Retry primary
              </Button>
            )}
          </div>
        )}
        <div className="flex items-center gap-1">
          <NavRow
            data-testid="sidebar-nav-settings"
            title={PHASE_ROUTE_META.settings.label}
            selected={route.kind === "settings"}
            leading={<Icon name="settings" className={ICON} />}
            onClick={() => navigateTo({ kind: "settings" })}
            className="flex-1"
          />
          {!isDegraded && <SystemHealthPopover />}
        </div>
      </div>
      <RoomNotificationModal
        roomId={iconRoomId}
        open={iconRoomId !== null}
        onOpenChange={(next) => {
          if (!next) setIconRoomId(null);
        }}
      />
    </div>
  );
}
