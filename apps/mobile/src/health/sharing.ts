import { createStore, type StoreApi } from "zustand/vanilla";
import type { HealthUpload } from "@/api";
import { inBackground } from "@/log";
import type { SessionState } from "@/state/session";

/** One day's summary as Health gave it: its `date` (`2026-10-12`) and the day's figures (`steps`, `sleepMin`, ...). */
export interface HealthDay {
  date: string;
  [field: string]: unknown;
}

/** What a read of Health came to. */
export type HealthRead =
  /** The days that have data (none when nothing was allowed: Health never says whether reading was refused). */
  | { kind: "days"; days: HealthDay[] }
  /** Every read failed. */
  | { kind: "unreadable" }
  /** The phone is locked: Health's data can't be read until it's unlocked. */
  | { kind: "locked" };

/** The phone's side of Health: the native reader in the app (health/native.ts), a stand-in in the tests. */
export interface HealthPlatform {
  /** Health's permission sheet, for the types never asked about; throws when Health refused to show it. */
  requestAccess(): Promise<void>;
  read(days: number): Promise<HealthRead>;
  /** Starts Health's change events and its hourly background wakes. */
  watch(): void;
  unwatch(): void;
  /** Health has new data; `handled()` once it's sent. */
  onChange(listener: () => void): () => void;
  handled(): void;
  /** The phone's time zone (`Europe/Paris`), whose calendar days the days are; undefined when it can't say. */
  timeZone(): string | undefined;
}

/** What this phone keeps of sharing across launches. */
export interface HealthKept {
  on: boolean;
  /** When days last reached the server (ms since the epoch). */
  sentAt: number | null;
}

export interface HealthKeep {
  load(): Promise<HealthKept | null>;
  save(kept: HealthKept): Promise<void>;
}

/** Every send covers this many days again: the server keeps each day as it last came, so late data fills in. */
export const healthDays = 14;
/** Coming to the front sends at most this often. */
export const foregroundEvery = 30 * 60_000;
/** Health's change events (several at once, and hourly in the background) send at most this often. */
export const changeEvery = 5 * 60_000;

/** What the server is told when the phone sends no days, so its health tool can say why. */
export const why = {
  off: "Share Health is off on the phone",
  unreadable: "Health couldn't be read on the phone",
  empty: "Health gave no data: allow OpenSecond in Settings › Privacy & Security › Health",
} as const;

export interface HealthState {
  /** Whether this phone has Apple Health (an iPhone with this build's reader). */
  available: boolean;
  /** Share Health is on: this phone's choice. */
  on: boolean;
  sentAt: number | null;
  /** Why the last send didn't happen or didn't reach the server; null after one that did. */
  error: string | null;
  sending: boolean;
  /** Reads what this phone kept and, with sharing on, listens for Health's changes. Once, at launch. */
  start(): Promise<void>;
  /** Asks Health for access (its sheet, the first time), then listens for changes and sends at once. */
  turnOn(): Promise<void>;
  /** Stops listening and tells the server that sharing is off. */
  turnOff(): Promise<void>;
  /** Sends the days when sharing is on and signed in, unless days were sent less than `within` ms ago. */
  sync(within?: number): Promise<void>;
}

export interface HealthDeps {
  /** null without Apple Health (Android, or a build without the reader). */
  platform: HealthPlatform | null;
  /** POST /api/health. */
  send: (upload: HealthUpload) => Promise<unknown>;
  session: StoreApi<SessionState>;
  keep: HealthKeep;
  now?: () => number;
}

function reason(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/**
 * Apple Health to the server, opt-in: daily totals for the last two weeks (never raw samples) go up when sharing is
 * turned on, when the app comes to the front, and when Health has new sleep, steps or workouts (it wakes the app for
 * them, at most hourly). When no days can be sent the server is told why, and Settings says so too.
 */
export function createHealthStore({ platform, send, session, keep, now = Date.now }: HealthDeps) {
  let running: Promise<void> | null = null;
  const signedIn = () => session.getState().status === "signedIn";
  const save = () => {
    const { on, sentAt } = store.getState();
    return keep.save({ on, sentAt }).catch(() => undefined);
  };

  async function upload(body: HealthUpload): Promise<boolean> {
    try {
      await send(body);
      return true;
    } catch (cause) {
      store.setState({ error: `Not sent: ${reason(cause, "the server didn't answer")}` });
      return false;
    }
  }

  async function run(within: number): Promise<void> {
    const { on, sentAt } = store.getState();
    if (platform === null || !on || !signedIn()) return;
    if (within > 0 && sentAt !== null && now() - sentAt < within) return;
    store.setState({ sending: true });
    try {
      let read: HealthRead;
      let readError: string | null = null;
      try {
        read = await platform.read(healthDays);
      } catch (cause) {
        read = { kind: "unreadable" };
        readError = `Health couldn't be read: ${reason(cause, "the phone said no")}`;
      }
      // Locked: nothing is wrong, and the next unlock or wake sends.
      if (read.kind === "locked") return;
      const tz = platform.timeZone();
      if (read.kind === "unreadable" || read.days.length === 0) {
        const said = read.kind === "unreadable" ? why.unreadable : why.empty;
        if (await upload({ days: [], why: said, ...(tz ? { tz } : {}) })) store.setState({ error: readError ?? said });
        return;
      }
      if (!(await upload({ days: read.days, ...(tz ? { tz } : {}) }))) return;
      store.setState({ sentAt: now(), error: null });
      await save();
    } finally {
      store.setState({ sending: false });
    }
  }

  const store = createStore<HealthState>()(() => ({
    available: platform !== null,
    on: false,
    sentAt: null,
    error: null,
    sending: false,
    async start() {
      const kept = await keep.load().catch(() => null);
      if (kept) store.setState({ on: kept.on, sentAt: kept.sentAt });
      // Health's observers fire once as they start: that is the launch's send.
      if (platform !== null && store.getState().on) platform.watch();
    },
    async turnOn() {
      if (platform === null) {
        store.setState({ error: "This phone has no Apple Health" });
        return;
      }
      store.setState({ on: true, error: null });
      await save();
      try {
        await platform.requestAccess();
      } catch (cause) {
        store.setState({ on: false, error: `Health didn't allow it: ${reason(cause, "no answer")}` });
        await save();
        return;
      }
      platform.watch();
      await store.getState().sync(0);
    },
    async turnOff() {
      store.setState({ on: false, error: null });
      await save();
      if (platform === null) return;
      platform.unwatch();
      const tz = platform.timeZone();
      if (signedIn()) await send({ days: [], why: why.off, ...(tz ? { tz } : {}) }).catch(() => undefined);
    },
    sync(within = 0) {
      running ??= run(within).finally(() => {
        running = null;
      });
      return running;
    },
  }));

  platform?.onChange(() => {
    inBackground(
      store
        .getState()
        .sync(changeEvery)
        .finally(() => platform.handled()),
      "health: change",
    );
  });
  session.subscribe((now, before) => {
    if (now.status === "signedIn" && before.status !== "signedIn") inBackground(store.getState().sync(foregroundEvery), "health: signedIn");
  });

  return store;
}
