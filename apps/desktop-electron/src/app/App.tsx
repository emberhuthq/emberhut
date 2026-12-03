import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmberhutApiClient } from "@/api/client.ts";
import type { EmberhutState } from "@/api/types.ts";
import { ThemeProvider, ToastProvider, type Appearance, type ColorScheme } from "@/design-system/index.ts";
import { DesignSystemGallery } from "@/features/gallery/DesignSystemGallery.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { HutStatusSnapshot, PlatformInfo, SessionTokens } from "@/shared/ipc.ts";
import { createLiveStore, reconcilePolledState } from "@/state/liveStore.ts";
import { ConnectScreen } from "./ConnectScreen.tsx";
import { TitleBar, type AppRoute } from "./TitleBar.tsx";
import { WorkspaceShell } from "./WorkspaceShell.tsx";

interface StartupParams {
  view: AppRoute;
  appearance?: Appearance;
  preset?: string;
  reducedMotion: boolean | null;
}

function readStartupParams(): StartupParams {
  if (typeof window === "undefined") return { view: "workspace", reducedMotion: null };
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get("view");
  const view: AppRoute = rawView === "gallery" || rawView === "connect" || rawView === "workspace" ? rawView : "workspace";

  const rawTheme = params.get("theme");
  const appearance: Appearance | undefined = rawTheme === "dark" || rawTheme === "light" || rawTheme === "system" ? rawTheme : undefined;

  const preset = params.get("preset") ?? undefined;
  const rawMotion = params.get("reducedMotion");
  const reducedMotion = rawMotion === "1" || rawMotion === "true" ? true : rawMotion === "0" || rawMotion === "false" ? false : null;

  return { view, appearance, preset, reducedMotion };
}

