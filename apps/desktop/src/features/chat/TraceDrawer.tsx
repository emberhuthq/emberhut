import { Drawer } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { TraceStepsList, formatTraceSummary } from "./TraceStepsList.tsx";

/** Slide-over drawer inspecting a message's tool steps, touched files, commands, and exits. */
export function TraceDrawer() {
  const store = useWorkspaceStoreApi();
  const drawer = useWorkspace((s) => s.traceDrawer);

  return (
    <Drawer
      open={Boolean(drawer)}
      onOpenChange={(next) => {
        if (!next) store.getState().closeTrace();
      }}
      title={drawer ? `Message #${drawer.messageId} Trace` : "Turn Trace"}
      subtitle={drawer?.trace ? formatTraceSummary(drawer.trace.summary) : undefined}
      widthPx={480}
    >
      {drawer?.loading && <p className="text-[13px] text-[var(--eh-text-muted)]">Loading turn trace…</p>}
      {drawer?.error && <p className="text-[13px] text-[var(--eh-danger)]">{drawer.error}</p>}
      {drawer?.trace && (
        <TraceStepsList
          steps={drawer.trace.steps}
          cut={drawer.trace.cut}
          sessionId={drawer.trace.session}
          onOpenSession={(sessionId) => {
            store.getState().closeTrace();
            store.getState().navigate({ kind: "session", sessionId });
          }}
        />
      )}
    </Drawer>
  );
}
