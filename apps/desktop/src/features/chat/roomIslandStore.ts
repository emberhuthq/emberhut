import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useRoomAgentThreads, type RoomAgentThread } from "@/features/shell/liveAgentWork.ts";

// Hiding a room's island remembers what was live then; it comes back on its own when something new starts or waits on
// you. Finished threads cleared with it stay cleared.
const hiddenByRoom = new Map<number, ReadonlySet<string>>();
const cleared = new Set<number>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** The keys that make an island worth showing again: a run under way, or a thread waiting on you. */
export function liveKeys(threads: readonly RoomAgentThread[]): string[] {
  return threads.flatMap((t) => (t.running ? [`r:${t.taskId}`] : t.waiting ? [`w:${t.taskId}`] : []));
}

/** Shown unless hidden, and shown again once something live appears that wasn't there when it was hidden. */
export function islandVisible(keys: readonly string[], hidden: ReadonlySet<string> | undefined): boolean {
  return !hidden || keys.some((k) => !hidden.has(k));
}

export function hideIsland(roomId: number, threads: readonly RoomAgentThread[]): void {
  hiddenByRoom.set(roomId, new Set(liveKeys(threads)));
  for (const t of threads) if (t.finished) cleared.add(t.taskId);
  emit();
}

export function showIsland(roomId: number): void {
  hiddenByRoom.delete(roomId);
  emit();
}

/** Forgets every hidden island (tests). */
export function resetIslands(): void {
  hiddenByRoom.clear();
  cleared.clear();
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A room's island: its live threads (cleared ones left out), whether it shows, and whether live work is tucked away. */
export function useRoomIsland(roomId: number) {
  const all = useRoomAgentThreads(roomId);
  const hidden = useSyncExternalStore(subscribe, () => hiddenByRoom.get(roomId));
  const clearedCount = useSyncExternalStore(subscribe, () => cleared.size);
  const island = useMemo(() => {
    const threads = clearedCount ? all.filter((t) => !cleared.has(t.taskId)) : all;
    const keys = liveKeys(threads);
    const visible = threads.length > 0 && islandVisible(keys, hidden);
    return { threads, visible, tucked: !visible && keys.length > 0 };
  }, [all, hidden, clearedCount]);
  // Back by itself because something new happened: forget the hide, so it doesn't vanish again when that run ends.
  useEffect(() => {
    if (hidden && island.visible) showIsland(roomId);
  }, [hidden, island.visible, roomId]);
  return island;
}
