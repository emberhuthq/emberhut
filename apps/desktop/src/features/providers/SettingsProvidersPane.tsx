import { useEffect, useMemo, useState } from "react";
import type { ProviderInstance } from "@/api/types.ts";
import {
  Badge,
  Button,
  Card,
  Icon,
  IconButton,
  Input,
  ROOM_ICON_PALETTE,
  SegmentedControl,
  Switch,
  cn,
  useToast,
} from "@/design-system/index.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { ProviderBadge } from "./ProviderBadge.tsx";
import { instanceKey } from "./providerModel.ts";
import { loadProviders, patchProviderInstance, useProviders } from "./providersStore.ts";

const deviceName = (d: string) => (d === "server" ? "Server" : d);
/** A toast for a change that didn't save (the instance is already back as it was). */
const failed = (push: ReturnType<typeof useToast>["pushToast"], label: string) => (err: unknown) =>
  push({ title: `Could not change ${label}`, description: err instanceof Error ? err.message : "", tone: "danger" });

/** "just now" under a minute, then minutes. */
function ago(iso: string | null | undefined): string {
  const mins = Math.round((Date.now() - Date.parse(iso ?? "")) / 60_000);
  return !(mins >= 0) ? "" : mins < 1 ? "just now" : `${mins} min ago`;
}

/** A row's one-line state: Disabled, Authenticated · plan, Not signed in or Unknown. */
export function authState({ enabled, health }: ProviderInstance): [string, "success" | "warn" | "neutral"] {
  if (!enabled) return ["Disabled", "neutral"];
  if (health.auth === "unauthenticated") return ["Not signed in", "warn"];
  if (health.auth !== "authenticated") return ["Unknown", "neutral"];
  return [`Authenticated${health.authDetail ? ` · ${health.authDetail}` : ""}`, "success"];
}

/** Each enabled instance's place in its device's failover for its driver: `1st`, `2nd`… (numbered ones first). */
export function failoverRanks(all: readonly ProviderInstance[]): Map<string, string> {
  const ranks = new Map<string, string>();
  const next = new Map<string, number>();
  for (const i of [...all].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9))) {
    if (!i.enabled) continue;
    const n = (next.get(i.device + i.driver) ?? 0) + 1;
    next.set(i.device + i.driver, n);
    ranks.set(instanceKey(i), `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`);
  }
  return ranks;
}

const ROW = "flex items-center gap-3 px-3.5 py-3";
const MUTED = "text-caption text-[var(--eh-text-muted)]";

/** Settings › Providers: every instance on every device (master), its health, label and accent (detail). */
export function SettingsProvidersPane() {
  const { pushToast } = useToast();
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const src = useMemo(() => ({ client, preview }), [client, preview]);
  const { page, loading, error } = useProviders(src);
  const [device, setDevice] = useState("");
  const [open, setOpen] = useState("");
  useEffect(() => loadProviders(src), [src]);

  const all = page?.instances ?? [];
  const devices = [...new Set(all.map((i) => i.device))];
  const ranks = failoverRanks(all);
  const current = all.find((i) => instanceKey(i) === open);
  const checked = ago(
    all
      .map((i) => i.health.checkedAt ?? "")
      .sort()
      .pop(),
  );
  const unreachable = page?.unreachable ?? [];

  return (
    <section data-testid="settings-providers" aria-label="Providers" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        {devices.length > 1 ? (
          <SegmentedControl
            size="sm"
            aria-label="Device"
            value={device}
            onChange={setDevice}
            options={[{ value: "", label: "All" }, ...devices.map((d) => ({ value: d, label: deviceName(d) }))]}
          />
        ) : (
          <span />
        )}
        <span data-testid="providers-checked" className={cn("flex items-center gap-1", MUTED)}>
          {checked && `Checked ${checked}`}
          <IconButton
            variant="ghost"
            aria-label="Check providers again"
            disabled={loading}
            onClick={() => loadProviders(src, 0)}
            icon={<Icon name="refresh" className="h-4 w-4" />}
          />
        </span>
      </div>

      {unreachable.length > 0 && (
        <p data-testid="providers-unreachable" className={MUTED}>
          Not answering, so not listed: {unreachable.join(", ")}
        </p>
      )}
      {(!page || all.length === 0) && (
        <p data-testid="providers-status" className={MUTED}>
          {error ? `Couldn't load providers: ${error}` : page ? "No providers yet." : "Loading…"}
        </p>
      )}

      {all.length > 0 && (
        <div className="flex items-start gap-4">
          <Card data-testid="providers-list" className="min-w-0 flex-1 divide-y divide-[var(--eh-border-subtle)] overflow-hidden">
            {all
              .filter((i) => !device || i.device === device)
              .map((i) => {
                const key = instanceKey(i);
                const [auth, tone] = authState(i);
                const v = i.health.version;
                return (
                  <div
                    key={key}
                    data-testid={`provider-row-${key}`}
                    data-enabled={i.enabled}
                    className={cn(ROW, open === key && "bg-[var(--eh-selected-bg)]")}
                  >
                    <button
                      type="button"
                      aria-pressed={open === key}
                      aria-label={`${i.label} details`}
                      onClick={() => setOpen(open === key ? "" : key)}
                      className={cn("flex min-w-0 flex-1 items-center gap-3 text-left", !i.enabled && "opacity-50")}
                    >
                      <ProviderBadge instance={i} size="md" />
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="truncate text-list font-medium text-[var(--eh-text)]">
                          {i.label}{" "}
                          <span className="font-mono text-micro text-[var(--eh-text-faint)]">{v && /^\d/.test(v) ? `v${v}` : v}</span>
                        </span>
                        <span className="flex min-w-0 items-center gap-2">
                          <Badge tone={tone} dot className="shrink-0">
                            {auth}
                          </Badge>
                          <span className={cn("truncate", MUTED)}>
                            {[i.driver, deviceName(i.device), ...(i.groups ?? [])].join(" · ")}
                            {i.groups?.length ? (i.groupsOnly ? " group only" : " group") : ""}
                          </span>
                        </span>
                      </span>
                    </button>
                    <span className="text-micro text-[var(--eh-text-muted)]">{ranks.get(key)}</span>
                    <Switch
                      checked={i.enabled}
                      aria-label={`Use ${i.label}`}
                      onCheckedChange={(on) => {
                        patchProviderInstance(src, i, { enabled: on }).catch(failed(pushToast, i.label));
                      }}
                    />
                  </div>
                );
              })}
          </Card>
          {current && <ProviderDetail key={open} i={current} rank={ranks.get(open)} src={src} />}
        </div>
      )}
    </section>
  );
}

