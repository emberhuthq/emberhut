import {
  decodeBase64Url,
  encodeBase64Url,
  isRelayRoute,
  routeEntriesFromUrls,
  type CandidateRoute,
  type RelayTicket,
  type RouteList,
  type TicketStore,
} from "@emberhut/connect";
import type { SecureStorage } from "@/api/auth";
import { slotPrefix } from "@/api/server";

interface PersistedTicket {
  id: string;
  expires: number;
  signature: string;
}

export interface PersistedRelayState {
  machineId: string | null;
  pinnedKeyB64: string | null;
  routes: CandidateRoute[];
  sealed: number[];
  tickets: Record<string, PersistedTicket>;
}

const emptyState = (): PersistedRelayState => ({
  machineId: null,
  pinnedKeyB64: null,
  routes: [],
  sealed: [],
  tickets: {},
});

export interface RelayStore {
  load(): Promise<PersistedRelayState>;
  getState(): PersistedRelayState;
  getPinnedKeyBytes(): Uint8Array | null;
  hasRelayRoute(): boolean;
  getTicketStore(): TicketStore;
  saveRouteList(list: RouteList, explicitUrls?: readonly string[]): Promise<void>;
  saveRelayPin(machineId: string, publicKey: Uint8Array, relayUrl: string, explicitUrls?: readonly string[]): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Persists learned machine routes, sealed versions, public key pins, and relay reconnect tickets
 * in SecureStorage per server slot.
 */
export function createRelayStore(storage: SecureStorage, prefix: string = slotPrefix.server): RelayStore {
  const storageKey = `${prefix}connect.state.v1`;
  let state: PersistedRelayState = emptyState();
  let loaded = false;
  let loadPromise: Promise<PersistedRelayState> | null = null;
  let writeChain: Promise<void> = Promise.resolve();

  function persist(snapshot: PersistedRelayState): Promise<void> {
    writeChain = writeChain.then(() => storage.setItem(storageKey, JSON.stringify(snapshot))).catch(() => undefined);
    return writeChain;
  }

  async function doLoad(): Promise<PersistedRelayState> {
    if (loaded) return state;
    try {
      const raw = await storage.getItem(storageKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as Partial<PersistedRelayState>;
        state = {
          machineId: typeof parsed.machineId === "string" ? parsed.machineId : null,
          pinnedKeyB64: typeof parsed.pinnedKeyB64 === "string" ? parsed.pinnedKeyB64 : null,
          routes: Array.isArray(parsed.routes) ? parsed.routes : [],
          sealed: Array.isArray(parsed.sealed) ? parsed.sealed : [],
          tickets: parsed.tickets && typeof parsed.tickets === "object" ? parsed.tickets : {},
        };
      }
    } catch {
      state = emptyState();
    }
    loaded = true;
    return state;
  }

  function load(): Promise<PersistedRelayState> {
    if (loaded) return Promise.resolve(state);
    if (loadPromise === null) {
      loadPromise = doLoad().finally(() => {
        loadPromise = null;
      });
    }
    return loadPromise;
  }

  function getPinnedKeyBytes(): Uint8Array | null {
    if (state.pinnedKeyB64 === null) return null;
    const dec = decodeBase64Url(state.pinnedKeyB64, 32);
    return dec.ok ? dec.bytes : null;
  }

  function hasRelayRoute(): boolean {
    return state.routes.some((route) => isRelayRoute(route)) && (state.sealed.length === 0 ? true : state.sealed.includes(1));
  }

  const ticketStore: TicketStore = {
    async get(machineId, relayDomain, nowMs) {
      await load();
      const key = `${machineId}@${relayDomain}`;
      const raw = state.tickets[key];
      if (!raw || raw.expires <= nowMs) {
        if (raw) {
          delete state.tickets[key];
          await persist(state);
        }
        return null;
      }
      const id = decodeBase64Url(raw.id, 16);
      const sig = decodeBase64Url(raw.signature, 64);
      if (!id.ok || !sig.ok) return null;
      return { id: id.bytes, expires: raw.expires, signature: sig.bytes };
    },
    async set(machineId, relayDomain, ticket: RelayTicket) {
      await load();
      const key = `${machineId}@${relayDomain}`;
      state.tickets[key] = {
        id: encodeBase64Url(ticket.id),
        expires: ticket.expires,
        signature: encodeBase64Url(ticket.signature),
      };
      await persist(state);
    },
    async clear(machineId, relayDomain) {
      await load();
      const key = `${machineId}@${relayDomain}`;
      if (key in state.tickets) {
        delete state.tickets[key];
        await persist(state);
      }
    },
  };

  async function saveRouteList(list: RouteList, explicitUrls: readonly string[] = []): Promise<void> {
    await load();
    const explicitSet = new Set(explicitUrls);
    const merged: CandidateRoute[] = list.routes.map((entry) => ({
      kind: entry.kind,
      url: entry.url,
      label: entry.label,
      up: entry.up,
      explicit: explicitSet.has(entry.url),
    }));
    for (const extra of routeEntriesFromUrls(explicitUrls, true)) {
      if (!merged.some((r) => r.url === extra.url)) merged.push(extra);
    }
    state = {
      ...state,
      machineId: list.id,
      pinnedKeyB64: list.publicKeyB64,
      routes: merged,
      sealed: [...list.sealed],
    };
    await persist(state);
  }

  async function saveRelayPin(
    machineId: string,
    publicKey: Uint8Array,
    relayUrl: string,
    explicitUrls: readonly string[] = [],
  ): Promise<void> {
    await load();
    const nextRoutes: CandidateRoute[] = [...state.routes];
    for (const candidate of routeEntriesFromUrls([relayUrl, ...explicitUrls], true)) {
      if (!nextRoutes.some((r) => r.url === candidate.url)) {
        nextRoutes.push(candidate);
      }
    }
    state = {
      ...state,
      machineId,
      pinnedKeyB64: encodeBase64Url(publicKey),
      routes: nextRoutes,
      sealed: state.sealed.length > 0 ? state.sealed : [1],
    };
    await persist(state);
  }

  async function clear(): Promise<void> {
    state = emptyState();
    loaded = true;
    await storage.deleteItem(storageKey).catch(() => undefined);
  }

  return {
    load,
    getState: () => state,
    getPinnedKeyBytes,
    hasRelayRoute,
    getTicketStore: () => ticketStore,
    saveRouteList,
    saveRelayPin,
    clear,
  };
}
