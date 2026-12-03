import { app, dialog, ipcMain, Notification, shell, systemPreferences, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import {
  IPC_CHANNELS,
  type HutKeepLit,
  type MenuSyncState,
  type NotificationPayload,
  type PickedFile,
  type PickedFileContent,
  type SaveFileRequest,
  type SaveFileResult,
  type SessionTokens,
  type UpdaterStatus,
} from "../src/shared/ipc.ts";
import type { CredentialStore } from "./credentials.ts";
import type { HutSidecar } from "./hutSidecar.ts";
import type { UpdaterManager } from "./updater.ts";

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);
const MAX_PICKED_FILE_BYTES = 50 * 1024 * 1024;

export function inferMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".pdf":
      return "application/pdf";
    case ".html":
    case ".htm":
      return "text/html";
    case ".txt":
    case ".md":
    case ".log":
      return "text/plain";
    case ".json":
      return "application/json";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".wav":
      return "audio/wav";
    default:
      return "application/octet-stream";
  }
}

/** Tracks user-selected file paths from native open dialogs and restricts IPC file reads strictly to granted paths. */
export class PickedFileRegistry {
  private readonly grantedPaths = new Set<string>();

  grant(paths: readonly string[]): void {
    for (const p of paths) {
      if (p) this.grantedPaths.add(path.resolve(p));
    }
  }

  isGranted(filePath: string): boolean {
    if (!filePath.trim()) return false;
    return this.grantedPaths.has(path.resolve(filePath));
  }

  readGranted(filePath: string): PickedFileContent {
    const resolved = path.resolve(filePath);
    if (!this.grantedPaths.has(resolved)) {
      throw new Error("File path was not granted via native picker");
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error("Selected path is not a regular file");
    }
    if (stat.size > MAX_PICKED_FILE_BYTES) {
      throw new Error("Selected file exceeds 50 MB limit");
    }
    const buf = fs.readFileSync(resolved);
    return {
      name: path.basename(resolved),
      mimeType: inferMimeType(resolved),
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
    };
  }
}

/** Rejects dangerous URI schemes (`javascript:`, `file:`, `data:`) before calling `shell.openExternal`. */
export function isSafeExternalUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return ALLOWED_EXTERNAL_PROTOCOLS.has(url.protocol);
  } catch {
    return false;
  }
}

export function normalizeExternalUrl(raw: string): string | null {
  if (!isSafeExternalUrl(raw)) return null;
  return new URL(raw.trim()).toString();
}

export interface IpcDependencies {
  getWindow: () => BrowserWindow | null;
  appVersion: string;
  credentials: CredentialStore;
  hut: HutSidecar;
  updater?: UpdaterManager;
  onSyncWindowTheme: (scheme: "light" | "dark", backgroundHex: string) => void;
  onSetCloseToTray?: (enabled: boolean) => void;
  onNotificationClick?: (deepLink?: string) => void;
  onSetBadge?: (count: number) => void;
  consumePendingDeepLink?: () => string | null;
  onSyncMenuState?: (state: MenuSyncState) => void;
}

