export type DesktopPlatform = "darwin" | "win32" | "linux" | (string & {});

export interface PlatformInfo {
  platform: DesktopPlatform;
  arch: string;
  isElectron: boolean;
  appVersion: string;
  isMaximized: boolean;
}

export interface HutKeepLit {
  whenClosed: boolean;
  atLogin: boolean;
}

export interface HutStatusSnapshot {
  available: boolean;
  running: boolean;
  url: string | null;
  port: number | null;
  binaryPath: string | null;
  dataDir: string;
  logPath: string;
  keep: HutKeepLit;
  error: string | null;
}

export interface HutPairResult {
  code: string;
  expiresAt?: string;
}

export interface SessionTokens {
  serverUrl: string;
  accessToken: string;
  refreshToken?: string;
  deviceId?: number;
  expires?: string;
  machineId?: string;
  deviceName?: string;
  pairedAt?: string;
}

export interface PickedFile {
  path: string;
  name: string;
  size: number;
}

export interface PickedFileContent {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface NotificationPayload {
  title: string;
  body?: string;
}

export interface UpdaterStatus {
  channel: "alpha" | "beta" | "stable";
  currentVersion: string;
  availableVersion: string | null;
  checking: boolean;
  error: string | null;
}

export const IPC_CHANNELS = {
  PLATFORM_INFO: "emberhut:platform:info",
  WINDOW_MINIMIZE: "emberhut:window:minimize",
  WINDOW_TOGGLE_MAXIMIZE: "emberhut:window:toggleMaximize",
  WINDOW_CLOSE: "emberhut:window:close",
  WINDOW_SYNC_THEME: "emberhut:window:syncTheme",
  WINDOW_ON_MAXIMIZED: "emberhut:window:onMaximized",
  CREDENTIALS_GET: "emberhut:credentials:get",
  CREDENTIALS_SET: "emberhut:credentials:set",
  CREDENTIALS_CLEAR: "emberhut:credentials:clear",
  HUT_STATUS: "emberhut:hut:status",
  HUT_START: "emberhut:hut:start",
  HUT_PAIR_CODE: "emberhut:hut:pairCode",
  HUT_STOP: "emberhut:hut:stop",
  FILES_PICK: "emberhut:files:pick",
  FILES_READ_PICKED: "emberhut:files:readPicked",
  SHELL_OPEN_EXTERNAL: "emberhut:shell:openExternal",
  SHELL_NOTIFY: "emberhut:shell:notify",
  UPDATER_STATUS: "emberhut:updater:status",
  UPDATER_CHECK: "emberhut:updater:check",
} as const;

/** Narrow typed IPC bridge exposed to the renderer via `contextBridge`. */
export interface EmberhutBridge {
  platform: {
    getInfo: () => Promise<PlatformInfo>;
  };
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    syncTheme: (scheme: "light" | "dark", backgroundHex: string) => Promise<void>;
    onMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  };
  credentials: {
    getSession: (serverUrl: string) => Promise<SessionTokens | null>;
    setSession: (session: SessionTokens) => Promise<void>;
    clearSession: (serverUrl: string) => Promise<void>;
  };
  hut: {
    status: () => Promise<HutStatusSnapshot>;
    start: () => Promise<HutStatusSnapshot>;
    pairCode: () => Promise<HutPairResult>;
    stop: () => Promise<HutStatusSnapshot>;
  };
  files: {
    pick: (options?: { multiple?: boolean }) => Promise<PickedFile[]>;
    readPicked: (filePath: string) => Promise<PickedFileContent | null>;
  };
  shell: {
    openExternal: (url: string) => Promise<boolean>;
    notify: (payload: NotificationPayload) => Promise<void>;
  };
  updater: {
    getStatus: () => Promise<UpdaterStatus>;
    checkNow: () => Promise<UpdaterStatus>;
  };
}
