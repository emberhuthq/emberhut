import { useState } from "react";
import { Badge, Icon, ListRow, Section } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { usePartiesSummary } from "./partiesSummaryCache.ts";

/** Lazy `sidebar.section` component surfacing active running parties and quick navigation. */
export function PartiesSidebarSection({ events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const { summary } = usePartiesSummary(events);
  const active = summary?.activeParties ?? [];
  const totalBadge = active.length > 0 ? active.length : undefined;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? active.length > 0;

  return (
    <Section
      data-testid="parties-sidebar-section"
      title="Parties"
      count={totalBadge}
      collapsible
      expanded={expanded}
      onToggle={() => setUserExpanded(!expanded)}
      action={
        <button
          type="button"
          onClick={() => store.getState().navigate({ kind: "settings", pane: "connections", pluginId: "parties" })}
          className="text-[10.5px] font-medium text-[var(--eh-accent)] hover:underline"
        >
          Manage
        </button>
      }
    >
      {active.length > 0 ? (
        active.slice(0, 4).map((party) => (
          <ListRow
            key={party.id}
            compact
            data-testid={`parties-sidebar-item-${party.id}`}
            title={party.title}
            subtitle={`${party.turns}/${party.maxTurns} turns · ${party.personaCount} personas`}
            leading={<Icon name="users" className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            trailing={
              <Badge tone="accent" variant="outline">
                {party.status}
              </Badge>
            }
            onClick={() => {
              store.getState().navigate({ kind: "party", partyId: party.id });
            }}
          />
        ))
      ) : (
        <div className="px-2.5 py-1 text-[11.5px] text-[var(--eh-text-faint)]">
          {summary ? `${summary.counts.total} saved · ${summary.presetsCount} presets` : "Loading parties…"}
        </div>
      )}
    </Section>
  );
}

export default PartiesSidebarSection;
