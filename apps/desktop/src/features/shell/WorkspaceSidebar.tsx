import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PHASE_ROUTE_META, routeKey, type DesktopRoute } from "@/app/routes.ts";
import {
  Badge,
  Button,
  DropdownMenu,
  IconButton,
  Input,
  ListRow,
  LivingEmberMark,
  Section,
  Tooltip,
  cn,
  Icon,
} from "@/design-system/index.ts";
import { RoomIconBadge } from "@/features/notifications/RoomIconBadge.tsx";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { effectiveNotificationMode } from "@/state/roomNotifications.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { agentSubtitle, isArchived, isPaused, listSidebarRooms } from "./sidebarRooms.ts";
import { SystemHealthPopover } from "./SystemHealthPopover.tsx";

function goalDotColor(goal: number | null | undefined): string {
  if (!goal || goal < 1) return "var(--eh-text-faint)";
  const idx = ((goal - 1) % 7) + 1;
  return `var(--eh-goal-${idx})`;
}

export interface WorkspaceSidebarProps {
  isMac: boolean;
}

/** Calm application navigation rail: 40px identity bar, triage queues, rooms, More views, and quiet footer. */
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

  const [roomFilter, setRoomFilter] = useState("");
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
  const openIssues = useMemo(
    () =>
      (state?.issues ?? []).filter(
        (i) => i.status !== "done" && i.status !== "canceled" && i.section !== "done" && i.section !== "archived",
      ),
    [state?.issues],
  );
  const delegatedCount = useMemo(() => openIssues.filter((i) => i.owner === "assistant").length, [openIssues]);
  const myTasksCount = useMemo(() => openIssues.filter((i) => i.owner === "owner").length, [openIssues]);
  const runningDelegated = useMemo(
    () => openIssues.some((i) => i.owner === "assistant" && (i.section === "running" || i.live?.state === "running")),
    [openIssues],
  );
  const fallbackNeedsTasks = useMemo(
    () => (state?.working ?? []).filter((w) => w.kind === "task" && !w.paused && (w.state === "needs_you" || Boolean(w.need))).length,
    [state?.working],
  );
  const pendingApprovals = useMemo(
    () => (state?.approvals ?? []).filter((a) => a.state === "pending" && a.waitsOnOwner !== false).length,
    [state?.approvals],
  );
  const needsBadgeCount = state?.needs?.total ?? fallbackNeedsTasks + pendingApprovals;
  const activeRouteKey = routeKey(route);

  const emberName = state?.emberName?.name?.trim() || "Ember";
  const emberBusy = Boolean(liveTurn || mainRoom?.busy);
  const emberDoing = liveTurn?.doing ?? mainRoom?.doing ?? undefined;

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
  const sidebarShortcut = isMac ? "⌃⌘S" : "Ctrl+Shift+S";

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

  return (
    <div
      ref={navContainerRef}
      onKeyDown={handleNavKeyDown}
      data-testid="workspace-sidebar"
      className="flex h-full flex-col bg-[var(--eh-sidebar-bg)] text-[var(--eh-text)]"
    >
      {/* Unified 40px Top Bar matching WorkspaceHeader plane */}
      <div className="eh-drag-region flex h-10 shrink-0 select-none items-center justify-between gap-1.5 border-b border-[var(--eh-border-subtle)] px-2.5">
        <div className="eh-no-drag flex min-w-0 flex-1 items-center gap-1">
          {isMac && <div className="w-[72px] shrink-0" aria-hidden="true" />}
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
                className="flex min-w-0 items-center gap-1.5 rounded-[7px] px-1.5 py-1 text-left transition-colors duration-150 hover:bg-[var(--eh-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-accent)]"
                {...aria}
              >
                <LivingEmberMark size={16} state={emberBusy ? "working" : "idle"} />
                <span className="truncate text-[13px] font-semibold tracking-[-0.015em] text-[var(--eh-text)]">{emberName}</span>
                <Icon name="chevron-down" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-hidden="true" />
              </button>
            )}
          />
        </div>

        <div className="eh-no-drag shrink-0">
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Hide sidebar"
            tooltip="Hide sidebar"
            shortcut={sidebarShortcut}
            onClick={() => store.getState().toggleSidebar()}
            icon={<Icon name="panel-left" className="h-4 w-4" />}
          />
        </div>
      </div>

      {/* Scrollable Navigation Sections */}
      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-2.5 py-2.5">
        <div className="flex flex-col gap-0.5">
          <ListRow
            compact
            data-testid="sidebar-nav-home"
            title={showAllSidebarSections ? (mainRoom?.name ?? emberName) : "Chat"}
            subtitle={emberDoing}
            leading={
              !emberBusy && mainPrefs?.icon ? (
                <RoomIconBadge icon={mainPrefs.icon} roomName={mainRoom?.name ?? emberName} size="xs" />
              ) : (
                <LivingEmberMark size={14} state={emberBusy ? "working" : "idle"} />
              )
            }
            unread={Boolean(mainRoom?.unread)}
            selected={route.kind === "room" && activeRoom === mainRoomId}
            trailing={
              <div className="flex items-center gap-1.5">
                {mainMuted && <Icon name="bell-off" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-label="Muted" />}
                <span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">{modKey}0</span>
              </div>
            }
            onClick={() => store.getState().selectRoom(mainRoomId)}
          />
          {showAllSidebarSections && (
            <div className="px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
              Workspace
            </div>
          )}
          <ListRow
            compact
            data-testid="sidebar-nav-needs"
            title="Needs You"
            selected={activeRouteKey === "needs"}
            leading={
              <Icon
                name="inbox"
                weight={activeRouteKey === "needs" || needsBadgeCount > 0 ? "duotone" : "regular"}
                className="h-3.5 w-3.5 text-[var(--eh-accent)]"
              />
            }
            trailing={
              needsBadgeCount > 0 ? (
                <Badge tone="accent" variant="solid" data-testid="sidebar-needs-badge">
                  {needsBadgeCount}
                </Badge>
              ) : undefined
            }
            onClick={() => navigateTo({ kind: "needs" })}
          />
          {showAllSidebarSections && (
            <ListRow
              compact
              data-testid="sidebar-nav-with-agent"
              title={`With ${emberName}`}
              selected={route.kind === "tasks" && route.owner === "assistant"}
              leading={
                <Icon name="flame" weight={runningDelegated ? "duotone" : "regular"} className="h-3.5 w-3.5 text-[var(--eh-warn)]" />
              }
              trailing={
                delegatedCount > 0 || runningDelegated ? (
                  <span className="inline-flex items-center gap-1.5">
                    {runningDelegated && (
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--eh-warn)]" title="Active agent work" />
                    )}
                    {delegatedCount > 0 && <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{delegatedCount}</span>}
                  </span>
                ) : undefined
              }
              onClick={() => navigateTo({ kind: "tasks", owner: "assistant" })}
            />
          )}
          <ListRow
            compact
            data-testid="sidebar-nav-tasks"
            title={showAllSidebarSections ? "My Tasks" : "Tasks"}
            selected={(route.kind === "tasks" && (showAllSidebarSections ? route.owner !== "assistant" : true)) || route.kind === "task"}
            leading={<Icon name="check-square" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={
              (showAllSidebarSections ? myTasksCount : openIssues.length) > 0 ? (
                <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">
                  {showAllSidebarSections ? myTasksCount : openIssues.length}
                </span>
              ) : undefined
            }
            onClick={() => navigateTo(showAllSidebarSections ? { kind: "tasks", owner: "owner" } : { kind: "tasks" })}
          />
          {showAllSidebarSections && (
            <>
              <ListRow
                compact
                data-testid="sidebar-nav-sessions"
                title="Sessions"
                selected={route.kind === "sessions" || route.kind === "session"}
                leading={<Icon name="terminal" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={
                  state?.sessions && state.sessions.length > 0 ? (
                    <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{state.sessions.length}</span>
                  ) : undefined
                }
                onClick={() => navigateTo({ kind: "sessions" })}
              />
              <ListRow
                compact
                data-testid="sidebar-nav-approvals"
                title="Approvals"
                selected={route.kind === "approvals" || route.kind === "approval"}
                leading={<Icon name="shield-check" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={
                  pendingApprovals > 0 ? (
                    <Badge tone="warn" variant="soft">
                      {pendingApprovals}
                    </Badge>
                  ) : undefined
                }
                onClick={() => navigateTo({ kind: "approvals" })}
              />
            </>
          )}
        </div>

        {/* Rooms Section */}
        {(showAllSidebarSections || regularRooms.length > 0) && (
          <Section title="Rooms" count={regularRooms.length} collapsible data-testid="sidebar-rooms-section">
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
                  className="text-[12px]"
                />
              </div>
            )}
            {filteredRooms.map((room) => {
              const roomPrefs = roomNotificationsByRoom[room.id] ?? room.notifications ?? null;
              const isMuted = effectiveNotificationMode(roomPrefs) === "muted";
              const shortcutIndex = regularRooms.indexOf(room);
              return (
                <ListRow
                  key={room.id}
                  compact
                  data-testid={`sidebar-room-${room.id}`}
                  title={room.name}
                  subtitle={room.doing ?? (isPaused(room) ? "Paused" : undefined)}
                  selected={route.kind === "room" && room.id === activeRoom}
                  unread={room.unread > 0}
                  leading={
                    room.busy ? (
                      <LivingEmberMark size={13} state="working" />
                    ) : roomPrefs?.icon ? (
                      <RoomIconBadge icon={roomPrefs.icon} roomName={room.name} size="xs" />
                    ) : (
                      <span aria-hidden="true" style={{ backgroundColor: goalDotColor(room.goal) }} className="h-2 w-2 rounded-full" />
                    )
                  }
                  trailing={
                    <div className="flex items-center gap-1.5">
                      {isMuted && <Icon name="bell-off" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-label="Muted" />}
                      {room.needs > 0 && (
                        <Badge tone="accent" variant="soft">
                          {room.needs}
                        </Badge>
                      )}
                      {shortcutIndex >= 0 && shortcutIndex < 9 && (
                        <span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">
                          {modKey}
                          {shortcutIndex + 1}
                        </span>
                      )}
                    </div>
                  }
                  onClick={() => store.getState().selectRoom(room.id)}
                />
              );
            })}
          </Section>
        )}

        {/* Dedicated External Agents Section */}
        {agentRooms.length > 0 && (
          <Section
            title="External Agents"
            count={agentRooms.length}
            collapsible
            data-testid="sidebar-external-agents-section"
            action={
              <button
                type="button"
                data-testid="sidebar-manage-agents"
                onClick={() => navigateTo({ kind: "settings", pane: "agents" })}
                className="text-[10.5px] font-medium text-[var(--eh-accent)] hover:underline"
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
                <ListRow
                  key={agent.id}
                  compact
                  data-testid={`sidebar-agent-room-${room.id}`}
                  title={room.name}
                  subtitle={agentSubtitle(agent, room)}
                  selected={route.kind === "room" && room.id === activeRoom}
                  unread={hasUnread}
                  className={isOff ? "opacity-65" : undefined}
                  leading={
                    room.busy ? (
                      <LivingEmberMark size={13} state="working" />
                    ) : roomPrefs?.icon ? (
                      <RoomIconBadge icon={roomPrefs.icon} roomName={room.name} size="xs" />
                    ) : (
                      <Icon
                        name="bot"
                        className={cn("h-3.5 w-3.5 shrink-0", isOff ? "text-[var(--eh-text-faint)]" : "text-[var(--eh-accent)]")}
                        aria-hidden="true"
                      />
                    )
                  }
                  trailing={
                    <div className="flex items-center gap-1.5">
                      {isMuted && <Icon name="bell-off" className="h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" aria-label="Muted" />}
                      {room.unread > 0 && !isQuiet && (
                        <Badge tone="accent" variant="soft" data-testid={`sidebar-agent-unread-${room.id}`}>
                          {room.unread}
                        </Badge>
                      )}
                      {badgeCount > 0 && !isQuiet && (
                        <Badge tone="warn" variant="soft">
                          {badgeCount}
                        </Badge>
                      )}
                    </div>
                  }
                  onClick={() => store.getState().selectRoom(room.id)}
                />
              );
            })}
          </Section>
        )}

        {/* Projects & Goals when power-user sections enabled */}
        {showAllSidebarSections && !state?.ui?.hideProjects && projects.length > 0 && (
          <Section
            title="Projects"
            count={projects.length}
            collapsible
            defaultExpanded={false}
            action={
              <button
                type="button"
                onClick={() => navigateTo({ kind: "projects" })}
                className="text-[10.5px] font-medium text-[var(--eh-accent)] hover:underline"
              >
                All
              </button>
            }
          >
            {projects.map((p) => (
              <ListRow
                key={p.id}
                compact
                title={p.name}
                selected={route.kind === "project" && route.projectId === p.id}
                leading={<Icon name="folder-kanban" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={<span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{p.open}</span>}
                onClick={() => navigateTo({ kind: "project", projectId: p.id })}
              />
            ))}
          </Section>
        )}

        {showAllSidebarSections && !state?.ui?.hideGoals && goals.length > 0 && (
          <Section
            title="Goals"
            count={goals.length}
            collapsible
            defaultExpanded={false}
            action={
              <button
                type="button"
                onClick={() => navigateTo({ kind: "goals" })}
                className="text-[10.5px] font-medium text-[var(--eh-accent)] hover:underline"
              >
                All
              </button>
            }
          >
            {goals.map((g) => (
              <ListRow
                key={g.id}
                compact
                title={g.short ?? g.title}
                selected={route.kind === "goal" && route.goalId === g.id}
                leading={<Icon name="target" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                onClick={() => navigateTo({ kind: "goal", goalId: g.id })}
              />
            ))}
          </Section>
        )}

        {showAllSidebarSections && <PluginSlot slot="sidebar.section" context={{ route, activeRoom }} />}

        {/* Grouped More Secondary Views */}
        <Section title="More" collapsible defaultExpanded={false}>
          <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
            Organize
          </div>
          {!showAllSidebarSections && (
            <>
              <ListRow
                compact
                data-testid="sidebar-nav-with-agent"
                title={`With ${emberName}`}
                selected={route.kind === "tasks" && route.owner === "assistant"}
                leading={
                  <Icon name="flame" weight={runningDelegated ? "duotone" : "regular"} className="h-3.5 w-3.5 text-[var(--eh-warn)]" />
                }
                trailing={
                  delegatedCount > 0 || runningDelegated ? (
                    <span className="inline-flex items-center gap-1.5">
                      {runningDelegated && (
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--eh-warn)]" title="Active agent work" />
                      )}
                      {delegatedCount > 0 && <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{delegatedCount}</span>}
                    </span>
                  ) : undefined
                }
                onClick={() => navigateTo({ kind: "tasks", owner: "assistant" })}
              />
              <ListRow
                compact
                data-testid="sidebar-nav-sessions"
                title="Sessions"
                selected={route.kind === "sessions" || route.kind === "session"}
                leading={<Icon name="terminal" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={
                  state?.sessions && state.sessions.length > 0 ? (
                    <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{state.sessions.length}</span>
                  ) : undefined
                }
                onClick={() => navigateTo({ kind: "sessions" })}
              />
              <ListRow
                compact
                data-testid="sidebar-nav-approvals"
                title="Approvals"
                selected={route.kind === "approvals" || route.kind === "approval"}
                leading={<Icon name="shield-check" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={
                  pendingApprovals > 0 ? (
                    <Badge tone="warn" variant="soft">
                      {pendingApprovals}
                    </Badge>
                  ) : undefined
                }
                onClick={() => navigateTo({ kind: "approvals" })}
              />
            </>
          )}
          <ListRow
            compact
            title="Projects"
            selected={route.kind === "projects" || route.kind === "project"}
            leading={<Icon name="folder-kanban" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={
              projects.length > 0 ? (
                <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{projects.length}</span>
              ) : undefined
            }
            onClick={() => navigateTo({ kind: "projects" })}
          />
          <ListRow
            compact
            title="Goals"
            selected={route.kind === "goals" || route.kind === "goal"}
            leading={<Icon name="target" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={
              goals.length > 0 ? <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{goals.length}</span> : undefined
            }
            onClick={() => navigateTo({ kind: "goals" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.people.label}
            selected={route.kind === "people" || route.kind === "person"}
            leading={<Icon name="users" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "people" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.report.label}
            selected={route.kind === "report"}
            leading={<Icon name="compass" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "report" })}
          />

          <div className="px-2.5 pt-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
            Devices & System
          </div>
          <ListRow
            compact
            data-testid="sidebar-nav-agents"
            title="Agents"
            selected={route.kind === "settings" && route.pane === "agents"}
            leading={<Icon name="bot" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "settings", pane: "agents" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-machines"
            title="Devices"
            selected={route.kind === "machines"}
            leading={<Icon name="laptop" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "machines" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-activity"
            title="Activity"
            selected={route.kind === "jobs" || route.kind === "job" || route.kind === "scheduled"}
            leading={<Icon name="activity" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "jobs" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-connections"
            title="Connections"
            selected={(route.kind === "settings" && route.pane === "connections") || route.kind === "environment"}
            leading={<Icon name="plug-zap" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "settings", pane: "connections" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-settings"
            title={PHASE_ROUTE_META.settings.label}
            selected={route.kind === "settings" && route.pane !== "connections"}
            leading={<Icon name="settings" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={<span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">{modKey},</span>}
            onClick={() => navigateTo({ kind: "settings" })}
          />

          <div className="px-2.5 pt-2 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Tools</div>
          <ListRow
            compact
            title={PHASE_ROUTE_META.calendar.label}
            selected={route.kind === "calendar"}
            leading={<Icon name="calendar" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "calendar" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-diary"
            title={PHASE_ROUTE_META.diary.label}
            selected={route.kind === "diary"}
            leading={<Icon name="notebook-pen" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "diary" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.note.label}
            selected={route.kind === "note"}
            leading={<Icon name="sticky-note" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "note" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.dark.label}
            selected={route.kind === "dark"}
            leading={<Icon name="moon-star" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "dark" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.browser.label}
            selected={route.kind === "browser"}
            leading={<Icon name="globe" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "browser" })}
          />
        </Section>
      </div>

      {/* Calm Consumer Footer: quiet Settings + subtle dot when healthy; calm status pill only when degraded */}
      <div className="shrink-0 border-t border-[var(--eh-border-subtle)] px-2.5 py-2">
        {isDegraded ? (
          <div className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <Tooltip content={(connectionMode === "signed_out" ? lastError : failover?.lastError) ?? degradedLabel}>
                <Badge tone={degradedTone} dot>
                  {degradedLabel}
                </Badge>
              </Tooltip>
              <button
                type="button"
                onClick={() => navigateTo({ kind: "connect" })}
                className="text-[11.5px] font-medium text-[var(--eh-accent)] hover:underline"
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
                className="h-6 text-[11px]"
              >
                Retry primary
              </Button>
            )}
          </div>
        ) : (
          <div className="flex h-7 items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigateTo({ kind: "settings" })}
              className="flex items-center gap-2 rounded-[7px] px-1.5 py-1 text-[12px] font-medium text-[var(--eh-text-muted)] transition-colors duration-150 hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
            >
              <Icon
                name="settings"
                weight={route.kind === "settings" && route.pane !== "connections" ? "duotone" : "regular"}
                className="h-3.5 w-3.5"
                aria-hidden="true"
              />
              <span>Settings</span>
            </button>
            <SystemHealthPopover />
          </div>
        )}
      </div>
    </div>
  );
}
