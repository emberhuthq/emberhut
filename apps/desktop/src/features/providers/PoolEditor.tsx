import { useEffect, useState } from "react";
import type { PoolMemberView, PoolMemberWrite, PoolView, ProviderDriver, ProviderInstance, ProvidersPage } from "@/api/types.ts";
import { Badge, Button, Card, Dialog, Input, Select, Switch, useToast, type BadgeTone } from "@/design-system/index.ts";
import { ProviderBadge } from "./ProviderBadge.tsx";
import {
  loadFailoverHistory,
  loadMoreFailoverHistory,
  loadPools,
  memberWrites,
  removePool,
  savePool,
  togglePoolEnabled,
  usePools,
} from "./poolsStore.ts";
import type { ProvidersSource } from "./providersStore.ts";
import "./providerEditor.css";

const devName = (d: string) => (d === "server" ? "Server" : d);
const keyOf = (m: { device: string; instanceId?: string; id?: string }) => `${m.device}/${m.instanceId ?? m.id ?? ""}`;
const fmtTime = (iso?: string | null) => {
  const ms = Date.parse(iso ?? "");
  return Number.isFinite(ms)
    ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
};
const OUTCOMES: Record<string, [string, BadgeTone]> = {
  relinked: ["Relinked", "success"],
  resumed_shared: ["Shared resume", "success"],
  started_afresh: ["Started afresh", "warn"],
  exhausted: ["Exhausted", "danger"],
  manual_reset: ["Manual reset", "info"],
};

type DraftM = PoolMemberWrite & {
  label: string;
  initials: string;
  accent?: string | null;
  driver: ProviderDriver;
  used5h?: number | null;
  used7d?: number | null;
  limitedUntil?: string | null;
  limitedWhy?: string | null;
};

const toDraft = (m: PoolMemberView | ProviderInstance, order: number, isInst = false): DraftM => ({
  instanceId: isInst ? (m as ProviderInstance).id : (m as PoolMemberView).instanceId,
  device: m.device,
  order,
  label: m.label,
  initials: m.initials,
  accent: m.accent,
  driver: m.driver,
  groups: m.groups ?? [],
  groupsOnly: m.groupsOnly ?? false,
  optIn: m.optIn ?? false,
  enabled: isInst ? true : (m as PoolMemberView).enabled,
  used5h: m.used5h,
  used7d: m.used7d,
  limitedUntil: m.limitedUntil,
  limitedWhy: m.limitedWhy,
});

export default function PoolViews({
  view,
  src,
  providersPage,
}: {
  view: "pools" | "history";
  src: ProvidersSource;
  providersPage: ProvidersPage | null;
}) {
  return view === "history" ? (
    <FailoverHistorySection src={src} providersPage={providersPage} />
  ) : (
    <PoolsSection src={src} providersPage={providersPage} />
  );
}

