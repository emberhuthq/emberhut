import type { OpenSecondApiClient } from "@/api/client.ts";
import type { MemoryConfigView, MemorySummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

export type MemorySummarySnapshot = PluginSummarySnapshot<MemorySummaryResponse>;

const memoryStore = createPluginSummaryStore<MemorySummaryResponse, MemoryConfigView>({
  pluginId: "memory",
  fallbackError: "Failed to load Memory summary",
  fetchSummary: (client) => client.getMemorySummary(),
  applyConfig: (summary, config) => ({ ...summary, config }),
});

/** Clears cached Memory summary state (for test isolation). */
export function resetMemorySummaryCache(): void {
  memoryStore.reset();
}

/** Updates cached configuration immediately after a `POST /api/plugins/memory/config` call. */
export function setMemoryConfigInCache(config: MemoryConfigView): void {
  memoryStore.setConfig(config);
}

/** Fetches the latest Memory summary using `client`, deduplicating concurrent requests. */
export function refreshMemorySummary(client: OpenSecondApiClient): Promise<void> {
  return memoryStore.refresh(client);
}

/** Shared hook subscribing to the workspace Memory summary and refreshing on live SSE events. */
export function useMemorySummary(events: readonly PluginLiveEvent[]): MemorySummarySnapshot {
  return usePluginSummary(memoryStore, events);
}
