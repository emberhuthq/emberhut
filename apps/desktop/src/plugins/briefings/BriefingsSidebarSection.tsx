import { useState } from "react";
import { Badge, Icon, ListRow, Section } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { useBriefingsSummary } from "./briefingsSummaryCache.ts";

/** Lazy `sidebar.section` component showing active meeting preps and quick access to Briefings settings. */
export function BriefingsSidebarSection({ events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const { summary } = useBriefingsSummary(events);
  const activePreps = summary?.activePreps ?? [];
  const totalBadge = activePreps.length > 0 ? activePreps.length : undefined;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? activePreps.length > 0;

  return (
    <Section
      data-testid="briefings-sidebar-section"
      title="Briefings"
      count={totalBadge}
      collapsible
      expanded={expanded}
      onToggle={() => setUserExpanded(!expanded)}
      action={
        <button
          type="button"
          onClick={() => store.getState().navigate({ kind: "settings", pane: "connections" })}
          className="text-[10.5px] font-medium text-[var(--eh-accent)] hover:underline"
        >
          Manage
        </button>
      }
    >
      {activePreps.length > 0 ? (
        activePreps.slice(0, 4).map((prep) => (
          <ListRow
            key={prep.dedupKey}
            compact
            data-testid={`briefings-sidebar-prep-${prep.dedupKey}`}
            title={prep.meetingTitle}
            subtitle={prep.location ? `${prep.localTime} · ${prep.location}` : prep.localTime}
            leading={<Icon name="calendar-clock" className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            trailing={
              prep.taskId ? (
                <Badge tone="neutral" variant="outline">
                  #{prep.taskId}
                </Badge>
              ) : undefined
            }
            onClick={() => {
              if (prep.taskId) {
                store.getState().navigate({ kind: "task", taskId: prep.taskId });
              } else {
                store.getState().navigate({ kind: "settings", pane: "connections" });
              }
            }}
          />
        ))
      ) : (
        <div className="flex flex-col items-start gap-1.5 px-2.5 py-1.5 text-[11.5px] text-[var(--eh-text-faint)]">
          <span>{summary ? "No upcoming meeting briefs scheduled yet." : "Checking briefings…"}</span>
          {summary && (
            <button
              type="button"
              data-testid="briefings-sidebar-empty-action"
              onClick={() => store.getState().navigate({ kind: "settings", pane: "connections", pluginId: "briefings" })}
              className="text-[11px] font-medium text-[var(--eh-accent)] hover:underline"
            >
              Configure briefings
            </button>
          )}
        </div>
      )}
    </Section>
  );
}

export default BriefingsSidebarSection;
