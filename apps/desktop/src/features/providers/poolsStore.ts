import { useSyncExternalStore } from "react";
import type { FailoverHistoryPage, FailoverHistoryQuery, PoolView, PoolWrite, PoolsPage, ProviderInstance } from "@/api/types.ts";
import { loadPreviewProviders, ownerOf, type ProvidersSource } from "./providersStore.ts";

export interface PoolsSnapshot {
  owner: unknown;
  poolsPage: PoolsPage | null;
  poolsLoading: boolean;
  poolsError: string | null;
  poolsAt: number;
  historyPage: FailoverHistoryPage | null;
  historyLoading: boolean;
  historyLoadingMore: boolean;
  historyError: string | null;
  historyQuery: FailoverHistoryQuery;
}

const EMPTY: PoolsSnapshot = {
  owner: null,
  poolsPage: null,
  poolsLoading: false,
  poolsError: null,
  poolsAt: 0,
  historyPage: null,
  historyLoading: false,
  historyLoadingMore: false,
  historyError: null,
  historyQuery: {},
};

let snapshot = EMPTY;
const listeners = new Set<() => void>();
const emit = (next: Partial<PoolsSnapshot>) => {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
};
const errMsg = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);
const syncOwner = (owner: unknown) => {
  if (snapshot.owner !== owner) snapshot = { ...EMPTY, owner };
};

export const memberWrites = (
  members: readonly {
    instanceId: string;
    device: string;
    order?: number;
    groups?: string[];
    groupsOnly?: boolean;
    optIn?: boolean;
    enabled?: boolean;
  }[],
) =>
  members.map((m, i) => ({
    instanceId: m.instanceId,
    device: m.device,
    order: m.order ?? i,
    ...(m.groups?.length ? { groups: m.groups } : {}),
    ...(m.groupsOnly ? { groupsOnly: true } : {}),
    ...(m.optIn ? { optIn: true } : {}),
    enabled: m.enabled,
  }));

export const poolToWrite = (pool: PoolView, over: Partial<PoolWrite> = {}): PoolWrite => ({
  id: pool.id,
  label: pool.label,
  continuationFamily: pool.continuationFamily,
  driver: pool.driver,
  ...(pool.device ? { device: pool.device } : {}),
  ...(pool.groups?.length ? { groups: pool.groups } : {}),
  ...(pool.groupsOnly ? { groupsOnly: true } : {}),
  enabled: pool.enabled,
  defaultCooldownSecs: pool.defaultCooldownSecs,
  relinkOnFailover: pool.relinkOnFailover,
  members: memberWrites(pool.members),
  ...over,
});

export function usePools(src: ProvidersSource): PoolsSnapshot {
  const snap = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => snapshot,
  );
  return snap.owner && snap.owner === ownerOf(src) ? snap : EMPTY;
}

export function loadPools(src: ProvidersSource, maxAgeMs = 60_000): void {
  const owner = ownerOf(src);
  if (!owner || (snapshot.owner === owner && (snapshot.poolsLoading || Date.now() - snapshot.poolsAt < maxAgeMs))) return;
  syncOwner(owner);
  emit({ owner, poolsLoading: true, poolsError: null });
  (src.preview || !src.client
    ? loadPreviewProviders().then((m) => m.previewPoolsPage())
    : Promise.resolve().then(() => src.client!.getPools())
  ).then(
    (poolsPage) =>
      snapshot.owner === owner &&
      emit({ poolsLoading: false, poolsAt: Date.now(), ...(poolsPage?.pools ? { poolsPage } : { poolsError: "Could not load pools" }) }),
    (e: unknown) =>
      snapshot.owner === owner && emit({ poolsLoading: false, poolsAt: Date.now(), poolsError: errMsg(e, "Could not load pools") }),
  );
}

export async function savePool(
  src: ProvidersSource,
  write: PoolWrite,
  existingId?: string,
  instances: readonly ProviderInstance[] = [],
): Promise<PoolView> {
  const owner = ownerOf(src);
  syncOwner(owner);
  const cur = snapshot.poolsPage ?? { pools: [] };
  const c = src.preview ? null : src.client;
  const saved = c
    ? existingId
      ? await c.updatePool(existingId, write)
      : await c.createPool(write)
    : (await loadPreviewProviders()).previewSavePool(write, cur.pools, instances, existingId);
  if (snapshot.owner === owner) {
    const has = cur.pools.some((p) => p.id === saved.id);
    emit({ poolsPage: { ...cur, pools: has ? cur.pools.map((p) => (p.id === saved.id ? saved : p)) : [...cur.pools, saved] } });
  }
  return saved;
}

export async function removePool(src: ProvidersSource, id: string): Promise<void> {
  const owner = ownerOf(src);
  if (src.client && !src.preview) await src.client.deletePool(id);
  if (snapshot.owner === owner && snapshot.poolsPage)
    emit({ poolsPage: { ...snapshot.poolsPage, pools: snapshot.poolsPage.pools.filter((p) => p.id !== id) } });
}

export async function togglePoolEnabled(src: ProvidersSource, pool: PoolView, enabled: boolean): Promise<void> {
  const owner = ownerOf(src);
  const before = snapshot.poolsPage;
  if (snapshot.owner === owner && before)
    emit({ poolsPage: { ...before, pools: before.pools.map((p) => (p.id === pool.id ? { ...p, enabled } : p)) } });
  try {
    await savePool(src, poolToWrite(pool, { enabled }), pool.id);
  } catch (e) {
    if (snapshot.owner === owner && before) emit({ poolsPage: before });
    throw e;
  }
}

export function loadFailoverHistory(src: ProvidersSource, query: FailoverHistoryQuery = {}): void {
  const owner = ownerOf(src);
  if (!owner) return;
  syncOwner(owner);
  emit({ owner, historyLoading: true, historyError: null, historyQuery: query });
  (src.preview || !src.client
    ? loadPreviewProviders().then((m) => m.previewFailoverHistory(query))
    : Promise.resolve().then(() => src.client!.getFailoverHistory(query))
  ).then(
    (historyPage) =>
      snapshot.owner === owner &&
      emit({ historyLoading: false, historyPage: historyPage?.events ? historyPage : { events: [], hasMore: false } }),
    (e: unknown) => snapshot.owner === owner && emit({ historyLoading: false, historyError: errMsg(e, "Could not load history") }),
  );
}

export async function loadMoreFailoverHistory(src: ProvidersSource): Promise<void> {
  const owner = ownerOf(src);
  const page = snapshot.historyPage;
  const before = page?.events.at(-1)?.id;
  if (!owner || snapshot.owner !== owner || !page?.hasMore || before == null || snapshot.historyLoadingMore) return;
  emit({ historyLoadingMore: true, historyError: null });
  const q = { ...snapshot.historyQuery, before };
  try {
    const more =
      src.preview || !src.client
        ? await loadPreviewProviders().then((m) => m.previewFailoverHistory(q))
        : await src.client.getFailoverHistory(q);
    if (snapshot.owner !== owner) return;
    const seen = new Set(page.events.map((e) => e.id));
    emit({
      historyLoadingMore: false,
      historyPage: { events: [...page.events, ...more.events.filter((e) => !seen.has(e.id))], hasMore: more.hasMore },
    });
  } catch (e) {
    if (snapshot.owner === owner) emit({ historyLoadingMore: false, historyError: errMsg(e, "Could not load more history") });
  }
}

export function resetPoolsStore(): void {
  snapshot = EMPTY;
}
