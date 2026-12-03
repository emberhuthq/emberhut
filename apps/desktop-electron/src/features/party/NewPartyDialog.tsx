import { useEffect, useMemo, useState } from "react";
import type { PartiesPage, PartyModel, PartyPersona } from "@/api/types.ts";
import { Button, Chip, Dialog, DropdownMenu, Input, Select, Textarea, Icon } from "@/design-system/index.ts";

const TOKEN_CAPS = [
  { value: 50_000, label: "50k" },
  { value: 150_000, label: "150k" },
  { value: 500_000, label: "500k" },
  { value: 1_000_000, label: "1.0M" },
] as const;

export function estimateWorstCaseCost(maxTokens: number, cast: readonly { model: string }[], models: readonly PartyModel[]): number {
  if (models.length === 0) return 0;
  let maxRate = 0;
  const fallbackModel = models.reduce((best, m) => (m.in + m.out < best.in + best.out ? m : best), models[0]!);
  for (const p of cast) {
    const m = models.find((x) => x.id === p.model) ?? fallbackModel;
    const rate = 0.8 * m.in + 0.2 * m.out;
    if (rate > maxRate) maxRate = rate;
  }
  return (maxTokens * maxRate) / 1_000_000;
}

export interface NewPartyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roster: PartiesPage;
  onCreate: (req: {
    topic: string;
    personas: { name: string; role: string; model: string }[];
    maxTurns: number;
    maxTokens: number;
  }) => Promise<void>;
}