function AppInner({ startup }: { startup: StartupParams }) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const liveStore = useMemo(() => createLiveStore(), []);
  const [route, setRoute] = useState<AppRoute>(startup.view);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [platform, setPlatform] = useState<PlatformInfo>({
    platform: "linux",
    arch: "x64",
    isElectron: false,
    appVersion: "0.1.0",
    isMaximized: false,
  });
  const [hutStatus, setHutStatus] = useState<HutStatusSnapshot | null>(null);
  const [connectedUrl, setConnectedUrl] = useState<string | null>(null);
  const [session, setSession] = useState<SessionTokens | null>(null);
  const [liveState, setLiveState] = useState<EmberhutState | null>(null);
  const [activeRoom, setActiveRoom] = useState<number>(1);
  const [liveTick, setLiveTick] = useState(0);

  const pollAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const unsubLive = liveStore.subscribe(() => setLiveTick((t) => t + 1));
    bridge.platform
      .getInfo()
      .then(setPlatform)
      .catch(() => undefined);
    bridge.hut
      .status()
      .then(setHutStatus)
      .catch(() => undefined);
    const unsubMax = bridge.window.onMaximizedChange((isMaximized) => {
      setPlatform((prev) => ({ ...prev, isMaximized }));
    });
    return () => {
      unsubLive();
      unsubMax();
    };
  }, [bridge, liveStore]);

  // Global keyboard shortcuts matching GPUI window bindings.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isMac = platform.platform === "darwin";
      const toggleSidebar = isMac
        ? e.ctrlKey && e.metaKey && e.key.toLowerCase() === "s"
        : e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "s";
      if (toggleSidebar) {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [platform.platform]);

  const refreshConnectedState = useCallback(
    async (baseUrl: string, token: string | null, room: number) => {
      const client = new EmberhutApiClient({ baseUrl, accessToken: token });
      const res = await client.getState({ room, looking: true });
      if (!res.notModified) {
        const reconciled = reconcilePolledState(liveStore.getState(), res.state.room, res.state);
        setLiveState(reconciled);
      }
    },
    [liveStore],
  );

  // Follow SSE v3 when connected to an active Emberhut server.
  useEffect(() => {
    pollAbortRef.current?.abort();
    if (!connectedUrl) return undefined;

    const controller = new AbortController();
    pollAbortRef.current = controller;
    const client = new EmberhutApiClient({ baseUrl: connectedUrl, accessToken: session?.accessToken ?? null });

    void refreshConnectedState(connectedUrl, session?.accessToken ?? null, activeRoom).catch(() => undefined);

    client
      .followRoomLive({
        room: activeRoom,
        signal: controller.signal,
        onConnection: (following) => liveStore.getState().setFollowing(activeRoom, following),
        onLegacyLive: (live) => liveStore.getState().set(activeRoom, live),
        onStreamEvent: (evt) => {
          const store = liveStore.getState();
          switch (evt.kind) {
            case "snapshot":
              store.applySnapshot(activeRoom, evt.payload);
              break;
            case "delta":
              store.applyDelta(activeRoom, evt.payload);
              break;
            case "think":
              store.applyThink(activeRoom, evt.payload);
              break;
            case "step":
              store.applyStep(activeRoom, evt.payload);
              break;
            case "plan":
              store.applyPlan(activeRoom, evt.payload);
              break;
            case "subagent":
              store.applySubagent(activeRoom, evt.payload);
              break;
            case "chat_message": {
              const msg = evt.payload.message;
              store.handOff(activeRoom, evt.payload.turn, msg.id);
              setLiveState((prev) => {
                if (!prev || prev.room !== activeRoom) return prev;
                if (prev.chat.some((m) => m.id === msg.id)) return prev;
                return { ...prev, chat: [...prev.chat, msg] };
              });
              break;
            }
            case "turn_end":
              store.endTurn(activeRoom, evt.payload.turn);
              void refreshConnectedState(connectedUrl, session?.accessToken ?? null, activeRoom).catch(() => undefined);
              break;
          }
        },
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [connectedUrl, session, activeRoom, liveStore, refreshConnectedState]);

  void liveTick;
  const activeLiveTurn = liveStore.getState().byRoom[activeRoom] ?? null;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--eh-bg)] text-[var(--eh-text)]">
      <TitleBar
        route={route}
        onRouteChange={setRoute}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        platform={platform}
        connectedLabel={connectedUrl ? "Connected" : null}
        onMinimize={() => {
          bridge.window.minimize().catch(() => undefined);
        }}
        onToggleMaximize={() => {
          bridge.window.toggleMaximize().catch(() => undefined);
        }}
        onClose={() => {
          bridge.window.close().catch(() => undefined);
        }}
      />

      {route === "gallery" && <DesignSystemGallery />}

      {route === "workspace" && (
        <WorkspaceShell
          sidebarOpen={sidebarOpen}
          sidebarWidth={sidebarWidth}
          onSidebarWidthChange={setSidebarWidth}
          hutStatus={hutStatus}
          liveState={liveState}
          liveTurn={activeLiveTurn}
          connectedUrl={connectedUrl}
          onNavigateRoute={setRoute}
          onSelectRoom={setActiveRoom}
          onSendMessage={
            connectedUrl
              ? async (room, text) => {
                  const client = new EmberhutApiClient({ baseUrl: connectedUrl, accessToken: session?.accessToken ?? null });
                  await client.postTalk({ room, text, files: [] });
                  await refreshConnectedState(connectedUrl, session?.accessToken ?? null, room);
                }
              : undefined
          }
          onPickFiles={() => bridge.files.pick({ multiple: true })}
          onOpenExternal={(href) => {
            bridge.shell.openExternal(href).catch(() => undefined);
          }}
        />
      )}

      {route === "connect" && (
        <ConnectScreen
          initialServerUrl={hutStatus?.url ?? "http://127.0.0.1:18990"}
          hutStatus={hutStatus}
          onStartHut={async () => {
            const next = await bridge.hut.start();
            setHutStatus(next);
            return next;
          }}
          onStopHut={async () => {
            const next = await bridge.hut.stop();
            setHutStatus(next);
            return next;
          }}
          onMintLocalPairCode={async () => (await bridge.hut.pairCode()).code}
          onSaveSession={(tokens) => bridge.credentials.setSession(tokens)}
          onConnected={(url, nextSession) => {
            setConnectedUrl(url);
            setSession(nextSession);
            setRoute("workspace");
          }}
          onNavigateRoute={setRoute}
        />
      )}
    </div>
  );
}

/** Root application mounting ThemeProvider, ToastProvider, and Electron chrome sync. */
export function App() {
  const startup = useMemo(() => readStartupParams(), []);
  const bridge = useMemo(() => getDesktopBridge(), []);

  const syncChrome = useCallback(
    (scheme: ColorScheme, bgHex: string) => {
      bridge.window.syncTheme(scheme, bgHex).catch(() => undefined);
    },
    [bridge],
  );

  return (
    <ThemeProvider
      initialAppearance={startup.appearance}
      initialPreset={startup.preset}
      initialReducedMotion={startup.reducedMotion}
      onSyncChrome={syncChrome}
    >
      <ToastProvider>
        <AppInner startup={startup} />
      </ToastProvider>
    </ThemeProvider>
  );
}
