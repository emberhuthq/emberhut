import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { ApiError, type NoteSave } from "@/api";
import type { Book } from "@/features/diary/book";
import { inBackground } from "@/log";

export type QueuedItemKind = "note" | "task";
export type QueuedItemStatus = "pending" | "syncing" | "failed";

/** A captured note or task held durably on this phone until Home is reachable. */
export interface QueuedCaptureItem {
  id: string;
  kind: QueuedItemKind;
  text: string;
  createdAt: string;
  status: QueuedItemStatus;
  attempts: number;
  lastError?: string;
}

export interface FlushResult {
  synced: number;
  failed: number;
  remaining: number;
}

export interface LastSyncedBatch {
  count: number;
  at: number;
}

export interface SyncQueueDeps {
  storage: StateStorage;
  newId: () => string;
  now?: () => Date;
  canFlush: () => boolean;
  sendTask: (title: string) => Promise<unknown>;
  sendNote: (note: NoteSave) => Promise<unknown>;
  onSynced?: (kind: QueuedItemKind, item: QueuedCaptureItem) => void;
  retryMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface SyncQueueState {
  items: QueuedCaptureItem[];
  flushing: boolean;
  lastSynced: LastSyncedBatch | null;
  enqueue: (kind: QueuedItemKind, text: string) => QueuedCaptureItem | null;
  remove: (id: string) => void;
  flush: () => Promise<FlushResult>;
  retryFailed: () => Promise<FlushResult>;
  clearLastSynced: () => void;
}

const DEFAULT_RETRY_MS = 30_000;

function isPermanentRefusal(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false;
  const { status } = cause;
  if (status === 0 || status === 401 || status === 404 || status === 408 || status === 429 || status >= 500) return false;
  return (status >= 400 && status < 500) || (status >= 200 && status < 300);
}

function errorText(cause: unknown): string {
  if (cause instanceof Error && cause.message.trim() !== "") return cause.message.trim();
  return "Sync failed";
}

/** Total queued captures waiting on-device across both the capture queue and the diary outbox. */
export function pendingSyncCount(items: readonly QueuedCaptureItem[], diaryBook?: Pick<Book, "outbox">): number {
  const queuePending = items.filter((item) => item.status !== "failed").length;
  const diaryPending = diaryBook ? Object.keys(diaryBook.outbox).length : 0;
  return queuePending + diaryPending;
}

/**
 * Durable on-device sync queue for notes and tasks captured while Home is asleep or before a computer is linked.
 * Persists immediately to AsyncStorage and flushes FIFO without duplicates when Home wakes up.
 */
export function createSyncQueueStore(deps: SyncQueueDeps) {
  const now = deps.now ?? (() => new Date());
  const retryMs = deps.retryMs ?? DEFAULT_RETRY_MS;
  const setTimer = deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let inFlight: Promise<FlushResult> | null = null;
  let again = false;
  let timer: unknown = null;

  return createStore<SyncQueueState>()(
    persist(
      (set, get) => {
        const schedule = () => {
          if (timer !== null) {
            clearTimer(timer);
            timer = null;
          }
          if (get().items.some((item) => item.status === "pending")) {
            timer = setTimer(() => {
              timer = null;
              if (deps.canFlush()) inBackground(get().flush(), "syncQueue: retry");
              else schedule();
            }, retryMs);
          }
        };

        const runPass = async (): Promise<FlushResult> => {
          let synced = 0;
          let failed = 0;
          if (!deps.canFlush()) {
            return { synced: 0, failed: 0, remaining: get().items.length };
          }
          set({ flushing: true });
          try {
            // Snapshot order at pass start, always reading latest item presence before sending.
            const ids = get()
              .items.filter((item) => item.status === "pending")
              .map((item) => item.id);
            for (const id of ids) {
              if (!deps.canFlush()) break;
              const current = get().items.find((item) => item.id === id);
              if (!current || current.status !== "pending") continue;
              set((s) => ({
                items: s.items.map((item) => (item.id === id ? { ...item, status: "syncing" } : item)),
              }));
              try {
                if (current.kind === "task") {
                  await deps.sendTask(current.text);
                } else {
                  await deps.sendNote({ uid: current.id, text: current.text, at: current.createdAt });
                }
                synced += 1;
                set((s) => ({
                  items: s.items.filter((item) => item.id !== id),
                }));
                deps.onSynced?.(current.kind, current);
              } catch (cause) {
                const reason = errorText(cause);
                if (isPermanentRefusal(cause)) {
                  failed += 1;
                  set((s) => ({
                    items: s.items.map((item) =>
                      item.id === id ? { ...item, status: "failed", attempts: item.attempts + 1, lastError: reason } : item,
                    ),
                  }));
                } else {
                  set((s) => ({
                    items: s.items.map((item) =>
                      item.id === id ? { ...item, status: "pending", attempts: item.attempts + 1, lastError: reason } : item,
                    ),
                  }));
                  // Retryable outage: Home is asleep or unreachable; keep FIFO order and wait for next wake.
                  break;
                }
              }
            }
            if (synced > 0) {
              set({ lastSynced: { count: synced, at: now().getTime() } });
            }
            return { synced, failed, remaining: get().items.length };
          } finally {
            set({ flushing: false });
          }
        };

        return {
          items: [],
          flushing: false,
          lastSynced: null,

          enqueue(kind, rawText) {
            const text = rawText.trim();
            if (text === "") return null;
            const item: QueuedCaptureItem = {
              id: deps.newId(),
              kind,
              text,
              createdAt: now().toISOString(),
              status: "pending",
              attempts: 0,
            };
            set((s) => ({ items: [...s.items, item] }));
            if (deps.canFlush()) inBackground(get().flush(), "syncQueue: enqueue flush");
            else schedule();
            return item;
          },

          remove(id) {
            set((s) => ({ items: s.items.filter((item) => item.id !== id) }));
            schedule();
          },

          async flush() {
            if (inFlight) {
              again = true;
              return inFlight;
            }
            const work = async (): Promise<FlushResult> => {
              let totalSynced = 0;
              let totalFailed = 0;
              try {
                do {
                  again = false;
                  const res = await runPass();
                  totalSynced += res.synced;
                  totalFailed += res.failed;
                  if (!deps.canFlush()) break;
                } while (again && get().items.some((item) => item.status === "pending"));
                return { synced: totalSynced, failed: totalFailed, remaining: get().items.length };
              } finally {
                inFlight = null;
                schedule();
              }
            };
            inFlight = work();
            return inFlight;
          },

          async retryFailed() {
            set((s) => ({
              items: s.items.map((item) => (item.status === "failed" ? { ...item, status: "pending", lastError: undefined } : item)),
            }));
            return get().flush();
          },

          clearLastSynced() {
            set({ lastSynced: null });
          },
        };
      },
      {
        name: "opensecond.syncQueue",
        version: 1,
        storage: createJSONStorage(() => deps.storage),
        partialize: ({ items }) => ({ items }),
        merge: (persisted, current) => {
          const raw = (persisted as { items?: unknown } | undefined)?.items;
          const items = Array.isArray(raw)
            ? (raw as QueuedCaptureItem[]).map((item) => (item.status === "syncing" ? { ...item, status: "pending" as const } : item))
            : [];
          return { ...current, items };
        },
      },
    ),
  );
}
