import { useState } from "react";
import type { BriefingsConfigUpdateRequest, BriefingsDigestResponse } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, CardDescription, CardHeader, CardTitle, Icon, Switch } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { refreshBriefingsSummary, setBriefingsConfigInCache, useBriefingsSummary } from "./briefingsSummaryCache.ts";

function healthTone(status: string): "success" | "warn" | "danger" | "neutral" {
  if (status === "healthy") return "success";
  if (status === "degraded") return "warn";
  if (status === "failed" || status === "circuit_open") return "danger";
  return "neutral";
}

/** Lazy `settings.panel` card inside Settings -> Connections displaying Briefings status,
 * schedule toggles, and on-demand digest generation. */
export function BriefingsSettingsPanel({ plugin, events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const client = useWorkspace((s) => s.getClient());
  const { summary, loading } = useBriefingsSummary(events);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [digestPreview, setDigestPreview] = useState<BriefingsDigestResponse | null>(null);

  const handleRefresh = () => {
    store
      .getState()
      .refreshPlugins()
      .catch(() => undefined);
    if (client) {
      refreshBriefingsSummary(client).catch(() => undefined);
    }
  };

  const applyConfigToggle = async (key: string, patch: BriefingsConfigUpdateRequest) => {
    if (!client) return;
    setUpdatingKey(key);
    try {
      const updated = await client.updateBriefingsConfig(patch);
      setBriefingsConfigInCache(updated);
      await refreshBriefingsSummary(client);
    } finally {
      setUpdatingKey(null);
    }
  };

  const handleGenerateDigest = async () => {
    if (!client) return;
    setGenerating(true);
    try {
      const generated = await client.generateBriefingsDigest({ kind: "morning_brief", persist: true });
      setDigestPreview(generated);
      await refreshBriefingsSummary(client);
    } finally {
      setGenerating(false);
    }
  };

  const pendingReviews = summary ? summary.pendingTrialsCount + summary.untriagedCandidatesCount + summary.pendingFactsCount : null;

  return (
    <Card data-testid="briefings-settings-panel">
      <CardHeader className="items-center">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Icon name="sparkles" className="h-4 w-4 text-[var(--eh-accent)]" />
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
            loading={generating}
            disabled={!client}
            iconLeft={<Icon name="file-text" className="h-3.5 w-3.5" />}
            onClick={() => {
              handleGenerateDigest().catch(() => undefined);
            }}
          >
            Generate digest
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
            <div className="text-[11px] text-[var(--eh-text-faint)]">Active Preps</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? `${summary.activePrepsCount} / ${summary.totalPrepsCount}` : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Upcoming Meetings</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? summary.upcomingMeetingsCount : "—"}
            </div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Pending Reviews</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">{pendingReviews ?? "—"}</div>
          </div>
          <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5">
            <div className="text-[11px] text-[var(--eh-text-faint)]">Report Mode Hits</div>
            <div className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--eh-text)]">
              {summary ? summary.reportDigest.totalNoted : "—"}
            </div>
          </div>
        </div>

        <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)] rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] px-3">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Automatic meeting prep</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">Queue an assistant prep task ~1 hour before timed meetings.</div>
            </div>
            <Switch
              checked={summary?.config.meetingPrepEnabled ?? true}
              disabled={!client || !summary || updatingKey === "meetingPrep"}
              onCheckedChange={(checked) => {
                applyConfigToggle("meetingPrep", { meetingPrepEnabled: checked }).catch(() => undefined);
              }}
              aria-label="Automatic meeting prep"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Nightly memory review</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Promote quiet trial rules and prepare weekly review cards at 03:30.
              </div>
            </div>
            <Switch
              checked={summary?.config.nightlyReviewEnabled ?? true}
              disabled={!client || !summary || updatingKey === "nightly"}
              onCheckedChange={(checked) => {
                applyConfigToggle("nightly", { nightlyReviewEnabled: checked }).catch(() => undefined);
              }}
              aria-label="Nightly memory review"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">Auth report-mode digest</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Summarize deduplicated unauthenticated peers seen in report mode.
              </div>
            </div>
            <Switch
              checked={summary?.config.reportDigestEnabled ?? true}
              disabled={!client || !summary || updatingKey === "report"}
              onCheckedChange={(checked) => {
                applyConfigToggle("report", { reportDigestEnabled: checked }).catch(() => undefined);
              }}
              aria-label="Auth report-mode digest"
            />
          </div>
        </div>

        {digestPreview && (
          <div
            data-testid="briefings-digest-preview"
            className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-subtle)] p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[var(--eh-text)]">{digestPreview.title}</span>
              <Badge tone="accent">{digestPreview.kind}</Badge>
            </div>
            <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-[var(--eh-text-muted)]">
              {digestPreview.markdown}
            </pre>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {plugin.uiSlots.map((slot) => (
            <Badge key={slot.slotId} tone="neutral" variant="outline">
              {slot.slot}
            </Badge>
          ))}
          {summary?.config.lastNightlyRunDay && <Badge tone="accent">Last nightly: {summary.config.lastNightlyRunDay}</Badge>}
        </div>
      </CardBody>
    </Card>
  );
}

export default BriefingsSettingsPanel;
