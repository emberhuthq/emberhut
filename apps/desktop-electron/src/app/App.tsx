import { useCallback, useEffect, useMemo, useState } from "react";
import { ThemeProvider, ToastProvider, useTheme, type Appearance, type ColorScheme } from "@/design-system/index.ts";
import { DesignSystemGallery } from "@/features/gallery/DesignSystemGallery.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { PlatformInfo, SessionTokens } from "@/shared/ipc.ts";
import { WorkspaceStoreProvider, useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { ConnectScreen } from "./ConnectScreen.tsx";
import type { DesktopRoute } from "./routes.ts";
import { TitleBar, type AppRoute } from "./TitleBar.tsx";
import { WorkspaceShell } from "./WorkspaceShell.tsx";

interface StartupParams {
  view: AppRoute;
  roomId: number;
  appearance?: Appearance;
  preset?: string;
  reducedMotion: boolean | null;
  demoMode: string | null;
}

function readStartupParams(): StartupParams {
  if (typeof window === "undefined") return { view: "workspace", roomId: 1, reducedMotion: null, demoMode: null };
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get("view");
  const view: AppRoute = rawView === "gallery" || rawView === "connect" || rawView === "workspace" ? rawView : "workspace";

  const rawRoom = params.get("room");
  const parsedRoom = rawRoom ? Number.parseInt(rawRoom, 10) : 1;
  const roomId = Number.isFinite(parsedRoom) && parsedRoom > 0 ? parsedRoom : 1;

  const rawTheme = params.get("theme");
  const appearance: Appearance | undefined = rawTheme === "dark" || rawTheme === "light" || rawTheme === "system" ? rawTheme : undefined;

  const preset = params.get("preset") ?? undefined;
  const rawMotion = params.get("reducedMotion");
  const reducedMotion = rawMotion === "1" || rawMotion === "true" ? true : rawMotion === "0" || rawMotion === "false" ? false : null;
  const demoMode = params.get("demo");

  return { view, roomId, appearance, preset, reducedMotion, demoMode };
}

function topRouteFromDesktopRoute(route: DesktopRoute): AppRoute {
  if (route.kind === "gallery") return "gallery";
  if (route.kind === "connect") return "connect";
  return "workspace";
}

function AppInner({ startup }: { startup: StartupParams }) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { applyServerThemePage } = useTheme();
  const store = useWorkspaceStoreApi();

  const route = useWorkspace((s) => s.route);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const hutStatus = useWorkspace((s) => s.hutStatus);

  const [platform, setPlatform] = useState<PlatformInfo>({
    platform: "linux",
    arch: "x64",
    isElectron: false,
    appVersion: "0.1.0",
    isMaximized: false,
  });

  useEffect(() => {
    bridge.platform
      .getInfo()
      .then(setPlatform)
      .catch(() => undefined);
    bridge.hut
      .status()
      .then((status) => store.getState().setHutStatus(status))
      .catch(() => undefined);
    const unsubMax = bridge.window.onMaximizedChange((isMaximized) => {
      setPlatform((prev) => ({ ...prev, isMaximized }));
    });
    return () => unsubMax();
  }, [bridge, store]);

  const isMac = platform.platform === "darwin";

  // Global keyboard shortcuts matching GPUI desktop bindings.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const lower = e.key.toLowerCase();

      // Sidebar toggle: Ctrl+Cmd+S (macOS) / Ctrl+Shift+S (Win/Linux)
      const toggleSidebar = isMac ? e.ctrlKey && e.metaKey && lower === "s" : e.ctrlKey && e.shiftKey && lower === "s";
      if (toggleSidebar) {
        e.preventDefault();
        store.getState().toggleSidebar();
        return;
      }

      // Spotlight: Cmd/Ctrl+K
      if (mod && !e.shiftKey && lower === "k") {
        e.preventDefault();
        const cur = store.getState().spotlightOpen;
        store.getState().setSpotlightOpen(!cur);
        return;
      }

      // Expand/Restore HTML report panel: Cmd/Ctrl+Shift+Enter
      if (mod && e.shiftKey && e.key === "Enter" && store.getState().reportPane) {
        e.preventDefault();
        store.getState().toggleReportExpanded();
        return;
      }

      // Runtime popover: Cmd/Ctrl+.
      if (mod && e.key === ".") {
        e.preventDefault();
        store.getState().setRuntimePopoverOpen(!store.getState().runtimePopoverOpen);
        return;
      }

      // Settings: Cmd/Ctrl+,
      if (mod && e.key === ",") {
        e.preventDefault();
        store.getState().navigate({ kind: "settings" });
        return;
      }

      // Back: Cmd/Ctrl+[
      if (mod && e.key === "[") {
        e.preventDefault();
        store.getState().goBack();
        return;
      }

      // Room quick-switch: Cmd/Ctrl+0 (Emberhut Main) or Cmd/Ctrl+1..9 (listed rooms)
      if (mod && !e.shiftKey && !e.altKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const digit = Number.parseInt(e.key, 10);
        if (digit === 0) {
          store.getState().selectRoom(1);
          return;
        }
        const listed = (store.getState().state?.rooms ?? []).filter((r) => r.id !== 1);
        const picked = listed[digit - 1];
        if (picked) store.getState().selectRoom(picked.id);
        return;
      }

      // Layered Escape: Spotlight -> Runtime Popover -> Trace Drawer -> Expanded Report -> Report Panel
      if (e.key === "Escape") {
        const st = store.getState();
        if (st.spotlightOpen) {
          st.setSpotlightOpen(false);
        } else if (st.runtimePopoverOpen) {
          st.setRuntimePopoverOpen(false);
        } else if (st.traceDrawer) {
          st.closeTrace();
        } else if (st.reportPane?.expanded) {
          st.toggleReportExpanded();
        } else if (st.reportPane) {
          st.closeReport();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMac, store]);

  const topRoute: AppRoute = topRouteFromDesktopRoute(route);

  const handleTopRouteChange = (next: AppRoute) => {
    if (next === "gallery") store.getState().navigate({ kind: "gallery" });
    else if (next === "connect") store.getState().navigate({ kind: "connect" });
    else store.getState().navigate({ kind: "room", roomId: store.getState().activeRoom });
  };

  const handleStartHut = async () => {
    const next = await bridge.hut.start();
    store.getState().setHutStatus(next);
    return next;
  };

  const handleStopHut = async () => {
    const next = await bridge.hut.stop();
    store.getState().setHutStatus(next);
    return next;
  };

  const handleSaveSession = (tokens: SessionTokens) => bridge.credentials.setSession(tokens);
  const handleMintCode = async () => (await bridge.hut.pairCode()).code;
  const handleOpenExternal = (href: string) => {
    bridge.shell.openExternal(href).catch(() => undefined);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--eh-bg)] text-[var(--eh-text)]">
      <TitleBar
        route={topRoute}
        onRouteChange={handleTopRouteChange}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => store.getState().toggleSidebar()}
        onOpenSpotlight={() => {
          if (topRoute !== "workspace") {
            store.getState().navigate({ kind: "room", roomId: store.getState().activeRoom });
          }
          store.getState().setSpotlightOpen(true);
        }}
        onThemeChange={(appearance) => {
          store
            .getState()
            .syncThemeToServer({ appearance })
            .catch(() => undefined);
        }}
        platform={platform}
        connectionMode={connectionMode}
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

      {route.kind === "gallery" && <DesignSystemGallery />}

      {route.kind === "connect" && (
        <ConnectScreen
          initialServerUrl={hutStatus?.url ?? "http://127.0.0.1:18990"}
          hutStatus={hutStatus}
          onStartHut={handleStartHut}
          onStopHut={handleStopHut}
          onMintLocalPairCode={handleMintCode}
          onSaveSession={handleSaveSession}
          onConnected={(url, nextSession) => {
            store
              .getState()
              .connect({
                primaryUrl: url,
                accessToken: nextSession?.accessToken ?? null,
                session: nextSession,
                onThemePage: applyServerThemePage,
              })
              .catch(() => undefined);
            store.getState().navigate({ kind: "room", roomId: 1 });
          }}
          onNavigateRoute={handleTopRouteChange}
        />
      )}

      {route.kind !== "gallery" && route.kind !== "connect" && (
        <WorkspaceShell
          isMac={isMac}
          onStartHut={handleStartHut}
          onStopHut={handleStopHut}
          onMintLocalPairCode={handleMintCode}
          onSaveSession={handleSaveSession}
          onOpenExternal={handleOpenExternal}
          onSyncServerTheme={applyServerThemePage}
        />
      )}

      {startup.demoMode && (
        <span className="sr-only" data-testid="demo-mode-active">
          {startup.demoMode}
        </span>
      )}
    </div>
  );
}

/** Root application mounting ThemeProvider, ToastProvider, WorkspaceStoreProvider, and Electron chrome sync. */
export function App() {
  const startup = useMemo(() => readStartupParams(), []);
  const bridge = useMemo(() => getDesktopBridge(), []);
  const initialRoute: DesktopRoute =
    startup.view === "gallery"
      ? { kind: "gallery" }
      : startup.view === "connect"
        ? { kind: "connect" }
        : { kind: "room", roomId: startup.roomId };

  const store = useMemo(
    () => createWorkspaceStore({ initialRoute, demoMode: startup.demoMode }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialized once per root mount from startup URL params
    [],
  );

  useEffect(() => () => store.getState().dispose(), [store]);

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
        <WorkspaceStoreProvider value={store}>
          <AppInner startup={startup} />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
