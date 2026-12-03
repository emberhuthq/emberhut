import {
  Activity,
  Bot,
  Calendar,
  CalendarClock,
  CheckSquare,
  Compass,
  FolderKanban,
  Globe,
  Inbox,
  MoonStar,
  MoreHorizontal,
  NotebookPen,
  Palette,
  PlugZap,
  RefreshCw,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Target,
  Terminal,
  Users,
} from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PHASE_ROUTE_META, routeKey, type DesktopRoute } from "@/app/routes.ts";
import { Badge, Button, DropdownMenu, IconButton, Input, ListRow, LivingEmberMark, Section, Tooltip, cn } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

function goalDotColor(goal: number | null | undefined): string {
  if (!goal || goal < 1) return "var(--eh-text-faint)";
  const idx = ((goal - 1) % 7) + 1;
  return `var(--eh-goal-${idx})`;
}

export interface WorkspaceSidebarProps {
  isMac: boolean;
}

/** Primary application navigation rail: Ember home, triage queues, filterable rooms, More views, and hut status. */
export function WorkspaceSidebar({ isMac }: WorkspaceSidebarProps) {
  const store = useWorkspaceStoreApi();
  const state = useWorkspace((s) => s.state);
  const route = useWorkspace((s) => s.route);
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const liveTurn = useWorkspace((s) => s.liveTurn);
  const hutStatus = useWorkspace((s) => s.hutStatus);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const activeUrl = useWorkspace((s) => s.activeUrl);
  const failover = useWorkspace((s) => s.failover);
  const sseConnected = useWorkspace((s) => s.sseConnected);

  const [roomFilter, setRoomFilter] = useState("");
  const [retryingPrimary, setRetryingPrimary] = useState(false);
  const navContainerRef = useRef<HTMLDivElement | null>(null);

  const isLive = connectionMode !== "preview";
  const rooms = useMemo(() => state?.rooms ?? [], [state?.rooms]);
  const mainRoom = rooms.find((r) => r.id === 1);
  const listedRooms = useMemo(() => rooms.filter((r) => r.id !== 1), [rooms]);
  const filteredRooms = useMemo(() => {
    const q = roomFilter.trim().toLowerCase();
    if (!q) return listedRooms;
    return listedRooms.filter((r) => r.name.toLowerCase().includes(q));
  }, [listedRooms, roomFilter]);

  const projects = state?.projects ?? [];
  const goals = state?.goals ?? [];
  const needsTotal = state?.needs?.total ?? 0;
  const pendingApprovals = state?.needs?.approvals ?? state?.approvals?.filter((a) => a.state === "pending").length ?? 0;
  const activeRouteKey = routeKey(route);

  const emberName = state?.emberName?.name ?? "Ember";
  const emberBusy = Boolean(liveTurn || mainRoom?.busy);
  const emberSubtitle =
    liveTurn?.doing ?? mainRoom?.doing ?? (isLive ? (sseConnected ? "Connected · Ready" : "Connecting…") : "Preview · Paper Theme");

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

  const statusTone =
    connectionMode === "offline"
      ? "danger"
      : connectionMode === "fallback" || connectionMode === "reconnecting"
        ? "warn"
        : isLive || hutStatus?.running
          ? "success"
          : "neutral";

  const statusLabel =
    connectionMode === "fallback"
      ? "Fallback"
      : connectionMode === "reconnecting"
        ? "Reconnecting"
        : connectionMode === "offline"
          ? "Offline"
          : isLive || hutStatus?.running
            ? "Live"
            : "Preview";

  return (
    <div
      ref={navContainerRef}
      onKeyDown={handleNavKeyDown}
      data-testid="workspace-sidebar"
      className="flex h-full flex-col bg-[var(--eh-sidebar-bg)] text-[var(--eh-text)]"
    >
      {/* Top Ember Identity Row (Room 1) */}
      <div className="px-2.5 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1">
          <ListRow
            className="flex-1"
            title={emberName}
            subtitle={emberSubtitle}
            leading={<LivingEmberMark size={20} state={emberBusy ? "working" : "idle"} />}
            unread={Boolean(mainRoom?.unread)}
            selected={route.kind === "room" && activeRoom === 1}
            trailing={<span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">{modKey}0</span>}
            onClick={() => store.getState().selectRoom(1)}
          />
          <DropdownMenu
            align="end"
            aria-label="Workspace actions"
            items={[
              {
                id: "spotlight",
                label: "Command Palette…",
                icon: <Search className="h-3.5 w-3.5" />,
                shortcut: `${modKey}K`,
                onSelect: () => store.getState().setSpotlightOpen(true),
              },
              {
                id: "connect",
                label: isLive ? "Connection & Hut…" : "Connect to Hut…",
                icon: <PlugZap className="h-3.5 w-3.5" />,
                onSelect: () => navigateTo({ kind: "connect" }),
              },
              {
                id: "settings",
                label: "Settings…",
                icon: <Settings className="h-3.5 w-3.5" />,
                shortcut: `${modKey},`,
                onSelect: () => navigateTo({ kind: "settings" }),
              },
              {
                id: "gallery",
                label: "Design System Gallery",
                icon: <Palette className="h-3.5 w-3.5" />,
                onSelect: () => navigateTo({ kind: "gallery" }),
              },
            ]}
            trigger={({ toggle, ...aria }) => (
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Workspace menu"
                onClick={toggle}
                icon={<MoreHorizontal className="h-3.5 w-3.5" />}
                {...aria}
              />
            )}
          />
        </div>
      </div>

      {/* Scrollable Navigation Sections */}
      <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-2.5 py-1.5">
        <div className="flex flex-col gap-0.5">
          <ListRow
            compact
            data-testid="sidebar-nav-needs"
            title="Needs you"
            selected={activeRouteKey === "needs"}
            leading={<Inbox className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            trailing={
              needsTotal > 0 ? (
                <Badge tone="accent" variant="solid">
                  {needsTotal}
                </Badge>
              ) : undefined
            }
            onClick={() => navigateTo({ kind: "needs" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-tasks"
            title="Tasks"
            selected={route.kind === "tasks" || route.kind === "task"}
            leading={<CheckSquare className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={
              state?.issues && state.issues.length > 0 ? (
                <span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">
                  {state.issues.filter((i) => i.status !== "done" && i.status !== "canceled").length}
                </span>
              ) : undefined
            }
            onClick={() => navigateTo({ kind: "tasks" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-sessions"
            title="Sessions"
            selected={route.kind === "sessions" || route.kind === "session"}
            leading={<Terminal className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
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
            leading={<ShieldCheck className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={
              pendingApprovals > 0 ? (
                <Badge tone="warn" variant="soft">
                  {pendingApprovals}
                </Badge>
              ) : undefined
            }
            onClick={() => navigateTo({ kind: "approvals" })}
          />
        </div>

        {/* Rooms Section */}
        <Section title="Rooms" count={listedRooms.length} collapsible>
          {listedRooms.length > 5 && (
            <div className="mb-1 px-0.5">
              <Input
                value={roomFilter}
                onChange={(e) => setRoomFilter(e.target.value)}
                placeholder="Filter rooms…"
                aria-label="Filter rooms"
                leading={<Search className="h-3 w-3" />}
                onClear={() => setRoomFilter("")}
                inputSize="sm"
                className="text-[12px]"
              />
            </div>
          )}
          {filteredRooms.map((room, index) => (
            <ListRow
              key={room.id}
              compact
              title={room.name}
              subtitle={room.doing ?? undefined}
              selected={route.kind === "room" && room.id === activeRoom}
              unread={room.unread > 0}
              leading={
                room.busy ? (
                  <LivingEmberMark size={13} state="working" />
                ) : (
                  <span aria-hidden="true" style={{ backgroundColor: goalDotColor(room.goal) }} className="h-2 w-2 rounded-full" />
                )
              }
              trailing={
                <div className="flex items-center gap-1.5">
                  {room.needs > 0 && (
                    <Badge tone="accent" variant="soft">
                      {room.needs}
                    </Badge>
                  )}
                  {index < 9 && (
                    <span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">
                      {modKey}
                      {index + 1}
                    </span>
                  )}
                </div>
              }
              onClick={() => store.getState().selectRoom(room.id)}
            />
          ))}
        </Section>

        {/* Projects & Goals when present */}
        {!state?.ui?.hideProjects && projects.length > 0 && (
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
                leading={<FolderKanban className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                trailing={<span className="text-[11px] tabular-nums text-[var(--eh-text-faint)]">{p.open}</span>}
                onClick={() => navigateTo({ kind: "project", projectId: p.id })}
              />
            ))}
          </Section>
        )}

        {!state?.ui?.hideGoals && goals.length > 0 && (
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
                leading={<Target className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
                onClick={() => navigateTo({ kind: "goal", goalId: g.id })}
              />
            ))}
          </Section>
        )}

        {/* More Secondary Views */}
        <Section title="More" collapsible defaultExpanded={false}>
          <ListRow
            compact
            data-testid="sidebar-nav-machines"
            title={PHASE_ROUTE_META.machines.label}
            selected={route.kind === "machines"}
            leading={<Server className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "machines" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.jobs.label}
            selected={route.kind === "jobs" || route.kind === "job"}
            leading={<Activity className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "jobs" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.scheduled.label}
            selected={route.kind === "scheduled"}
            leading={<CalendarClock className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "scheduled" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.people.label}
            selected={route.kind === "people" || route.kind === "person"}
            leading={<Users className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "people" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.environment.label}
            selected={route.kind === "environment"}
            leading={<PlugZap className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "environment" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.report.label}
            selected={route.kind === "report"}
            leading={<Compass className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "report" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.calendar.label}
            selected={route.kind === "calendar"}
            leading={<Calendar className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "calendar" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-diary"
            title={PHASE_ROUTE_META.diary.label}
            selected={route.kind === "diary"}
            leading={<NotebookPen className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "diary" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.note.label}
            selected={route.kind === "note"}
            leading={<StickyNote className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "note" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.party.label}
            selected={route.kind === "party"}
            leading={<Users className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "party" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.dark.label}
            selected={route.kind === "dark"}
            leading={<MoonStar className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "dark" })}
          />
          <ListRow
            compact
            title={PHASE_ROUTE_META.browser.label}
            selected={route.kind === "browser"}
            leading={<Globe className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            onClick={() => navigateTo({ kind: "browser" })}
          />
          <ListRow
            compact
            data-testid="sidebar-nav-settings"
            title={PHASE_ROUTE_META.settings.label}
            selected={route.kind === "settings"}
            leading={<Settings className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />}
            trailing={<span className="font-mono text-[10.5px] text-[var(--eh-text-faint)]">{modKey},</span>}
            onClick={() => navigateTo({ kind: "settings" })}
          />
          <ListRow
            compact
            title="Design System"
            selected={route.kind === "gallery"}
            leading={<Sparkles className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            onClick={() => navigateTo({ kind: "gallery" })}
          />
        </Section>
      </div>

      {/* Footer Hut & Failover Status Strip */}
      <div className="border-t border-[var(--eh-border-subtle)] p-2.5">
        <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigateTo({ kind: "connect" })}
              className="flex min-w-0 flex-1 items-center gap-2 text-left transition-opacity hover:opacity-85"
            >
              <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[12px] font-medium text-[var(--eh-text)]">
                  {hutStatus?.running ? "Local Hut" : isLive ? "Server Link" : "Shell Preview"}
                </span>
                <span className="truncate font-mono text-[10.5px] text-[var(--eh-text-faint)]">
                  {activeUrl ?? (hutStatus?.url || "127.0.0.1:18990")}
                </span>
              </div>
            </button>
            <Tooltip content={failover?.lastError ?? `Server state: ${statusLabel}`}>
              <Badge tone={statusTone} dot>
                {statusLabel}
              </Badge>
            </Tooltip>
          </div>
          {connectionMode === "fallback" && (
            <Button
              size="sm"
              variant="secondary"
              loading={retryingPrimary}
              iconLeft={<RefreshCw className="h-3 w-3" />}
              onClick={() => {
                setRetryingPrimary(true);
                store
                  .getState()
                  .tryPrimary()
                  .catch(() => undefined)
                  .finally(() => setRetryingPrimary(false));
              }}
              className={cn("h-6 text-[11px]")}
            >
              Try primary server
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
