import { useEffect, useSyncExternalStore } from "react";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { BriefingsConfigView, BriefingsSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

export interface BriefingsSummarySnapshot {
  summary: BriefingsSummaryResponse | null;
  loading: boolean;
  error: string | null;
}

let snapshot: BriefingsSummarySnapshot = {
  summary: null,
  loading: false,
  error: null,
};

let lastClient: EmberhutApiClient | null = null;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): BriefingsSummarySnapshot {
  return snapshot;
}

/** Clears cached Briefings summary state (for test isolation). */
export function resetBriefingsSummaryCache(): void {
  snapshot = { summary: null, loading: false, error: null };
  lastClient = null;
  inFlight = null;
  emit();
}

/** Updates cached configuration immediately after a `POST /api/plugins/briefings/config` call. */
export function setBriefingsConfigInCache(config: BriefingsConfigView): void {
  if (!snapshot.summary) return;
  snapshot = {
    ...snapshot,
    summary: {
      ...snapshot.summary,
      config,
    },
  };
  emit();
}

/** Fetches the latest Briefings summary using `client`, deduplicating concurrent requests. */
export async function refreshBriefingsSummary(client: EmberhutApiClient): Promise<void> {
  if (lastClient !== client) {
    lastClient = client;
    inFlight = null;
  }
  if (inFlight) {
    return inFlight;
  }

  snapshot = { ...snapshot, loading: true, error: null };
  emit();

  inFlight = client
    .getBriefingsSummary()
    .then((data) => {
      if (lastClient === client) {
        snapshot = { summary: data, loading: false, error: null };
      }
    })
    .catch((err: unknown) => {
      if (lastClient === client) {
        snapshot = {
          ...snapshot,
          loading: false,
          error: err instanceof Error ? err.message : "Failed to load Briefings summary",
        };
      }
    })
    .finally(() => {
      inFlight = null;
      emit();
    });

  return inFlight;
}

function latestBriefingsEventKey(events: readonly PluginLiveEvent[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (!evt) continue;
    if (evt.pluginId === "briefings") {
      return `${evt.emittedAt}:${evt.topic}:${i}`;
    }
  }
  return "";
}

/** Shared hook subscribing to the workspace Briefings summary and refreshing on live SSE events. */
export function useBriefingsSummary(events: readonly PluginLiveEvent[]): BriefingsSummarySnapshot {
  const client = useWorkspace((s) => s.getClient());
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const eventKey = latestBriefingsEventKey(events);

  useEffect(() => {
    if (!client || connectionMode === "preview") {
      return;
    }
    if (lastClient !== client || (!snapshot.summary && !snapshot.loading && !snapshot.error)) {
      refreshBriefingsSummary(client).catch(() => undefined);
    }
  }, [client, connectionMode]);

  useEffect(() => {
    if (!client || connectionMode === "preview" || !eventKey) {
      return;
    }
    refreshBriefingsSummary(client).catch(() => undefined);
  }, [client, connectionMode, eventKey]);

  return current;
}
