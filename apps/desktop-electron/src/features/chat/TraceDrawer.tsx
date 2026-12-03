import { CheckCircle2, FileText, Terminal, XCircle } from "lucide-react";
import { Badge, Drawer } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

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
      subtitle={
        drawer?.trace
          ? `${drawer.trace.summary.steps} steps · ${drawer.trace.summary.files} files · +${drawer.trace.summary.added}/-${drawer.trace.summary.removed}`
          : undefined
      }
      widthPx={480}
    >
      {drawer?.loading && <p className="text-[13px] text-[var(--eh-text-muted)]">Loading turn trace…</p>}
      {drawer?.error && <p className="text-[13px] text-[var(--eh-danger)]">{drawer.error}</p>}
      {drawer?.trace && (
        <div className="flex flex-col gap-2.5">
          {drawer.trace.steps.map((step) => (
            <div key={step.id} className="rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {step.status === "failed" ? (
                    <XCircle className="h-4 w-4 shrink-0 text-[var(--eh-danger)]" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--eh-success)]" />
                  )}
                  <span className="truncate text-[13px] font-medium text-[var(--eh-text)]">{step.label}</span>
                </div>
                <Badge tone="neutral" variant="soft">
                  {step.kind}
                </Badge>
              </div>

              {step.detail?.command && (
                <div className="mt-2 flex items-center gap-1.5 rounded-[7px] bg-[var(--eh-bg)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--eh-text)]">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
                  <span className="truncate">{step.detail.command}</span>
                  {typeof step.detail.exit === "number" && (
                    <Badge tone={step.detail.exit === 0 ? "success" : "danger"} variant="soft" className="ml-auto">
                      exit {step.detail.exit}
                    </Badge>
                  )}
                </div>
              )}

              {step.detail?.files && step.detail.files.length > 0 && (
                <div className="mt-2 flex flex-col gap-1">
                  {step.detail.files.map((f) => (
                    <div key={f.path} className="flex items-center gap-1.5 text-[11.5px] text-[var(--eh-text-muted)]">
                      <FileText className="h-3 w-3 shrink-0" />
                      <span className="truncate font-mono">{f.path}</span>
                      {(f.added || f.removed) && (
                        <span className="ml-auto font-mono text-[11px] tabular-nums">
                          +{f.added ?? 0} / -{f.removed ?? 0}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {step.detail?.output && (
                <pre className="mt-2 max-h-40 overflow-auto rounded-[7px] bg-[var(--eh-bg)] p-2 font-mono text-[11px] text-[var(--eh-text-muted)]">
                  {step.detail.output}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}
