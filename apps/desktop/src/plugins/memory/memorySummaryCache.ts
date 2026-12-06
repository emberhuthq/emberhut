import { useEffect, useSyncExternalStore } from "react";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { MemoryConfigView, MemorySummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

export interface MemorySummarySnapshot {
  summary: MemorySummaryResponse | null;
  loading: boolean;
  error: string | null;
}

let snapshot: MemorySummarySnapshot = {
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

function getSnapshot(): MemorySummarySnapshot {
  return snapshot;
}

/** Clears cached Memory summary state (for test isolation). */
export function resetMemorySummaryCache(): void {
  snapshot = { summary: null, loading: false, error: null };
  lastClient = null;
  inFlight = null;
  emit();
}

/** Updates cached configuration immediately after a `POST /api/plugins/memory/config` call. */
export function setMemoryConfigInCache(config: MemoryConfigView): void {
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

/** Fetches the latest Memory summary using `client`, deduplicating concurrent requests. */
export async function refreshMemorySummary(client: EmberhutApiClient): Promise<void> {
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
    .getMemorySummary()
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
          error: err instanceof Error ? err.message : "Failed to load Memory summary",
        };
      }
    })
    .finally(() => {
      inFlight = null;
      emit();
    });

  return inFlight;
}

function latestMemoryEventKey(events: readonly PluginLiveEvent[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (!evt) continue;
    if (evt.pluginId === "memory") {
      return `${evt.emittedAt}:${evt.topic}:${i}`;
    }
  }
  return "";
}

/** Shared hook subscribing to the workspace Memory summary and refreshing on live SSE events. */
export function useMemorySummary(events: readonly PluginLiveEvent[]): MemorySummarySnapshot {
  const client = useWorkspace((s) => s.getClient());
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const eventKey = latestMemoryEventKey(events);

  useEffect(() => {
    if (!client || connectionMode === "preview") {
      return;
    }
    if (lastClient !== client || (!snapshot.summary && !snapshot.loading && !snapshot.error)) {
      refreshMemorySummary(client).catch(() => undefined);
    }
  }, [client, connectionMode]);

  useEffect(() => {
    if (!client || connectionMode === "preview" || !eventKey) {
      return;
    }
    refreshMemorySummary(client).catch(() => undefined);
  }, [client, connectionMode, eventKey]);

  return current;
}
