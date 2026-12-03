import {
  app,
  BrowserWindow,
  Menu,
  nativeTheme,
  safeStorage,
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
} from "electron";
import path from "node:path";
import { IPC_CHANNELS, type MenuAction, type MenuSyncState } from "../src/shared/ipc.ts";
import { CredentialStore } from "./credentials.ts";
import { fetchLoopbackProber, findServerBinary, HutSidecar, nodeProcessRunner, nodeSidecarFs, resolveHutPaths } from "./hutSidecar.ts";
import { normalizeExternalUrl, registerIpcHandlers } from "./ipc.ts";

let mainWindow: BrowserWindow | null = null;
let currentBgColor = nativeTheme.shouldUseDarkColors ? "#15110E" : "#F6F0E6";
let pendingDeepLink: string | null = null;
let menuState: MenuSyncState = { sidebarOpen: true, emberName: null };

function extractDeepLinkFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (typeof arg === "string" && arg.toLowerCase().startsWith("emberhut://")) {
      return arg;
    }
  }
  return null;
}

function dispatchDeepLink(url: string): void {
  if (!url.toLowerCase().startsWith("emberhut://")) return;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoadingMainFrame()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    mainWindow.webContents.send(IPC_CHANNELS.DEEPLINK_ON_OPEN, url);
    return;
  }
  pendingDeepLink = url;
}

function sendMenuAction(action: MenuAction): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.MENU_ON_ACTION, action);
  }
}

const hutPaths = resolveHutPaths(process.platform, app.getPath("home"), process.env);
const serverBinary = findServerBinary({
  platform: process.platform,
  exePath: process.execPath,
  resourcesPath: process.resourcesPath,
  env: process.env,
  isExecutableFile: nodeSidecarFs.isExecutableFile,
});

const hutSidecar = new HutSidecar({
  platform: process.platform,
  paths: hutPaths,
  binaryPath: serverBinary,
  runner: nodeProcessRunner,
  prober: fetchLoopbackProber,
  fs: nodeSidecarFs,
});

const credentials = new CredentialStore(path.join(app.getPath("userData"), "sessions.vault.json"), {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (buf) => safeStorage.decryptString(buf),
});

function buildWindowOptions(): BrowserWindowConstructorOptions {
  const preloadPath = path.join(__dirname, "../preload/index.cjs");
  const base: BrowserWindowConstructorOptions = {
    width: 1320,
    height: 860,
    minWidth: 780,
    minHeight: 560,
    show: false,
    backgroundColor: currentBgColor,
    title: "Emberhut",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
    },
  };

  if (process.platform === "darwin") {
    return {
      ...base,
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 15 },
    };
  }

  if (process.platform === "win32") {
    return {
      ...base,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: currentBgColor,
        symbolColor: nativeTheme.shouldUseDarkColors ? "#F6EEE5" : "#1D1712",
        height: 40,
      },
    };
  }

  return base;
}

