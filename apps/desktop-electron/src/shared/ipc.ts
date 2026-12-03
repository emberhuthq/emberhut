export type DesktopPlatform = "darwin" | "win32" | "linux" | (string & {});

export interface PlatformInfo {
  platform: DesktopPlatform;
  arch: string;
  isElectron: boolean;
  appVersion: string;
  isMaximized: boolean;
  devToolsEnabled?: boolean;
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
  deepLink?: string;
}

export interface UpdaterStatus {
  channel: "alpha" | "beta" | "stable";
  currentVersion: string;
  currentBuild: number;
  availableVersion: string | null;
  availableBuild?: number | null;
  notes?: string | null;
  downloadedPath?: string | null;
  downloading?: boolean;
  downloadProgress?: number | null;
  staged?: boolean;
  checking: boolean;
  supported: boolean;
  unsupportedReason?: string | null;
  lastChecked?: string | null;
  error: string | null;
}

export interface SaveFileRequest {
  name: string;
  dataUrl?: string;
  text?: string;
  mimeType?: string;
  mode?: "downloads" | "dialog";
}

export interface SaveFileResult {
  saved: boolean;
  path?: string | null;
}

export type MenuAction =
  | { kind: "about" }
  | { kind: "checkUpdates" }
  | { kind: "settings" }
  | { kind: "newWindow" }
  | { kind: "quickNote" }
  | { kind: "diary" }
  | { kind: "calendar" }
  | { kind: "party" }
  | { kind: "toggleSidebar" }
  | { kind: "room0" }
  | { kind: "needs" }
  | { kind: "tasks" }
  | { kind: "machines" }
  | { kind: "sessions" }
  | { kind: "back" }
  | { kind: "spotlight" }
  | { kind: "taskMainAction" }
  | { kind: "taskNotNow" }
  | { kind: "taskArchive" };

export interface MenuSyncState {
  sidebarOpen: boolean;
  emberName?: string | null;
}

export const IPC_CHANNELS = {
  PLATFORM_INFO: "emberhut:platform:info",
  WINDOW_MINIMIZE: "emberhut:window:minimize",
  WINDOW_TOGGLE_MAXIMIZE: "emberhut:window:toggleMaximize",
  WINDOW_CLOSE: "emberhut:window:close",
  WINDOW_SYNC_THEME: "emberhut:window:syncTheme",
  WINDOW_ON_MAXIMIZED: "emberhut:window:onMaximized",
  WINDOW_SET_CLOSE_TO_TRAY: "emberhut:window:setCloseToTray",
  WINDOW_ON_CLOSE_TO_TRAY: "emberhut:window:onCloseToTray",
  CREDENTIALS_GET: "emberhut:credentials:get",
  CREDENTIALS_SET: "emberhut:credentials:set",
  CREDENTIALS_CLEAR: "emberhut:credentials:clear",
  CREDENTIALS_LIST_SERVERS: "emberhut:credentials:listServers",
  HUT_STATUS: "emberhut:hut:status",
  HUT_START: "emberhut:hut:start",
  HUT_PAIR_CODE: "emberhut:hut:pairCode",
  HUT_STOP: "emberhut:hut:stop",
  HUT_READ_LOGS: "emberhut:hut:readLogs",
  HUT_SET_KEEP_LIT: "emberhut:hut:setKeepLit",
  FILES_PICK: "emberhut:files:pick",
  FILES_READ_PICKED: "emberhut:files:readPicked",
  FILES_SAVE: "emberhut:files:save",
  FILES_REVEAL: "emberhut:files:reveal",
  SHELL_OPEN_EXTERNAL: "emberhut:shell:openExternal",
  SHELL_NOTIFY: "emberhut:shell:notify",
  SHELL_SET_BADGE: "emberhut:shell:setBadge",
  SHELL_REQUEST_MICROPHONE: "emberhut:shell:requestMicrophone",
  UPDATER_STATUS: "emberhut:updater:status",
  UPDATER_CHECK: "emberhut:updater:check",
  UPDATER_SET_CHANNEL: "emberhut:updater:setChannel",
  UPDATER_DOWNLOAD: "emberhut:updater:download",
  UPDATER_INSTALL: "emberhut:updater:install",
  UPDATER_ON_STATUS: "emberhut:updater:onStatus",
  DEEPLINK_ON_OPEN: "emberhut:deeplink:onOpen",
  DEEPLINK_GET_PENDING: "emberhut:deeplink:getPending",
  MENU_ON_ACTION: "emberhut:menu:onAction",
  MENU_SYNC_STATE: "emberhut:menu:syncState",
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
    setCloseToTray: (enabled: boolean) => Promise<void>;
    onCloseToTray: (listener: () => void) => () => void;
  };
  credentials: {
    getSession: (serverUrl: string) => Promise<SessionTokens | null>;
    setSession: (session: SessionTokens) => Promise<void>;
    clearSession: (serverUrl: string) => Promise<void>;
    listServers: () => Promise<string[]>;
  };
  hut: {
    status: () => Promise<HutStatusSnapshot>;
    start: () => Promise<HutStatusSnapshot>;
    pairCode: () => Promise<HutPairResult>;
    stop: () => Promise<HutStatusSnapshot>;
    readLogs: (maxLines?: number) => Promise<string>;
    setKeepLit: (keep: HutKeepLit) => Promise<HutStatusSnapshot>;
  };
  files: {
    pick: (options?: { multiple?: boolean }) => Promise<PickedFile[]>;
    readPicked: (filePath: string) => Promise<PickedFileContent | null>;
    saveFile: (request: SaveFileRequest) => Promise<SaveFileResult>;
    revealPath: (targetPath: string) => Promise<boolean>;
  };
  shell: {
    openExternal: (url: string) => Promise<boolean>;
    notify: (payload: NotificationPayload) => Promise<void>;
    setBadge: (count: number) => Promise<void>;
    requestMicrophone: () => Promise<"granted" | "denied" | "restricted" | "unknown">;
  };
  updater: {
    getStatus: () => Promise<UpdaterStatus>;
    checkNow: () => Promise<UpdaterStatus>;
    setChannel: (channel: UpdaterStatus["channel"]) => Promise<UpdaterStatus>;
    download: () => Promise<UpdaterStatus>;
    install: () => Promise<UpdaterStatus>;
    onStatus: (listener: (status: UpdaterStatus) => void) => () => void;
  };
  deepLink: {
    getPending: () => Promise<string | null>;
    onOpen: (listener: (url: string) => void) => () => void;
  };
  menu: {
    onAction: (listener: (action: MenuAction) => void) => () => void;
    syncState: (state: MenuSyncState) => Promise<void>;
  };
}
