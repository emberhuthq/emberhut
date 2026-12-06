import type { PerceiveConfigView, PerceiveSummaryResponse } from "@/api/types.ts";
import type { BadgeTone } from "@/design-system/index.ts";
import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import { createPluginSummaryStore, usePluginSummary } from "@/plugins/createPluginSummaryStore.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

const store = createPluginSummaryStore<PerceiveSummaryResponse, PerceiveConfigView>({
  pluginId: "perceive",
  fallbackError: "Load failed",
  fetchSummary: (c) => c.getPerceivePluginSummary(),
  applyConfig: (s, config) => ({ ...s, config }),
});

/** Clears cached Perceive summary state (for test isolation). */
export function resetPerceiveSummaryCache(): void {
  store.reset();
}

/** Lazy `settings.panel` card inside Settings -> Connections showing Perceive status and toggles. */
export function PerceiveSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const { summary: s, loading } = usePluginSummary(store, events);

  const toggle = (key: "injectTurnContext" | "observeTurns") => async (val: boolean) => {
    if (!client) return;
    store.setConfig(await client.updatePerceivePluginConfig({ [key]: val }));
    await store.refresh(client);
  };

  const badges: Array<[string, string, BadgeTone]> = s
    ? [
        ["mode", s.backend.kind, s.backend.configured ? "accent" : "neutral"],
        ["cal", s.calibration.loaded ? "calibration.json" : "Default cutoffs", s.calibration.loaded ? "success" : "neutral"],
        ["sha", s.artifact.verified ? "SHA-256 verified" : "Weights unverified", s.artifact.verified ? "success" : "neutral"],
        ["w", "No bundled weights", "neutral"],
      ]
    : [];

  return (
    <PluginSettingsCard
      testId="perceive-settings-panel"
      icon="eye"
      plugin={plugin}
      loading={loading}
      togglesDisabled={!client || !s}
      onRefresh={() => {
        if (client) store.refresh(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Backend", value: s ? s.backend.label : "—", truncate: true },
        { label: "Cutoffs", value: s ? `${s.calibration.tauLow.toFixed(2)} / ${s.calibration.tauHigh.toFixed(2)}` : "—" },
        { label: "Local / Esc", value: s ? `${s.telemetry.acceptedLocal} / ${s.telemetry.escalated}` : "—" },
        { label: "Claims", value: s ? `${s.telemetry.mutatedClaims} / ${s.telemetry.quarantinedClaims}` : "—" },
      ]}
      toggles={(
        [
          ["injectTurnContext", "Turn context", "Inject annotations before turns.", s?.config.injectTurnContext ?? true],
          ["observeTurns", "Observe turns", "Run perception after turns.", s?.config.observeTurns ?? true],
        ] as const
      ).map(([key, label, description, checked]) => ({ key, label, description, checked, onToggle: toggle(key) }))}
      badges={badges.map(([key, label, tone]) => ({ key, label, tone }))}
    />
  );
}

export default PerceiveSettingsPanel;