function installMacMenu(): void {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  const emberLabel = menuState.emberName?.trim() || "Your ember";
  const sidebarLabel = menuState.sidebarOpen ? "Hide Sidebar" : "Show Sidebar";
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Emberhut",
      submenu: [
        { role: "about" },
        {
          label: "Check for Updates…",
          click: () => sendMenuAction({ kind: "checkUpdates" }),
        },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CommandOrControl+,",
          click: () => sendMenuAction({ kind: "settings" }),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "New Window",
          accelerator: "CommandOrControl+N",
          click: () => sendMenuAction({ kind: "newWindow" }),
        },
        {
          label: "Quick Note",
          accelerator: "CommandOrControl+Shift+N",
          click: () => sendMenuAction({ kind: "quickNote" }),
        },
        {
          label: "Diary",
          accelerator: "CommandOrControl+Shift+D",
          click: () => sendMenuAction({ kind: "diary" }),
        },
        {
          label: "Calendar",
          accelerator: "CommandOrControl+Shift+Y",
          click: () => sendMenuAction({ kind: "calendar" }),
        },
        {
          label: "Party",
          accelerator: "CommandOrControl+Shift+P",
          click: () => sendMenuAction({ kind: "party" }),
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: sidebarLabel,
          accelerator: "Control+Command+S",
          click: () => sendMenuAction({ kind: "toggleSidebar" }),
        },
        { type: "separator" },
        {
          label: emberLabel,
          accelerator: "CommandOrControl+0",
          click: () => sendMenuAction({ kind: "room0" }),
        },
        { label: "Needs you", click: () => sendMenuAction({ kind: "needs" }) },
        { label: "Tasks", click: () => sendMenuAction({ kind: "tasks" }) },
        { label: "Huts", click: () => sendMenuAction({ kind: "machines" }) },
        { type: "separator" },
        { label: "Back", accelerator: "CommandOrControl+[", click: () => sendMenuAction({ kind: "back" }) },
        { label: "Search…", accelerator: "CommandOrControl+K", click: () => sendMenuAction({ kind: "spotlight" }) },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Task",
      submenu: [
        { label: "Main Action", accelerator: "CommandOrControl+D", click: () => sendMenuAction({ kind: "taskMainAction" }) },
        { label: "Not Now", accelerator: "CommandOrControl+L", click: () => sendMenuAction({ kind: "taskNotNow" }) },
        { label: "Archive", accelerator: "Control+Command+A", click: () => sendMenuAction({ kind: "taskArchive" }) },
        { type: "separator" },
        { label: "Back", click: () => sendMenuAction({ kind: "back" }) },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
        { type: "separator" },
        { label: "Your Sessions", accelerator: "CommandOrControl+Shift+T", click: () => sendMenuAction({ kind: "sessions" }) },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Emberhut Help",
          click: () => {
            shell.openExternal("https://emberhut.com").catch(() => undefined);
          },
        },
        {
          label: "Use your ember from the terminal",
          click: () => {
            shell.openExternal("https://github.com/emberhuthq/emberhut/blob/main/docs/cli.md").catch(() => undefined);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow(buildWindowOptions());
  mainWindow = win;

  win.once("ready-to-show", () => {
    win.show();
  });

  win.on("maximize", () => {
    win.webContents.send(IPC_CHANNELS.WINDOW_ON_MAXIMIZED, true);
  });

  win.on("unmaximize", () => {
    win.webContents.send(IPC_CHANNELS.WINDOW_ON_MAXIMIZED, false);
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Restrict external navigation inside the single BrowserWindow.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const safe = normalizeExternalUrl(url);
    if (safe) shell.openExternal(safe).catch(() => undefined);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const devOrigin = process.env.VITE_DEV_SERVER_URL;
    if (devOrigin && url.startsWith(devOrigin)) return;
    if (url.startsWith("file://")) return;
    event.preventDefault();
    const safe = normalizeExternalUrl(url);
    if (safe) shell.openExternal(safe).catch(() => undefined);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl).catch(() => undefined);
  } else {
    const indexHtml = path.join(__dirname, "../renderer/index.html");
    win.loadFile(indexHtml).catch(() => undefined);
  }

  return win;
}

const initialLink = extractDeepLinkFromArgv(process.argv);
if (initialLink) pendingDeepLink = initialLink;

const gotSingleInstance = app.requestSingleInstanceLock();
if (!gotSingleInstance) {
  app.quit();
} else {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    dispatchDeepLink(url);
  });

  app.on("second-instance", (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const deep = extractDeepLinkFromArgv(argv);
    if (deep) dispatchDeepLink(deep);
  });

  app
    .whenReady()
    .then(() => {
      try {
        app.setAsDefaultProtocolClient("emberhut");
      } catch {
        // Ignore if not packaged
      }
      installMacMenu();

      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        if (details.url.startsWith("http://127.0.0.1") || details.url.startsWith("http://localhost")) {
          callback({ responseHeaders: details.responseHeaders });
          return;
        }
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            "Content-Security-Policy": [
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http://127.0.0.1:* http://localhost:* https:; media-src 'self' blob: http://127.0.0.1:* http://localhost:* https:; frame-src 'self' blob: http://127.0.0.1:* http://localhost:* https:; connect-src 'self' http://127.0.0.1:* http://localhost:* https: ws: wss:; object-src 'none'; base-uri 'self'",
            ],
          },
        });
      });

      registerIpcHandlers({
        getWindow: () => mainWindow,
        appVersion: app.getVersion(),
        credentials,
        hut: hutSidecar,
        consumePendingDeepLink: () => {
          const link = pendingDeepLink;
          pendingDeepLink = null;
          return link;
        },
        onSyncMenuState: (next) => {
          menuState = next;
          installMacMenu();
        },
        onSyncWindowTheme: (scheme, backgroundHex) => {
          currentBgColor = backgroundHex;
          nativeTheme.themeSource = scheme;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.setBackgroundColor(backgroundHex);
            if (process.platform === "win32" && typeof mainWindow.setTitleBarOverlay === "function") {
              mainWindow.setTitleBarOverlay({
                color: backgroundHex,
                symbolColor: scheme === "dark" ? "#F6EEE5" : "#1D1712",
                height: 40,
              });
            }
          }
        },
      });

      createMainWindow();

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow();
        } else {
          mainWindow?.focus();
        }
      });
    })
    .catch(() => {
      app.quit();
    });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    hutSidecar.letGoOnQuit();
  });
}
