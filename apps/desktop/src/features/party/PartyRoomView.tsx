import { useEffect, useRef, useState } from "react";
import type { Party, PartyColor, PartyMessage } from "@/api/types.ts";
import { ActivityLoader, Badge, Button, Card, CardBody, SegmentedControl, Textarea, cn, useToast, Icon } from "@/design-system/index.ts";
import { PREVIEW_PARTY_MESSAGES } from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

function personaAccentVar(color: PartyColor | "" | undefined, index: number): string {
  switch (color) {
    case "blue":
      return "var(--eh-info)";
    case "green":
      return "var(--eh-success)";
    case "orange":
      return "var(--eh-warn)";
    case "purple":
      return "var(--eh-goal-4)";
    case "pink":
      return "var(--eh-goal-6)";
    default:
      return `var(--eh-goal-${(index % 7) + 1})`;
  }
}

export interface PartyRoomViewProps {
  initialParty: Party;
  onBack: () => void;
  onPartyUpdated: (party: Party) => void;
}

/** Live multi-persona Party room transcript and controls. */
export function PartyRoomView({ initialParty, onBack, onPartyUpdated }: PartyRoomViewProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const [party, setParty] = useState<Party>(initialParty);
  const [messages, setMessages] = useState<PartyMessage[]>(() =>
    connectionMode === "preview" ? [...(PREVIEW_PARTY_MESSAGES[initialParty.id] ?? [])] : [],
  );
  const [inputMode, setInputMode] = useState<"say" | "steer">("say");
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setParty(initialParty);
  }, [initialParty]);

  useEffect(() => {
    if (connectionMode === "preview") {
      setMessages([...(PREVIEW_PARTY_MESSAGES[initialParty.id] ?? [])]);
    } else {
      setMessages([]);
    }
  }, [connectionMode, initialParty.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, party.speaking?.text]);

  // Follow live SSE stream when connected to server
  useEffect(() => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") return undefined;

    const controller = new AbortController();
    client
      .followPartyLive({
        partyId: initialParty.id,
        signal: controller.signal,
        onError: (_status, msg) => setProblem(msg),
        onEvent: (evt) => {
          setProblem(null);
          if (evt.type === "snapshot") {
            if (evt.party) {
              setParty(evt.party);
              onPartyUpdated(evt.party);
            }
            setMessages(evt.messages);
          } else if (evt.type === "party" && evt.party) {
            setParty(evt.party);
            onPartyUpdated(evt.party);
          } else if (evt.type === "message") {
            setMessages((prev) => (prev.some((m) => m.id === evt.message.id) ? prev : [...prev, evt.message]));
            if (evt.message.kind === "turn") {
              setParty((p) => (p.speaking?.who === evt.message.who ? { ...p, speaking: null } : p));
            }
          } else if (evt.type === "speaking") {
            setParty((p) => ({ ...p, speaking: evt.speaking }));
          }
        },
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [initialParty.id, connectionMode, onPartyUpdated, store]);

  const sendControl = async (action: "pause" | "resume" | "stop") => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setParty((prev) => {
        const next: Party = {
          ...prev,
          status: action === "pause" ? "paused" : action === "stop" ? "stopped" : "running",
          why: action === "pause" ? "Paused by you" : action === "stop" ? "Stopped early" : null,
          maxTurns: action === "resume" && (prev.status === "done" || prev.status === "stopped") ? prev.maxTurns + 10 : prev.maxTurns,
        };
        onPartyUpdated(next);
        return next;
      });
      return;
    }

    try {
      const reply =
        action === "pause"
          ? await client.pauseParty(party.id)
          : action === "resume"
            ? await client.resumeParty(party.id)
            : await client.stopParty(party.id);
      if (reply.party) {
        setParty(reply.party);
        onPartyUpdated(reply.party);
      }
    } catch (err) {
      pushToast({ title: "Party action failed", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    }
  };

  const handleSend = async () => {
    const clean = draft.trim();
    if (!clean || sending) return;
    setSending(true);
    setDraft("");

    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      const userMsg: PartyMessage = {
        id: Date.now(),
        party: party.id,
        who: "owner",
        name: "You",
        kind: inputMode,
        text: clean,
        model: null,
        tokens: 0,
        cost: 0,
        cut: false,
        at: new Date().toISOString(),
      };
      const speaker = party.personas[messages.length % Math.max(1, party.personas.length)];
      const replyMsg: PartyMessage | null = speaker
        ? {
            id: Date.now() + 1,
            party: party.id,
            who: speaker.id,
            name: speaker.name,
            kind: "turn",
            text:
              inputMode === "steer"
                ? `Re-centering on your direction: "${clean}". Keeping memory & UX tradeoffs explicit.`
                : `Responding directly to "${clean}": that preserves single-window simplicity while keeping controls accessible.`,
            model: speaker.model,
            tokens: 1850,
            cost: 0.02,
            cut: false,
            at: new Date().toISOString(),
          }
        : null;
      setMessages((prev) => [...prev, userMsg, ...(replyMsg ? [replyMsg] : [])]);
      setParty((prev) => ({
        ...prev,
        turns: prev.turns + (replyMsg ? 1 : 0),
        tokens: prev.tokens + (replyMsg?.tokens ?? 0),
        cost: prev.cost + (replyMsg?.cost ?? 0),
        status: "running",
      }));
      setSending(false);
      return;
    }

    try {
      const reply = await client.sayInParty(party.id, clean, inputMode);
      if (reply.party) {
        setParty(reply.party);
        onPartyUpdated(reply.party);
      }
    } catch (err) {
      setDraft(clean);
      setProblem(err instanceof Error ? err.message : "Failed to send");
    } finally {
      setSending(false);
    }
  };

  return (
    <div data-testid="party-room-view" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--eh-surface)]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--eh-border-subtle)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="ghost" iconLeft={<Icon name="chevron-left" className="h-4 w-4" />} onClick={onBack}>
            Parties
          </Button>
          <h2 className="truncate text-[14px] font-bold text-[var(--eh-text)]">{party.title}</h2>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {party.status === "running" && (
            <>
              <Button
                size="sm"
                variant="secondary"
                iconLeft={<Icon name="pause" className="h-3.5 w-3.5" />}
                onClick={() => {
                  sendControl("pause").catch(() => undefined);
                }}
              >
                Pause
              </Button>
              <Button
                size="sm"
                variant="danger"
                iconLeft={<Icon name="square" className="h-3 w-3" />}
                onClick={() => {
                  sendControl("stop").catch(() => undefined);
                }}
              >
                Stop
              </Button>
            </>
          )}
          {party.status === "paused" && (
            <>
              <Button
                size="sm"
                variant="primary"
                iconLeft={<Icon name="play" className="h-3.5 w-3.5" />}
                onClick={() => {
                  sendControl("resume").catch(() => undefined);
                }}
              >
                Resume
              </Button>
              <Button
                size="sm"
                variant="danger"
                iconLeft={<Icon name="square" className="h-3 w-3" />}
                onClick={() => {
                  sendControl("stop").catch(() => undefined);
                }}
              >
                Stop
              </Button>
            </>
          )}
          {(party.status === "done" || party.status === "stopped") && (
            <Button
              size="sm"
              variant="primary"
              iconLeft={<Icon name="play" className="h-3.5 w-3.5" />}
              onClick={() => {
                sendControl("resume").catch(() => undefined);
              }}
            >
              Continue (+10 turns)
            </Button>
          )}
        </div>
      </div>

      {/* Transcript */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-3.5">
          {/* Topic + Cast Roster */}
          <Card>
            <CardBody className="flex flex-col gap-2.5 py-3">
              <div className="text-[13px] font-medium text-[var(--eh-text)]">{party.topic}</div>
              <div className="grid grid-cols-1 gap-2 border-t border-[var(--eh-border-subtle)] pt-2.5 sm:grid-cols-2">
                {party.personas.map((p, idx) => (
                  <div key={p.id} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: personaAccentVar(p.color, idx) }}
                      className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                    />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[var(--eh-text)]">{p.name}</div>
                      <div className="line-clamp-2 text-[11.5px] text-[var(--eh-text-muted)]">{p.role}</div>
                      <div className="text-[10.5px] text-[var(--eh-text-faint)]">{p.model}</div>
                    </div>
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>

          {messages.map((msg) => {
            if (msg.kind === "steer") {
              return (
                <div key={msg.id} className="flex justify-center">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--eh-accent-soft)] px-3 py-1 text-[12px] font-medium text-[var(--eh-accent)]">
                    <Icon name="wand-sparkles" className="h-3.5 w-3.5" />
                    <span>Steered: {msg.text}</span>
                  </span>
                </div>
              );
            }
            if (msg.kind === "say") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-[14px] bg-[var(--eh-bubble-mine)] px-3.5 py-2.5 text-[13.5px] text-[var(--eh-on-bubble-mine)]">
                    {msg.text}
                  </div>
                </div>
              );
            }

            const pIdx = party.personas.findIndex((p) => p.id === msg.who || p.name === msg.name);
            const persona = pIdx >= 0 ? party.personas[pIdx] : undefined;
            const color = personaAccentVar(persona?.color, Math.max(0, pIdx));

            return (
              <div key={msg.id} className="flex items-start gap-2.5">
                <div
                  style={{ borderColor: color, color }}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-[var(--eh-surface-raised)] text-[11.5px] font-bold"
                >
                  {msg.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="mb-0.5 flex items-center gap-2 text-[12px]">
                    <span className="font-semibold text-[var(--eh-text)]">{msg.name}</span>
                    {msg.model && <span className="text-[11px] text-[var(--eh-text-faint)]">{msg.model}</span>}
                  </div>
                  <div className="rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--eh-text)]">
                    {msg.text}
                    {msg.cut ? " —" : ""}
                  </div>
                </div>
              </div>
            );
          })}

          {party.speaking &&
            (() => {
              const spIdx = party.personas.findIndex((p) => p.id === party.speaking?.who || p.name === party.speaking?.name);
              const spPersona = spIdx >= 0 ? party.personas[spIdx] : undefined;
              const spColor = personaAccentVar(spPersona?.color, Math.max(0, spIdx));
              const hasSpeechText = Boolean(party.speaking.text);
              return (
                <div className="flex items-start gap-2.5">
                  <div
                    style={{ borderColor: spColor, color: spColor }}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-[var(--eh-surface-raised)] text-[11.5px] font-bold"
                  >
                    {party.speaking.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-0.5 flex items-center gap-2 text-[12px]">
                      <span className="font-semibold text-[var(--eh-text)]">{party.speaking.name}</span>
                      {hasSpeechText && <ActivityLoader size="sm" label="Speaking…" data-testid="party-activity-loader" />}
                    </div>
                    <div
                      className={cn(
                        "rounded-[12px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3.5 py-2.5 text-[13.5px] leading-relaxed",
                        hasSpeechText ? "text-[var(--eh-text)]" : "text-[var(--eh-text-muted)]",
                      )}
                    >
                      {hasSpeechText ? (
                        party.speaking.text
                      ) : (
                        <ActivityLoader size="sm" label="Thinking…" data-testid="party-activity-loader" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

          <div ref={endRef} />
        </div>
      </div>

      {/* Footer Caps + Composer */}
      <div className="shrink-0 border-t border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-5 py-3">
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] tabular-nums text-[var(--eh-text-muted)]">
            <span className="flex items-center gap-2">
              <Badge tone={party.status === "running" ? "success" : party.status === "paused" ? "warn" : "neutral"} dot>
                {party.status === "running" ? "Talking" : party.status}
              </Badge>
              <span>
                Turn {party.turns} of {party.maxTurns} · {party.tokens.toLocaleString()} of {party.maxTokens.toLocaleString()} tokens · $
                {party.cost.toFixed(2)}
              </span>
              <button
                type="button"
                className="rounded border border-[var(--eh-border)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--eh-text)] hover:bg-[var(--eh-hover)]"
                onClick={() => {
                  const nextMax = party.maxTurns + 10;
                  const client = store.getState().getClient();
                  if (!client || connectionMode === "preview") {
                    const updated = { ...party, maxTurns: nextMax };
                    setParty(updated);
                    onPartyUpdated(updated);
                    return;
                  }
                  client
                    .setPartyCaps(party.id, { maxTurns: nextMax })
                    .then((res) => {
                      if (res.party) {
                        setParty(res.party);
                        onPartyUpdated(res.party);
                      }
                    })
                    .catch((err) => {
                      pushToast({
                        title: "Could not raise cap",
                        description: err instanceof Error ? err.message : "Error",
                        tone: "danger",
                      });
                    });
                }}
              >
                +10 turns
              </button>
            </span>
            {party.why && <span className="text-[var(--eh-text-faint)]">{party.why}</span>}
          </div>

          {problem && <div className="text-[12px] text-[var(--eh-warn)]">{problem}</div>}

          <div className="flex items-end gap-2">
            <SegmentedControl
              aria-label="Party composer mode"
              size="sm"
              value={inputMode}
              onChange={setInputMode}
              options={[
                { value: "say", label: "Say", icon: <Icon name="message-text" className="h-3.5 w-3.5" /> },
                { value: "steer", label: "Steer", icon: <Icon name="wand-sparkles" className="h-3.5 w-3.5" /> },
              ]}
            />
            <Textarea
              rows={1}
              maxRows={5}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onSubmitEnter={() => {
                handleSend().catch(() => undefined);
              }}
              placeholder={inputMode === "say" ? "Jump in, or name someone to ask them" : "Steer them, e.g. now argue the other side"}
            />
            <Button
              size="md"
              variant="primary"
              loading={sending}
              disabled={!draft.trim()}
              aria-label="Send to party"
              iconLeft={<Icon name="arrow-up" className="h-4 w-4" />}
              onClick={() => {
                handleSend().catch(() => undefined);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
