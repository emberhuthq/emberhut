import { ArrowLeft, Info } from "lucide-react";
import { routeTitle } from "@/app/routes.ts";
import { Badge, IconButton } from "@/design-system/index.ts";
import { RuntimeCapsule } from "@/features/chat/RuntimeCapsule.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { ThemePopover } from "./ThemePopover.tsx";

function goalDotColor(goal: number | null | undefined): string {
  if (!goal || goal < 1) return "var(--eh-text-faint)";
  const idx = ((goal - 1) % 7) + 1;
  return `var(--eh-goal-${idx})`;
}

export interface WorkspaceHeaderProps {
  isMac: boolean;
}

/** 48px room/page header housing room status, RuntimeCapsule, node link button, and theme sync popover. */
export function WorkspaceHeader({ isMac }: WorkspaceHeaderProps) {
  const store = useWorkspaceStoreApi();
  const route = useWorkspace((s) => s.route);
  const canGoBack = useWorkspace((s) => s.history.length > 0);
  const state = useWorkspace((s) => s.state);
  const activeRoom = useWorkspace((s) => s.activeRoom);
  const liveTurn = useWorkspace((s) => s.liveTurn);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const isRoom = route.kind === "room";
  const room = state?.rooms?.find((r) => r.id === activeRoom) ?? state?.rooms?.[0];
  const isWorking = Boolean(liveTurn || (state?.room === activeRoom && state.busy));
  const titleText = isRoom ? (room?.name ?? `Room #${activeRoom}`) : routeTitle(route, state);

  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-4">
      <div className="flex min-w-0 items-center gap-2">
        {canGoBack && (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Back"
            tooltip={`Back (${isMac ? "⌘[" : "Ctrl+["})`}
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={() => store.getState().goBack()}
          />
        )}
        <span
          aria-hidden="true"
          style={{ backgroundColor: isRoom ? goalDotColor(room?.goal) : "var(--eh-accent)" }}
          className="h-2.5 w-2.5 shrink-0 rounded-full"
        />
        <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--eh-text)]">{titleText}</h2>

        {isRoom ? (
          <Badge tone={isWorking ? "info" : connectionMode === "preview" ? "neutral" : "success"} dot>
            {isWorking ? "Working" : connectionMode === "preview" ? "Preview" : "SSE v3 Live"}
          </Badge>
        ) : (
          <Badge tone={connectionMode === "preview" ? "neutral" : "success"} dot>
            {connectionMode === "preview" ? "Preview" : "Live"}
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {isRoom && <RuntimeCapsule roomId={activeRoom} isMac={isMac} />}
        <IconButton
          size="sm"
          variant="ghost"
          aria-label="Room node card & links"
          tooltip="Node card & links"
          icon={<Info className="h-3.5 w-3.5" />}
          onClick={() => store.getState().navigate({ kind: "nodeDetails", roomId: activeRoom })}
        />
        <ThemePopover />
      </div>
    </div>
  );
}
