import type { JisrConfigView, JisrStatusResponse } from "@/api/types.ts";
import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import { createPluginSummaryStore, usePluginSummary } from "@/plugins/createPluginSummaryStore.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

const store = createPluginSummaryStore<JisrStatusResponse, JisrConfigView>({
  pluginId: "jisr",
  fallbackError: "Load failed",
  fetchSummary: (c) => c.getJisrPluginStatus(),
  applyConfig: (s, config) => ({ ...s, config }),
});

/** Clears cached Jisr status state (for test isolation). */
export function resetJisrSummaryCache(): void {
  store.reset();
}

/** Lazy `settings.panel` card inside Settings -> Connections showing Jisr connector status. */
export function JisrSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const { summary: s, loading } = usePluginSummary(store, events);

  const toggle = (key: "enabled" | "injectTurnContext") => async (val: boolean) => {
    if (!client) return;
    store.setConfig(await client.updateJisrPluginConfig({ [key]: val }));
    await store.refresh(client);
  };

  return (
    <PluginSettingsCard
      testId="jisr-settings-panel"
      icon="plug"
      plugin={plugin}
      loading={loading}
      togglesDisabled={!client || !s}
      onRefresh={() => {
        if (client) store.refresh(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Mode", value: s ? (s.config.enabled ? "Active" : "Disabled") : "—" },
        { label: "Connectors", value: s ? `${s.connectors.enabledCount} / ${s.connectors.configuredCount}` : "—" },
        { label: "Events", value: s ? s.storedEventsCount : "—" },
        { label: "Webhooks", value: s ? `${s.telemetry.webhooksReceived} / ${s.telemetry.webhooksRejected}` : "—" },
      ]}
      toggles={(
        [
          ["enabled", "Connector bridge", "Ingest configured inbound connectors.", s?.config.enabled ?? false],
          ["injectTurnContext", "Turn context", "Inject recent signals before turns.", s?.config.injectTurnContext ?? false],
        ] as const
      ).map(([key, label, description, checked]) => ({ key, label, description, checked, onToggle: toggle(key) }))}
      badges={
        s
          ? [
              { key: "dir", label: "Inbound-only", tone: "success" },
              {
                key: "db",
                label: s.storageMode === "file" ? "SQLite file" : "In-memory",
                tone: s.storageMode === "file" ? "accent" : "neutral",
              },
              { key: "gh", label: "GitHub", tone: "neutral" },
            ]
          : []
      }
    />
  );
}

export default JisrSettingsPanel;