export function PoolsSection({ src, providersPage }: { src: ProvidersSource; providersPage: ProvidersPage | null }) {
  const { pushToast } = useToast();
  const { poolsPage, poolsLoading, poolsError } = usePools(src);
  const [editing, setEditing] = useState<PoolView | "new" | null>(null);
  const [deleting, setDeleting] = useState<PoolView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => loadPools(src), [src]);
  const pools = poolsPage?.pools ?? [];

  const del = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await removePool(src, deleting.id);
      pushToast({ title: `Deleted ${deleting.label}`, tone: "info" });
      setDeleting(null);
    } catch (e) {
      pushToast({ title: "Could not delete pool", description: e instanceof Error ? e.message : "", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="providers-pools-view" className="pe-form">
      <div className="pe-row pe-wrap">
        <span className="pe-help">Fail over between compatible instances when quota limits hit.</span>
        <div className="pe-row">
          <Button size="sm" onClick={() => setEditing("new")}>
            + Create pool
          </Button>
          <Button size="sm" variant="ghost" aria-label="Refresh pools" disabled={poolsLoading} onClick={() => loadPools(src, 0)}>
            Refresh
          </Button>
        </div>
      </div>

      {Boolean(poolsPage?.unreachable?.length) && <p className="pe-help">Unreachable: {poolsPage?.unreachable?.join(", ")}</p>}
      {(!poolsPage || !pools.length) && (
        <p data-testid="pools-status" className="pe-help">
          {poolsError ? `Couldn't load pools: ${poolsError}` : poolsPage ? "No failover pools configured yet." : "Loading pools…"}
        </p>
      )}

      {pools.map((pool) => (
        <Card key={pool.id} data-testid={`pool-card-${pool.id}`} className="pe-form pe-box">
          <div className="pe-row pe-wrap">
            <div className="pe-row pe-wrap">
              <span className="pe-title">{pool.label}</span>
              <Badge tone="info">{pool.continuationFamily}</Badge>
              <Badge tone="neutral">{pool.device ? devName(pool.device) : "All devices"}</Badge>
              {Boolean(pool.groups?.length) && (
                <Badge tone="neutral">{`${pool.groups!.join(", ")}${pool.groupsOnly ? " only" : ""}`}</Badge>
              )}
            </div>
            <div className="pe-row">
              <Switch
                checked={pool.enabled}
                aria-label={`Enable ${pool.label}`}
                onCheckedChange={(on) => {
                  togglePoolEnabled(src, pool, on).catch((e: unknown) =>
                    pushToast({
                      title: `Could not update ${pool.label}`,
                      description: e instanceof Error ? e.message : "",
                      tone: "danger",
                    }),
                  );
                }}
              />
              <Button size="sm" variant="secondary" onClick={() => setEditing(pool)}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(pool)}>
                Delete
              </Button>
            </div>
          </div>

          <div className="pe-row pe-wrap">
            {[...pool.members]
              .sort((a, b) => a.order - b.order)
              .map((m) => (
                <span
                  key={keyOf(m)}
                  className="pe-chip"
                  data-off={!m.enabled || !m.canWork ? "" : undefined}
                  title={m.limitedWhy ?? m.label}
                >
                  <ProviderBadge instance={m} size="sm" />
                  <span>{m.label}</span>
                  {m.optIn && <span className="pe-help">opt-in</span>}
                  {typeof m.used5h === "number" && <span className="pe-help">{`${Math.round(m.used5h)}% 5h`}</span>}
                  {m.limitedUntil && <Badge tone="danger">Limited</Badge>}
                  {!m.enabled && <span className="pe-help">off</span>}
                </span>
              ))}
          </div>

          <div className="pe-row pe-wrap">
            <Badge tone="neutral">{`Cooldown ${Math.max(1, Math.round(pool.defaultCooldownSecs / 60))}m`}</Badge>
            <Badge tone={pool.relinkOnFailover ? "success" : "neutral"}>
              {pool.relinkOnFailover ? "Relink on failover" : "Fresh on failover"}
            </Badge>
          </div>
        </Card>
      ))}

      {editing && (
        <PoolEditorDialog
          pool={editing === "new" ? null : editing}
          src={src}
          instances={providersPage?.instances ?? []}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting && (
        <Dialog
          open
          onOpenChange={(o) => !o && !busy && setDeleting(null)}
          size="sm"
          title={`Delete ${deleting.label}?`}
          description="Failover routing stops for this pool."
          footer={
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={busy}
                onClick={() => {
                  del().catch(() => undefined);
                }}
              >
                Delete pool
              </Button>
            </>
          }
        >
          {null}
        </Dialog>
      )}
    </div>
  );
}

export function PoolEditorDialog({
  pool,
  src,
  instances,
  onClose,
}: {
  pool: PoolView | null;
  src: ProvidersSource;
  instances: readonly ProviderInstance[];
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const isNew = !pool;
  const families = new Map<string, ProviderDriver>();
  for (const i of instances) if (i.continuationFamily && !families.has(i.continuationFamily)) families.set(i.continuationFamily, i.driver);
  if (pool && !families.has(pool.continuationFamily)) families.set(pool.continuationFamily, pool.driver);
  if (!families.size) families.set("claude", "claude");

  const [form, setForm] = useState({
    label: pool?.label ?? "",
    family: pool?.continuationFamily ?? [...families.keys()][0]!,
    devicePin: pool?.device ?? "",
    groupsText: (pool?.groups ?? []).join(", "),
    groupsOnly: pool?.groupsOnly ?? false,
    enabled: pool?.enabled ?? true,
    relink: pool?.relinkOnFailover ?? true,
    cooldown: String(Math.max(1, Math.round((pool?.defaultCooldownSecs ?? 3600) / 60))),
  });
  const patch = (p: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...p }));
  const [members, setMembers] = useState<DraftM[]>(() =>
    [...(pool?.members ?? [])].sort((a, b) => a.order - b.order).map((m, idx) => toDraft(m, idx)),
  );
  const [candKey, setCandKey] = useState("");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const compatible = instances.filter((i) => i.continuationFamily === form.family && (!form.devicePin || i.device === form.devicePin));
  const candidates = compatible.filter((i) => !members.some((m) => m.instanceId === i.id && m.device === i.device));
  const chosen = candidates.find((c) => keyOf(c) === candKey) ?? candidates[0] ?? null;
  const driver = families.get(form.family) ?? compatible[0]?.driver ?? pool?.driver ?? (form.family.split(":")[0] || "claude");
  const devs = [...new Set([...instances.map((i) => i.device), ...(pool?.device ? [pool.device] : [])])];

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= members.length) return;
    setMembers((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      if (item) next.splice(to, 0, item);
      return next;
    });
  };
  const setM = (idx: number, p: Partial<DraftM>) => setMembers((prev) => prev.map((m, k) => (k === idx ? { ...m, ...p } : m)));

  const mins = Number.parseInt(form.cooldown, 10);
  const minsOk = Number.isFinite(mins) && mins >= 1 && mins <= 1440;
  const trimmedLabel = form.label.trim();
  const canSave = trimmedLabel.length >= 1 && trimmedLabel.length <= 60 && Boolean(form.family.trim()) && minsOk;

  const submit = async () => {
    if (!canSave) return;
    setBusy(true);
    setError("");
    const groups = form.groupsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await savePool(
        src,
        {
          ...(pool ? { id: pool.id } : {}),
          label: trimmedLabel,
          continuationFamily: form.family,
          driver,
          ...(form.devicePin ? { device: form.devicePin } : {}),
          ...(groups.length ? { groups } : {}),
          ...(form.groupsOnly ? { groupsOnly: true } : {}),
          enabled: form.enabled,
          defaultCooldownSecs: mins * 60,
          relinkOnFailover: form.relink,
          members: memberWrites(members.map((m, order) => ({ ...m, order }))),
        },
        pool?.id,
        instances,
      );
      pushToast({ title: `${isNew ? "Created" : "Saved"} ${trimmedLabel}`, tone: "success" });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save pool.");
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      size="lg"
      data-testid="pool-editor"
      title={isNew ? "Create failover pool" : `Edit ${pool.label}`}
      description="Compatible continuation family only."
      footer={
        <>
          {error && (
            <p role="alert" className="pe-error">
              {error}
            </p>
          )}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!canSave}
            onClick={() => {
              submit().catch(() => undefined);
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="pe-form">
        <div className="pe-grid">
          <Input
            label="Pool label"
            value={form.label}
            maxLength={60}
            placeholder="e.g. Claude Home Pool"
            onChange={(e) => patch({ label: e.target.value })}
          />
          <Select
            label="Continuation family"
            value={form.family}
            disabled={!isNew && members.length > 0}
            onChange={(family) => {
              patch({ family });
              setCandKey("");
              setMembers((prev) =>
                prev.filter((m) => instances.find((i) => i.id === m.instanceId && i.device === m.device)?.continuationFamily === family),
              );
            }}
            options={[...families].map(([value, d]) => ({ value, label: value, description: d }))}
          />
          <Select
            label="Device scope"
            value={form.devicePin}
            onChange={(devicePin) => {
              patch({ devicePin });
              setCandKey("");
              if (devicePin) setMembers((prev) => prev.filter((m) => m.device === devicePin));
            }}
            options={[{ value: "", label: "All devices" }, ...devs.map((d) => ({ value: d, label: devName(d) }))]}
          />
          <Input
            label="Cooldown (minutes)"
            type="number"
            min={1}
            max={1440}
            value={form.cooldown}
            error={minsOk ? undefined : "1–1440"}
            onChange={(e) => patch({ cooldown: e.target.value })}
          />
          <Input
            label="Groups"
            value={form.groupsText}
            placeholder="e.g. client, code"
            onChange={(e) => patch({ groupsText: e.target.value })}
          />
          <div className="pe-field">
            {(
              [
                ["groupsOnly", "Groups only"],
                ["relink", "Relink / resume on failover"],
                ["enabled", "Pool enabled"],
              ] as const
            ).map(([k, lbl]) => (
              <Switch key={k} label={lbl} checked={form[k]} onCheckedChange={(v) => patch({ [k]: v })} />
            ))}
          </div>
        </div>

        <div className="pe-field">
          <span className="pe-label">Ordered pool members</span>
          <div data-testid="pool-members-list" className="pe-field">
            {members.map((m, idx) => {
              const live = instances.find((i) => i.id === m.instanceId && i.device === m.device);
              const u5 = live?.used5h ?? m.used5h;
              const u7 = live?.used7d ?? m.used7d;
              const lim = live?.limitedUntil ?? m.limitedUntil;
              const why = live?.limitedWhy ?? m.limitedWhy;
              return (
                <div
                  key={keyOf(m)}
                  data-testid={`pool-member-${keyOf(m)}`}
                  className="pe-row pe-wrap pe-box"
                  draggable
                  data-dragging={dragIdx === idx ? "" : undefined}
                  onDragStart={() => setDragIdx(idx)}
                  onDragEnd={() => setDragIdx(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIdx !== null) move(dragIdx, idx);
                    setDragIdx(null);
                  }}
                >
                  <div className="pe-row pe-wrap">
                    <span className="pe-help" aria-hidden="true">
                      ⋮⋮
                    </span>
                    <ProviderBadge instance={m} size="sm" />
                    <span className="pe-title">{m.label}</span>
                    <Badge tone="neutral">{devName(m.device)}</Badge>
                    {typeof u5 === "number" && <Badge tone={u5 >= 90 ? "warn" : "neutral"}>{`5h ${Math.round(u5)}%`}</Badge>}
                    {typeof u7 === "number" && <Badge tone={u7 >= 90 ? "warn" : "neutral"}>{`7d ${Math.round(u7)}%`}</Badge>}
                    {lim && <Badge tone="danger">{why || "Limited"}</Badge>}
                  </div>
                  <div className="pe-row pe-wrap">
                    <Switch
                      aria-label={`${m.label} opt-in`}
                      label="Opt-in"
                      checked={Boolean(m.optIn)}
                      onCheckedChange={(optIn) => setM(idx, { optIn })}
                    />
                    <Switch
                      aria-label={`${m.label} enabled`}
                      label="Enabled"
                      checked={m.enabled ?? true}
                      onCheckedChange={(en) => setM(idx, { enabled: en })}
                    />
                    {(
                      [
                        [-1, "up", idx === 0, "↑"],
                        [1, "down", idx === members.length - 1, "↓"],
                      ] as const
                    ).map(([d, dir, dis, glyph]) => (
                      <button
                        key={dir}
                        type="button"
                        className="pe-act"
                        aria-label={`Move ${m.label} ${dir}`}
                        disabled={dis}
                        onClick={() => move(idx, idx + d)}
                      >
                        {glyph}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="pe-act"
                      aria-label={`Remove ${m.label}`}
                      onClick={() => setMembers((prev) => prev.filter((_, k) => k !== idx))}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
            {!members.length && <p className="pe-help">Add compatible instances below.</p>}
          </div>

          <div className="pe-row">
            <Select
              label="Compatible member"
              value={chosen ? keyOf(chosen) : ""}
              disabled={!candidates.length}
              placeholder={!candidates.length ? "No compatible instances left" : "Choose compatible instance…"}
              onChange={setCandKey}
              options={candidates.map((c) => ({
                value: keyOf(c),
                label: `${c.label} · ${devName(c.device)}`,
                description: c.continuationFamily,
              }))}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!chosen}
              onClick={() => {
                if (chosen) {
                  setMembers((prev) => [...prev, toDraft(chosen, prev.length, true)]);
                  setCandKey("");
                }
              }}
            >
              Add member
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function FailoverHistorySection({ src, providersPage }: { src: ProvidersSource; providersPage: ProvidersPage | null }) {
  const { poolsPage, historyPage, historyLoading, historyLoadingMore, historyError } = usePools(src);
  const [poolFilter, setPoolFilter] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("");

  useEffect(() => loadPools(src), [src]);
  useEffect(() => {
    loadFailoverHistory(src, { ...(poolFilter ? { pool: poolFilter } : {}), ...(deviceFilter ? { device: deviceFilter } : {}) });
  }, [deviceFilter, poolFilter, src]);

  const pools = poolsPage?.pools ?? [];
  const events = historyPage?.events ?? [];
  const poolLabel = new Map(pools.map((p) => [p.id, p.label]));
  const byId = new Map<string, { label: string; initials: string; accent?: string | null }>();
  for (const i of providersPage?.instances ?? []) {
    byId.set(keyOf(i), i);
    if (!byId.has(i.id)) byId.set(i.id, i);
  }
  const devs = [...new Set([...(providersPage?.instances ?? []).map((i) => i.device), ...events.map((e) => e.device)])];
  const badgeFor = (dev: string, id: string, lbl?: string | null) => {
    const f = byId.get(`${dev}/${id}`) ?? byId.get(id);
    const label = lbl || f?.label || id;
    return { label, initials: f?.initials ?? (label.slice(0, 2).toUpperCase() || "?"), accent: f?.accent ?? null };
  };

  return (
    <div data-testid="providers-failover-history" className="pe-form">
      <div className="pe-row pe-wrap">
        <div className="pe-row">
          <Select
            label="Filter by pool"
            value={poolFilter}
            onChange={setPoolFilter}
            options={[{ value: "", label: "All pools" }, ...pools.map((p) => ({ value: p.id, label: p.label }))]}
          />
          <Select
            label="Filter by device"
            value={deviceFilter}
            onChange={setDeviceFilter}
            options={[{ value: "", label: "All devices" }, ...devs.map((d) => ({ value: d, label: devName(d) }))]}
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Refresh failover history"
          disabled={historyLoading}
          onClick={() =>
            loadFailoverHistory(src, { ...(poolFilter ? { pool: poolFilter } : {}), ...(deviceFilter ? { device: deviceFilter } : {}) })
          }
        >
          Refresh
        </Button>
      </div>

      {historyError && <p className="pe-error">{historyError}</p>}
      {!events.length && !historyError && (
        <p className="pe-help">{historyLoading ? "Loading history…" : "No failover events recorded yet."}</p>
      )}

      {events.length > 0 && (
        <div className="pe-field pe-tl">
          {events.map((evt) => {
            const fromB = badgeFor(evt.device, evt.fromInstance, evt.fromLabel);
            const toB = evt.toInstance ? badgeFor(evt.device, evt.toInstance, evt.toLabel) : null;
            const [outLabel, outTone] = OUTCOMES[evt.outcome] ?? [evt.outcome, "neutral"];
            const meta = [evt.reason, evt.roomId != null ? `Room #${evt.roomId}` : "", evt.sessionId, devName(evt.device), fmtTime(evt.at)]
              .filter(Boolean)
              .join(" · ");
            return (
              <div key={evt.id} data-testid={`failover-event-${evt.id}`} className="pe-field pe-box relative">
                <span className="pe-tl-dot" aria-hidden="true" />
                <div className="pe-tl-row">
                  <Badge tone="neutral">{poolLabel.get(evt.poolId) ?? evt.poolId}</Badge>
                  <Badge tone={outTone}>{outLabel}</Badge>
                  <span className="pe-help pe-tl-meta">{meta}</span>
                </div>
                <div className="pe-tl-row pe-label">
                  <span className="pe-tl-actor">
                    <ProviderBadge instance={fromB} size="sm" />
                    <span>{fromB.label}</span>
                  </span>
                  <span className="pe-help" aria-hidden="true">
                    →
                  </span>
                  {toB ? (
                    <span className="pe-tl-actor">
                      <ProviderBadge instance={toB} size="sm" />
                      <span>{toB.label}</span>
                    </span>
                  ) : (
                    <span className="pe-error">{evt.resumeAt ? `Exhausted · resets ${fmtTime(evt.resumeAt)}` : "Exhausted"}</span>
                  )}
                </div>
                {evt.detail && <p className="pe-help">{evt.detail}</p>}
              </div>
            );
          })}
        </div>
      )}

      {historyPage?.hasMore && (
        <Button
          size="sm"
          variant="secondary"
          loading={historyLoadingMore}
          onClick={() => {
            loadMoreFailoverHistory(src).catch(() => undefined);
          }}
        >
          Load more
        </Button>
      )}
    </div>
  );
}
