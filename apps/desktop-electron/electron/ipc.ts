import { dialog, ipcMain, Notification, shell, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import {
  IPC_CHANNELS,
  type NotificationPayload,
  type PickedFile,
  type PickedFileContent,
  type SessionTokens,
  type UpdaterStatus,
} from "../src/shared/ipc.ts";
import type { CredentialStore } from "./credentials.ts";
import type { HutSidecar } from "./hutSidecar.ts";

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
  onSyncWindowTheme: (scheme: "light" | "dark", backgroundHex: string) => void;
}

/** Registers validated IPC handlers for the single BrowserWindow renderer. */
export function registerIpcHandlers(deps: IpcDependencies): void {
  const pickedRegistry = new PickedFileRegistry();
  const updaterState: UpdaterStatus = {
    channel: "alpha",
    currentVersion: deps.appVersion,
    availableVersion: null,
    checking: false,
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

  ipcMain.handle(IPC_CHANNELS.HUT_STATUS, () => deps.hut.status());
  ipcMain.handle(IPC_CHANNELS.HUT_START, () => deps.hut.start());
  ipcMain.handle(IPC_CHANNELS.HUT_PAIR_CODE, () => deps.hut.pairCode());
  ipcMain.handle(IPC_CHANNELS.HUT_STOP, () => deps.hut.stop());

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
    new Notification({
      title: candidate.title.slice(0, 120),
      body: typeof candidate.body === "string" ? candidate.body.slice(0, 280) : undefined,
    }).show();
  });

  ipcMain.handle(IPC_CHANNELS.UPDATER_STATUS, () => ({ ...updaterState }));

  ipcMain.handle(IPC_CHANNELS.UPDATER_CHECK, () => {
    // Phase 5 hooks static release feed checks per ADR 0039.
    return { ...updaterState, checking: false };
  });
}
