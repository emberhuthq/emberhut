import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/design-system/index.ts";
import { clampFixedPaneWidth } from "@/design-system/primitives/splitPaneMath.ts";
import type { ThemePage } from "@/design-system/theme/types.ts";
import { useLiteTokenForwarding } from "@/features/account/useLiteTokenForwarding.ts";
import { FileViewerHost } from "@/features/fileViewer/FileViewerModal.tsx";
import { QuickNoteModal } from "@/features/quickNote/QuickNoteModal.tsx";
import { SpotlightDialog } from "@/features/shell/SpotlightDialog.tsx";
import { TaskLauncherHost } from "@/features/tasks/TaskLauncherHost.tsx";
import { WorkspaceHeader } from "@/features/shell/WorkspaceHeader.tsx";
import { UpdateBanner } from "@/features/shell/UpdateBanner.tsx";
import { WorkspaceRail } from "@/features/shell/WorkspaceRail.tsx";
import { WorkspaceSidebar } from "@/features/shell/WorkspaceSidebar.tsx";
import { listSidebarRooms } from "@/features/shell/sidebarRooms.ts";
import type { HutStatusSnapshot, PlatformInfo, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { RouteErrorBoundary } from "./RouteErrorBoundary.tsx";
import { RouteOutlet } from "./RouteOutlet.tsx";
import type { DesktopRoute } from "./routes.ts";
import { routeKey, routeTitle } from "./routes.ts";
import { SettingsOverlay } from "./SettingsOverlay.tsx";

/** Shell geometry: the 244px sidebar, its 52px icon rail, and the resize bounds of the open sidebar. */
export const SHELL_SIDEBAR_PX = 244;
export const SHELL_RAIL_PX = 52;
const SIDEBAR_BOUNDS = { minPx: 200, maxPx: 420, defaultPx: SHELL_SIDEBAR_PX, minOtherPx: 420 } as const;

export interface WorkspaceShellProps {
  isMac: boolean;
  platform?: PlatformInfo;
  devToolsEnabled?: boolean;
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  onStartHut: () => Promise<HutStatusSnapshot>;
  onStopHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onOpenExternal: (url: string) => void;
  onSyncServerTheme: (page: ThemePage) => void;
}

/** The page Settings was opened over: it stays drawn under the overlay so closing it lands where you were. */
function pageUnderSettings(history: readonly DesktopRoute[], activeRoom: number): DesktopRoute {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i]!;
    if (entry.kind !== "settings") return entry;
  }
  return { kind: "room", roomId: activeRoom };
}

/**
 * The desktop workspace: the sidebar (244px, or its 52px icon rail) sits on the quiet window surface, and every page
 * lives in one opaque inset card: an even 8px frame on top, right and bottom, four 10px corners, a hairline border all
 * round and a 46px header. Settings opens as a full-window overlay above it all.
 */
export function WorkspaceShell({
  isMac,
  platform,
  devToolsEnabled = false,
  onMinimize,
  onToggleMaximize,
  onClose,
  onStartHut,
  onStopHut,
  onMintLocalPairCode,
  onSaveSession,
  onOpenExternal,
  onSyncServerTheme,
}: WorkspaceShellProps) {
  const store = useWorkspaceStoreApi();
  const route = useWorkspace((s) => s.route);
  const history = useWorkspace((s) => s.history);
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const state = useWorkspace((s) => s.state);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspace((s) => s.sidebarWidth);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  useLiteTokenForwarding();

  const settingsOpen = route.kind === "settings";
  const panelRoute = settingsOpen ? pageUnderSettings(history, activeRoom) : route;

  const handleBackToMain = () => {
    const st = store.getState().state;
    const { mainRoom } = listSidebarRooms(st?.rooms ?? [], st?.agents);
    store.getState().selectRoom(mainRoom?.id ?? 1);
  };

  const outletProps = {
    isMac,
    onStartHut,
    onStopHut,
    onMintLocalPairCode,
    onSaveSession,
    onOpenExternal,
    onSyncServerTheme,
  };

  return (
    <div
      data-testid="workspace-shell"
      data-connection-mode={connectionMode}
      data-sidebar={sidebarOpen ? "open" : "rail"}
      className="flex min-h-0 flex-1 overflow-hidden bg-[var(--eh-desktop-sidebar)]"
    >
      <SidebarFrame
        hidden={settingsOpen}
        open={sidebarOpen}
        widthPx={sidebarWidth}
        onWidthChange={(w) => store.getState().setSidebarWidth(w)}
      >
        {sidebarOpen ? <WorkspaceSidebar isMac={isMac} /> : <WorkspaceRail isMac={isMac} />}
      </SidebarFrame>

      {/* An even 8px frame on top, right and bottom; the top strip stays a window drag region. */}
      <div className={cn("flex min-w-0 flex-1 flex-col pr-2 pb-2", settingsOpen && "invisible")}>
        <div className="eh-drag-region h-[8px] shrink-0" aria-hidden="true" />
        <main
          data-testid="workspace-panel"
          inert={settingsOpen || undefined}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-[var(--eh-border-default)] bg-[var(--eh-surface)] shadow-xs"
        >
          <WorkspaceHeader
            isMac={isMac}
            platform={platform}
            onMinimize={onMinimize}
            onToggleMaximize={onToggleMaximize}
            onClose={onClose}
          />
          <UpdateBanner onOpenUpdatesPane={() => store.getState().navigate({ kind: "settings", pane: "updates" })} />
          <FileViewerHost>
            <RouteErrorBoundary key={routeKey(panelRoute)} routeLabel={routeTitle(panelRoute, state)} onBackToMain={handleBackToMain}>
              <RouteOutlet route={panelRoute} {...outletProps} />
            </RouteErrorBoundary>
          </FileViewerHost>
        </main>
      </div>

      {settingsOpen && (
        <SettingsOverlay isMac={isMac} onClose={() => store.getState().closeSettings()}>
          <RouteErrorBoundary key={routeKey(route)} routeLabel={routeTitle(route, state)} onBackToMain={handleBackToMain}>
            <RouteOutlet route={route} {...outletProps} />
          </RouteErrorBoundary>
        </SettingsOverlay>
      )}

      <SpotlightDialog isMac={isMac} devToolsEnabled={devToolsEnabled} />
      <QuickNoteModal />
      <TaskLauncherHost />
    </div>
  );
}

