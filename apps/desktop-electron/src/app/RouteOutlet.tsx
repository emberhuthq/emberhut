import type { DesktopRoute } from "@/app/routes.ts";
import { ChatRoomView } from "@/features/chat/ChatRoomView.tsx";
import { DesignSystemGallery } from "@/features/gallery/DesignSystemGallery.tsx";
import { renderPhase3Route } from "@/features/phase3Routes.tsx";
import { renderPhase4Route } from "@/features/phase4Routes.tsx";
import { PhasePlaceholderView } from "@/features/shell/PhasePlaceholderView.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { ConnectScreen } from "./ConnectScreen.tsx";

export interface RouteOutletProps {
  route: DesktopRoute;
  isMac: boolean;
  onStartHut: () => Promise<
    ReturnType<ReturnType<typeof useWorkspaceStoreApi>["getState"]>["hutStatus"] extends infer T ? NonNullable<T> : never
  >;
  onStopHut: () => Promise<
    ReturnType<ReturnType<typeof useWorkspaceStoreApi>["getState"]>["hutStatus"] extends infer T ? NonNullable<T> : never
  >;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: import("@/shared/ipc.ts").SessionTokens) => Promise<void>;
  onOpenExternal: (url: string) => void;
  onSyncServerTheme: (page: import("@/design-system/theme/types.ts").ThemePage) => void;
}

/** Single central switch mapping every `DesktopRoute` so Phases 3 and 4 swap views in cleanly with zero conflicts. */
export function RouteOutlet({
  route,
  isMac,
  onStartHut,
  onStopHut,
  onMintLocalPairCode,
  onSaveSession,
  onOpenExternal,
  onSyncServerTheme,
}: RouteOutletProps) {
  const store = useWorkspaceStoreApi();
  const hutStatus = useWorkspace((s) => s.hutStatus);

  switch (route.kind) {
    case "room":
      return <ChatRoomView roomId={route.roomId} isMac={isMac} onOpenExternal={onOpenExternal} />;

    case "gallery":
      return <DesignSystemGallery />;

    case "connect":
      return (
        <ConnectScreen
          initialServerUrl={hutStatus?.url ?? "http://127.0.0.1:18990"}
          hutStatus={hutStatus}
          onStartHut={onStartHut}
          onStopHut={onStopHut}
          onMintLocalPairCode={onMintLocalPairCode}
          onSaveSession={onSaveSession}
          onStartOnboarding={() => store.getState().navigate({ kind: "onboarding" })}
          onConnected={(url, nextSession) => {
            store
              .getState()
              .connect({
                primaryUrl: url,
                accessToken: nextSession?.accessToken ?? null,
                session: nextSession,
                onThemePage: onSyncServerTheme,
              })
              .catch(() => undefined);
            store.getState().navigate({ kind: "room", roomId: 1 });
          }}
          onNavigateRoute={(appRoute) => {
            if (appRoute === "gallery") store.getState().navigate({ kind: "gallery" });
            else if (appRoute === "connect") store.getState().navigate({ kind: "connect" });
            else store.getState().navigate({ kind: "room", roomId: 1 });
          }}
        />
      );

    case "needs":
    case "tasks":
    case "task":
    case "sessions":
    case "session":
    case "approvals":
    case "approval":
      return renderPhase3Route(route, { isMac, onOpenExternal });

    default:
      return (
        renderPhase4Route(route, {
          isMac,
          onStartHut,
          onStopHut,
          onMintLocalPairCode,
          onSaveSession,
          onOpenExternal,
          onSyncServerTheme,
        }) ?? <PhasePlaceholderView route={route} />
      );
  }
}
