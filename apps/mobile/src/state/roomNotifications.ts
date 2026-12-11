import { createStore } from "zustand/vanilla";
import type { OpenSecondState, RoomNotificationPage, RoomNotificationPrefs, RoomNotificationsEvent } from "@/api";
import {
  DEFAULT_ROOM_NOTIFICATION_PREFS,
  isDefaultRoomNotificationPrefs,
  normalizeRoomNotificationPrefs,
  sameRoomNotificationPrefs,
  type NormalizedRoomNotificationPrefs,
} from "@/features/notifications/model";

export interface RoomNotificationsState {
  /** Customized preferences indexed by room id; rooms using defaults are omitted. */
  byRoom: Record<number, NormalizedRoomNotificationPrefs>;
  /** Last server update timestamp per room, when known. */
  updatedAtByRoom: Record<number, string | null>;
  hydrateFromState: (state: Pick<OpenSecondState, "room" | "rooms" | "roomNotifications">) => void;
  applyUpdate: (update: RoomNotificationPage | RoomNotificationsEvent) => void;
  reset: () => void;
}

function sameMap(a: Record<number, NormalizedRoomNotificationPrefs>, b: Record<number, NormalizedRoomNotificationPrefs>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const id = Number(key);
    if (!b[id] || !sameRoomNotificationPrefs(a[id], b[id])) return false;
  }
  return true;
}

export function createRoomNotificationsStore() {
  return createStore<RoomNotificationsState>()((set) => ({
    byRoom: {},
    updatedAtByRoom: {},
    hydrateFromState: (state) =>
      set((current) => {
        const nextByRoom: Record<number, NormalizedRoomNotificationPrefs> = {};
        const hasRoomsList = Array.isArray(state.rooms);
        if (!hasRoomsList) {
          Object.assign(nextByRoom, current.byRoom);
        } else {
          for (const room of state.rooms ?? []) {
            if (room.notifications && !isDefaultRoomNotificationPrefs(room.notifications)) {
              nextByRoom[room.id] = normalizeRoomNotificationPrefs(room.notifications);
            }
          }
        }
        if (typeof state.room === "number") {
          if (state.roomNotifications && !isDefaultRoomNotificationPrefs(state.roomNotifications)) {
            nextByRoom[state.room] = normalizeRoomNotificationPrefs(state.roomNotifications);
          } else if (!hasRoomsList) {
            delete nextByRoom[state.room];
          }
        }
        if (sameMap(current.byRoom, nextByRoom)) return current;
        return { byRoom: nextByRoom };
      }),
    applyUpdate: (update) =>
      set((current) => {
        const normalized = normalizeRoomNotificationPrefs(update.notifications);
        const isDefault = isDefaultRoomNotificationPrefs(normalized);
        const existing = current.byRoom[update.room];
        const nextUpdatedAt = update.updatedAt ?? null;
        const samePrefs = isDefault ? existing === undefined : existing !== undefined && sameRoomNotificationPrefs(existing, normalized);
        const sameTime = (current.updatedAtByRoom[update.room] ?? null) === nextUpdatedAt;
        if (samePrefs && sameTime) return current;

        const nextByRoom = { ...current.byRoom };
        if (isDefault) delete nextByRoom[update.room];
        else nextByRoom[update.room] = normalized;

        return {
          byRoom: nextByRoom,
          updatedAtByRoom: { ...current.updatedAtByRoom, [update.room]: nextUpdatedAt },
        };
      }),
    reset: () => set({ byRoom: {}, updatedAtByRoom: {} }),
  }));
}

// The same fallback object always reads as the same normalized object (see selectRoomNotificationPrefs).
const normalizedFallbacks = new WeakMap<RoomNotificationPrefs, NormalizedRoomNotificationPrefs>();

/**
 * Reads `room`'s notification preferences from the store, falling back to state/row data and defaults. Hooks select
 * with it (useStore, so React's useSyncExternalStore), which re-renders without end when one state reads as a new
 * object each time: the same store state and fallback always give the same object.
 */
export function selectRoomNotificationPrefs(
  state: RoomNotificationsState,
  room: number,
  fallback?: RoomNotificationPrefs | null,
): NormalizedRoomNotificationPrefs {
  const fromStore = state.byRoom[room];
  if (fromStore) return fromStore;
  if (!fallback) return DEFAULT_ROOM_NOTIFICATION_PREFS;
  let normalized = normalizedFallbacks.get(fallback);
  if (!normalized) {
    normalized = normalizeRoomNotificationPrefs(fallback);
    normalizedFallbacks.set(fallback, normalized);
  }
  return normalized;
}

/** Updates a cached `OpenSecondState` snapshot in place (immutably) when a room's notification prefs change. */
export function applyRoomNotificationsToState(
  state: OpenSecondState | undefined,
  update: RoomNotificationPage | RoomNotificationsEvent,
): OpenSecondState | undefined {
  if (!state) return state;
  const normalized = normalizeRoomNotificationPrefs(update.notifications);
  const custom = isDefaultRoomNotificationPrefs(normalized) ? null : normalized;
  let changed = false;

  const rooms = state.rooms?.map((entry) => {
    if (entry.id !== update.room) return entry;
    if (sameRoomNotificationPrefs(entry.notifications, custom)) return entry;
    changed = true;
    return { ...entry, notifications: custom };
  });

  let roomNotifications = state.roomNotifications;
  if (state.room === update.room && !sameRoomNotificationPrefs(state.roomNotifications, custom)) {
    roomNotifications = custom;
    changed = true;
  }

  if (!changed) return state;
  return {
    ...state,
    ...(rooms !== undefined ? { rooms } : {}),
    ...(state.room === update.room ? { roomNotifications } : {}),
  };
}
