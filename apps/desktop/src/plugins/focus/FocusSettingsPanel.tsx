import { Badge, Button, Card, CardBody, CardDescription, CardHeader, CardTitle, Icon } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { refreshFocusSummary, useFocusSummary } from "./focusSummaryCache.ts";

function healthTone(status: string): "success" | "warn" | "danger" | "neutral" {
  if (status === "healthy") return "success";
  if (status === "degraded") return "warn";
  if (status === "failed" || status === "circuit_open") return "danger";
  return "neutral";
}

/** Lazy `settings.panel` card inside Settings -> Connections displaying Focus plugin health,
 * capabilities, and Sticky-CRP / DAG metrics. */
export function FocusSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = useFocusSummary(events);

  const handleRefresh = () => {
    store
      .getState()
      .refreshPlugins()
      .catch(() => undefined);
    if (client) {
      refreshFocusSummary(client).catch(() => undefined);
    }
  };

  return (
    <Card data-testid="focus-settings-panel">
      <CardHeader className="items-center">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Icon name="layers" className="h-4 w-4 text-[var(--eh-accent)]" />
            <CardTitle>{plugin.name}</CardTitle>
            <Badge tone={healthTone(plugin.health.status)} dot>
              {plugin.health.status}
            </Badge>
            <Badge tone="neutral">v{plugin.version}</Badge>
          </div>
          <CardDescription>{plugin.description}</CardDescription>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={loading}
          iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
          onClick={handleRefresh}
        >
          Refresh
        </Button>
      </CardHeader>

      <CardBody className="flex flex-col gap-3 pt-1">
        {plugin.health.message && (
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] px-3 py-2 text-[12.5px] text-[var(--eh-text-muted)]">
            {plugin.health.message}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Active / Frames</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.activeFrames} / ${summary.totalFrames}` : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Candidates</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? summary.totalCandidates : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Routed Turns</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">{summary ? summary.routedTurns : "—"}</div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Task Syncs / Signals</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.taskSyncs} / ${summary.signalsScored}` : "—"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {plugin.uiSlots.map((slot) => (
            <Badge key={slot.slotId} tone="neutral" variant="outline">
              {slot.slot}
            </Badge>
          ))}
          {summary?.lastRouteDecision && <Badge tone="accent">Last route: {summary.lastRouteDecision}</Badge>}
        </div>
      </CardBody>
    </Card>
  );
}

export default FocusSettingsPanel;
