import { PluginSettingsCard } from "@/plugins/PluginSettingsKit.tsx";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { FocusReadingConfig, readingMode } from "./FocusReadingConfig.tsx";
import { refreshFocusSummary, useFocusSummary } from "./focusSummaryCache.ts";

/** Lazy `settings.panel` card inside Settings -> Connections: how Focus reads messages, plus plugin health and counts. */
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
                label: `Reads messages: ${readingMode(summary.extraction.mode).label}`,
                tone: summary.extraction.mode === "manual_and_tasks_only" ? ("neutral" as const) : ("accent" as const),
              },
            ]
          : []),
        ...(summary?.lastRouteDecision
          ? [{ key: "last", label: `Last route: ${summary.lastRouteDecision}`, tone: "accent" as const }]
          : []),
      ]}
    >
      <section className="flex flex-col gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-list font-semibold text-[var(--eh-text)]">How Focus reads your messages</span>
          <span className="text-caption text-[var(--eh-text-muted)]">
            Focus keeps track of what you&apos;re working on in each room, so replies stay on track.
          </span>
        </div>
        <FocusReadingConfig
          onChanged={() => {
            if (client) refreshFocusSummary(client).catch(() => undefined);
          }}
        />
      </section>
    </PluginSettingsCard>
  );
}

export default FocusSettingsPanel;
