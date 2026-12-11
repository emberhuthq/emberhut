import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeCliStatus } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { CLAUDE_INSTALL_DOCS_URL } from "@/features/onboarding/ClaudeSubscriptionCard.tsx";
import { OnboardingFlow } from "@/features/onboarding/OnboardingFlow.tsx";
import { SettingsCredentialsPane } from "@/features/settings/SettingsCredentialsAndAgentsPanes.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { AccountAuthState } from "@/shared/ipc.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";

function selectProviderOption(label: string) {
  fireEvent.click(screen.getByLabelText("Provider"));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

afterEach(() => {
  cleanup();
  delete window.opensecond;
  vi.unstubAllGlobals();
});

const NOOP_HUT = {
  available: true,
  running: true,
  url: "http://127.0.0.1:18990",
  port: 18990,
  binaryPath: "/opt/bin/opensecond-server",
  dataDir: "~/.local/share/opensecond/hut",
  logPath: "~/.local/state/opensecond/hut.log",
  keep: { whenClosed: false, atLogin: false },
  error: null,
};

function makeFetchForStatus(options: {
  claudeStatus?: () => ClaudeCliStatus | Promise<ClaudeCliStatus>;
  onGetClaudeQuery?: (searchParams: URLSearchParams) => void;
  onSaveProvider?: (body: Record<string, unknown>) => void;
  onTestProvider?: (body: Record<string, unknown>) => void;
  getProvider?: () => Record<string, unknown>;
}) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/auth/pair") {
      return new Response(JSON.stringify({ ok: true, access: "tok-auto", refresh: "ref-auto", device: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/api/state") {
      return new Response(
        JSON.stringify({
          room: 1,
          rooms: [{ id: 1, name: "OpenSecond", active: true, unread: 0, needs: 0, busy: false }],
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
      const body = (await options.claudeStatus?.()) ?? { state: "not_installed", loggedIn: false };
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

    if (url.pathname === "/api/agent/provider/test" && method === "POST") {
      const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      options.onTestProvider?.(parsed);
      return new Response(
        JSON.stringify({
          checked: true,
          models: [{ id: (parsed.model as string | undefined) ?? "verified-model" }],
        }),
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

async function renderConnectedOnboarding(fetchImpl: typeof fetch, selectTab: "lite" | "subscription" | "api_key" = "lite") {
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
  expect(screen.getByTestId("onboarding-step-ai")).toBeInTheDocument();
  if (selectTab === "subscription") {
    fireEvent.click(screen.getByTestId("onboarding-choice-subscription"));
  } else if (selectTab === "api_key") {
    fireEvent.click(screen.getByTestId("onboarding-choice-api-key"));
  }
  return { store, ...utils };
}

describe("OnboardingFlow zero-ceremony auto-setup, Ember Lite, Claude CLI & SettingsCredentialsPane", () => {
  it("silently auto-starts and pairs the local server on mount, avoids jargon, and collapses remote setup", async () => {
    const fetchImpl = makeFetchForStatus({});
    vi.stubGlobal("fetch", fetchImpl);
    const onStartHut = vi.fn().mockResolvedValue(NOOP_HUT);
    const onMintLocalPairCode = vi.fn().mockResolvedValue("PAIR-7700");
    const onSaveSession = vi.fn().mockResolvedValue(undefined);

    const store = createWorkspaceStore({ fetchImpl, demoMode: null });
    store.getState().setHutStatus({ ...NOOP_HUT, running: false, url: null });
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <OnboardingFlow
              onStartHut={onStartHut}
              onMintLocalPairCode={onMintLocalPairCode}
              onSaveSession={onSaveSession}
              onSyncServerTheme={vi.fn()}
            />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(onStartHut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onMintLocalPairCode).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSaveSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("onboarding-local-status")).toHaveTextContent("Ready on this computer"));

    expect(document.body.textContent ?? "").not.toMatch(/\bhut\b/i);
    expect(screen.getByTestId("onboarding-choice-lite")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("onboarding-remote-disclosure-panel")).toBeNull();

    fireEvent.click(screen.getByTestId("onboarding-remote-disclosure-toggle"));
    expect(screen.getByTestId("onboarding-remote-disclosure-panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Your Home device address")).toBeInTheDocument();
    store.getState().dispose();
  });

  it("shows Ember Lite quota + nearing-limit upgrade nudge, saves openai-compatible ember-lite, and navigates to Room 1", async () => {
    const savedPayloads: Array<Record<string, unknown>> = [];
    const baseFetch = makeFetchForStatus({
      onSaveProvider: (body) => savedPayloads.push(body),
    });

    const combinedFetch = vi.fn<typeof fetch>(async (input, init) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);
      if (url.origin === "https://lite.example.test" && url.pathname === "/v1/quota") {
        return new Response(JSON.stringify({ used: 45, limit: 50, remaining: 5, tier: "Starter" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return baseFetch(input, init);
    });
    vi.stubGlobal("fetch", combinedFetch);

    const signedInState: AccountAuthState = {
      configured: true,
      defaultConfig: {
        issuer: "https://auth.example.com",
        clientId: "cli-1",
        directoryUrl: "https://relay.example.com",
        relayDomain: "relay.example.com",
      },
      phase: "signed_in",
      activeAccount: {
        key: "https://auth.example.com::acct-1",
        accountId: "acct-1",
        email: "user@example.com",
        issuer: "https://auth.example.com",
        clientId: "cli-1",
        directoryUrl: "https://relay.example.com",
        relayDomain: "relay.example.com",
        expiresAt: 9999999999,
      },
      accounts: [],
      signIn: null,
      machines: null,
      fetchingMachines: false,
      error: null,
    };

    const bridge = getDesktopBridge();
    window.opensecond = {
      ...bridge,
      platform: {
        getInfo: async () => ({
          ...(await bridge.platform.getInfo()),
          liteUrl: "https://lite.example.test/v1/chat/completions",
        }),
      },
      account: {
        ...bridge.account,
        getStatus: () => Promise.resolve(signedInState),
        getAccessToken: () => Promise.resolve("clerk-jwt-abc"),
      },
    };

    const { store } = await renderConnectedOnboarding(combinedFetch, "lite");

    const quotaCard = await screen.findByTestId("ember-lite-quota-card");
    expect(quotaCard).toHaveTextContent("5 of 50 free Ember Lite messages remaining");
    expect(quotaCard).toHaveTextContent("Starter");

    const nudge = await screen.findByTestId("ember-lite-upgrade-nudge");
    expect(nudge).toHaveTextContent("Claude, OpenAI, Gemini, or Ollama");

    fireEvent.click(screen.getByTestId("onboarding-start-lite-btn"));
    await waitFor(() => {
      expect(savedPayloads).toEqual([
        {
          provider: "openai-compatible",
          baseUrl: "https://lite.example.test/v1",
          model: "ember-lite",
          apiKey: "clerk-jwt-abc",
        },
      ]);
    });
    expect(store.getState().route).toEqual({ kind: "room", roomId: 1 });
    store.getState().dispose();
  });

  it("saves ready Claude subscription + advanced options and advances cleanly to Room 1", async () => {
    const savedPayloads: Array<Record<string, unknown>> = [];
    const seenQueries: Array<URLSearchParams> = [];
    const fetchImpl = makeFetchForStatus({
      claudeStatus: () => ({
        state: "ready",
        binaryPath: "/usr/local/bin/claude",
        version: "2.1.322",
        loggedIn: true,
        authMethod: "claude.ai",
        subscription: "Claude Max",
        email: "user@example.com",
      }),
      onGetClaudeQuery: (params) => seenQueries.push(params),
      onSaveProvider: (body) => savedPayloads.push(body),
    });

    const { store } = await renderConnectedOnboarding(fetchImpl, "subscription");

    const readyBox = await screen.findByTestId("claude-status-ready");
    expect(readyBox).toHaveTextContent("user@example.com");
    expect(readyBox).toHaveTextContent("Claude Max");
    expect(readyBox).toHaveTextContent("/usr/local/bin/claude");

    fireEvent.click(screen.getByTestId("claude-advanced-toggle"));
    fireEvent.change(screen.getByLabelText("Custom claude binary path"), {
      target: { value: "/opt/bin/claude" },
    });
    fireEvent.change(screen.getByLabelText("CLAUDE_CONFIG_DIR"), {
      target: { value: "/opt/claude-alt" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply & re-check/i }));

    await waitFor(() => {
      expect(seenQueries.some((q) => q.get("binaryPath") === "/opt/bin/claude")).toBe(true);
    });
    expect(seenQueries.at(-1)?.get("configDir")).toBe("/opt/claude-alt");

    fireEvent.click(screen.getByRole("button", { name: /Continue with Claude Subscription/i }));
    await waitFor(() => {
      expect(store.getState().route).toEqual({ kind: "room", roomId: 1 });
    });
    expect(savedPayloads).toEqual([
      {
        provider: "claude",
        binaryPath: "/opt/bin/claude",
        configDir: "/opt/claude-alt",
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
    window.opensecond = {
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

    const { store } = await renderConnectedOnboarding(fetchImpl, "subscription");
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

  it("renders not_installed with copyable command, official install link, and error states, and saves Gemini/Anthropic/Ollama BYO AI", async () => {
    const installMock = vi.fn().mockResolvedValue({
      launched: true,
      command: "curl -fsSL https://claude.ai/install.sh | bash",
      method: "terminal",
    });
    const openExternalMock = vi.fn().mockResolvedValue(true);
    const bridge = getDesktopBridge();
    window.opensecond = {
      ...bridge,
      shell: {
        ...bridge.shell,
        openExternal: openExternalMock,
      },
      claude: {
        getStatus: vi.fn(),
        signIn: vi.fn(),
        install: installMock,
      },
    };

    const savedPayloads: Array<Record<string, unknown>> = [];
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
      onSaveProvider: (body) => savedPayloads.push(body),
    });

    const { store } = await renderConnectedOnboarding(fetchImpl, "subscription");
    const missingBox = await screen.findByTestId("claude-status-not-installed");
    expect(missingBox).toHaveTextContent("https://claude.ai/install");
    expect(screen.getByTestId("claude-install-command")).toHaveTextContent("https://claude.ai/install");
    expect(screen.getByTestId("claude-copy-install-btn")).toBeInTheDocument();

    const officialLink = screen.getByTestId("claude-official-install-link");
    expect(officialLink).toHaveAttribute("href", CLAUDE_INSTALL_DOCS_URL);
    fireEvent.click(officialLink);
    await waitFor(() => expect(openExternalMock).toHaveBeenCalledWith(CLAUDE_INSTALL_DOCS_URL));

    fireEvent.click(screen.getByRole("button", { name: /Install Claude Code/i }));
    await waitFor(() => expect(installMock).toHaveBeenCalledTimes(1));

    currentState = "error";
    fireEvent.click(screen.getByTestId("claude-recheck-btn"));
    const errorBox = await screen.findByTestId("claude-status-error");
    expect(errorBox).toHaveTextContent("Timed out checking status");

    fireEvent.click(screen.getByRole("button", { name: /Use an API key instead/i }));
    expect(screen.getByLabelText("Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("API Key")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Base URL/i)).not.toBeInTheDocument();

    selectProviderOption("Ollama (Local)");
    expect(screen.queryByLabelText(/API Key/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Base URL/i)).toBeInTheDocument();

    selectProviderOption("Google Gemini");
    expect(screen.getByLabelText("API Key")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "gem-test-key" } });
    fireEvent.click(screen.getByRole("button", { name: /Save & start chatting/i }));
    await waitFor(() => {
      expect(savedPayloads).toEqual([
        {
          provider: "openai-compatible",
          apiKey: "gem-test-key",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          model: "gemini-2.5-flash",
        },
      ]);
    });
    expect(store.getState().route).toEqual({ kind: "room", roomId: 1 });
    store.getState().dispose();
  });

  it("aligns SettingsCredentialsPane with Claude Subscription default and provider-appropriate fields", async () => {
    const fetchImpl = makeFetchForStatus({
      claudeStatus: () => ({
        state: "ready",
        binaryPath: "/usr/local/bin/claude",
        version: "2.1.322",
        loggedIn: true,
        subscription: "Claude Max",
      }),
      getProvider: () => ({
        provider: "claude",
        keySet: false,
        binaryPath: "/usr/local/bin/claude",
        configDir: "/opt/claude-work",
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
