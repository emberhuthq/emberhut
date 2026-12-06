import { useState } from "react";
import type { MemoryConfigUpdateRequest, MemoryProfileResponse } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, CardDescription, CardHeader, CardTitle, Icon, Switch } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { refreshMemorySummary, setMemoryConfigInCache, useMemorySummary } from "./memorySummaryCache.ts";

function healthTone(status: string): "success" | "warn" | "danger" | "neutral" {
  if (status === "healthy") return "success";
  if (status === "degraded") return "warn";
  if (status === "failed" || status === "circuit_open") return "danger";
  return "neutral";
}

/** Lazy `settings.panel` card inside Settings -> Connections displaying Memory & Retrieval
 * telemetry, hook/auto-match toggles, and on-demand synthesized profile preview. */
export function MemorySettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = useMemorySummary(events);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [profilePreview, setProfilePreview] = useState<MemoryProfileResponse | null>(null);

  const handleRefresh = () => {
    store
      .getState()
      .refreshPlugins()
      .catch(() => undefined);
    if (client) {
      refreshMemorySummary(client).catch(() => undefined);
    }
  };

  const applyConfigToggle = async (key: string, patch: MemoryConfigUpdateRequest) => {
    if (!client) return;
    setUpdatingKey(key);
    try {
      const updated = await client.updateMemoryConfig(patch);
      setMemoryConfigInCache(updated);
      await refreshMemorySummary(client);
    } finally {
      setUpdatingKey(null);
    }
  };

  const handlePreviewProfile = async () => {
    if (!client) return;
    setPreviewing(true);
    try {
      const profile = await client.getMemoryProfile({ persistSnapshot: false });
      setProfilePreview(profile);
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <Card data-testid="memory-settings-panel">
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
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            loading={previewing}
            disabled={!client}
            iconLeft={<Icon name="file-search" className="h-3.5 w-3.5" />}
            onClick={() => {
              handlePreviewProfile().catch(() => undefined);
            }}
          >
            Preview profile
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={loading}
            iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
            onClick={handleRefresh}
          >
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardBody className="flex flex-col gap-3 pt-1">
        {plugin.health.message && (
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] px-3 py-2 text-[12.5px] text-[var(--eh-text-muted)]">
            {plugin.health.message}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Confirmed Facts</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.facts.confirmed} / ${summary.facts.total}` : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Learning Rules</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.learning.lessons} + ${summary.learning.activeTrials}` : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Recall Index</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? summary.recall.indexedDocs : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Active Cues</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.cuesCount} (${summary.contextFramesServed} served)` : "—"}
            </div>
          </div>
        </div>

        <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)] rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] px-3">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Turn-context injection</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Inject active memory cues and matched facts cleanly within the turn budget.
              </div>
            </div>
            <Switch
              checked={summary?.config.turnContextEnabled ?? true}
              disabled={!client || !summary || updatingKey === "turnContext"}
              onCheckedChange={(checked) => {
                applyConfigToggle("turnContext", { turnContextEnabled: checked }).catch(() => undefined);
              }}
              aria-label="Turn-context injection"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">After-turn observation</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Record turn summaries and correction signals without blocking turn delivery.
              </div>
            </div>
            <Switch
              checked={summary?.config.afterTurnLearningEnabled ?? true}
              disabled={!client || !summary || updatingKey === "afterTurn"}
              onCheckedChange={(checked) => {
                applyConfigToggle("afterTurn", { afterTurnLearningEnabled: checked }).catch(() => undefined);
              }}
              aria-label="After-turn observation"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Inbound signal tracking</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Refresh fact cache on fact updates and log high-urgency memory signals.
              </div>
            </div>
            <Switch
              checked={summary?.config.signalObservationEnabled ?? true}
              disabled={!client || !summary || updatingKey === "signalObs"}
              onCheckedChange={(checked) => {
                applyConfigToggle("signalObs", { signalObservationEnabled: checked }).catch(() => undefined);
              }}
              aria-label="Inbound signal tracking"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Auto-match confirmed facts</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Match confirmed, non-sensitive facts by title or keywords on turn start.
              </div>
            </div>
            <Switch
              checked={summary?.config.autoMatchFacts ?? true}
              disabled={!client || !summary || updatingKey === "autoMatch"}
              onCheckedChange={(checked) => {
                applyConfigToggle("autoMatch", { autoMatchFacts: checked }).catch(() => undefined);
              }}
              aria-label="Auto-match confirmed facts"
            />
          </div>
        </div>

        {profilePreview && (
          <div
            data-testid="memory-profile-preview"
            className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--eh-text)]">Owner Profile ({profilePreview.day})</span>
              <Badge tone="accent">{profilePreview.estimatedTokens} tok</Badge>
            </div>
            <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-[var(--eh-text-muted)]">
              {profilePreview.profileMarkdown || "No eligible facts yet."}
            </pre>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {plugin.uiSlots.map((slot) => (
            <Badge key={slot.slotId} tone="neutral" variant="outline">
              {slot.slot}
            </Badge>
          ))}
          {summary && <Badge tone="accent">Budget: {summary.config.contextTokenBudget} tok</Badge>}
          {summary && summary.facts.pending > 0 && <Badge tone="warn">Pending facts: {summary.facts.pending}</Badge>}
          {summary && summary.facts.tombstones > 0 && <Badge tone="neutral">Forgotten: {summary.facts.tombstones}</Badge>}
        </div>
      </CardBody>
    </Card>
  );
}

export default MemorySettingsPanel;
