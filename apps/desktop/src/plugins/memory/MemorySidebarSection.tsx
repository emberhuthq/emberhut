import { useState } from "react";
import { Badge, Icon, ListRow, Section } from "@/design-system/index.ts";
import type { PluginSlotComponentProps } from "@/plugins/registry.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { useMemorySummary } from "./memorySummaryCache.ts";

/** Lazy `sidebar.section` component showing active pinned memory cues and quick navigation. */
export function MemorySidebarSection({ events }: PluginSlotComponentProps) {
  const store = useWorkspaceStoreApi();
  const { summary } = useMemorySummary(events);
  const activeCues = (summary?.activeCues ?? []).filter((cue) => cue.includeInContext);
  const totalBadge = activeCues.length > 0 ? activeCues.length : undefined;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? activeCues.length > 0;

  return (
    <Section
      data-testid="memory-sidebar-section"
      title="Memory Cues"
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
      {activeCues.length > 0 ? (
        activeCues.slice(0, 4).map((cue) => (
          <ListRow
            key={cue.cueId}
            compact
            data-testid={`memory-sidebar-cue-${cue.cueId}`}
            title={cue.title}
            subtitle={cue.factId ? `fact: ${cue.factId}` : cue.roomId ? `room #${cue.roomId}` : "all rooms"}
            leading={<Icon name="bookmark" className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
            trailing={
              <Badge tone="neutral" variant="outline">
                p{cue.priority}
              </Badge>
            }
            onClick={() => {
              if (cue.roomId) {
                store.getState().navigate({ kind: "room", roomId: cue.roomId });
              } else {
                store.getState().navigate({ kind: "settings", pane: "connections" });
              }
            }}
          />
        ))
      ) : (
        <div className="px-2.5 py-1 text-[11.5px] text-[var(--eh-text-faint)]">
          {summary ? `${summary.facts.confirmed} confirmed facts · ${summary.recall.indexedDocs} indexed` : "Loading memory…"}
        </div>
      )}
    </Section>
  );
}

export default MemorySidebarSection;
