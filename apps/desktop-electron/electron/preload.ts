import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC_CHANNELS, type EmberhutBridge, type MenuAction, type UpdaterStatus } from "../src/shared/ipc.ts";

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
    setCloseToTray: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_CLOSE_TO_TRAY, enabled),
    onCloseToTray: (listener) => {
      const handler = () => listener();
      ipcRenderer.on(IPC_CHANNELS.WINDOW_ON_CLOSE_TO_TRAY, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_ON_CLOSE_TO_TRAY, handler);
    },
  },
  credentials: {
    getSession: (serverUrl) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_GET, serverUrl),
    setSession: (session) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_SET, session),
    clearSession: (serverUrl) => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_CLEAR, serverUrl),
    listServers: () => ipcRenderer.invoke(IPC_CHANNELS.CREDENTIALS_LIST_SERVERS),
  },
  hut: {
    status: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_STATUS),
    start: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_START),
    pairCode: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_PAIR_CODE),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.HUT_STOP),
    readLogs: (maxLines) => ipcRenderer.invoke(IPC_CHANNELS.HUT_READ_LOGS, maxLines),
    setKeepLit: (keep) => ipcRenderer.invoke(IPC_CHANNELS.HUT_SET_KEEP_LIT, keep),
  },
  files: {
    pick: (options) => ipcRenderer.invoke(IPC_CHANNELS.FILES_PICK, options),
    readPicked: (filePath) => ipcRenderer.invoke(IPC_CHANNELS.FILES_READ_PICKED, filePath),
    saveFile: (request) => ipcRenderer.invoke(IPC_CHANNELS.FILES_SAVE, request),
    revealPath: (targetPath) => ipcRenderer.invoke(IPC_CHANNELS.FILES_REVEAL, targetPath),
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, url),
    notify: (payload) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_NOTIFY, payload),
    setBadge: (count) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_SET_BADGE, count),
    requestMicrophone: () => ipcRenderer.invoke(IPC_CHANNELS.SHELL_REQUEST_MICROPHONE),
  },
  updater: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_STATUS),
    checkNow: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK),
    setChannel: (channel) => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_SET_CHANNEL, channel),
    download: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_DOWNLOAD),
    install: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_INSTALL),
    onStatus: (listener) => {
      const handler = (_event: IpcRendererEvent, status: UpdaterStatus) => listener(status);
      ipcRenderer.on(IPC_CHANNELS.UPDATER_ON_STATUS, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.UPDATER_ON_STATUS, handler);
    },
  },
  deepLink: {
    getPending: () => ipcRenderer.invoke(IPC_CHANNELS.DEEPLINK_GET_PENDING),
    onOpen: (listener) => {
      const handler = (_event: IpcRendererEvent, url: string) => listener(url);
      ipcRenderer.on(IPC_CHANNELS.DEEPLINK_ON_OPEN, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.DEEPLINK_ON_OPEN, handler);
    },
  },
  menu: {
    onAction: (listener) => {
      const handler = (_event: IpcRendererEvent, action: MenuAction) => listener(action);
      ipcRenderer.on(IPC_CHANNELS.MENU_ON_ACTION, handler);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.MENU_ON_ACTION, handler);
    },
    syncState: (state) => ipcRenderer.invoke(IPC_CHANNELS.MENU_SYNC_STATE, state),
  },
};

contextBridge.exposeInMainWorld("emberhut", bridge);
