import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC_CHANNELS, type EmberhutBridge } from "../src/shared/ipc.ts";

const bridge: EmberhutBridge = {
  platform: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.PLATFORM_INFO),
  },
  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
    syncTheme: (scheme, backgroundHex) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SYNC_THEME, scheme, backgroundHex),
    onMaximizedChange: (listener) => {
      const handler = (_event: IpcRendererEvent, maximized: boolean) => listener(maximized);
      ipcRenderer.on(IPC_CHANNELS.WINDOW_ON_MAXIMIZED, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_ON_MAXIMIZED, handler);
    },
  },
  credentials: {
    getSession: (serverUrl) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_GET, serverUrl),
    setSession: (session) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_SET, session),
    clearSession: (serverUrl) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_CLEAR, serverUrl),
  },
  hut: {
    status: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_STATUS),
    start: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_START),
    pairCode: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_PAIR_CODE),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_STOP),
  },
  files: {
    pick: (options) => ipcRenderer.invoke(IPC_CHANNELS.FILES_PICK, options),
    readPicked: (filePath) => ipcRenderer.invoke(IPC_CHANNELS.FILES_READ_PICKED, filePath),
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, url),
    notify: (payload) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_NOTIFY, payload),
  },
  updater: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_STATUS),
    checkNow: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK),
  },
};

contextBridge.exposeInMainWorld("emberhut", bridge);
