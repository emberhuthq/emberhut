import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { PartiesConfigView, PartiesSummaryResponse, PluginDescriptor, PluginLiveEvent } from "@/api/types.ts";
import { PluginSlot } from "@/plugins/PluginSlot.tsx";
import { clearPluginSlotRegistry, registerBuiltInPluginSlots } from "@/plugins/registry.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { resetPartiesSummaryCache } from "./partiesSummaryCache.ts";

function makePartiesDescriptor(enabled = true): PluginDescriptor {
  return {
    id: "parties",
    name: "Parties",
    version: "0.1.0",
    description: "Multi-persona debates, custom saved persona presets, active party turn context, and lifecycle activity",
    enabled,
    defaultEnabled: true,
    capabilities: [
      "read_parties",
      "inject_turn_context",
      "observe_turns",
      "register_tools",
      "register_routes",
      "emit_events",
      "plugin_storage",
    ],
    hooks: ["before_turn_context", "after_turn"],
    migrations: [{ version: 1, name: "parties_tables" }],
    uiSlots: [
      { slot: "settings.panel", slotId: "parties-settings", title: "Parties", priority: 60 },
      { slot: "sidebar.section", slotId: "parties-sidebar", title: "Parties", priority: 45 },
    ],
    routePrefix: "/api/plugins/parties",
    settingsSchema: null,
    health: {
      status: enabled ? "healthy" : "disabled",
      message: "Parties ready (running=1, context_frames=2)",
      consecutiveFailures: 0,
      totalFailures: 0,
    },
  };
}

function makeSummary(overrides?: Partial<PartiesSummaryResponse>): PartiesSummaryResponse {
  return {
    pluginId: "parties",
    config: {
      turnContextEnabled: true,
      defaultMaxTurns: 12,
      defaultMaxTokens: 150_000,
      defaultModel: "claude-opus-5-5",
    },
    counts: {
      total: 4,
      running: 1,
      paused: 1,
      done: 2,
      stopped: 0,
      totalTokens: 14_200,
      totalCost: 0.25,
    },
    presetsCount: 3,
    activityCount: 6,
    contextFramesServed: 2,
    turnsObserved: 5,
    activeParties: [
      {
        id: 17,
        title: "Transit Architecture",
        status: "running",
        turns: 3,
        maxTurns: 12,
        tokens: 2400,
        cost: 0.04,
        personaCount: 3,
      },
    ],
    recentParties: [],
    customPresets: [],
    recentActivity: [],
    ...overrides,
  };
}

function createConnectedStore(mockClient: Partial<EmberhutApiClient>, enabled = true) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({
    connectionMode: "live",
    plugins: [makePartiesDescriptor(enabled)],
    pluginsLoaded: true,
    getClient: () => mockClient as unknown as EmberhutApiClient,
  });
  return store;
}

let errorSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeEach(() => {
  clearPluginSlotRegistry();
  registerBuiltInPluginSlots();
  resetPartiesSummaryCache();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  clearPluginSlotRegistry();
  resetPartiesSummaryCache();
  errorSpy?.mockRestore();
  errorSpy = null;
});

describe("Parties Desktop plugin UI slots", () => {
  it("renders settings.panel KPIs, toggles turn-context switch, and refreshes on SSE plugin_event", async () => {
    const initial = makeSummary();
    const updatedConfig: PartiesConfigView = { ...initial.config, turnContextEnabled: false };
    const refreshed = makeSummary({ config: updatedConfig, presetsCount: 4, contextFramesServed: 7 });

    const getPartiesPluginSummary = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(refreshed)
      .mockResolvedValueOnce(refreshed);
    const updatePartiesPluginConfig = vi.fn().mockResolvedValueOnce(updatedConfig);

    const store = createConnectedStore({ getPartiesPluginSummary, updatePartiesPluginConfig });

    render(
      <WorkspaceStoreProvider value={store}>
        <PluginSlot slot="settings.panel" context={{ pane: "connections" }} />
      </WorkspaceStoreProvider>,
    );

    const panel = await screen.findByTestId("parties-settings-panel");
    expect(panel).toHaveTextContent("Parties");
    expect(panel).toHaveTextContent("Model: claude-opus-5-5");
    expect(panel).toHaveTextContent("2 (5 turns)");

    const toggle = screen.getByRole("switch", { name: "Turn-context injection" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(updatePartiesPluginConfig).toHaveBeenCalledWith({ turnContextEnabled: false });
      expect(screen.getByRole("switch", { name: "Turn-context injection" })).toHaveAttribute("aria-checked", "false");
    });

    const sseEvt: PluginLiveEvent = {
      pluginId: "parties",
      topic: "preset_upserted",
      payload: { presetId: "skeptic" },
      emittedAt: "2026-12-06T12:00:00.000Z",
    };
    store.getState().applyPluginEvent(sseEvt);

    await waitFor(() => {
      expect(getPartiesPluginSummary.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(panel).toHaveTextContent("7 (5 turns)");
    });
  });

  it("renders sidebar.section active parties and navigates on click, unmounting when disabled", async () => {
    const getPartiesPluginSummary = vi.fn().mockResolvedValue(makeSummary());
    const store = createConnectedStore({ getPartiesPluginSummary }, true);

    render(
      <WorkspaceStoreProvider value={store}>
        <PluginSlot slot="sidebar.section" />
      </WorkspaceStoreProvider>,
    );

    const item = await screen.findByTestId("parties-sidebar-item-17");
    expect(item).toHaveTextContent("Transit Architecture");
    fireEvent.click(item);
    expect(store.getState().route).toEqual({ kind: "party", partyId: 17 });

    store.setState({ plugins: [makePartiesDescriptor(false)] });
    await waitFor(() => {
      expect(screen.queryByTestId("parties-sidebar-section")).not.toBeInTheDocument();
    });
  });
});