/** Registers validated IPC handlers for the single BrowserWindow renderer. */
export function registerIpcHandlers(deps: IpcDependencies): void {
  const pickedRegistry = new PickedFileRegistry();
  const updaterState: UpdaterStatus = {
    channel: "alpha",
    currentVersion: deps.appVersion,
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
    unsupportedReason: "Updater is unavailable in this test environment.",
    lastChecked: null,
    error: null,
  };

  ipcMain.handle(IPC_CHANNELS.PLATFORM_INFO, () => {
    const win = deps.getWindow();
    return {
      platform: process.platform,
      arch: process.arch,
      isElectron: true,
      appVersion: deps.appVersion,
      isMaximized: win?.isMaximized() ?? false,
      devToolsEnabled: process.env.EMBERHUT_DEV_TOOLS === "1",
    };
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    deps.getWindow()?.minimize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, () => {
    const win = deps.getWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    deps.getWindow()?.close();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_CLOSE_TO_TRAY, (_event, enabled: unknown) => {
    deps.onSetCloseToTray?.(Boolean(enabled));
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_SYNC_THEME, (_event, scheme: unknown, backgroundHex: unknown) => {
    if ((scheme !== "light" && scheme !== "dark") || typeof backgroundHex !== "string") {
      throw new Error("Invalid theme synchronization arguments");
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(backgroundHex)) {
      throw new Error("Invalid background hex color");
    }
    deps.onSyncWindowTheme(scheme, backgroundHex);
  });

  ipcMain.handle(IPC_CHANNELS.CREDENTIALS_GET, (_event, serverUrl: unknown) => {
    if (typeof serverUrl !== "string" || !serverUrl.trim()) {
      throw new Error("serverUrl must be a non-empty string");
    }
    return deps.credentials.getSession(serverUrl);
  });

  ipcMain.handle(IPC_CHANNELS.CREDENTIALS_SET, (_event, session: unknown) => {
    const candidate = session as Partial<SessionTokens> | null;
    if (!candidate || typeof candidate.serverUrl !== "string" || typeof candidate.accessToken !== "string") {
      throw new Error("Invalid session payload");
    }
    deps.credentials.setSession(candidate as SessionTokens);
  });

  ipcMain.handle(IPC_CHANNELS.CREDENTIALS_CLEAR, (_event, serverUrl: unknown) => {
    if (typeof serverUrl !== "string" || !serverUrl.trim()) {
      throw new Error("serverUrl must be a non-empty string");
    }
    deps.credentials.clearSession(serverUrl);
  });

  ipcMain.handle(IPC_CHANNELS.CREDENTIALS_LIST_SERVERS, () => {
    return deps.credentials.listServers();
  });

  ipcMain.handle(IPC_CHANNELS.HUT_STATUS, () => deps.hut.status());
  ipcMain.handle(IPC_CHANNELS.HUT_START, () => deps.hut.start());
  ipcMain.handle(IPC_CHANNELS.HUT_PAIR_CODE, () => deps.hut.pairCode());
  ipcMain.handle(IPC_CHANNELS.HUT_STOP, () => deps.hut.stop());
  ipcMain.handle(IPC_CHANNELS.HUT_READ_LOGS, (_event, maxLines?: unknown) => {
    const count = typeof maxLines === "number" && Number.isFinite(maxLines) ? Math.max(10, Math.min(2000, Math.floor(maxLines))) : 200;
    return deps.hut.readLogs(count);
  });
  ipcMain.handle(IPC_CHANNELS.HUT_SET_KEEP_LIT, (_event, payload: unknown) => {
    const candidate = payload as Partial<HutKeepLit> | null;
    if (!candidate || typeof candidate.whenClosed !== "boolean" || typeof candidate.atLogin !== "boolean") {
      throw new Error("Invalid keep-lit payload");
    }
    return deps.hut.setKeepLit({ whenClosed: candidate.whenClosed, atLogin: candidate.atLogin });
  });

  const savedPaths = new Set<string>();

  function safeFilename(raw: string): string {
    const base = path.basename(raw.trim() || "download");
    const sanitized = Array.from(base, (ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || '<>:"/\\|?*'.includes(ch) ? "_" : ch;
    }).join("");
    return sanitized || "download";
  }

  function nextAvailablePath(dir: string, filename: string): string {
    const ext = path.extname(filename);
    const stem = ext ? filename.slice(0, -ext.length) : filename;
    let candidate = path.join(dir, filename);
    if (!fs.existsSync(candidate)) return candidate;
    for (let i = 1; i <= 9999; i += 1) {
      candidate = path.join(dir, `${stem} (${i})${ext}`);
      if (!fs.existsSync(candidate)) return candidate;
    }
    return path.join(dir, `${stem}-${Date.now()}${ext}`);
  }

  function bufferFromSaveRequest(req: SaveFileRequest): Buffer {
    if (typeof req.dataUrl === "string" && req.dataUrl.startsWith("data:")) {
      const comma = req.dataUrl.indexOf(",");
      if (comma > 0) {
        const meta = req.dataUrl.slice(0, comma);
        const payload = req.dataUrl.slice(comma + 1);
        if (meta.includes(";base64")) {
          return Buffer.from(payload, "base64");
        }
        return Buffer.from(decodeURIComponent(payload), "utf8");
      }
    }
    return Buffer.from(req.text ?? "", "utf8");
  }

  ipcMain.handle(IPC_CHANNELS.FILES_PICK, async (_event, options?: unknown): Promise<PickedFile[]> => {
    const win = deps.getWindow();
    const multi = Boolean((options as { multiple?: boolean } | undefined)?.multiple);
    const props: Array<"openFile" | "multiSelections"> = multi ? ["openFile", "multiSelections"] : ["openFile"];
    const result = win ? await dialog.showOpenDialog(win, { properties: props }) : await dialog.showOpenDialog({ properties: props });
    if (result.canceled) return [];
    pickedRegistry.grant(result.filePaths);
    return result.filePaths.map((filePath) => {
      let size = 0;
      try {
        size = fs.statSync(filePath).size;
      } catch {
        size = 0;
      }
      return { path: filePath, name: path.basename(filePath), size };
    });
  });

  ipcMain.handle(IPC_CHANNELS.FILES_READ_PICKED, (_event, rawPath: unknown): PickedFileContent | null => {
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new Error("filePath must be a non-empty string");
    }
    return pickedRegistry.readGranted(rawPath);
  });

  ipcMain.handle(IPC_CHANNELS.FILES_SAVE, async (_event, rawReq: unknown): Promise<SaveFileResult> => {
    const req = rawReq as Partial<SaveFileRequest> | null;
    if (!req || typeof req.name !== "string") {
      throw new Error("Invalid file save payload");
    }
    const cleanName = safeFilename(req.name);
    const downloadsDir = app.getPath("downloads");
    const win = deps.getWindow();
    let targetPath: string;
    if (req.mode === "dialog") {
      const saveOpts = { defaultPath: path.join(downloadsDir, cleanName) };
      const picked = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (picked.canceled || !picked.filePath) {
        return { saved: false, path: null };
      }
      targetPath = path.resolve(picked.filePath);
    } else {
      fs.mkdirSync(downloadsDir, { recursive: true });
      targetPath = nextAvailablePath(downloadsDir, cleanName);
    }
    const bytes = bufferFromSaveRequest({ name: cleanName, dataUrl: req.dataUrl, text: req.text, mimeType: req.mimeType, mode: req.mode });
    fs.writeFileSync(targetPath, bytes);
    savedPaths.add(targetPath);
    shell.showItemInFolder(targetPath);
    return { saved: true, path: targetPath };
  });

  ipcMain.handle(IPC_CHANNELS.FILES_REVEAL, (_event, rawPath: unknown): boolean => {
    if (typeof rawPath !== "string" || !rawPath.trim()) return false;
    const resolved = path.resolve(rawPath);
    const downloadsDir = path.resolve(app.getPath("downloads"));
    const allowed = pickedRegistry.isGranted(resolved) || savedPaths.has(resolved) || resolved.startsWith(`${downloadsDir}${path.sep}`);
    if (!allowed || !fs.existsSync(resolved)) return false;
    shell.showItemInFolder(resolved);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== "string") return false;
    const safe = normalizeExternalUrl(rawUrl);
    if (!safe) return false;
    await shell.openExternal(safe);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.SHELL_NOTIFY, (_event, payload: unknown) => {
    const candidate = payload as Partial<NotificationPayload> | null;
    if (!candidate || typeof candidate.title !== "string" || !candidate.title.trim()) return;
    if (!Notification.isSupported()) return;
    const deepLink =
      typeof candidate.deepLink === "string" && candidate.deepLink.toLowerCase().startsWith("emberhut://") ? candidate.deepLink : undefined;
    const notification = new Notification({
      title: candidate.title.slice(0, 120),
      body: typeof candidate.body === "string" ? candidate.body.slice(0, 280) : undefined,
    });
    notification.on("click", () => {
      deps.onNotificationClick?.(deepLink);
    });
    notification.show();
  });

  ipcMain.handle(IPC_CHANNELS.SHELL_SET_BADGE, (_event, rawCount: unknown) => {
    const count = typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    deps.onSetBadge?.(count);
  });

  ipcMain.handle(IPC_CHANNELS.SHELL_REQUEST_MICROPHONE, async () => {
    if (process.platform === "darwin" && typeof systemPreferences.askForMediaAccess === "function") {
      const granted = await systemPreferences.askForMediaAccess("microphone");
      return granted ? "granted" : "denied";
    }
    if (typeof systemPreferences.getMediaAccessStatus === "function") {
      const status = systemPreferences.getMediaAccessStatus("microphone");
      if (status === "granted" || status === "denied" || status === "restricted") return status;
    }
    return "granted";
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_STATUS, () => deps.updater?.getStatus() ?? { ...updaterState });

  ipcMain.handle(IPC_CHANNELS.UPDATER_CHECK, () =>
    deps.updater ? deps.updater.checkNow() : Promise.resolve({ ...updaterState, checking: false }),
  );

  ipcMain.handle(IPC_CHANNELS.UPDATER_SET_CHANNEL, (_event, channel: unknown) => {
    if (channel !== "alpha" && channel !== "beta" && channel !== "stable") {
      throw new Error("Invalid release channel");
    }
    if (deps.updater) {
      return deps.updater.setChannel(channel);
    }
    updaterState.channel = channel;
    return { ...updaterState };
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_DOWNLOAD, () => (deps.updater ? deps.updater.download() : Promise.resolve({ ...updaterState })));

  ipcMain.handle(IPC_CHANNELS.UPDATER_INSTALL, () => (deps.updater ? deps.updater.install() : Promise.resolve({ ...updaterState })));

  ipcMain.handle(IPC_CHANNELS.DEEPLINK_GET_PENDING, () => deps.consumePendingDeepLink?.() ?? null);

  ipcMain.handle(IPC_CHANNELS.MENU_SYNC_STATE, (_event, rawState: unknown) => {
    const candidate = rawState as Partial<MenuSyncState> | null;
    if (!candidate || typeof candidate.sidebarOpen !== "boolean") return;
    deps.onSyncMenuState?.({
      sidebarOpen: candidate.sidebarOpen,
      emberName: typeof candidate.emberName === "string" ? candidate.emberName : null,
    });
  });
}
