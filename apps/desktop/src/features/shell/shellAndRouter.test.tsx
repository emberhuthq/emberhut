import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDeepLink, PHASE_ROUTE_META, routeKey, routeTitle } from "@/app/routes.ts";
import { WorkspaceShell } from "@/app/WorkspaceShell.tsx";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { agentSubtitle, foldedRooms, listSidebarRooms, openRooms, splitAgentRooms } from "./sidebarRooms.ts";
import { SpotlightDialog } from "./SpotlightDialog.tsx";
import { WorkspaceSidebar } from "./WorkspaceSidebar.tsx";
import type { AgentRow, EmberhutState, RoomRow } from "@/api/types.ts";

afterEach(() => {
  cleanup();
});

describe("Desktop router & emberhut:// deep links", () => {
  it("defines route metadata and stable keys across all workspace pages plus connect and gallery", () => {
    expect(Object.keys(PHASE_ROUTE_META).length).toBeGreaterThanOrEqual(24);
    expect(routeKey({ kind: "room", roomId: 2 })).toBe("room:2");
    expect(routeKey({ kind: "task", taskId: 42 })).toBe("task:42");
    expect(routeKey({ kind: "settings", pane: "appearance" })).toBe("settings:appearance");
    expect(routeKey({ kind: "tasks", owner: "assistant" })).toBe("tasks:assistant");
    expect(routeKey({ kind: "tasks", owner: "owner" })).toBe("tasks:owner");
    expect(routeTitle({ kind: "needs" }, null)).toBe("Needs You");
    expect(routeTitle({ kind: "tasks", owner: "assistant" }, null)).toBe("With Ember");
    expect(
      routeTitle(
        { kind: "tasks", owner: "assistant" },
        { ...createWorkspaceStore({ demoMode: null }).getState().state!, emberName: { name: "Nova", custom: true, at: null } },
      ),
    ).toBe("With Nova");
    expect(routeTitle({ kind: "tasks", owner: "owner" }, null)).toBe("My Tasks");
  });

  it("parses deep links across chat, tasks, approvals, sessions, calendar, diary, party, dark, browser", () => {
    expect(parseDeepLink("emberhut://chat?room=3&text=hello%20world")).toEqual({
      route: { kind: "room", roomId: 3 },
      draftText: "hello world",
    });
    expect(parseDeepLink("emberhut://task/42")).toEqual({ route: { kind: "task", taskId: 42 } });
    expect(parseDeepLink("emberhut://approval/9")).toEqual({ route: { kind: "approval", approvalId: 9 } });
    expect(parseDeepLink("emberhut://sessions")).toEqual({ route: { kind: "sessions" } });
    expect(parseDeepLink("emberhut://dark")).toEqual({ route: { kind: "dark" } });
    expect(parseDeepLink("emberhut://party/4")).toEqual({ route: { kind: "party", partyId: 4 } });
    expect(parseDeepLink("emberhut://with-agent")).toEqual({ route: { kind: "tasks", owner: "assistant" } });
    expect(parseDeepLink("emberhut://my-tasks")).toEqual({ route: { kind: "tasks", owner: "owner" } });
    expect(parseDeepLink("emberhut://tasks?owner=assistant")).toEqual({ route: { kind: "tasks", owner: "assistant" } });
    expect(parseDeepLink("https://emberhut.com")).toBeNull();
  });
});