/** One instance: where it lives, its health, and its label and accent (saved for every device). */
function ProviderDetail({ i, rank, src }: { i: ProviderInstance; rank?: string; src: Parameters<typeof patchProviderInstance>[0] }) {
  const { pushToast } = useToast();
  const [label, setLabel] = useState(i.label);
  const [accent, setAccent] = useState(i.accent ?? "");
  const [saving, setSaving] = useState(false);
  const h = i.health;
  const rows: [string, string | null | undefined][] = [
    ["ID", i.id],
    ["Driver", i.driver],
    ["Device", deviceName(i.device)],
    ["Source", i.source],
    ["Groups", (i.groups ?? []).join(", ") + (i.groupsOnly ? " (only)" : "") || "Any"],
    ["Failover", rank ?? "Off"],
    ["Version", h.installed ? h.version : "Not installed"],
    ["Sign-in", h.auth],
    ["Detail", h.authDetail],
    ["Checked", ago(h.checkedAt)],
  ];
  const swatch = (hex: string) => (
    <button
      key={hex}
      type="button"
      role="radio"
      aria-checked={accent === hex}
      aria-label={hex || "No accent"}
      onClick={() => setAccent(hex)}
      style={{ backgroundColor: hex || undefined }}
      className={cn(
        "h-5 w-5 rounded-full border border-[var(--eh-border)] bg-[var(--eh-control-fill)]",
        accent === hex && "outline-2 outline-offset-2 outline-[var(--eh-accent)]",
      )}
    />
  );

  return (
    <Card data-testid="provider-detail" className="flex w-[320px] shrink-0 flex-col gap-3 p-4">
      <div className="flex items-center gap-3 truncate text-body font-semibold text-[var(--eh-text)]">
        <ProviderBadge instance={{ ...i, label, accent }} size="md" />
        {i.label}
      </div>
      <dl className="flex flex-col gap-1.5">
        {rows.map(
          ([k, v]) =>
            v && (
              <div key={k} className={cn("flex justify-between gap-3", MUTED)}>
                <dt>{k}</dt>
                <dd className="truncate text-[var(--eh-text)]">{v}</dd>
              </div>
            ),
        )}
      </dl>
      {h.error && <p className="text-caption text-[var(--eh-danger)]">{h.error}</p>}
      <Input label="Label" inputSize="sm" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Accent colour">
        {["", ...ROOM_ICON_PALETTE.map((c) => c.deep)].map(swatch)}
        {accent && !ROOM_ICON_PALETTE.some((c) => c.deep === accent) && swatch(accent)}
      </div>
      <Button
        size="sm"
        className="self-end"
        loading={saving}
        disabled={!label.trim() || (label === i.label && accent === (i.accent ?? ""))}
        onClick={() => {
          setSaving(true);
          patchProviderInstance(src, i, { label: label.trim(), accent })
            .catch(failed(pushToast, i.label))
            .finally(() => setSaving(false));
        }}
      >
        Save
      </Button>
    </Card>
  );
}
