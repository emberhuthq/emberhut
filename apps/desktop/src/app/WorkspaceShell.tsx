import { SplitPane } from "@/design-system/index.ts";
import type { ThemePage } from "@/design-system/theme/types.ts";
import { FileViewerHost } from "@/features/fileViewer/FileViewerModal.tsx";
import { QuickNoteModal } from "@/features/quickNote/QuickNoteModal.tsx";
import { SpotlightDialog } from "@/features/shell/SpotlightDialog.tsx";
import { WorkspaceHeader } from "@/features/shell/WorkspaceHeader.tsx";
import { UpdateBanner } from "@/features/shell/UpdateBanner.tsx";
import { WorkspaceSidebar } from "@/features/shell/WorkspaceSidebar.tsx";
import { listSidebarRooms } from "@/features/shell/sidebarRooms.ts";
import type { HutStatusSnapshot, PlatformInfo, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { RouteErrorBoundary } from "./RouteErrorBoundary.tsx";
import { RouteOutlet } from "./RouteOutlet.tsx";
import { routeKey, routeTitle } from "./routes.ts";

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

/** Primary desktop workspace container combining collapsible left sidebar, unified 40px header, central router outlet, and Spotlight. */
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
  const state = useWorkspace((s) => s.state);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspace((s) => s.sidebarWidth);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const handleBackToMain = () => {
    const st = store.getState().state;
    const { mainRoom } = listSidebarRooms(st?.rooms ?? [], st?.agents);
    store.getState().selectRoom(mainRoom?.id ?? 1);
  };

  return (
    <div
      data-testid="workspace-shell"
      data-connection-mode={connectionMode}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]"
    >
      <SplitPane
        side="left"
        widthPx={sidebarWidth}
        onWidthChange={(w) => store.getState().setSidebarWidth(w)}
        minPx={190}
        maxPx={420}
        defaultPx={260}
        minOtherPx={420}
        collapsed={!sidebarOpen}
        paneLabel="Resize workspace sidebar"
        pane={<WorkspaceSidebar isMac={isMac} />}
        className="flex-1 bg-[var(--eh-surface)]"
        contentClassName="bg-[var(--eh-surface)]"
      >
        <WorkspaceHeader isMac={isMac} platform={platform} onMinimize={onMinimize} onToggleMaximize={onToggleMaximize} onClose={onClose} />
        <UpdateBanner onOpenUpdatesPane={() => store.getState().navigate({ kind: "settings", pane: "updates" })} />
        <FileViewerHost>
          <RouteErrorBoundary key={routeKey(route)} routeLabel={routeTitle(route, state)} onBackToMain={handleBackToMain}>
            <RouteOutlet
              route={route}
              isMac={isMac}
              onStartHut={onStartHut}
              onStopHut={onStopHut}
              onMintLocalPairCode={onMintLocalPairCode}
              onSaveSession={onSaveSession}
              onOpenExternal={onOpenExternal}
              onSyncServerTheme={onSyncServerTheme}
            />
          </RouteErrorBoundary>
        </FileViewerHost>
      </SplitPane>

      <SpotlightDialog isMac={isMac} devToolsEnabled={devToolsEnabled} />
      <QuickNoteModal />
    </div>
  );
}
