import type { OpenSecondApiClient } from "@/api/client.ts";
import type { BriefingsConfigView, BriefingsSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

export type BriefingsSummarySnapshot = PluginSummarySnapshot<BriefingsSummaryResponse>;

const briefingsStore = createPluginSummaryStore<BriefingsSummaryResponse, BriefingsConfigView>({
  pluginId: "briefings",
  fallbackError: "Failed to load Briefings summary",
  fetchSummary: (client) => client.getBriefingsSummary(),
  applyConfig: (summary, config) => ({ ...summary, config }),
});

/** Clears cached Briefings summary state (for test isolation). */
export function resetBriefingsSummaryCache(): void {
  briefingsStore.reset();
}

/** Updates cached configuration immediately after a `POST /api/plugins/briefings/config` call. */
export function setBriefingsConfigInCache(config: BriefingsConfigView): void {
  briefingsStore.setConfig(config);
}

/** Fetches the latest Briefings summary using `client`, deduplicating concurrent requests. */
export function refreshBriefingsSummary(client: OpenSecondApiClient): Promise<void> {
  return briefingsStore.refresh(client);
}

/** Shared hook subscribing to the workspace Briefings summary and refreshing on live SSE events. */
export function useBriefingsSummary(events: readonly PluginLiveEvent[]): BriefingsSummarySnapshot {
  return usePluginSummary(briefingsStore, events);
}