interface SidebarFrameProps {
  /** Hidden (kept mounted) while the Settings overlay covers the window. */
  hidden: boolean;
  open: boolean;
  widthPx: number;
  onWidthChange: (widthPx: number) => void;
  children: ReactNode;
}

/**
 * The sidebar's box: its width eases between the open sidebar and the 52px rail over 200ms. The open sidebar keeps a
 * resize handle on its edge, a 12px hit area that shows a hairline only while hovered or dragged.
 */
function SidebarFrame({ hidden, open, widthPx, onWidthChange, children }: SidebarFrameProps) {
  const frameRef = useRef<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [windowWidth, setWindowWidth] = useState(() => (typeof window === "undefined" ? 1440 : window.innerWidth));

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const clamp = (raw: number) => clampFixedPaneWidth(raw, windowWidth, SIDEBAR_BOUNDS);
  const openWidth = clamp(widthPx);
  const width = open ? openWidth : SHELL_RAIL_PX;

  const fromPointer = (clientX: number) => clamp(clientX - (frameRef.current?.getBoundingClientRect().left ?? 0));

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) onWidthChange(fromPointer(e.clientX));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = clamp(openWidth + step);
    else if (e.key === "ArrowLeft") next = clamp(openWidth - step);
    else if (e.key === "Home") next = clamp(SIDEBAR_BOUNDS.minPx);
    else if (e.key === "End") next = clamp(SIDEBAR_BOUNDS.maxPx);
    if (next === null) return;
    e.preventDefault();
    onWidthChange(next);
  };

  return (
    <aside
      ref={frameRef}
      data-testid="workspace-sidebar-frame"
      data-state={open ? "open" : "rail"}
      inert={hidden || undefined}
      style={{ width: `${width}px` }}
      className={cn(
        "relative z-10 flex h-full shrink-0 flex-col",
        hidden && "invisible",
        dragging ? "select-none" : "transition-[width] duration-200 ease-linear motion-reduce:transition-none",
      )}
    >
      <div className="h-full overflow-hidden" style={{ width: `${width}px` }}>
        <div className="h-full" style={{ width: `${open ? openWidth : SHELL_RAIL_PX}px` }}>
          {children}
        </div>
      </div>
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="Resize workspace sidebar"
          aria-orientation="vertical"
          aria-valuemin={SIDEBAR_BOUNDS.minPx}
          aria-valuemax={SIDEBAR_BOUNDS.maxPx}
          aria-valuenow={openWidth}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => onWidthChange(SHELL_SIDEBAR_PX)}
          onKeyDown={onKeyDown}
          className="eh-no-drag group absolute top-0 -right-[6px] z-20 flex h-full w-[12px] cursor-col-resize justify-center focus-visible:outline-none"
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-full w-px transition-colors duration-150",
              dragging
                ? "bg-[var(--eh-border-heavy)]"
                : "bg-transparent group-hover:bg-[var(--eh-border-default)] group-focus-visible:bg-[var(--eh-border-heavy)]",
            )}
          />
        </div>
      )}
    </aside>
  );
}
