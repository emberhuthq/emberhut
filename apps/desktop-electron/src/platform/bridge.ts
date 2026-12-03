import type { EmberhutBridge, HutKeepLit, HutStatusSnapshot, SaveFileRequest, SessionTokens, UpdaterStatus } from "@/shared/ipc.ts";

declare global {
  interface Window {
    emberhut?: EmberhutBridge;
  }
}

const memorySessions = new Map<string, SessionTokens>();
let previewKeepLit: HutKeepLit = { whenClosed: false, atLogin: false };
let previewChannel: UpdaterStatus["channel"] = "alpha";

const browserFallbackBridge: EmberhutBridge = {
  platform: {
    getInfo: () =>
      Promise.resolve({
        platform: typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "darwin" : "linux",
        arch: "x64",
        isElectron: false,
        appVersion: "0.1.0",
        isMaximized: false,
        devToolsEnabled: Boolean(import.meta.env.DEV),
      }),
  },
  window: {
    minimize: () => Promise.resolve(),
    toggleMaximize: () => Promise.resolve(),
    close: () => Promise.resolve(),
    syncTheme: () => Promise.resolve(),
    onMaximizedChange: () => () => undefined,
    setCloseToTray: () => Promise.resolve(),
    onCloseToTray: () => () => undefined,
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
    listServers: () => Promise.resolve(Array.from(memorySessions.keys())),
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
        keep: { ...previewKeepLit },
        error: null,
      }),
    start: () => browserFallbackBridge.hut.status(),
    pairCode: () => Promise.reject(new Error("Local hut pairing requires the Electron runtime")),
    stop: () => browserFallbackBridge.hut.status(),
    readLogs: () =>
      Promise.resolve(
        [
          "[2026-12-03T06:00:00Z] INFO emberhut_server: listening on 127.0.0.1:18990",
          "[2026-12-03T06:01:12Z] INFO runner_hub: workstation-1 online (keep-alive 10s)",
          "[2026-12-03T06:14:05Z] INFO live_v3: client subscribed to room 1",
        ].join("\n"),
      ),
    setKeepLit: (keep) => {
      previewKeepLit = { ...keep };
      return browserFallbackBridge.hut.status();
    },
  },
  files: {
    pick: () => Promise.resolve([]),
    readPicked: () => Promise.resolve(null),
    saveFile: (req: SaveFileRequest) => {
      if (typeof document !== "undefined") {
        const href = req.dataUrl ?? `data:${req.mimeType ?? "text/plain"};charset=utf-8,${encodeURIComponent(req.text ?? "")}`;
        const a = document.createElement("a");
        a.href = href;
        a.download = req.name;
        a.rel = "noopener noreferrer";
        a.click();
      }
      return Promise.resolve({ saved: true, path: req.name });
    },
    revealPath: () => Promise.resolve(false),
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
    setBadge: () => Promise.resolve(),
    requestMicrophone: () => Promise.resolve("granted"),
  },
  updater: {
    getStatus: () =>
      Promise.resolve({
        channel: previewChannel,
        currentVersion: "0.1.0",
        currentBuild: 0,
        availableVersion: null,
        availableBuild: null,
        notes: null,
        downloadedPath: null,
        downloading: false,
        downloadProgress: null,
        staged: false,
        checking: false,
        supported: false,
        unsupportedReason: "Automatic updates run inside the packaged desktop app.",
        lastChecked: null,
        error: null,
      }),
    checkNow: () => browserFallbackBridge.updater.getStatus(),
    setChannel: (channel) => {
      previewChannel = channel;
      return browserFallbackBridge.updater.getStatus();
    },
    download: () => browserFallbackBridge.updater.getStatus(),
    install: () => browserFallbackBridge.updater.getStatus(),
    onStatus: () => () => undefined,
  },
  deepLink: {
    getPending: () => Promise.resolve(null),
    onOpen: () => () => undefined,
  },
  menu: {
    onAction: () => () => undefined,
    syncState: () => Promise.resolve(),
  },
};

/** Returns the Electron preload bridge or a safe browser fallback for Vite preview & tests. */
export function getDesktopBridge(): EmberhutBridge {
  if (typeof window !== "undefined" && window.emberhut) {
    return window.emberhut;
  }
  return browserFallbackBridge;
}
