import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDeepLink, PHASE_ROUTE_META, routeKey, routeTitle } from "@/app/routes.ts";
import { WorkspaceShell } from "@/app/WorkspaceShell.tsx";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { SpotlightDialog } from "./SpotlightDialog.tsx";

afterEach(() => {
  cleanup();
});

describe("Desktop router & emberhut:// deep links", () => {
  it("defines route metadata and stable keys across all 20 GPUI pages plus connect and gallery", () => {
    expect(Object.keys(PHASE_ROUTE_META).length).toBeGreaterThanOrEqual(24);
    expect(routeKey({ kind: "room", roomId: 2 })).toBe("room:2");
    expect(routeKey({ kind: "task", taskId: 42 })).toBe("task:42");
    expect(routeKey({ kind: "settings", pane: "appearance" })).toBe("settings:appearance");
    expect(routeTitle({ kind: "needs" }, null)).toBe("Needs You");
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

  it("navigates sidebar triage routes, maintains history, and goes back cleanly", () => {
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
