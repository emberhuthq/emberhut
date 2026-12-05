import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { OnboardingFlow } from "@/features/onboarding/OnboardingFlow.tsx";
import { SettingsCredentialsPane } from "@/features/settings/SettingsCredentialsAndAgentsPanes.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import type { ClaudeCliStatus } from "@/api/types.ts";

function selectProviderOption(label: string) {
  fireEvent.click(screen.getByLabelText("Provider"));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

afterEach(() => {
  cleanup();
  delete window.emberhut;
});

const NOOP_HUT = {
  available: true,
  running: true,
  url: "http://127.0.0.1:18990",
  port: 18990,
  binaryPath: null,
  dataDir: "/home/example/.local/share/emberhut/hut",
  logPath: "/home/example/.local/state/emberhut/hut.log",
  keep: { whenClosed: false, atLogin: false },
  error: null,
};

function makeFetchForStatus(options: {
  claudeStatus: () => ClaudeCliStatus | Promise<ClaudeCliStatus>;
  onGetClaudeQuery?: (searchParams: URLSearchParams) => void;
  onSaveProvider?: (body: Record<string, unknown>) => void;
  getProvider?: () => Record<string, unknown>;
}) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/state") {
      return new Response(
        JSON.stringify({
          room: 1,
          rooms: [{ id: 1, name: "Emberhut", active: true, unread: 0, needs: 0, busy: false }],
          on: true,
          busy: false,
          chat: [],
          earlier: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.pathname === "/api/theme") {
      return new Response(
        JSON.stringify({
          choice: { preset: "ember", appearance: "dark", density: "comfortable", chatStyle: "flow" },
          presets: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.pathname === "/api/agent/provider/claude") {
      options.onGetClaudeQuery?.(url.searchParams);
      const body = await options.claudeStatus();
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/api/agent/provider" && method === "GET") {
      return new Response(
        JSON.stringify(
          options.getProvider?.() ?? {
            keySet: false,
            usable: false,
            inUse: false,
          },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.pathname === "/api/agent/provider" && method === "PUT") {
      const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      options.onSaveProvider?.(parsed);
      return new Response(
        JSON.stringify({
          provider: parsed.provider,
          keySet: Boolean(parsed.apiKey),
          baseUrl: parsed.baseUrl,
          model: parsed.model,
          fastModel: parsed.fastModel,
          binaryPath: parsed.binaryPath,
          configDir: parsed.configDir,
          usable: true,
          inUse: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

async function renderConnectedOnboarding(fetchImpl: typeof fetch) {
  const store = createWorkspaceStore({ fetchImpl });
  await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990", accessToken: "tok" });
  const utils = render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <OnboardingFlow
            onStartHut={() => Promise.resolve(NOOP_HUT)}
            onMintLocalPairCode={() => Promise.resolve("PAIR-1001")}
            onSaveSession={() => Promise.resolve()}
            onSyncServerTheme={vi.fn()}
          />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByText("Step 2"));
  expect(screen.getByTestId("onboarding-step-2")).toBeInTheDocument();
  return { store, ...utils };
}

describe("OnboardingFlow Claude Subscription & SettingsCredentialsPane", () => {
  it("defaults Step 2 to Claude Subscription, saves ready subscription + advanced options, and advances to Step 3", async () => {
    const savedPayloads: Array<Record<string, unknown>> = [];
    const seenQueries: Array<URLSearchParams> = [];
    const fetchImpl = makeFetchForStatus({
      claudeStatus: () => ({
        state: "ready",
        binaryPath: "/home/example/.local/bin/claude",
        version: "2.1.322",
        loggedIn: true,
        authMethod: "claude.ai",
        subscription: "Claude Max",
        email: "user@example.com",
      }),
      onGetClaudeQuery: (params) => seenQueries.push(params),
      onSaveProvider: (body) => savedPayloads.push(body),
    });

    const { store } = await renderConnectedOnboarding(fetchImpl);
    expect(screen.getByTestId("onboarding-choice-subscription")).toHaveAttribute("aria-checked", "true");

    const readyBox = await screen.findByTestId("claude-status-ready");
    expect(readyBox).toHaveTextContent("user@example.com");
    expect(readyBox).toHaveTextContent("Claude Max");
    expect(readyBox).toHaveTextContent("/home/example/.local/bin/claude");

    // Expand Advanced options and re-probe with binaryPath + CLAUDE_CONFIG_DIR
    fireEvent.click(screen.getByTestId("claude-advanced-toggle"));
    fireEvent.change(screen.getByLabelText("Custom claude binary path"), {
      target: { value: "/opt/bin/claude" },
    });
    fireEvent.change(screen.getByLabelText("CLAUDE_CONFIG_DIR"), {
      target: { value: "/home/example/.claude-alt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply & re-check/i }));

    await waitFor(() => {
      expect(seenQueries.some((q) => q.get("binaryPath") === "/opt/bin/claude")).toBe(true);
    });
    expect(seenQueries.at(-1)?.get("configDir")).toBe("/home/example/.claude-alt");

    fireEvent.click(screen.getByRole("button", { name: /Continue with Claude Subscription/i }));
    await waitFor(() => {
      expect(screen.getByTestId("onboarding-step-3")).toBeInTheDocument();
    });
    expect(savedPayloads).toEqual([
      {
        provider: "claude",
        binaryPath: "/opt/bin/claude",
        configDir: "/home/example/.claude-alt",
      },
    ]);
    store.getState().dispose();
  });

  it("renders installed_not_logged_in with Sign in helper and refreshes cleanly on window focus", async () => {
    let loggedInNow = false;
    const signInMock = vi.fn().mockResolvedValue({
      launched: true,
      command: "claude auth login",
      method: "terminal",
      detail: "Opened Terminal.",
    });
    window.emberhut = {
      ...getDesktopBridge(),
      claude: {
        getStatus: vi.fn(),
        signIn: signInMock,
        install: vi.fn(),
      },
    };

    const fetchImpl = makeFetchForStatus({
      claudeStatus: () =>
        loggedInNow
          ? {
              state: "ready",
              binaryPath: "/usr/local/bin/claude",
              version: "2.1.0",
              loggedIn: true,
              subscription: "Claude Pro",
            }
          : {
              state: "installed_not_logged_in",
              binaryPath: "/usr/local/bin/claude",
              version: "2.1.0",
              loggedIn: false,
            },
    });

    const { store } = await renderConnectedOnboarding(fetchImpl);
    const pendingBox = await screen.findByTestId("claude-status-not-logged-in");
    expect(pendingBox).toHaveTextContent("/usr/local/bin/claude");
    expect(pendingBox).toHaveTextContent("claude auth login");

    fireEvent.click(screen.getByRole("button", { name: /Sign in with Claude/i }));
    await waitFor(() => expect(signInMock).toHaveBeenCalledTimes(1));

    loggedInNow = true;
    fireEvent(window, new Event("focus"));
    await waitFor(() => {
      expect(screen.getByTestId("claude-status-ready")).toBeInTheDocument();
    });
    store.getState().dispose();
  });

  it("renders not_installed and error states and allows switching cleanly to API key providers", async () => {
    const installMock = vi.fn().mockResolvedValue({
      launched: true,
      command: "curl -fsSL https://claude.ai/install.sh | bash",
      method: "terminal",
    });
    window.emberhut = {
      ...getDesktopBridge(),
      claude: {
        getStatus: vi.fn(),
        signIn: vi.fn(),
        install: installMock,
      },
    };

    let currentState: "not_installed" | "error" = "not_installed";
    const fetchImpl = makeFetchForStatus({
      claudeStatus: () =>
        currentState === "not_installed"
          ? {
              state: "not_installed",
              loggedIn: false,
            }
          : {
              state: "error",
              binaryPath: "/opt/bin/claude",
              loggedIn: false,
              detail: "Timed out checking status",
            },
    });

    const { store } = await renderConnectedOnboarding(fetchImpl);
    const missingBox = await screen.findByTestId("claude-status-not-installed");
    expect(missingBox).toHaveTextContent("https://claude.ai/install");

    fireEvent.click(screen.getByRole("button", { name: /Install Claude Code/i }));
    await waitFor(() => expect(installMock).toHaveBeenCalledTimes(1));

    currentState = "error";
    fireEvent.click(screen.getByTestId("claude-recheck-btn"));
    const errorBox = await screen.findByTestId("claude-status-error");
    expect(errorBox).toHaveTextContent("Timed out checking status");

    fireEvent.click(screen.getByRole("button", { name: /Use an API key instead/i }));
    expect(screen.getByLabelText("Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("API Key")).toBeInTheDocument();
    // Anthropic does not take Base URL
    expect(screen.queryByLabelText(/Base URL/i)).not.toBeInTheDocument();

    selectProviderOption("Ollama (Local)");
    expect(screen.queryByLabelText(/API Key/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Base URL/i)).toBeInTheDocument();
    store.getState().dispose();
  });

  it("aligns SettingsCredentialsPane with Claude Subscription default and provider-appropriate fields", async () => {
    const fetchImpl = makeFetchForStatus({
      claudeStatus: () => ({
        state: "ready",
        binaryPath: "/home/example/.local/bin/claude",
        version: "2.1.322",
        loggedIn: true,
        subscription: "Claude Max",
      }),
      getProvider: () => ({
        provider: "claude",
        keySet: false,
        binaryPath: "/home/example/.local/bin/claude",
        configDir: "/home/example/.claude-work",
        usable: true,
        inUse: true,
      }),
    });

    const store = createWorkspaceStore({ fetchImpl });
    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990", accessToken: "tok" });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <SettingsCredentialsPane />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const statusReady = await screen.findByTestId("claude-status-ready");
    expect(statusReady).toHaveTextContent("Claude Max");
    expect(screen.queryByLabelText(/API Key/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Base URL/i)).not.toBeInTheDocument();

    selectProviderOption("Anthropic (Claude API)");
    expect(screen.getByLabelText("API Key")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Base URL/i)).not.toBeInTheDocument();

    selectProviderOption("OpenAI API");
    expect(screen.getByLabelText("API Key")).toBeInTheDocument();
    expect(screen.getByLabelText(/Base URL/i)).toBeInTheDocument();
    store.getState().dispose();
  });
});
