import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { refreshFocusSummary, useFocusSummary } from "./focusSummaryCache.ts";

/** Lazy `settings.panel` card inside Settings -> Connections displaying Focus plugin health,
 * capabilities, and Sticky-CRP / DAG metrics. */
export function FocusSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = useFocusSummary(events);

  return (
    <PluginSettingsCard
      testId="focus-settings-panel"
      icon="layers"
      plugin={plugin}
      loading={loading}
      togglesDisabled
      onRefresh={() => {
        if (client) refreshFocusSummary(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Active / Frames", value: summary ? `${summary.activeFrames} / ${summary.totalFrames}` : "—" },
        { label: "Candidates", value: summary ? summary.totalCandidates : "—" },
        { label: "Routed Turns", value: summary ? summary.routedTurns : "—" },
        { label: "Task Syncs / Signals", value: summary ? `${summary.taskSyncs} / ${summary.signalsScored}` : "—" },
      ]}
      toggles={[]}
      badges={[
        ...(summary?.extraction
          ? [
              {
                key: "mode",
                label: `Reads turns: ${summary.extraction.label}`,
                tone: summary.extraction.mode === "manual_and_tasks_only" ? ("neutral" as const) : ("accent" as const),
              },
            ]
          : []),
        ...(summary?.lastRouteDecision
          ? [{ key: "last", label: `Last route: ${summary.lastRouteDecision}`, tone: "accent" as const }]
          : []),
      ]}
    />
  );
}

export default FocusSettingsPanel;
