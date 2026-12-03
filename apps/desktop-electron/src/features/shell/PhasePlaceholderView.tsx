import { ArrowLeft, Layers } from "lucide-react";
import { PHASE_ROUTE_META, type DesktopRoute } from "@/app/routes.ts";
import { Badge, Button, Card, EmptyState } from "@/design-system/index.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface PhasePlaceholderViewProps {
  route: DesktopRoute;
}

/** Clean placeholder surface for Phase 3 and Phase 4 routes so upcoming phases swap in with zero router conflicts. */
export function PhasePlaceholderView({ route }: PhasePlaceholderViewProps) {
  const store = useWorkspaceStoreApi();
  const meta = PHASE_ROUTE_META[route.kind];

  return (
    <div className="flex flex-1 flex-col items-center justify-center bg-[var(--eh-surface)] p-8">
      <Card elevated className="w-full max-w-[520px] p-6">
        <div className="mb-3 flex items-center justify-between">
          <Badge tone="info" variant="soft">
            Phase {meta.phase} Route
          </Badge>
          <span className="font-mono text-[11px] text-[var(--eh-text-faint)]">{route.kind}</span>
        </div>
        <EmptyState
          icon={<Layers className="h-5 w-5 text-[var(--eh-accent)]" />}
          title={meta.label}
          description={meta.summary}
          action={
            <Button
              size="sm"
              variant="primary"
              iconLeft={<ArrowLeft className="h-3.5 w-3.5" />}
              onClick={() => store.getState().selectRoom(store.getState().activeRoom)}
            >
              Return to Chat
            </Button>
          }
        />
      </Card>
    </div>
  );
}
