import { useCallback, useEffect, useMemo, useState } from "react";
import type { ModelBadge, RoomAccountBadge, TargetBadge, UnavailableModel } from "@/api/types.ts";
import { Badge, Button, Popover, Tooltip, cn, useToast, Icon } from "@/design-system/index.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { ProviderBadge } from "@/features/providers/ProviderBadge.tsx";
import { instanceFor } from "@/features/providers/providerModel.ts";
import { loadProviders, useProviders } from "@/features/providers/providersStore.ts";
import { EngineSetupSheet } from "./EngineSetupSheet.tsx";

export function supportsUsageMeters(badge: RoomAccountBadge | null | undefined): boolean {
  if (!badge) return false;
  return badge.provider === "claude" && (badge.providerInfo?.supportsUsage ?? true);
}

export function hasDisplayableUsage(account: RoomAccountBadge | null | undefined, model?: ModelBadge | null): boolean {
  if (!account || !supportsUsageMeters(account)) return false;
  if (model && model.provider !== "claude") return false;
  const pct5h = typeof account.used5h === "number" && Number.isFinite(account.used5h) ? clampPct(account.used5h) : 0;
  const pct7d = typeof account.used7d === "number" && Number.isFinite(account.used7d) ? clampPct(account.used7d) : 0;
  return pct5h > 0 || pct7d > 0;
}

export function isOfflineHut(target: TargetBadge | null | undefined): boolean {
  return Boolean(target?.machine && !target.online);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : "Request failed";
}

