export type DesktopPlatform = "darwin" | "win32" | "linux" | (string & {});

export interface PlatformInfo {
  platform: DesktopPlatform;
  arch: string;
  isElectron: boolean;
  appVersion: string;
  isMaximized: boolean;
  devToolsEnabled?: boolean;
  liteUrl?: string | null;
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

export interface HomePairRequest {
  /** The Home's sealed relay address, `wss://<relay>/v1/sealed/<machine id>`. */
  relayUrl: string;
  /** The pairing code shown on the Home (Settings › Devices). */
  code: string;
  /** Direct addresses to try before the relay, when known. */
  directUrls?: string[];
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

export interface NotificationIconBadgePayload {
  kind: "badge";
  glyph: string;
  color: string;
}

export interface NotificationIconImagePayload {
  kind: "image";
  path: string;
}

export interface NotificationIconGeometryPayload {
  kind: "geometry";
  shape: string;
  color?: string | null;
}

export type NotificationIconPayload = NotificationIconBadgePayload | NotificationIconImagePayload | NotificationIconGeometryPayload;

export interface NotificationPayload {
  title: string;
  body?: string;
  deepLink?: string;
  silent?: boolean;
  urgency?: "low" | "normal" | "critical";
  sound?: string;
  icon?: NotificationIconPayload | null;
  iconDataUrl?: string | null;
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

export interface SaveFileFilter {
  name: string;
  extensions: string[];
}

export interface SaveFileRequest {
  name: string;
  dataUrl?: string;
  text?: string;
  mimeType?: string;
  mode?: "downloads" | "dialog";
  filters?: SaveFileFilter[];
}

export interface SaveFileResult {
  saved: boolean;
  path?: string | null;
}

export interface ExportHtmlToPdfRequest {
  html: string;
  defaultName: string;
}

export interface ExportHtmlToPdfResult {
  saved: boolean;
  path?: string;
  canceled?: boolean;
  error?: string;
}

export interface HtmlPreviewRegistration {
  url: string;
  token: string;
}

export interface LockPrefs {
  enabled: boolean;
  lockOnHide: boolean;
  idleTimeoutMs: number;
}

export interface LockSnapshot extends LockPrefs {
  locked: boolean;
  hidden: boolean;
  covered: boolean;
  couldntAsk: boolean;
  unlocking: boolean;
  biometricAvailable: boolean;
  platformSupportsTouchId: boolean;
}

export interface AccountProviderConfig {
  issuer: string;
  clientId: string;
  directoryUrl: string;
  relayDomain: string;
  associatedDomain?: string | null;
}

export interface AccountSummary {
  key: string;
  accountId: string;
  email?: string | null;
  name?: string | null;
  issuer: string;
  clientId: string;
  directoryUrl: string;
  relayDomain: string;
  expiresAt: number;
  unkeptReason?: string | null;
}

export interface AccountSignedLink {
  publicKey: string;
  name: string;
  account: string;
  relayDomain: string;
  time: number;
  signature: string;
  /** The computer's role in the account; a Home when left out. Not signed: the account token stands for it. */
  role?: AccountMachineRole;
  /** For a Device, the Home it joins. */
  homeMachineId?: string;
}

/** A linked computer's role: a Home keeps the account's chats and tasks; a Device works for the Home it joined. */
export type AccountMachineRole = "home" | "device";

/** What joining a Home as a Device came to. */
export interface AccountJoinHomeResult {
  /** `joined`: linked, and the Home runs work here; `linked`: linked, nothing runs here yet; `failed`: see `message`. */
  status: "joined" | "linked" | "failed";
  message: string;
  workerName?: string;
}

export interface AccountLinkedMachine {
  id: string;
  publicKey: string;
  name: string;
  relayUrl: string;
  connected: boolean;
  lastSeen: number | null;
  linkedAt: number;
  /** `home` or `device`; left out by directories before roles: a Home. */
  role?: string;
  /** For a Device, the Home it joined. */
  homeMachineId?: string | null;
}

export type AccountSignInProvider = "apple" | "google" | "github" | "email";

export interface AccountSignInFlow {
  kind: "starting" | "device_code" | "pkce_window";
  provider?: AccountSignInProvider;
  userCode?: string;
  pageUrl?: string;
  expiresAt?: number;
}

export interface AccountDeleteResult {
  state: AccountAuthState;
  deletedRemotely: boolean;
  openedManagementUrl: string | null;
}

export interface AccountAuthState {
  configured: boolean;
  defaultConfig: AccountProviderConfig | null;
  phase: "reading" | "signed_out" | "signing_in" | "signed_in";
  activeAccount: AccountSummary | null;
  accounts: AccountSummary[];
  signIn: AccountSignInFlow | null;
  machines: AccountLinkedMachine[] | null;
  fetchingMachines: boolean;
  error: string | null;
}

export interface HeicDecodeResult {
  ok: boolean;
  mimeType?: "image/png";
  bytes?: Uint8Array;
  reason?: string;
}

export interface SnapshotRoomData {
  serverUrl: string;
  roomId: number;
  savedAt: string;
  messages: unknown[];
  pinned?: unknown[];
}

export interface SnapshotWorkspaceData {
  serverUrl: string;
  activeRoom: number;
  savedAt: string;
  state: unknown;
}

export type MenuAction =
  | { kind: "about" }
  | { kind: "checkUpdates" }
  | { kind: "settings" }
  | { kind: "lockApp" }
  | { kind: "newWindow" }
  | { kind: "quickNote" }
  | { kind: "diary" }
  | { kind: "calendar" }
  | { kind: "toggleSidebar" }
  | { kind: "room0" }
  | { kind: "needs" }
  | { kind: "tasks" }
  | { kind: "machines" }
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
  CREDENTIALS_GET_LAST_SERVER: "emberhut:credentials:getLastServer",
  CREDENTIALS_SET_LAST_SERVER: "emberhut:credentials:setLastServer",
  HOMES_PAIR: "emberhut:homes:pair",
  HUT_STATUS: "emberhut:hut:status",
  HUT_START: "emberhut:hut:start",
  HUT_PAIR_CODE: "emberhut:hut:pairCode",
  HUT_STOP: "emberhut:hut:stop",
  HUT_READ_LOGS: "emberhut:hut:readLogs",
  HUT_SET_KEEP_LIT: "emberhut:hut:setKeepLit",
  FILES_PICK: "emberhut:files:pick",
  FILES_READ_PICKED: "emberhut:files:readPicked",
  FILES_SAVE: "emberhut:files:save",
  FILES_EXPORT_HTML_TO_PDF: "emberhut:files:exportHtmlToPdf",
  FILES_REGISTER_HTML_PREVIEW: "emberhut:files:registerHtmlPreview",
  FILES_RELEASE_HTML_PREVIEW: "emberhut:files:releaseHtmlPreview",
  FILES_REVEAL: "emberhut:files:reveal",
  FILES_DECODE_HEIC: "emberhut:files:decodeHeic",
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
  LOCK_STATUS: "emberhut:lock:status",
  LOCK_UPDATE_PREFS: "emberhut:lock:updatePrefs",
  LOCK_NOW: "emberhut:lock:now",
  LOCK_UNLOCK: "emberhut:lock:unlock",
  LOCK_ON_CHANGE: "emberhut:lock:onChange",
  ACCOUNT_STATUS: "emberhut:account:status",
  ACCOUNT_START_DEVICE: "emberhut:account:startDevice",
  ACCOUNT_START_PKCE: "emberhut:account:startPkce",
  ACCOUNT_CANCEL_SIGNIN: "emberhut:account:cancelSignIn",
  ACCOUNT_SWITCH: "emberhut:account:switch",
  ACCOUNT_SIGN_OUT: "emberhut:account:signOut",
  ACCOUNT_DELETE: "emberhut:account:delete",
  ACCOUNT_LIST_MACHINES: "emberhut:account:listMachines",
  ACCOUNT_LINK_MACHINE: "emberhut:account:linkMachine",
  ACCOUNT_UNLINK_MACHINE: "emberhut:account:unlinkMachine",
  ACCOUNT_ACCESS_TOKEN: "emberhut:account:accessToken",
  ACCOUNT_JOIN_HOME: "emberhut:account:joinHome",
  ACCOUNT_ON_CHANGE: "emberhut:account:onChange",
  CACHE_READ_WORKSPACE: "emberhut:cache:readWorkspace",
  CACHE_WRITE_WORKSPACE: "emberhut:cache:writeWorkspace",
  CACHE_READ_ROOM: "emberhut:cache:readRoom",
  CACHE_WRITE_ROOM: "emberhut:cache:writeRoom",
  CACHE_CLEAR_SERVER: "emberhut:cache:clearServer",
  CACHE_CLEAR_ALL: "emberhut:cache:clearAll",
  CLAUDE_STATUS: "emberhut:claude:status",
  CLAUDE_SIGN_IN: "emberhut:claude:signIn",
  CLAUDE_INSTALL: "emberhut:claude:install",
} as const;

export type ClaudeCliState = "ready" | "installed_not_logged_in" | "not_installed" | "error";

export interface ClaudeProbeOptions {
  binaryPath?: string;
  configDir?: string;
}

export interface ClaudeCliStatusSnapshot {
  state: ClaudeCliState;
  binaryPath?: string;
  version?: string;
  loggedIn: boolean;
  authMethod?: string;
  subscription?: string;
  email?: string;
  orgName?: string;
  configDir?: string;
  detail?: string;
  installCommand?: string;
  loginCommand?: string;
}

export interface ClaudeActionResult {
  launched: boolean;
  command: string;
  method?: string;
  detail?: string;
}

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
    /** The server the person last opened: the app opens it first on its next start. */
    getLastServer?: () => Promise<string | null>;
    setLastServer?: (serverUrl: string | null) => Promise<void>;
  };
  /** Homes reached over their sealed relay (`emberhut-home://<machine id>`), served by the main process. */
  homes?: {
    /** Pairs with a Home by its code over its sealed relay; keeps and returns the new session. */
    pair: (request: HomePairRequest) => Promise<SessionTokens>;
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
    exportHtmlToPdf: (request: ExportHtmlToPdfRequest) => Promise<ExportHtmlToPdfResult>;
    registerHtmlPreview?: (html: string) => Promise<HtmlPreviewRegistration | null>;
    releaseHtmlPreview?: (token: string) => Promise<void>;
    revealPath: (targetPath: string) => Promise<boolean>;
    decodeHeic: (bytes: Uint8Array) => Promise<HeicDecodeResult>;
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
  lock: {
    getStatus: () => Promise<LockSnapshot>;
    updatePrefs: (patch: Partial<LockPrefs>) => Promise<LockSnapshot>;
    lockNow: () => Promise<LockSnapshot>;
    unlock: () => Promise<LockSnapshot>;
    onChange: (listener: (snapshot: LockSnapshot) => void) => () => void;
  };
  account: {
    getStatus: () => Promise<AccountAuthState>;
    startDeviceGrant: (config?: AccountProviderConfig) => Promise<AccountAuthState>;
    startPkce: (config?: AccountProviderConfig, provider?: AccountSignInProvider) => Promise<AccountAuthState>;
    cancelSignIn: () => Promise<AccountAuthState>;
    switchAccount: (key: string) => Promise<AccountAuthState>;
    signOut: (key?: string) => Promise<AccountAuthState>;
    deleteAccount: (key?: string) => Promise<AccountDeleteResult>;
    listMachines: () => Promise<AccountLinkedMachine[]>;
    linkMachine: (signedLink: AccountSignedLink) => Promise<AccountLinkedMachine>;
    unlinkMachine: (machineId: string) => Promise<void>;
    /** Runs this computer's worker so the Home `homeMachineId` (already joined in the directory) runs work here. */
    joinHome?: (homeMachineId: string) => Promise<AccountJoinHomeResult>;
    getAccessToken?: () => Promise<string | null>;
    onChange: (listener: (state: AccountAuthState) => void) => () => void;
  };
  cache: {
    readWorkspace: (serverUrl: string) => Promise<SnapshotWorkspaceData | null>;
    writeWorkspace: (snapshot: SnapshotWorkspaceData) => Promise<void>;
    readRoom: (serverUrl: string, roomId: number) => Promise<SnapshotRoomData | null>;
    writeRoom: (snapshot: SnapshotRoomData) => Promise<void>;
    clearServer: (serverUrl: string) => Promise<void>;
    clearAll: () => Promise<void>;
  };
  claude?: {
    getStatus: (options?: ClaudeProbeOptions) => Promise<ClaudeCliStatusSnapshot>;
    signIn: (options?: ClaudeProbeOptions) => Promise<ClaudeActionResult>;
    install: () => Promise<ClaudeActionResult>;
  };
}
