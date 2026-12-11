import type { OpenSecondApiClient } from "@/api/client.ts";
import type { FocusSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { createPluginSummaryStore, usePluginSummary, type PluginSummarySnapshot } from "@/plugins/createPluginSummaryStore.ts";

export type FocusSummarySnapshot = PluginSummarySnapshot<FocusSummaryResponse>;

const focusStore = createPluginSummaryStore<FocusSummaryResponse, never>({
  pluginId: "focus",
  fallbackError: "Failed to load Focus summary",
  fetchSummary: (client) => client.getFocusSummary(),
  applyConfig: (summary) => summary,
});

/** Clears cached Focus summary state (for test isolation). */
export function resetFocusSummaryCache(): void {
  focusStore.reset();
}

/** Fetches the latest Focus summary using `client`, deduplicating concurrent requests. */
export function refreshFocusSummary(client: OpenSecondApiClient): Promise<void> {
  return focusStore.refresh(client);
}

/** Shared hook subscribing to the workspace Focus summary and refreshing on live Focus SSE events. */
export function useFocusSummary(events: readonly PluginLiveEvent[]): FocusSummarySnapshot {
  return usePluginSummary(focusStore, events);
}
