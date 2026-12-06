import type { PartiesConfigUpdateRequest } from "@/api/types.ts";
import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { refreshPartiesSummary, setPartiesConfigInCache, usePartiesSummary } from "./partiesSummaryCache.ts";

/** Lazy `settings.panel` card inside Settings -> Connections for the Parties plugin. */
export function PartiesSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = usePartiesSummary(events);

  const patchConfig = async (patch: PartiesConfigUpdateRequest) => {
    if (!client) return;
    setPartiesConfigInCache(await client.updatePartiesPluginConfig(patch));
    await refreshPartiesSummary(client);
  };

  return (
    <PluginSettingsCard
      testId="parties-settings-panel"
      icon="users"
      plugin={plugin}
      loading={loading}
      togglesDisabled={!client || !summary}
      onRefresh={() => {
        if (client) refreshPartiesSummary(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Total Parties", value: summary ? summary.counts.total : "—" },
        { label: "Running Now", value: summary ? summary.counts.running : "—" },
        { label: "Saved Presets", value: summary ? summary.presetsCount : "—" },
        { label: "Context Served", value: summary ? `${summary.contextFramesServed} (${summary.turnsObserved} turns)` : "—" },
      ]}
      toggles={[
        {
          key: "turnContext",
          label: "Turn-context injection",
          description: "Surface running multi-persona parties in turn context.",
          checked: summary?.config.turnContextEnabled ?? true,
          onToggle: (checked) => patchConfig({ turnContextEnabled: checked }),
        },
      ]}
      badges={
        summary
          ? [
              { key: "model", label: `Model: ${summary.config.defaultModel}`, tone: "accent" },
              {
                key: "caps",
                label: `Cap: ${summary.config.defaultMaxTurns}t / ${Math.round(summary.config.defaultMaxTokens / 1000)}k`,
              },
            ]
          : []
      }
    />
  );
}

export default PartiesSettingsPanel;
