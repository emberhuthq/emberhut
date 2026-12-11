import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenSecondApiClient } from "@/api/client.ts";
import type { DarkConfigView, DarkSummaryResponse, PluginDescriptor } from "@/api/types.ts";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { clearPluginSlotRegistry, registerBuiltInPluginSlots, registerPluginSlotComponent } from "@/plugins/registry.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { resetDarkSummaryCache } from "./darkSummaryCache.ts";

function makeDarkDescriptor(enabled = true): PluginDescriptor {
  return {
    id: "dark",
    name: "Dark Room Policy",
    version: "0.1.0",
    description: "Off-the-record room isolation invariants, local-first routing policy, and local model sampling parameters",
    enabled,
    defaultEnabled: true,
    capabilities: ["read_dark_status", "register_routes", "emit_events", "plugin_storage"],
    hooks: [],
    migrations: [{ version: 1, name: "dark_tables" }],
    uiSlots: [{ slot: "settings.panel", slotId: "dark-settings", title: "Dark Room Policy", priority: 50 }],
    routePrefix: "/api/plugins/dark",
    settingsSchema: null,
    health: {
      status: enabled ? "healthy" : "disabled",
      message: "Dark policy ready (isolated=dark.db, local_replies=2, cloud_fallbacks=0)",
      consecutiveFailures: 0,
      totalFailures: 0,
    },
  };
}

function makeSummary(overrides?: Partial<DarkSummaryResponse>): DarkSummaryResponse {
  return {
    pluginId: "dark",
    config: {
      preferLocal: true,
      allowCloudFallback: true,
      localTemperature: 0.1,
      localTopK: 50,
      localRepeatPenalty: 1.05,
      localMaxTokens: 8192,
    },
    isolation: {
      isolatedFileName: "dark.db",
      excludedFromBackups: true,
      zeroAssistantTools: true,
      zeroTurnHooks: true,
      storeInitialized: false,
    },
    routing: {
      cloudLabel: "Claude Opus",
      localLabel: "Qwen 3 Local",
      localConfigured: true,
      busy: false,
    },
    telemetry: {
      localReplies: 2,
      cloudFallbacks: 0,
      clears: 1,
      configUpdates: 1,
    },
    revisionsCount: 1,
    ...overrides,
  };
}

function createConnectedStore(mockClient: Partial<OpenSecondApiClient>, enabled = true) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({
    connectionMode: "live",
    plugins: [makeDarkDescriptor(enabled)],
    pluginsLoaded: true,
    getClient: () => mockClient as unknown as OpenSecondApiClient,
  });
  return store;
}

let errorSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeEach(() => {
  clearPluginSlotRegistry();
  registerBuiltInPluginSlots();
  // The app doesn't show this panel; the tests mount it on their own.
  registerPluginSlotComponent("dark", "dark-settings", () => import("./DarkSettingsPanel.tsx"));
  resetDarkSummaryCache();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  clearPluginSlotRegistry();
  resetDarkSummaryCache();
  errorSpy?.mockRestore();
  errorSpy = null;
});

describe("Dark Desktop plugin UI slots", () => {
  it("renders isolation guarantees, routing labels, toggles cloud fallback, and unmounts when disabled", async () => {
    const initial = makeSummary();
    const updatedConfig: DarkConfigView = { ...initial.config, allowCloudFallback: false };
    const refreshed = makeSummary({ config: updatedConfig, revisionsCount: 2 });

    const getDarkPluginSummary = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(refreshed);
    const updateDarkPluginConfig = vi.fn().mockResolvedValueOnce(updatedConfig);

    const store = createConnectedStore({ getDarkPluginSummary, updateDarkPluginConfig });

    render(
      <WorkspaceStoreProvider value={store}>
        <PluginSlot slot="settings.panel" context={{ pane: "connections" }} />
      </WorkspaceStoreProvider>,
    );

    const panel = await screen.findByTestId("dark-settings-panel");
    expect(panel).toHaveTextContent("dark.db");
    expect(panel).toHaveTextContent("Excluded from backups");
    expect(panel).toHaveTextContent("Zero assistant tools");
    expect(panel).toHaveTextContent("Zero turn hooks");
    expect(panel).toHaveTextContent("Room DB dormant");
    expect(panel).toHaveTextContent("Qwen 3 Local");

    const fallbackSwitch = screen.getByRole("switch", { name: "Allow cloud fallback" });
    expect(fallbackSwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(fallbackSwitch);

    await waitFor(() => {
      expect(updateDarkPluginConfig).toHaveBeenCalledWith({ allowCloudFallback: false });
      expect(screen.getByRole("switch", { name: "Allow cloud fallback" })).toHaveAttribute("aria-checked", "false");
    });

    store.setState({ plugins: [makeDarkDescriptor(false)] });
    await waitFor(() => {
      expect(screen.queryByTestId("dark-settings-panel")).not.toBeInTheDocument();
    });
  });

  it("contributes no sidebar section even when enabled", () => {
    const getDarkPluginSummary = vi.fn().mockResolvedValue(makeSummary());
    const store = createConnectedStore({ getDarkPluginSummary }, true);

    const { container } = render(
      <WorkspaceStoreProvider value={store}>
        <PluginSlot slot="sidebar.section" />
      </WorkspaceStoreProvider>,
    );

    expect(container.firstChild).toBeNull();
  });

  it("isn't shown in Settings by the built-in slots", () => {
    clearPluginSlotRegistry();
    registerBuiltInPluginSlots();
    const getDarkPluginSummary = vi.fn().mockResolvedValue(makeSummary());
    const store = createConnectedStore({ getDarkPluginSummary }, true);

    const { container } = render(
      <WorkspaceStoreProvider value={store}>
        <PluginSlot slot="settings.panel" context={{ pane: "connections" }} />
      </WorkspaceStoreProvider>,
    );

    expect(container.firstChild).toBeNull();
    expect(getDarkPluginSummary).not.toHaveBeenCalled();
  });
});
