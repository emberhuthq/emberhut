import type { OpenSecondApiClient } from "@/api/client.ts";
import type { DarkConfigView, DarkSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

const darkStore = createPluginSummaryStore<DarkSummaryResponse, DarkConfigView>({
  pluginId: "dark",
  fallbackError: "Failed to load Dark Room status",
  fetchSummary: (client) => client.getDarkPluginSummary(),
  applyConfig: (summary, config) => ({ ...summary, config }),
});

/** Clears cached Dark Room summary state (for test isolation). */
export function resetDarkSummaryCache(): void {
  darkStore.reset();
}

/** Updates cached configuration immediately after a `POST /api/plugins/dark/config` call. */
export function setDarkConfigInCache(config: DarkConfigView): void {
  darkStore.setConfig(config);
}

/** Fetches the latest non-sensitive Dark Room summary using `client`. */
export function refreshDarkSummary(client: OpenSecondApiClient): Promise<void> {
  return darkStore.refresh(client);
}

/** Shared hook subscribing to Dark Room non-sensitive status and refreshing on live SSE events. */
export function useDarkSummary(events: readonly PluginLiveEvent[]): PluginSummarySnapshot<DarkSummaryResponse> {
  return usePluginSummary(darkStore, events);
}
