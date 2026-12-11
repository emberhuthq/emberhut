import type { OpenSecondApiClient } from "@/api/client.ts";
import type { HealthConfigView, HealthPluginSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

const healthStore = createPluginSummaryStore<HealthPluginSummaryResponse, HealthConfigView>({
  pluginId: "health",
  fallbackError: "Failed to load Health summary",
  fetchSummary: (client) => client.getHealthPluginSummary(),
  applyConfig: (summary, config) => ({ ...summary, config }),
});

/** Clears cached Health summary state (for test isolation). */
export function resetHealthSummaryCache(): void {
  healthStore.reset();
}

/** Updates cached configuration immediately after a `POST /api/plugins/health/config` call. */
export function setHealthConfigInCache(config: HealthConfigView): void {
  healthStore.setConfig(config);
}

/** Fetches the latest Health plugin summary using `client`, deduplicating concurrent requests. */
export function refreshHealthSummary(client: OpenSecondApiClient): Promise<void> {
  return healthStore.refresh(client);
}

/** Shared hook subscribing to the workspace Health plugin summary and refreshing on live SSE events. */
export function useHealthSummary(events: readonly PluginLiveEvent[]): PluginSummarySnapshot<HealthPluginSummaryResponse> {
  return usePluginSummary(healthStore, events);
}
