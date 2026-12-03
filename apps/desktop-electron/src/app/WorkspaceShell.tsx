import { SplitPane } from "@/design-system/index.ts";
import type { ThemePage } from "@/design-system/theme/types.ts";
import { FileViewerHost } from "@/features/fileViewer/FileViewerModal.tsx";
import { QuickNoteModal } from "@/features/quickNote/QuickNoteModal.tsx";
import { SpotlightDialog } from "@/features/shell/SpotlightDialog.tsx";
import { WorkspaceHeader } from "@/features/shell/WorkspaceHeader.tsx";
import { UpdateBanner } from "@/features/shell/UpdateBanner.tsx";
import { WorkspaceSidebar } from "@/features/shell/WorkspaceSidebar.tsx";
import type { HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { RouteOutlet } from "./RouteOutlet.tsx";

export interface WorkspaceShellProps {
  isMac: boolean;
  onStartHut: () => Promise<HutStatusSnapshot>;
  onStopHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onOpenExternal: (url: string) => void;
  onSyncServerTheme: (page: ThemePage) => void;
}

/** Primary desktop workspace container combining collapsible left sidebar, header, central router outlet, and Spotlight. */
export function WorkspaceShell({
  isMac,
  onStartHut,
  onStopHut,
  onMintLocalPairCode,
  onSaveSession,
  onOpenExternal,
  onSyncServerTheme,
}: WorkspaceShellProps) {
  const store = useWorkspaceStoreApi();
  const route = useWorkspace((s) => s.route);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspace((s) => s.sidebarWidth);

  return (
    <>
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
        <WorkspaceHeader isMac={isMac} />
        <UpdateBanner onOpenUpdatesPane={() => store.getState().navigate({ kind: "settings", pane: "updates" })} />
        <FileViewerHost>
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
        </FileViewerHost>
      </SplitPane>

      <SpotlightDialog isMac={isMac} />
      <QuickNoteModal />
    </>
  );
}