describe("SpotlightDialog & WorkspaceShell navigation", () => {
  it("filters items and executes selected route via keyboard ArrowDown + Enter", () => {
    const store = createWorkspaceStore({ demoMode: "spotlight" });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <SpotlightDialog isMac={false} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const dialog = screen.getByTestId("spotlight-dialog");
    const input = screen.getByLabelText("Search rooms, commands, tasks, projects, and views");
    fireEvent.change(input, { target: { value: "Design System" } });
    fireEvent.keyDown(dialog, { key: "Enter" });

    expect(store.getState().spotlightOpen).toBe(false);
    expect(store.getState().activeRoom).toBe(3);
  });

  it("navigates sidebar triage routes, maintains history, and goes back cleanly", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <WorkspaceShell
              isMac={false}
              onStartHut={() => Promise.reject(new Error("unused"))}
              onStopHut={() => Promise.reject(new Error("unused"))}
              onMintLocalPairCode={() => Promise.reject(new Error("unused"))}
              onSaveSession={() => Promise.resolve()}
              onOpenExternal={vi.fn()}
              onSyncServerTheme={vi.fn()}
            />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByText("Needs you"));
    expect(store.getState().route).toEqual({ kind: "needs" });
    expect(screen.getByTestId("needs-you-page")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(store.getState().route).toEqual({ kind: "room", roomId: 1 });

    // Locus of Control navigation split: With <AgentName> and My Tasks
    fireEvent.click(screen.getByTestId("sidebar-nav-with-agent"));
    expect(store.getState().route).toEqual({ kind: "tasks", owner: "assistant" });
    expect(await screen.findByTestId("tasks-page")).toHaveAttribute("data-owner-scope", "assistant");

    fireEvent.click(screen.getByTestId("sidebar-nav-tasks"));
    expect(store.getState().route).toEqual({ kind: "tasks", owner: "owner" });
    expect(await screen.findByTestId("tasks-page")).toHaveAttribute("data-owner-scope", "owner");
  });

  it("gates Design System Gallery in Spotlight behind devToolsEnabled and strips dev badges from consumer workspace chrome", () => {
    const storeHidden = createWorkspaceStore({ demoMode: "spotlight" });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={storeHidden}>
            <SpotlightDialog isMac={false} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByText("Open Design System Gallery")).not.toBeInTheDocument();
    cleanup();

    const storeShown = createWorkspaceStore({ demoMode: "spotlight" });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={storeShown}>
            <SpotlightDialog isMac={false} devToolsEnabled />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    expect(screen.getByText("Open Design System Gallery")).toBeInTheDocument();
    cleanup();

    const storeLive = createWorkspaceStore({ demoMode: null });
    storeLive.setState({ connectionMode: "live", activeUrl: "http://127.0.0.1:44141" });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={storeLive}>
            <WorkspaceShell
              isMac={false}
              onStartHut={() => Promise.reject(new Error("unused"))}
              onStopHut={() => Promise.reject(new Error("unused"))}
              onMintLocalPairCode={() => Promise.reject(new Error("unused"))}
              onSaveSession={() => Promise.resolve()}
              onOpenExternal={vi.fn()}
              onSyncServerTheme={vi.fn()}
            />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    const shell = screen.getByTestId("workspace-shell");
    expect(shell).toHaveAttribute("data-connection-mode", "live");
    expect(screen.queryByText("SSE v3 Live")).not.toBeInTheDocument();
    expect(screen.queryByText("Shell Preview")).not.toBeInTheDocument();
    expect(screen.queryByText("Server Link")).not.toBeInTheDocument();
    expect(screen.queryByText("http://127.0.0.1:44141")).not.toBeInTheDocument();
    expect(screen.queryByText("Design System Gallery")).not.toBeInTheDocument();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
  });
});