/** New Party creation sheet matching GPUI `ui/party/new_party.rs` (2–5 personas, presets, turns/token caps, cost estimator). */
export function NewPartyDialog({ open, onOpenChange, roster, onCreate }: NewPartyDialogProps) {
  const [topic, setTopic] = useState("");
  const [cast, setCast] = useState<PartyPersona[]>([]);
  const [maxTurns, setMaxTurns] = useState(roster.defaults.maxTurns || 12);
  const [maxTokens, setMaxTokens] = useState(roster.defaults.maxTokens || 150_000);
  const [editingIdx, setEditingIdx] = useState<number | "new" | null>(null);
  const [personaName, setPersonaName] = useState("");
  const [personaRole, setPersonaRole] = useState("");
  const [personaModel, setPersonaModel] = useState(roster.defaults.model || "claude-opus-4-5");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTopic("");
    setMaxTurns(roster.defaults.maxTurns || 12);
    setMaxTokens(roster.defaults.maxTokens || 150_000);
    const defaultIds = ["optimist", "skeptic", "engineer"];
    const seeded = defaultIds.map((id) => roster.presets.find((p) => p.id === id)).filter((p): p is PartyPersona => Boolean(p));
    setCast(seeded.length >= 2 ? seeded : roster.presets.slice(0, 3));
    setEditingIdx(null);
  }, [open, roster]);

  const castNames = useMemo(() => new Set(cast.map((c) => c.name.toLowerCase())), [cast]);
  const availablePresets = useMemo(() => roster.presets.filter((p) => !castNames.has(p.name.toLowerCase())), [roster.presets, castNames]);
  const availableRecent = useMemo(() => roster.recent.filter((p) => !castNames.has(p.name.toLowerCase())), [roster.recent, castNames]);

  const worstCaseCost = estimateWorstCaseCost(maxTokens, cast, roster.models);
  const canStart = !creating && topic.trim().length > 0 && cast.length >= 2 && cast.length <= 5;

  const openPersonaEditor = (idx: number | "new") => {
    if (idx === "new") {
      setPersonaName("");
      setPersonaRole("");
      setPersonaModel(roster.defaults.model || roster.models[0]?.id || "claude-opus-4-5");
    } else {
      const p = cast[idx];
      if (!p) return;
      setPersonaName(p.name);
      setPersonaRole(p.role);
      setPersonaModel(p.model);
    }
    setEditingIdx(idx);
  };

  const savePersona = () => {
    const cleanName = personaName.trim();
    if (!cleanName) return;
    const updated: PartyPersona = {
      id: editingIdx === "new" ? `custom-${Date.now()}` : (cast[editingIdx!]?.id ?? `custom-${Date.now()}`),
      name: cleanName,
      role: personaRole.trim(),
      model: personaModel,
    };
    if (editingIdx === "new") {
      setCast((prev) => [...prev, updated].slice(0, 5));
    } else if (typeof editingIdx === "number") {
      setCast((prev) => prev.map((p, i) => (i === editingIdx ? updated : p)));
    }
    setEditingIdx(null);
  };

  const submitParty = async () => {
    if (!canStart) return;
    setCreating(true);
    try {
      await onCreate({
        topic: topic.trim(),
        personas: cast.map((c) => ({ name: c.name, role: c.role, model: c.model })),
        maxTurns,
        maxTokens,
      });
      onOpenChange(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={editingIdx !== null ? "Persona" : "New party"}
      description={
        editingIdx !== null
          ? "Customize persona name, role, and model."
          : "Start a multi-persona conversation with configurable turn and token caps."
      }
      footer={
        editingIdx !== null ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditingIdx(null)}>
              Back
            </Button>
            <Button size="sm" variant="primary" disabled={!personaName.trim()} onClick={savePersona}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={creating}
              disabled={!canStart}
              onClick={() => {
                submitParty().catch(() => undefined);
              }}
            >
              Start
            </Button>
          </>
        )
      }
    >
      {editingIdx !== null ? (
        <div className="flex flex-col gap-3">
          <Input label="Name" value={personaName} onChange={(e) => setPersonaName(e.target.value)} placeholder="e.g. Security Auditor" />
          <Textarea
            label="Role"
            rows={4}
            value={personaRole}
            onChange={(e) => setPersonaRole(e.target.value)}
            placeholder="Perspective, priorities, and expertise"
          />
          <Select
            label="Model"
            value={personaModel}
            onChange={setPersonaModel}
            options={roster.models.map((m) => ({ value: m.id, label: m.name, description: m.note }))}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Textarea
            label="Topic"
            rows={3}
            maxRows={6}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="What should they talk about?"
          />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-[var(--eh-text)]">Cast · {cast.length} of 2 to 5</span>
              {cast.length < 5 && (
                <DropdownMenu
                  align="end"
                  aria-label="Add a persona"
                  trigger={({ toggle, ...aria }) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />}
                      onClick={toggle}
                      {...aria}
                    >
                      Add persona
                    </Button>
                  )}
                  items={[
                    ...availablePresets.map((p) => ({
                      id: `preset-${p.id}`,
                      label: `${p.name} · ${p.role.slice(0, 38)}`,
                      onSelect: () => setCast((prev) => [...prev, p].slice(0, 5)),
                    })),
                    ...availableRecent.map((p) => ({
                      id: `recent-${p.id}`,
                      label: `${p.name} (recent)`,
                      onSelect: () => setCast((prev) => [...prev, p].slice(0, 5)),
                    })),
                    {
                      id: "new-persona",
                      label: "New persona…",
                      icon: <Icon name="users" className="h-3.5 w-3.5" />,
                      onSelect: () => openPersonaEditor("new"),
                    },
                  ]}
                />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              {cast.map((p, idx) => {
                const modelLabel = roster.models.find((m) => m.id === p.model)?.name ?? p.model;
                return (
                  <div
                    key={`${p.id}-${idx}`}
                    className="flex items-start justify-between gap-2 rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5"
                  >
                    <button type="button" onClick={() => openPersonaEditor(idx)} className="min-w-0 flex-1 text-left">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--eh-text)]">
                        <span>{p.name}</span>
                        <span className="text-[11px] font-normal text-[var(--eh-text-faint)]">{modelLabel}</span>
                      </div>
                      <div className="line-clamp-2 text-[11.5px] text-[var(--eh-text-muted)]">{p.role}</div>
                    </button>
                    {cast.length > 2 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${p.name}`}
                        iconLeft={<Icon name="circle-minus" className="h-3.5 w-3.5" />}
                        onClick={() => setCast((prev) => prev.filter((_, i) => i !== idx))}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-[var(--eh-border-subtle)] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-[var(--eh-text)]">Up to {maxTurns} turns</span>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="secondary" disabled={maxTurns <= 2} onClick={() => setMaxTurns((t) => Math.max(2, t - 2))}>
                  -
                </Button>
                <Button size="sm" variant="secondary" disabled={maxTurns >= 60} onClick={() => setMaxTurns((t) => Math.min(60, t + 2))}>
                  +
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium text-[var(--eh-text)]">Token cap</span>
              <div className="flex flex-wrap gap-1.5">
                {TOKEN_CAPS.map((cap) => (
                  <Chip key={cap.value} label={cap.label} selected={maxTokens === cap.value} onClick={() => setMaxTokens(cap.value)} />
                ))}
              </div>
            </div>

            <div className="text-[11.5px] tabular-nums text-[var(--eh-text-faint)]">
              At most about ${worstCaseCost.toFixed(2)} at these caps
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
