import { useSyncExternalStore } from "react";
import type { PickerChange, PickerPage } from "@/api/types.ts";
import { ownerOf, type ProvidersSource } from "./providersStore.ts";

/** Each room's picker page: `null` when it couldn't be loaded, missing while it loads. */
let snapshot: { owner: unknown; pages: Record<number, PickerPage | null> } = { owner: null, pages: {} };
let fetched: Record<number, number> = {};
const listeners = new Set<() => void>();

function set(owner: unknown, room: number, page: PickerPage | null): void {
  if (snapshot.owner !== owner) return;
  snapshot = { owner, pages: { ...snapshot.pages, [room]: page } };
  for (const l of listeners) l();
}

/** The composer's model picker for `room`, shared by the chip, the picker and the run dialogs. */
export function usePicker(src: ProvidersSource, room: number): PickerPage | null | undefined {
  const snap = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
  return snap.owner === ownerOf(src) ? snap.pages[room] : undefined;
}

/** Loads `room`'s page unless it was asked for less than `maxAgeMs` ago. */
export function loadPicker(src: ProvidersSource, room: number, maxAgeMs = 60_000): void {
  const owner = ownerOf(src);
  const client = src.client;
  if (!owner || (snapshot.owner === owner && Date.now() - (fetched[room] ?? 0) < maxAgeMs)) return;
  if (snapshot.owner !== owner) {
    snapshot = { owner, pages: {} };
    fetched = {};
  }
  fetched[room] = Date.now();
  (src.preview || !client
    ? import("@/state/previewProviders.ts").then((m) => m.previewPickerPage())
    : Promise.resolve().then(() => client.getPicker(room))
  ).then(
    (page) => set(owner, room, page?.instances ? page : null),
    () => set(owner, room, null),
  );
}

/** Applies `change` at once, then keeps the page as the server checked it, or puts it back and rethrows. */
export async function changePicker(src: ProvidersSource, room: number, change: PickerChange): Promise<void> {
  const owner = ownerOf(src);
  const before = snapshot.owner === owner ? snapshot.pages[room] : null;
  if (!before) return;
  set(owner, room, { ...before, ...change });
  try {
    if (src.client && !src.preview) set(owner, room, await src.client.putPicker(room, change));
  } catch (err) {
    set(owner, room, before);
    throw err;
  }
}

/** Tests: forget every page. */
export function resetPickerStore(): void {
  snapshot = { owner: null, pages: {} };
  fetched = {};
}
