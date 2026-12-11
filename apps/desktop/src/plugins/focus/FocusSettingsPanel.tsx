import { useState } from "react";
import type { FocusExtractionStatusView } from "@/api/types.ts";
import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { refreshFocusSummary, useFocusSummary } from "./focusSummaryCache.ts";

/** Lazy `settings.panel` card inside Settings -> Connections: Focus on or off, what it reads with, plus plugin health and counts. */
export function FocusSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const store = useWorkspaceStoreApi();
  const { summary, loading } = useFocusSummary(events);
  const [saved, setSaved] = useState<FocusExtractionStatusView | null>(null);

  // Preview Mode has no server: Focus shows on, reading with Ember Lite.
  const status = saved ?? summary?.extraction ?? (preview ? ({ enabled: true, label: "Ember Lite" } as FocusExtractionStatusView) : null);
  const enabled = status?.enabled !== false;

  return (
    <PluginSettingsCard
      testId="focus-settings-panel"
      icon="layers"
      plugin={plugin}
      loading={loading}
      togglesDisabled={!status}
      onRefresh={() => {
        if (client) refreshFocusSummary(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Active / Frames", value: summary ? `${summary.activeFrames} / ${summary.totalFrames}` : "—" },
        { label: "Candidates", value: summary ? summary.totalCandidates : "—" },
        { label: "Routed Turns", value: summary ? summary.routedTurns : "—" },
        { label: "Task Syncs / Signals", value: summary ? `${summary.taskSyncs} / ${summary.signalsScored}` : "—" },
      ]}
      toggles={[
        {
          key: "enabled",
          label: "Focus",
          description: !status ? "Loading…" : enabled ? `Using ${status.label}` : "Off",
          checked: Boolean(status) && enabled,
          onToggle: async (next) => {
            if (preview || !client) {
              setSaved(status && { ...status, enabled: next });
              return;
            }
            const config = await client.setFocusConfig({ enabled: next });
            setSaved({ ...config.status, enabled: config.enabled });
            refreshFocusSummary(client).catch(() => undefined);
          },
        },
      ]}
      badges={summary?.lastRouteDecision ? [{ key: "last", label: `Last route: ${summary.lastRouteDecision}`, tone: "accent" }] : []}
    >
      {enabled && status?.hint && (
        <p data-testid="focus-status-hint" className="text-caption text-[var(--eh-warn-text)]">
          {status.hint}
        </p>
      )}
      <button
        type="button"
        onClick={() => {
          // The Built-in AI & Privacy card reads this mark once, then scrolls into view and glows.
          sessionStorage.setItem("opensecond:reveal", "builtin-ai");
          store.getState().navigate({ kind: "settings", pane: "privacy" });
        }}
        className="self-start text-caption text-[var(--eh-text-muted)] underline-offset-2 hover:text-[var(--eh-text)] hover:underline"
      >
        Uses Built-in AI &amp; Privacy settings →
      </button>
    </PluginSettingsCard>
  );
}

export default FocusSettingsPanel;
