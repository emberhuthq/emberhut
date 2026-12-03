import { ArrowLeftRight, ArrowRight, Layers, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { LinkKind, NodeCard, NodeLink } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, Chip, Input, Textarea, cn, useToast } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const CARD_MAX_CHARS = 1500;

function directionArrow(dir: NodeLink["direction"]): string {
  if (dir === "outgoing") return "→";
  if (dir === "incoming") return "←";
  return "↔";
}

export interface NodeDetailsViewProps {
  roomId: number;
}

/** Distilled Node Card and Sideways Links view matching GPUI `ui/chat/node_details.rs`. */
export function NodeDetailsView({ roomId }: NodeDetailsViewProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const serverCard = state?.nodeCard && state.nodeCard.room === roomId ? state.nodeCard : null;
  const links = useMemo(() => (state?.nodeLinks ?? []).filter((l) => l.from === roomId || l.to === roomId), [state?.nodeLinks, roomId]);

  const [summary, setSummary] = useState(serverCard?.summary ?? "");
  const [savingCard, setSavingCard] = useState(false);
  const [busyLink, setBusyLink] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<number | null>(null);
  const [linkKind, setLinkKind] = useState<LinkKind>("depends_on");
  const [linkNote, setLinkNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setSummary(serverCard?.summary ?? "");
  }, [roomId, serverCard?.summary]);

  useEffect(() => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") return;
    let cancelled = false;
    setProblem(null);
    Promise.all([client.roomCard(roomId), client.roomLinks(roomId)])
      .then(([cardRes, linksRes]) => {
        if (cancelled) return;
        store.setState((prev) =>
          prev.state
            ? {
                state: {
                  ...prev.state,
                  nodeCard: cardRes.card ?? null,
                  nodeLinks: linksRes.links ?? [],
                },
              }
            : prev,
        );
        setSummary(cardRes.card?.summary ?? "");
      })
      .catch((err) => {
        if (!cancelled) {
          setProblem(err instanceof Error ? err.message : "Could not load node details");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [connectionMode, roomId, store]);

  const targets = useMemo(() => {
    const rooms = (state?.rooms ?? []).filter((r) => r.id !== roomId && r.active);
    return rooms.slice(0, 8);
  }, [state?.rooms, roomId]);

  const effectiveTarget = selectedTarget ?? targets[0]?.id ?? null;
  const charCount = summary.length;
  const trimmedCard = summary.trim();
  const roomName = state?.rooms?.find((r) => r.id === roomId)?.name ?? `Room #${roomId}`;

  const saveCard = async () => {
    if (!trimmedCard) {
      setProblem("Card summary cannot be empty.");
      return;
    }
    if (charCount > CARD_MAX_CHARS) {
      setProblem("Card summary exceeds 1500 characters.");
      return;
    }
    setProblem(null);
    setSavingCard(true);
    try {
      const client = store.getState().getClient();
      if (!client || connectionMode === "preview") {
        const nextCard: NodeCard = { room: roomId, summary: trimmedCard, updatedAt: new Date().toISOString() };
        store.setState((prev) => (prev.state ? { state: { ...prev.state, nodeCard: nextCard } } : prev));
        pushToast({ title: "Saved node card", tone: "success" });
      } else {
        const updated = await client.setRoomCard(roomId, { summary: trimmedCard });
        store.setState((prev) => (prev.state ? { state: { ...prev.state, nodeCard: updated } } : prev));
        await store.getState().refreshRoomState(roomId);
        pushToast({ title: "Saved node card", tone: "success" });
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Failed to save node card");
    } finally {
      setSavingCard(false);
    }
  };

  const addLink = async () => {
    if (!effectiveTarget) return;
    setProblem(null);
    setBusyLink(true);
    try {
      const client = store.getState().getClient();
      const targetName = targets.find((t) => t.id === effectiveTarget)?.name ?? `Room #${effectiveTarget}`;
      if (!client || connectionMode === "preview") {
        const created: NodeLink = {
          id: Date.now(),
          from: roomId,
          to: effectiveTarget,
          peer: effectiveTarget,
          peerName: targetName,
          kind: linkKind,
          direction: "outgoing",
          note: linkNote.trim() || null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        store.setState((prev) => (prev.state ? { state: { ...prev.state, nodeLinks: [...(prev.state.nodeLinks ?? []), created] } } : prev));
      } else {
        const reply = await client.setRoomLink(roomId, {
          to: effectiveTarget,
          kind: linkKind,
          ...(linkNote.trim() ? { note: linkNote.trim() } : {}),
        });
        store.setState((prev) =>
          prev.state
            ? {
                state: {
                  ...prev.state,
                  nodeLinks: [...(prev.state.nodeLinks ?? []).filter((l) => l.id !== reply.link.id), reply.link],
                },
              }
            : prev,
        );
        await store.getState().refreshRoomState(roomId);
      }
      setLinkNote("");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Failed to create link");
    } finally {
      setBusyLink(false);
    }
  };

  const dropLink = async (linkId: number) => {
    setProblem(null);
    setBusyLink(true);
    try {
      const client = store.getState().getClient();
      if (client && connectionMode !== "preview") {
        await client.dropRoomLink(roomId, linkId);
        await store.getState().refreshRoomState(roomId);
      }
      store.setState((prev) =>
        prev.state ? { state: { ...prev.state, nodeLinks: (prev.state.nodeLinks ?? []).filter((l) => l.id !== linkId) } } : prev,
      );
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Failed to remove link");
    } finally {
      setBusyLink(false);
    }
  };

  return (
    <div data-testid="node-details-page" className="flex flex-1 flex-col overflow-y-auto bg-[var(--eh-surface)] px-6 py-5">
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-[var(--eh-accent)]" />
            <div>
              <h1 className="text-[19px] font-bold tracking-[-0.02em] text-[var(--eh-text)]">{roomName} · Node card &amp; links</h1>
              <p className="text-[12.5px] text-[var(--eh-text-muted)]">
                Distill current goals, interfaces, and sideways dependencies across rooms.
              </p>
            </div>
          </div>
        </div>

        {problem && (
          <div className="rounded-[9px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12.5px] text-[var(--eh-danger-text)]">{problem}</div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Node card</CardTitle>
            <span
              className={cn(
                "font-mono text-[11.5px] tabular-nums",
                charCount > CARD_MAX_CHARS ? "text-[var(--eh-danger)]" : "text-[var(--eh-text-faint)]",
              )}
            >
              {charCount} / {CARD_MAX_CHARS}
            </span>
          </CardHeader>
          <CardBody className="flex flex-col gap-3">
            <Textarea
              rows={4}
              maxRows={8}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Distill goal, current state, key decisions, and promised interfaces…"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[var(--eh-text-muted)]">Shared across ancestors and sideways links.</span>
              <Button
                size="sm"
                variant="primary"
                loading={savingCard}
                disabled={savingCard || !trimmedCard || charCount > CARD_MAX_CHARS}
                onClick={() => {
                  saveCard().catch(() => undefined);
                }}
              >
                {savingCard ? "Saving…" : "Save card"}
              </Button>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sideways links</CardTitle>
            <Badge tone="neutral">{links.length}</Badge>
          </CardHeader>
          <CardBody className="flex flex-col gap-3">
            {links.length === 0 ? (
              <p className="text-[13px] text-[var(--eh-text-muted)]">No sideways links yet.</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {links.map((link) => (
                  <div
                    key={link.id}
                    className="flex items-center justify-between gap-2 rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => store.getState().selectRoom(link.peer)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <Badge tone="accent" variant="soft">
                        {link.kind} {directionArrow(link.direction)}
                      </Badge>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--eh-text)]">{link.peerName}</div>
                        {link.note && <div className="truncate text-[11.5px] text-[var(--eh-text-muted)]">{link.note}</div>}
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-faint)]" />
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyLink}
                      aria-label={`Remove link to ${link.peerName}`}
                      iconLeft={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => {
                        dropLink(link.id).catch(() => undefined);
                      }}
                    />
                  </div>
                ))}
              </div>
            )}

            {targets.length > 0 && (
              <div className="flex flex-col gap-3 border-t border-[var(--eh-border-subtle)] pt-3">
                <div className="text-[12px] font-semibold text-[var(--eh-text)]">Add sideways link</div>
                <div className="flex flex-wrap gap-1.5">
                  {targets.map((t) => (
                    <Chip key={t.id} label={t.name} selected={effectiveTarget === t.id} onClick={() => setSelectedTarget(t.id)} />
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: "depends_on", label: "Depends on" },
                      { id: "informs", label: "Informs" },
                      { id: "relates_to", label: "Relates to" },
                    ] as const
                  ).map((k) => (
                    <Chip
                      key={k.id}
                      label={k.label}
                      leading={<ArrowLeftRight className="h-3 w-3" />}
                      selected={linkKind === k.id}
                      onClick={() => setLinkKind(k.id)}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={linkNote}
                    onChange={(e) => setLinkNote(e.target.value)}
                    placeholder="Optional link note (e.g. schema handoff)"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addLink().catch(() => undefined);
                      }
                    }}
                  />
                  <Button
                    size="md"
                    variant="secondary"
                    disabled={busyLink || !effectiveTarget}
                    iconLeft={<Plus className="h-3.5 w-3.5" />}
                    onClick={() => {
                      addLink().catch(() => undefined);
                    }}
                  >
                    Link node
                  </Button>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
