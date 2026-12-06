import type { EmberhutApiClient } from "@/api/client.ts";
import type { PartiesConfigView, PartiesSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

const partiesStore = createPluginSummaryStore<PartiesSummaryResponse, PartiesConfigView>({
  pluginId: "parties",
  fallbackError: "Failed to load Parties summary",
  fetchSummary: (client) => client.getPartiesPluginSummary(),
  applyConfig: (summary, config) => ({ ...summary, config }),
});

/** Clears cached Parties summary state (for test isolation). */
export function resetPartiesSummaryCache(): void {
  partiesStore.reset();
}

/** Updates cached configuration immediately after a `POST /api/plugins/parties/config` call. */
export function setPartiesConfigInCache(config: PartiesConfigView): void {
  partiesStore.setConfig(config);
}

/** Fetches the latest Parties summary using `client`, deduplicating concurrent requests. */
export function refreshPartiesSummary(client: EmberhutApiClient): Promise<void> {
  return partiesStore.refresh(client);
}

/** Shared hook subscribing to the workspace Parties summary and refreshing on live SSE events. */
export function usePartiesSummary(events: readonly PluginLiveEvent[]): PluginSummarySnapshot<PartiesSummaryResponse> {
  return usePluginSummary(partiesStore, events);
}
