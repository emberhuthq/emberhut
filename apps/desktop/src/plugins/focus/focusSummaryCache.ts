import { useEffect, useSyncExternalStore } from "react";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { FocusSummaryResponse, PluginLiveEvent } from "@/api/types.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

export interface FocusSummarySnapshot {
  summary: FocusSummaryResponse | null;
  loading: boolean;
  error: string | null;
}

let snapshot: FocusSummarySnapshot = {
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

function getSnapshot(): FocusSummarySnapshot {
  return snapshot;
}

/** Clears cached Focus summary state (for test isolation). */
export function resetFocusSummaryCache(): void {
  snapshot = { summary: null, loading: false, error: null };
  lastClient = null;
  inFlight = null;
  emit();
}

/** Fetches the latest Focus summary using `client`, deduplicating concurrent requests. */
export async function refreshFocusSummary(client: EmberhutApiClient): Promise<void> {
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
    .getFocusSummary()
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
          error: err instanceof Error ? err.message : "Failed to load Focus summary",
        };
      }
    })
    .finally(() => {
      inFlight = null;
      emit();
    });

  return inFlight;
}

function latestFocusEventKey(events: readonly PluginLiveEvent[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (!evt) continue;
    if (evt.pluginId === "focus") {
      return `${evt.emittedAt}:${evt.topic}:${i}`;
    }
  }
  return "";
}

/** Shared hook subscribing to the workspace Focus summary and refreshing on live Focus SSE events. */
export function useFocusSummary(events: readonly PluginLiveEvent[]): FocusSummarySnapshot {
  const client = useWorkspace((s) => s.getClient());
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const eventKey = latestFocusEventKey(events);

  useEffect(() => {
    if (!client || connectionMode === "preview") {
      return;
    }
    if (lastClient !== client || (!snapshot.summary && !snapshot.loading && !snapshot.error)) {
      refreshFocusSummary(client).catch(() => undefined);
    }
  }, [client, connectionMode]);

  useEffect(() => {
    if (!client || connectionMode === "preview" || !eventKey) {
      return;
    }
    refreshFocusSummary(client).catch(() => undefined);
  }, [client, connectionMode, eventKey]);

  return current;
}
