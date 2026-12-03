import type { EmberhutBridge, HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";

declare global {
  interface Window {
    emberhut?: EmberhutBridge;
  }
}

const memorySessions = new Map<string, SessionTokens>();

const browserFallbackBridge: EmberhutBridge = {
  platform: {
    getInfo: () =>
      Promise.resolve({
        platform: typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "darwin" : "linux",
        arch: "x64",
        isElectron: false,
        appVersion: "0.1.0",
        isMaximized: false,
      }),
  },
  window: {
    minimize: () => Promise.resolve(),
    toggleMaximize: () => Promise.resolve(),
    close: () => Promise.resolve(),
    syncTheme: () => Promise.resolve(),
    onMaximizedChange: () => () => undefined,
  },
  credentials: {
    getSession: (serverUrl) => Promise.resolve(memorySessions.get(serverUrl.replace(/\/+$/, "")) ?? null),
    setSession: (session) => {
      memorySessions.set(session.serverUrl.replace(/\/+$/, ""), session);
      return Promise.resolve();
    },
    clearSession: (serverUrl) => {
      memorySessions.delete(serverUrl.replace(/\/+$/, ""));
      return Promise.resolve();
    },
  },
  hut: {
    status: (): Promise<HutStatusSnapshot> =>
      Promise.resolve({
        available: false,
        running: false,
        url: null,
        port: 18990,
        binaryPath: null,
        dataDir: "~/.local/share/emberhut/hut",
        logPath: "~/.local/state/emberhut/hut.log",
        keep: { whenClosed: false, atLogin: false },
        error: null,
      }),
    start: () => browserFallbackBridge.hut.status(),
    pairCode: () => Promise.reject(new Error("Local hut pairing requires the Electron runtime")),
    stop: () => browserFallbackBridge.hut.status(),
  },
  files: {
    pick: () => Promise.resolve([]),
    readPicked: () => Promise.resolve(null),
  },
  shell: {
    openExternal: (rawUrl) => {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:") {
          window.open(parsed.toString(), "_blank", "noopener,noreferrer");
          return Promise.resolve(true);
        }
      } catch {
        return Promise.resolve(false);
      }
      return Promise.resolve(false);
    },
    notify: () => Promise.resolve(),
  },
  updater: {
    getStatus: () =>
      Promise.resolve({
        channel: "alpha",
        currentVersion: "0.1.0",
        availableVersion: null,
        checking: false,
        error: null,
      }),
    checkNow: () => browserFallbackBridge.updater.getStatus(),
  },
};

/** Returns the Electron preload bridge or a safe browser fallback for Vite preview & tests. */
export function getDesktopBridge(): EmberhutBridge {
  if (typeof window !== "undefined" && window.emberhut) {
    return window.emberhut;
  }
  return browserFallbackBridge;
}