describe("WorkspaceSidebar external agent separation", () => {
  it("splits external agent rooms from regular project rooms and handles open/folded/thread rooms", () => {
    const rooms: RoomRow[] = [
      { id: 1, name: "Emberhut", unread: 0, needs: 0, busy: false, active: true },
      { id: 2, name: "Desktop Shell", unread: 0, needs: 0, busy: false, active: true, project: 10 },
      { id: 3, name: "Paused Project", unread: 0, needs: 0, busy: false, active: false, status: "paused", project: 11 },
      { id: 4, name: "Archived Project", unread: 0, needs: 0, busy: false, active: false, status: "archived", project: 12 },
      { id: 5, name: "Task Thread", unread: 0, needs: 0, busy: false, active: true, project: 10, task: 99 },
      { id: 9, name: "Support Room", unread: 3, needs: 1, busy: false, active: true },
    ];
    const agents: AgentRow[] = [
      { id: "main", name: "Ember", principal: "owner", room: 1, enabled: true, pendingApprovals: 0 },
      { id: "support-bot", name: "Support Bot", principal: "Support Team", room: 9, enabled: true, pendingApprovals: 0 },
      { id: "ops-helper", name: "Ops Helper", principal: "Ops Team", room: 10, enabled: false, pendingApprovals: 0 },
    ];

    const split = splitAgentRooms(rooms, agents);
    expect(split.rooms.map((r) => r.id)).toEqual([1, 2, 3, 4]);
    expect(split.agents.map((a) => ({ id: a.agent.id, roomId: a.room.id, name: a.room.name }))).toEqual([
      { id: "support-bot", roomId: 9, name: "Support Bot" },
      { id: "ops-helper", roomId: 10, name: "Ops Helper" },
    ]);

    expect(openRooms(split.rooms).map((r) => r.id)).toEqual([1, 2]);
    expect(foldedRooms(split.rooms).map((r) => r.id)).toEqual([3]);

    const partitioned = listSidebarRooms(rooms, agents);
    expect(partitioned.mainRoom?.id).toBe(1);
    expect(partitioned.regularRooms.map((r) => r.id)).toEqual([2, 3]);
    expect(partitioned.agentRooms).toHaveLength(2);

    expect(agentSubtitle(agents[1]!, split.agents[0]!.room)).toBe("Works for Support Team");
    expect(agentSubtitle(agents[2]!, split.agents[1]!.room)).toBe("Works for Ops Team · Off");
    expect(agentSubtitle(agents[1]!, { ...split.agents[0]!.room, busy: true, doing: "Triaging inbox" })).toBe("Triaging inbox");
  });

  it("renders external agents in their own collapsible External Agents section and keeps Cmd/Ctrl+1..9 for regular rooms", () => {
    const store = createWorkspaceStore({ demoMode: null });
    const baseState: EmberhutState = store.getState().state!;

    store.setState({
      state: {
        ...baseState,
        rooms: [
          { id: 1, name: "Emberhut", unread: 0, needs: 0, busy: false, active: true },
          { id: 2, name: "Desktop Shell", unread: 0, needs: 0, busy: false, active: true, project: 10, goal: 2 },
          { id: 3, name: "Design System", unread: 0, needs: 0, busy: false, active: true, project: 11, goal: 4 },
          { id: 9, name: "Support Room", unread: 3, needs: 0, busy: false, active: true },
        ],
        agents: [
          { id: "main", name: "Ember", principal: "owner", room: 1, enabled: true, pendingApprovals: 0 },
          { id: "support-bot", name: "Support Bot", principal: "Support Team", room: 9, enabled: true, pendingApprovals: 1 },
          { id: "ops-helper", name: "Ops Helper", principal: "Ops Team", room: 10, enabled: false, pendingApprovals: 0 },
        ],
      },
    });

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <WorkspaceSidebar isMac={false} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const roomsSection = screen.getByTestId("sidebar-rooms-section");
    expect(within(roomsSection).getByText("2")).toBeInTheDocument();
    expect(within(roomsSection).getByText("Desktop Shell")).toBeInTheDocument();
    expect(within(roomsSection).getByText("Design System")).toBeInTheDocument();
    expect(within(roomsSection).getByText("Ctrl+1")).toBeInTheDocument();
    expect(within(roomsSection).getByText("Ctrl+2")).toBeInTheDocument();
    expect(within(roomsSection).queryByText("Support Bot")).not.toBeInTheDocument();
    expect(within(roomsSection).queryByText("Support Room")).not.toBeInTheDocument();
    expect(within(roomsSection).queryByText("Ops Helper")).not.toBeInTheDocument();
    expect(within(roomsSection).queryByText("Ctrl+3")).not.toBeInTheDocument();

    const agentsSection = screen.getByTestId("sidebar-external-agents-section");
    expect(Boolean(roomsSection.compareDocumentPosition(agentsSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(within(agentsSection).getByText("External Agents")).toBeInTheDocument();
    expect(within(agentsSection).getByText("Support Bot")).toBeInTheDocument();
    expect(within(agentsSection).getByText("Works for Support Team")).toBeInTheDocument();
    expect(within(agentsSection).getByTestId("sidebar-agent-unread-9")).toHaveTextContent("3");
    expect(within(agentsSection).getByText("Ops Helper")).toBeInTheDocument();
    expect(within(agentsSection).getByText("Works for Ops Team · Off")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("sidebar-agent-room-9"));
    expect(store.getState().route).toEqual({ kind: "room", roomId: 9 });
    expect(store.getState().activeRoom).toBe(9);

    fireEvent.click(screen.getByTestId("sidebar-manage-agents"));
    expect(store.getState().route).toEqual({ kind: "settings", pane: "agents" });
  });

  it("hides External Agents when only the main agent is configured and keeps Agents reachable in More", () => {
    const store = createWorkspaceStore({ demoMode: null });
    const baseState: EmberhutState = store.getState().state!;

    store.setState({
      state: {
        ...baseState,
        agents: [{ id: "main", name: "Ember", principal: "owner", room: 1, enabled: true, pendingApprovals: 0 }],
      },
    });

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <WorkspaceSidebar isMac={false} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    expect(screen.queryByTestId("sidebar-external-agents-section")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /More/i }));
    fireEvent.click(screen.getByTestId("sidebar-nav-agents"));
    expect(store.getState().route).toEqual({ kind: "settings", pane: "agents" });
  });

  it("portals the WorkspaceSidebar workspace menu into document.body with shortcuts and keyboard isolation", () => {
    const store = createWorkspaceStore({ demoMode: null });

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <WorkspaceSidebar isMac={true} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const sidebar = screen.getByTestId("workspace-sidebar");
    const menuTrigger = screen.getByRole("button", { name: "Workspace menu" });
    fireEvent.click(menuTrigger);

    const menu = screen.getByRole("menu", { name: "Workspace actions" });
    expect(document.body.contains(menu)).toBe(true);
    expect(sidebar.contains(menu)).toBe(false);

    expect(within(menu).getByText("Search Workspace…")).toBeInTheDocument();
    expect(within(menu).getByText("⌘K")).toBeInTheDocument();
    expect(within(menu).getByText("Quick Note")).toBeInTheDocument();
    expect(within(menu).getByText("⇧⌘N")).toBeInTheDocument();
    expect(within(menu).getByText("Huts & Machines")).toBeInTheDocument();
    expect(within(menu).getByText("Settings…")).toBeInTheDocument();
    expect(within(menu).getByText("⌘,")).toBeInTheDocument();

    // ArrowDown must stay inside the portaled menu and never leak to WorkspaceSidebar's nav key handler.
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(menu.contains(document.activeElement)).toBe(true);

    const settingsItem = within(menu).getByRole("menuitem", { name: /Settings…/i });
    fireEvent.pointerDown(settingsItem);
    fireEvent.click(settingsItem);
    expect(store.getState().route).toEqual({ kind: "settings" });
    expect(screen.queryByRole("menu", { name: "Workspace actions" })).not.toBeInTheDocument();
  });
});
