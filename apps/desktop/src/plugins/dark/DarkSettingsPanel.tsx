import type { DarkConfigUpdateRequest } from "@/api/types.ts";
import { PluginSettingsCard, type PluginBadgeSpec } from "@/plugins/PluginSettingsKit.tsx";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { refreshDarkSummary, setDarkConfigInCache, useDarkSummary } from "./darkSummaryCache.ts";

/** Lazy `settings.panel` card inside Settings -> Connections showing Dark Room isolation guarantees
 * and non-sensitive local-first routing policy switches (never stores or renders chat history). */
export function DarkSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = useDarkSummary(events);

  const patchConfig = async (patch: DarkConfigUpdateRequest) => {
    if (!client) return;
    setDarkConfigInCache(await client.updateDarkPluginConfig(patch));
    await refreshDarkSummary(client);
  };

  const badges: PluginBadgeSpec[] = summary
    ? [
        { key: "db", label: summary.isolation.isolatedFileName, tone: "accent" },
        ...(summary.isolation.excludedFromBackups ? [{ key: "bak", label: "Excluded from backups", tone: "success" as const }] : []),
        ...(summary.isolation.zeroAssistantTools ? [{ key: "tools", label: "Zero assistant tools", tone: "success" as const }] : []),
        ...(summary.isolation.zeroTurnHooks ? [{ key: "hooks", label: "Zero turn hooks", tone: "success" as const }] : []),
        {
          key: "init",
          label: summary.isolation.storeInitialized ? "Room DB active" : "Room DB dormant",
          tone: summary.isolation.storeInitialized ? "warn" : "neutral",
        },
      ]
    : [];

  return (
    <PluginSettingsCard
      testId="dark-settings-panel"
      icon="eye-off"
      plugin={plugin}
      loading={loading}
      togglesDisabled={!client || !summary}
      onRefresh={() => {
        if (client) refreshDarkSummary(client).catch(() => undefined);
      }}
      kpis={[
        { label: "Local Model", value: summary ? (summary.routing.localLabel ?? "Not configured") : "—", truncate: true },
        { label: "Cloud Fallback", value: summary ? summary.routing.cloudLabel : "—", truncate: true },
        { label: "Local / Cloud", value: summary ? `${summary.telemetry.localReplies} / ${summary.telemetry.cloudFallbacks}` : "—" },
        { label: "Clears / Policy", value: summary ? `${summary.telemetry.clears} / ${summary.revisionsCount}` : "—" },
      ]}
      toggles={[
        {
          key: "preferLocal",
          label: "Prefer local model",
          description: "Try configured local model before cloud fallback.",
          checked: summary?.config.preferLocal ?? true,
          onToggle: (checked) => patchConfig({ preferLocal: checked }),
        },
        {
          key: "allowCloudFallback",
          label: "Allow cloud fallback",
          description: "Permit cloud fallback when local is offline or fails before first token.",
          checked: summary?.config.allowCloudFallback ?? true,
          onToggle: (checked) => patchConfig({ allowCloudFallback: checked }),
        },
      ]}
      badges={badges}
    />
  );
}

export default DarkSettingsPanel;
