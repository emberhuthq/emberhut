import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { SettingsPage } from "./SettingsPage.tsx";
import { AgentPermissionsCard } from "./SettingsPrivacyUpdatesShortcutsPanes.tsx";

afterEach(() => {
  cleanup();
});

const NOOP_HUT = {
  available: true,
  running: false,
  url: "http://127.0.0.1:18990",
  port: 18990,
  binaryPath: null,
  dataDir: "~/.local/share/opensecond/hut",
  logPath: "~/.local/state/opensecond/hut.log",
  keep: { whenClosed: false, atLogin: false },
  error: null,
};

function renderWithStore(node: React.ReactNode, store = createWorkspaceStore({ demoMode: "preview" })) {
  return {
    store,
    ...render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>{node}</WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    ),
  };
}

function mockFetch(handler: (pathname: string, method: string, body: unknown) => { status?: number; body: unknown }): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(url).pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    const parsedBody = rawBody ? (JSON.parse(rawBody) as unknown) : undefined;

    if (pathname === "/api/state") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            room: 1,
            rooms: [{ id: 1, name: "OpenSecond", active: true, unread: 0, needs: 0, busy: false }],
            on: true,
            busy: false,
            chat: [],
            earlier: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (pathname === "/api/theme" || pathname === "/api/live/turn" || pathname === "/api/runner/status") {
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    const res = handler(pathname, method, parsedBody);
    return Promise.resolve(
      new Response(JSON.stringify(res.body), {
        status: res.status ?? 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  };
}

describe("AgentPermissionsCard", () => {
  it("defaults to Full Access in preview mode and switches modes interactively", () => {
    renderWithStore(<AgentPermissionsCard />);

    expect(screen.getByTestId("settings-agent-permissions-card")).toBeInTheDocument();
    expect(screen.getByTestId("agent-permission-option-full")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("agent-permission-option-web_and_tools")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("agent-permission-option-strict")).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByTestId("agent-permission-option-web_and_tools"));
    expect(screen.getByTestId("agent-permission-option-web_and_tools")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("agent-permission-option-full")).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByTestId("agent-permission-option-strict"));
    expect(screen.getByTestId("agent-permission-option-strict")).toHaveAttribute("aria-checked", "true");
  });

  it("loads server agent permissions via GET, updates via PUT, and shows override notice when active", async () => {
    const putBodies: unknown[] = [];
    let currentMode = "full";
    const fetchImpl = mockFetch((pathname, method, body) => {
      if (pathname === "/api/agent/permissions" && method === "GET") {
        return {
          body: {
            mode: currentMode,
            cliPermissionMode: "dontAsk",
            allowedTools: [],
            overrideMode: "dontAsk",
            updatedAt: null,
          },
        };
      }
      if (pathname === "/api/agent/permissions" && method === "PUT") {
        putBodies.push(body);
        const nextMode = (body as { mode: string }).mode;
        currentMode = nextMode;
        return {
          body: {
            mode: nextMode,
            cliPermissionMode: "dontAsk",
            allowedTools: nextMode === "web_and_tools" ? ["WebSearch", "WebFetch"] : [],
            overrideMode: "dontAsk",
            updatedAt: "2026-12-05T01:00:00Z",
          },
        };
      }
      return { body: { ok: true } };
    });

    const store = createWorkspaceStore({ fetchImpl });
    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990", accessToken: "tok" });

    renderWithStore(<AgentPermissionsCard />, store);

    await waitFor(() => expect(screen.getByTestId("agent-permissions-override-notice")).toBeInTheDocument());
    expect(screen.getByTestId("agent-permission-option-full")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByTestId("agent-permission-option-web_and_tools"));

    await waitFor(() => expect(putBodies).toEqual([{ mode: "web_and_tools" }]));
    expect(screen.getByTestId("agent-permission-option-web_and_tools")).toHaveAttribute("aria-checked", "true");
    store.getState().dispose();
  });

  it("rolls back selection and shows error toast when PUT fails", async () => {
    const fetchImpl = mockFetch((pathname, method) => {
      if (pathname === "/api/agent/permissions" && method === "GET") {
        return {
          body: {
            mode: "full",
            cliPermissionMode: "bypassPermissions",
            allowedTools: [],
            updatedAt: null,
          },
        };
      }
      if (pathname === "/api/agent/permissions" && method === "PUT") {
        return { status: 400, body: { ok: false, error: "mode rejected" } };
      }
      return { body: { ok: true } };
    });

    const store = createWorkspaceStore({ fetchImpl });
    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990", accessToken: "tok" });

    renderWithStore(<AgentPermissionsCard />, store);

    await waitFor(() => expect(screen.getByTestId("agent-permission-option-full")).toHaveAttribute("aria-checked", "true"));

    fireEvent.click(screen.getByTestId("agent-permission-option-strict"));

    await waitFor(() => expect(screen.getByText("Could not update agent permissions")).toBeInTheDocument());
    expect(screen.getByTestId("agent-permission-option-full")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("agent-permission-option-strict")).toHaveAttribute("aria-checked", "false");
    store.getState().dispose();
  });

  it("surfaces Agent Permissions when searching settings and navigating to Privacy & Notifications", () => {
    renderWithStore(
      <SettingsPage
        isMac={false}
        onStartHut={() => Promise.resolve({ ...NOOP_HUT, running: true })}
        onStopHut={() => Promise.resolve(NOOP_HUT)}
        onMintLocalPairCode={() => Promise.resolve("PAIR-1122")}
        onSyncServerTheme={vi.fn()}
      />,
    );

    const searchInput = screen.getByLabelText("Search settings");
    fireEvent.change(searchInput, { target: { value: "permissions" } });

    const privacyNav = screen.getByTestId("settings-nav-privacy");
    expect(privacyNav).toBeInTheDocument();
    fireEvent.click(privacyNav);

    expect(screen.getByTestId("settings-pane-privacy")).toBeInTheDocument();
    expect(screen.getByTestId("settings-agent-permissions-card")).toBeInTheDocument();
  });
});