function clampPct(v: number | null | undefined): number {
  if (typeof v !== "number" || Number.isNaN(v)) return 0;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function usageColorClass(pct: number): string {
  if (pct >= 90) return "bg-[var(--eh-danger)]";
  if (pct >= 75) return "bg-[var(--eh-warn)]";
  return "bg-[var(--eh-accent)]";
}

function MicroUsageBars({ account, model }: { account: RoomAccountBadge; model?: ModelBadge | null }) {
  if (!hasDisplayableUsage(account, model)) return null;
  const pct5h = clampPct(account.used5h);
  const pct7d = clampPct(account.used7d);
  return (
    <span
      data-testid="runtime-micro-meters"
      className="flex flex-col gap-[2px] pl-0.5"
      aria-label={`5h quota ${pct5h} percent, 7d quota ${pct7d} percent`}
    >
      <span className="block h-[2.5px] w-5 overflow-hidden rounded-full bg-[var(--eh-track)]">
        <span style={{ width: `${pct5h}%` }} className={cn("block h-full rounded-full", usageColorClass(pct5h))} />
      </span>
      <span className="block h-[2.5px] w-5 overflow-hidden rounded-full bg-[var(--eh-track)]">
        <span style={{ width: `${pct7d}%` }} className={cn("block h-full rounded-full", usageColorClass(pct7d))} />
      </span>
    </span>
  );
}

export interface RuntimeCapsuleProps {
  roomId: number;
  isMac: boolean;
  variant?: "capsule" | "inline";
  popoverSide?: "top" | "bottom";
}

/** Room runtime selector (`Target · Model · micro-bars ⌄`, `Cmd/Ctrl+.`) rendered inline inside the composer or as a header capsule. */
export function RuntimeCapsule({ roomId, isMac, variant = "capsule", popoverSide = "bottom" }: RuntimeCapsuleProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const state = useWorkspace((s) => s.state);
  const runtime = useWorkspace((s) => s.runtime);
  const open = useWorkspace((s) => s.runtimePopoverOpen);
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const providersSource = useMemo(() => ({ client, preview }), [client, preview]);
  const providers = useProviders(providersSource).page;
  const [setupFor, setSetupFor] = useState<UnavailableModel | null>(null);
  const closeSetup = useCallback(() => setSetupFor(null), []);

  useEffect(() => {
    if (open) {
      store
        .getState()
        .loadRuntimeDetails(roomId)
        .catch(() => undefined);
    }
    loadProviders(providersSource, open ? 60_000 : 300_000);
  }, [open, providersSource, roomId, store]);

  const model = state?.emberModel ?? null;
  const target = state?.roomTarget ?? null;
  const account = state?.roomAccount ?? null;

  const hasOwn = Boolean(model?.own || target?.own || account?.own);
  const offlineHut = isOfflineHut(target);
  const unavailableModel = Boolean(model && !model.available);
  const limitedAccount = Boolean(
    account &&
    supportsUsageMeters(account) &&
    (!model || model.provider === "claude") &&
    (account.limitedUntil || (account.used5h ?? 0) > 90 || (account.used7d ?? 0) > 90),
  );

  const modelsPage = runtime.models;
  const targetPage = runtime.target;
  const accountPage = runtime.account;
  const currentModelId = model?.model ?? modelsPage?.default?.model ?? "claude-sonnet-4-5";
  /** Instances on the room's device win over same-id ones elsewhere; the server's own when it answers. */
  const providerDevice = target?.machine ?? "server";
  const currentInstance = instanceFor(providers, model?.model ?? "", [account?.accountId], providerDevice);

  const isInline = variant === "inline";
  const showTargetInline = Boolean(offlineHut || target?.machine);
  const targetLabel = target?.label?.trim() || "Server";

  const triggerContent = (
    <span className="flex items-center gap-1.5">
      {showTargetInline &&
        (offlineHut ? (
          <Icon name="wifi-off" className="h-3 w-3 text-[var(--eh-warn)]" aria-hidden="true" />
        ) : target?.machine ? (
          <Icon name="laptop" className="h-3 w-3 text-[var(--eh-text-muted)]" aria-hidden="true" />
        ) : (
          <Icon name="server" className="h-3 w-3 text-[var(--eh-text-muted)]" aria-hidden="true" />
        ))}
      {(!isInline || showTargetInline) && (
        <>
          <span className="max-w-[110px] truncate text-caption text-[var(--eh-text-muted)]">{targetLabel}</span>
          <span className="text-[var(--eh-text-faint)]">·</span>
        </>
      )}
      {currentInstance && <ProviderBadge instance={currentInstance} />}
      <span
        className={cn(
          "max-w-[160px] truncate font-medium",
          isInline ? "text-body" : "text-caption",
          unavailableModel ? "text-[var(--eh-warn)]" : isInline ? "text-[var(--eh-text-secondary)]" : "text-[var(--eh-text)]",
        )}
      >
        {model?.label ?? "Default model"}
      </span>
      {account && <MicroUsageBars account={account} model={model} />}
      {hasOwn && (
        <span data-testid="runtime-capsule-own" title="Room override active" className="h-1.5 w-1.5 rounded-full bg-[var(--eh-accent)]" />
      )}
      {(offlineHut || unavailableModel || limitedAccount) && (
        <Icon name="alert-triangle" className="h-3 w-3 text-[var(--eh-warn)]" aria-hidden="true" />
      )}
      <Icon name="chevron-down" className="h-3 w-3 text-[var(--eh-text-faint)]" aria-hidden="true" />
    </span>
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => store.getState().setRuntimePopoverOpen(next)}
        side={popoverSide}
        align="end"
        trigger={({ toggle, ...aria }) => (
          <Tooltip content={`Model & runtime (${isMac ? "⌘." : "Ctrl+."})`}>
            <button
              type="button"
              data-testid="room-runtime-capsule"
              onClick={toggle}
              className={cn(
                "inline-flex items-center transition-colors duration-150",
                isInline
                  ? cn(
                      "h-[32px] rounded-[var(--eh-radius-md)] px-[10px]",
                      limitedAccount
                        ? "bg-[var(--eh-danger-soft)]"
                        : offlineHut || unavailableModel
                          ? "bg-[var(--eh-warn-soft)]"
                          : "hover:bg-[var(--eh-control-fill)]",
                    )
                  : cn(
                      "h-7 rounded-[var(--eh-radius-sm)] border px-2.5",
                      limitedAccount
                        ? "border-[var(--eh-danger)] bg-[var(--eh-danger-soft)]"
                        : offlineHut || unavailableModel
                          ? "border-[var(--eh-warn)] bg-[var(--eh-warn-soft)]"
                          : "border-[var(--eh-border)] bg-[var(--eh-surface-raised)] hover:border-[var(--eh-outline)] hover:bg-[var(--eh-hover)]",
                    ),
              )}
              {...aria}
            >
              {triggerContent}
            </button>
          </Tooltip>
        )}
      >
        <div data-testid="runtime-popover" className="flex w-[348px] max-w-[90vw] flex-col gap-3 p-1">
          {/* Section 1: Model */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Model</span>
              {model?.own && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    store
                      .getState()
                      .chooseRoomModel(roomId, null)
                      .catch((err: unknown) => pushToast({ title: "Could not reset model", description: errMsg(err), tone: "danger" }));
                  }}
                  className="h-6 px-2 text-micro"
                >
                  Use default
                </Button>
              )}
            </div>
            <div className="flex flex-col gap-1">
              {(modelsPage?.options ?? []).map((opt) => {
                const selected = opt.model === currentModelId;
                const missing = targetPage?.unavailable?.find((u) => u.model === opt.model);
                const unavailReason = missing?.why ?? opt.why;
                const canSetUp = Boolean(!opt.available && missing?.canAutoSetup && missing.machine);
                const opensSetup = Boolean(missing && !opt.available && (canSetUp || missing.fallbackMachine));
                const runsOn = instanceFor(providers, opt.model, opt.accounts, providerDevice);
                return (
                  <button
                    key={`${opt.provider}:${opt.model}`}
                    type="button"
                    disabled={!opt.available && !selected && !opensSetup}
                    onClick={() => {
                      if (missing && opensSetup) {
                        store.getState().setRuntimePopoverOpen(false);
                        setSetupFor(missing);
                        return;
                      }
                      store
                        .getState()
                        .chooseRoomModel(roomId, { provider: opt.provider, model: opt.model, account: opt.accounts[0] ?? null })
                        .catch((err: unknown) => pushToast({ title: "Could not switch model", description: errMsg(err), tone: "danger" }));
                    }}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-[var(--eh-radius-row)] px-2.5 py-1.5 text-left text-caption transition-colors",
                      selected
                        ? "bg-[var(--eh-selected-bg)] font-medium text-[var(--eh-text)]"
                        : "text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)] disabled:opacity-50",
                    )}
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {runsOn && <ProviderBadge instance={runsOn} />}
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {unavailReason && <span className="truncate text-micro text-[var(--eh-warn)]">{unavailReason}</span>}
                    </div>
                    {canSetUp && (
                      <Badge tone="accent" icon={<Icon name="wrench" className="h-3 w-3" />} className="shrink-0 whitespace-nowrap">
                        Set up
                      </Badge>
                    )}
                    {selected && <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Account & Usage */}
          {accountPage?.current && (
            <div className="border-t border-[var(--eh-border-subtle)] pt-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">
                  Account &amp; Quota
                </span>
                {supportsUsageMeters(accountPage.current) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    iconLeft={<Icon name="refresh" className="h-3 w-3" />}
                    onClick={() => {
                      store
                        .getState()
                        .refreshUsage()
                        .catch(() => undefined);
                    }}
                    className="h-6 px-2 text-micro"
                  >
                    Refresh
                  </Button>
                )}
              </div>

              {supportsUsageMeters(accountPage.current) ? (
                <div className="flex flex-col gap-1">
                  {(accountPage.accounts ?? []).map((acct) => {
                    const selected = accountPage.current.accountId === acct.id;
                    const pct5 = clampPct(acct.used5h);
                    const pct7 = clampPct(acct.used7d);
                    const instance = instanceFor(providers, "", [acct.id], providerDevice);
                    return (
                      <button
                        key={acct.id}
                        type="button"
                        disabled={!acct.availableOnTarget}
                        onClick={() => {
                          store
                            .getState()
                            .setRoomAccount(roomId, acct.id)
                            .catch((err: unknown) =>
                              pushToast({ title: "Could not switch account", description: errMsg(err), tone: "danger" }),
                            );
                        }}
                        className={cn(
                          "flex flex-col gap-1 rounded-[var(--eh-radius-md)] border px-2.5 py-1.5 text-left transition-colors",
                          selected
                            ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                            : "border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] hover:bg-[var(--eh-hover)]",
                        )}
                      >
                        <div className="flex items-center justify-between text-caption">
                          <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--eh-text)]">
                            {instance && <ProviderBadge instance={instance} />}
                            <span className="truncate">{acct.name}</span>
                          </span>
                          <span className="font-mono text-micro tabular-nums text-[var(--eh-text-faint)]">
                            5h {pct5}% · 7d {pct7}%
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <span className="block h-1 overflow-hidden rounded-full bg-[var(--eh-track)]">
                            <span style={{ width: `${pct5}%` }} className={cn("block h-full rounded-full", usageColorClass(pct5))} />
                          </span>
                          <span className="block h-1 overflow-hidden rounded-full bg-[var(--eh-track)]">
                            <span style={{ width: `${pct7}%` }} className={cn("block h-full rounded-full", usageColorClass(pct7))} />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] px-2.5 py-2 text-caption">
                  <span className="text-[var(--eh-text)]">{accountPage.providerInfo?.label ?? accountPage.current.label}</span>
                  <Badge tone="neutral" variant="soft">
                    {accountPage.providerInfo?.status ?? "connected"}
                  </Badge>
                </div>
              )}
            </div>
          )}

          {/* Section 3: Execution Target */}
          {targetPage && (
            <div className="border-t border-[var(--eh-border-subtle)] pt-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Execution Target</span>
                {offlineHut && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      store
                        .getState()
                        .setRoomTarget(roomId, { serverOnce: true })
                        .catch((err: unknown) => pushToast({ title: "Fallback request failed", description: errMsg(err), tone: "danger" }));
                    }}
                    className="h-6 px-2 text-micro"
                  >
                    Answer from server this time
                  </Button>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    store
                      .getState()
                      .setRoomTarget(roomId, { target: "auto" })
                      .catch(() => undefined);
                  }}
                  className={cn(
                    "flex items-center justify-between rounded-[var(--eh-radius-row)] px-2.5 py-1.5 text-left text-caption",
                    targetPage.target === "auto"
                      ? "bg-[var(--eh-selected-bg)] font-medium text-[var(--eh-text)]"
                      : "text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)]",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Icon name="cpu" className="h-3.5 w-3.5" /> Server (auto)
                  </span>
                  {targetPage.target === "auto" && <Icon name="check" className="h-3.5 w-3.5 text-[var(--eh-accent)]" />}
                </button>
                {(targetPage.huts ?? []).map((hut) => {
                  const pinned = typeof targetPage.target === "object" && targetPage.target.machine === hut.machine;
                  return (
                    <button
                      key={hut.machine}
                      type="button"
                      disabled={!hut.online && !pinned}
                      onClick={() => {
                        store
                          .getState()
                          .setRoomTarget(roomId, { target: { machine: hut.machine, cwd: "." } })
                          .catch(() => undefined);
                      }}
                      className={cn(
                        "flex items-center justify-between rounded-[var(--eh-radius-row)] px-2.5 py-1.5 text-left text-caption",
                        pinned
                          ? "bg-[var(--eh-selected-bg)] font-medium text-[var(--eh-text)]"
                          : "text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)] disabled:opacity-50",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <Icon name="laptop" className="h-3.5 w-3.5" />
                        <span>{hut.label}</span>
                      </span>
                      <Badge tone={hut.online ? "success" : "warn"} dot>
                        {hut.online ? "Online" : "Offline"}
                      </Badge>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Popover>
      {setupFor && <EngineSetupSheet roomId={roomId} item={setupFor} onClose={closeSetup} />}
    </>
  );
}
