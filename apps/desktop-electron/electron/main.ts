import { app, BrowserWindow, Menu, nativeTheme, safeStorage, session, shell, type BrowserWindowConstructorOptions } from "electron";
import path from "node:path";
import { IPC_CHANNELS } from "../src/shared/ipc.ts";
import { CredentialStore } from "./credentials.ts";
import { fetchLoopbackProber, findServerBinary, HutSidecar, nodeProcessRunner, nodeSidecarFs, resolveHutPaths } from "./hutSidecar.ts";
import { normalizeExternalUrl, registerIpcHandlers } from "./ipc.ts";

let mainWindow: BrowserWindow | null = null;
let currentBgColor = nativeTheme.shouldUseDarkColors ? "#15110E" : "#F6F0E6";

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
  const menu = Menu.buildFromTemplate([
    {
      label: "Emberhut",
      submenu: [
        { role: "about" },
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
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "togglefullscreen" }],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }],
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
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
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

const gotSingleInstance = app.requestSingleInstanceLock();
if (!gotSingleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app
    .whenReady()
    .then(() => {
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
