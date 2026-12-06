import { useCallback, useEffect, useMemo, useState } from "react";
import type { MachinesPage } from "@/api/types.ts";
import { Button, EmptyState, Icon } from "@/design-system/index.ts";
import { PREVIEW_MACHINES } from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { AddHutDialog } from "./AddHutDialog.tsx";
import { HutCard } from "./HutCard.tsx";

/** Huts & Machines page with live 10s telemetry polling and Add Hut modal. */
export function HutsPage() {
  const store = useWorkspaceStoreApi();
  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [page, setPage] = useState<MachinesPage | null>(() => (connectionMode === "preview" ? PREVIEW_MACHINES : null));
  const [problem, setProblem] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const loadMachines = useCallback(async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setPage(connectionMode === "preview" ? PREVIEW_MACHINES : null);
      setProblem(null);
      return;
    }
    try {
      const next = await client.listMachines(undefined, { history: true });
      setPage(next);
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Couldn't read the huts");
    }
  }, [connectionMode, store]);

  useEffect(() => {
    loadMachines().catch(() => undefined);
    if (connectionMode === "preview") return undefined;
    const id = setInterval(() => {
      loadMachines().catch(() => undefined);
    }, 10_000);
    return () => clearInterval(id);
  }, [loadMachines, connectionMode]);

  const accounts = useMemo(() => (Array.isArray(state?.accounts) ? state.accounts : []), [state?.accounts]);
  const machines = Array.isArray(page?.machines) ? page.machines : [];
  const asleepCount = machines.filter((m) => m.state === "offline").length;

  return (
    <div data-testid="huts-page" className="flex flex-1 flex-col overflow-y-auto bg-[var(--eh-surface)] px-6 py-5">
      <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--eh-text)]">Huts</h1>
            <p className="text-[12.5px] text-[var(--eh-text-muted)]">
              {machines.length === 1 ? "1 hut" : `${machines.length} huts`}
              {asleepCount > 0 ? ` · ${asleepCount} asleep` : ""}
              {connectionMode !== "preview" ? " · live telemetry every 10s" : " · preview telemetry"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
              onClick={() => {
                loadMachines().catch(() => undefined);
              }}
            >
              Refresh
            </Button>
            <Button size="sm" variant="primary" iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />} onClick={() => setAddOpen(true)}>
              Add a hut
            </Button>
          </div>
        </div>

        {!page && !problem ? (
          <div className="flex items-center gap-2 text-[13px] text-[var(--eh-text-muted)]">
            <Icon name="refresh" className="h-4 w-4 animate-spin" />
            <span>Looking at your huts…</span>
          </div>
        ) : machines.length === 0 ? (
          <EmptyState
            icon={<Icon name="server" className="h-5 w-5 text-[var(--eh-accent)]" />}
            title="No huts have reported yet"
            description={problem ?? "Add your workstation or a remote Linux/macOS host to run sessions anywhere."}
            action={
              <Button size="sm" variant="primary" onClick={() => setAddOpen(true)}>
                Add a hut
              </Button>
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            {machines.map((machine, idx) => {
              const onMachine = accounts.filter((a) => (a.machine ?? "runner") === machine.id);
              return <HutCard key={machine.id} machine={machine} accounts={onMachine} defaultDetailsOpen={idx === 0} />;
            })}
          </div>
        )}

        {problem && page && (
          <div className="rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12px] text-[var(--eh-danger-text)]">{problem}</div>
        )}

        <button
          type="button"
          onClick={() => store.getState().navigate({ kind: "jobs" })}
          className="flex items-center justify-between rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-4 py-3 text-left transition-colors hover:bg-[var(--eh-hover)]"
        >
          <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--eh-text)]">
            <Icon name="activity" className="h-4 w-4 text-[var(--eh-accent)]" />
            <span>Background jobs &amp; detached units</span>
          </span>
          <span className="text-[12px] text-[var(--eh-text-muted)]">Open Working Jobs →</span>
        </button>
      </div>

      <AddHutDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onJoined={() => {
          loadMachines().catch(() => undefined);
        }}
      />
    </div>
  );
}
