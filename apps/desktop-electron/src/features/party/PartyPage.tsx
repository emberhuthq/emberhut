import { Plus, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PartiesPage, Party } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, EmptyState, useToast } from "@/design-system/index.ts";
import { PREVIEW_PARTIES } from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { NewPartyDialog } from "./NewPartyDialog.tsx";
import { PartyRoomView } from "./PartyRoomView.tsx";

export interface PartyPageProps {
  partyId?: number;
}

const EMPTY_PARTIES_PAGE: PartiesPage = {
  parties: [],
  presets: [],
  recent: [],
  models: [],
  defaults: { maxTurns: 12, maxTokens: 32_000, model: "" },
};

/** Multi-agent Party list & room launcher matching GPUI `ui/party/`. */
export function PartyPage({ partyId }: PartyPageProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [roster, setRoster] = useState<PartiesPage>(() => (connectionMode === "preview" ? PREVIEW_PARTIES : EMPTY_PARTIES_PAGE));
  const [activeId, setActiveId] = useState<number | null>(partyId ?? null);
  const [newOpen, setNewOpen] = useState(false);

  useEffect(() => {
    if (partyId !== undefined) setActiveId(partyId);
  }, [partyId]);

  const loadParties = useCallback(async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setRoster(connectionMode === "preview" ? PREVIEW_PARTIES : EMPTY_PARTIES_PAGE);
      return;
    }
    try {
      const page = await client.listParties();
      setRoster(page);
    } catch (err) {
      pushToast({
        title: "Could not load parties",
        description: err instanceof Error ? err.message : "Request failed",
        tone: "danger",
      });
    }
  }, [connectionMode, pushToast, store]);

  useEffect(() => {
    loadParties().catch(() => undefined);
  }, [loadParties]);

  const activeParty = useMemo(
    () => (activeId !== null ? (roster.parties.find((p) => p.id === activeId) ?? null) : null),
    [roster.parties, activeId],
  );

  const handleCreate = async (req: {
    topic: string;
    personas: { name: string; role: string; model: string }[];
    maxTurns: number;
    maxTokens: number;
  }) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      const created: Party = {
        id: Math.max(10, ...roster.parties.map((p) => p.id)) + 1,
        title: req.topic.slice(0, 60),
        topic: req.topic,
        status: "running",
        why: null,
        personas: req.personas.map((p, i) => ({ id: `p${i + 1}`, ...p })),
        turns: 0,
        maxTurns: req.maxTurns,
        tokens: 0,
        maxTokens: req.maxTokens,
        cost: 0,
        created: new Date().toISOString(),
        updated: new Date().toISOString(),
        speaking: null,
        last: null,
      };
      setRoster((prev) => ({ ...prev, parties: [created, ...prev.parties] }));
      setActiveId(created.id);
      return;
    }
    const reply = await client.startParty(req);
    setRoster((prev) => ({ ...prev, parties: [reply.party, ...prev.parties.filter((p) => p.id !== reply.party.id)] }));
    setActiveId(reply.party.id);
  };

  const handleDelete = async (id: number) => {
    setRoster((prev) => ({ ...prev, parties: prev.parties.filter((p) => p.id !== id) }));
    const client = store.getState().getClient();
    if (client && connectionMode !== "preview") {
      await client.deleteParty(id).catch(() => undefined);
      await loadParties();
    } else {
      pushToast({ title: "Deleted party", tone: "info" });
    }
  };

  if (activeParty) {
    return (
      <PartyRoomView
        initialParty={activeParty}
        onBack={() => setActiveId(null)}
        onPartyUpdated={(updated) => {
          setRoster((prev) => ({
            ...prev,
            parties: prev.parties.map((p) => (p.id === updated.id ? updated : p)),
          }));
        }}
      />
    );
  }

  return (
    <div data-testid="party-page" className="flex flex-1 flex-col overflow-y-auto bg-[var(--eh-surface)] px-6 py-5">
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--eh-text)]">Party</h1>
            <p className="text-[12.5px] text-[var(--eh-text-muted)]">
              Multi-persona discussions with live turns, steering, and token/cost caps.
            </p>
          </div>
          <Button size="sm" variant="primary" iconLeft={<Plus className="h-3.5 w-3.5" />} onClick={() => setNewOpen(true)}>
            New party
          </Button>
        </div>

        {roster.parties.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5 text-[var(--eh-accent)]" />}
            title="AI personas talking to each other"
            description="Give two to five personas a topic and watch them debate tradeoffs while you jump in or steer."
            action={
              <Button size="sm" variant="primary" onClick={() => setNewOpen(true)}>
                New party
              </Button>
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {roster.parties.map((p) => (
              <Card key={p.id} interactive data-testid={`party-row-${p.id}`}>
                <CardBody className="flex items-start justify-between gap-3 py-3.5">
                  <button type="button" onClick={() => setActiveId(p.id)} className="flex min-w-0 flex-1 flex-col gap-1 text-left">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-bold text-[var(--eh-text)]">{p.title}</span>
                      <Badge tone={p.status === "running" ? "success" : p.status === "paused" ? "warn" : "neutral"} dot>
                        {p.status === "running" ? "Talking" : p.status}
                      </Badge>
                      <span className="text-[11.5px] tabular-nums text-[var(--eh-text-faint)]">
                        {p.cost < 0.01 && p.cost > 0 ? "<$0.01" : `$${p.cost.toFixed(2)}`}
                      </span>
                    </div>
                    <div className="text-[12px] text-[var(--eh-text-muted)]">{p.personas.map((x) => x.name).join(" · ")}</div>
                    {p.last && <div className="line-clamp-2 text-[12.5px] text-[var(--eh-text)]">{p.last}</div>}
                  </button>

                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${p.title}`}
                    iconLeft={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      handleDelete(p.id).catch(() => undefined);
                    }}
                  />
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>

      <NewPartyDialog open={newOpen} onOpenChange={setNewOpen} roster={roster} onCreate={handleCreate} />
    </div>
  );
}
