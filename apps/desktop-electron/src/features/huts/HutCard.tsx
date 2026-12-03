import { useState } from "react";
import type { ClaudeAccount, Machine } from "@/api/types.ts";
import { Badge, Card, CardBody, CardHeader, ProgressBar, cn, Icon } from "@/design-system/index.ts";
import { HutSparkline } from "./HutSparkline.tsx";

function formatBytesGb(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatRelativeAgo(seen: string | null, ageSec: number | null): string {
  let seconds = ageSec ?? null;
  if (seconds === null && seen) {
    seconds = Math.max(0, Math.round((Date.now() - new Date(seen).getTime()) / 1000));
  }
  if (seconds === null) return "unknown";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

function formatResetTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) return "";
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `resets ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : `resets ${d.toLocaleDateString(undefined, { weekday: "short", hour: "numeric" })}`;
}

function hutKindInfo(machine: Machine): { label: string; icon: "laptop" | "server" | "desktop" } {
  const plat = (machine.platform ?? "").toLowerCase();
  const host = `${machine.name} ${machine.host ?? ""}`.toLowerCase();
  if (machine.battery)
    return { label: plat.includes("darwin") ? "Mac" : plat.includes("win") ? "Windows PC" : "Linux Laptop", icon: "laptop" };
  if (host.includes("server") || host.includes("vps") || host.includes("srv") || host.includes("nas") || host.includes("archive")) {
    return { label: "Server", icon: "server" };
  }
  if (plat.includes("darwin")) return { label: "Mac", icon: "desktop" };
  if (plat.includes("win")) return { label: "Windows PC", icon: "desktop" };
  if (plat.includes("linux")) return { label: "Linux PC", icon: "desktop" };
  return { label: "Computer", icon: "desktop" };
}

function quotaTone(pct: number | null | undefined): "success" | "warn" | "danger" {
  if (pct === null || pct === undefined) return "success";
  if (pct > 90) return "danger";
  if (pct > 70) return "warn";
  return "success";
}

function metricTone(ratio: number): "info" | "warn" | "danger" {
  if (ratio >= 0.9) return "danger";
  if (ratio >= 0.75) return "warn";
  return "info";
}

export interface HutCardProps {
  machine: Machine;
  accounts: readonly ClaudeAccount[];
  defaultDetailsOpen?: boolean;
}

/** Live runner telemetry card matching GPUI `ui/machines/` with CPU/RAM/GPU/Disk/Battery, quotas, and 24h history toggle. */
export function HutCard({ machine, accounts, defaultDetailsOpen = false }: HutCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(defaultDetailsOpen);
  const [showSparkline, setShowSparkline] = useState(true);

  const kind = hutKindInfo(machine);
  const ago = formatRelativeAgo(machine.seen, machine.age);
  const presence =
    machine.state === "offline"
      ? { label: `Asleep · ${ago}`, tone: "neutral" as const, asleep: true }
      : machine.state === "stale"
        ? { label: `Quiet · ${ago}`, tone: "warn" as const, asleep: false }
        : machine.state === "unknown"
          ? { label: "Not reported yet", tone: "neutral" as const, asleep: false }
          : { label: "Online", tone: "success" as const, asleep: false };

  const workingSessions = machine.sessions.filter((s) => s.running).length;
  const openSessions = machine.runner?.open ?? machine.sessions.length;
  const queuedSessions = machine.runner?.queued ?? 0;

  const memUsed = machine.memory ? Math.max(0, machine.memory.total - machine.memory.available) : 0;
  const memRatio = machine.memory && machine.memory.total > 0 ? memUsed / machine.memory.total : 0;
  const cpuRatio = machine.cpu && machine.cpu.cores > 0 ? (machine.cpu.usage ?? Math.min(1, machine.cpu.load1 / machine.cpu.cores)) : 0;

  return (
    <Card data-testid={`hut-card-${machine.id}`}>
      <CardHeader className="pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] text-[var(--eh-text-muted)]">
            {kind.icon === "laptop" ? (
              <Icon name="laptop" className="h-5 w-5" />
            ) : kind.icon === "server" ? (
              <Icon name="server" className="h-5 w-5" />
            ) : (
              <Icon name="monitor" className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[15px] font-bold text-[var(--eh-text)]">{machine.name}</h2>
              <Badge tone={presence.tone} dot>
                {presence.label}
              </Badge>
            </div>
            <div className="truncate text-[12px] text-[var(--eh-text-muted)]">
              {kind.label}
              {machine.host && machine.host !== machine.name ? ` · ${machine.host}` : ""}
              {presence.asleep ? " · Won't take new sessions until awake" : ""}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[12px] tabular-nums text-[var(--eh-text-muted)]">
          {openSessions > 0 ? (
            <span>
              {openSessions} open{workingSessions > 0 ? ` · ${workingSessions} working` : ""}
              {queuedSessions > 0 ? ` · ${queuedSessions} queued` : ""}
            </span>
          ) : (
            <span>No sessions</span>
          )}
        </div>
      </CardHeader>

      <CardBody className="flex flex-col gap-3.5 pt-0">
        {/* Live Warnings (suppressed when Asleep, matching GPUI) */}
        {!presence.asleep && (!machine.placeable || machine.warnings.length > 0) && (
          <div className="flex flex-col gap-1.5">
            {!machine.placeable && (
              <div className="flex items-center gap-2 rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-1.5 text-[12px] text-[var(--eh-danger-text)]">
                <Icon name="triangle-alert" className="h-3.5 w-3.5 shrink-0" />
                <span>Not taking new sessions: {machine.skipWhy ?? "unreachable"}</span>
              </div>
            )}
            {machine.warnings.map((w, i) => (
              <div
                key={i}
                className={cn(
                  "flex items-center gap-2 rounded-[8px] px-3 py-1.5 text-[12px]",
                  w.level === "warn"
                    ? "bg-[var(--eh-warn-soft)] text-[var(--eh-warn-text)]"
                    : "bg-[var(--eh-danger-soft)] text-[var(--eh-danger-text)]",
                )}
              >
                <Icon name="triangle-alert" className="h-3.5 w-3.5 shrink-0" />
                <span>{w.text}</span>
              </div>
            ))}
          </div>
        )}

        {/* Compact Summary Telemetry Strip */}
        <div className={cn("grid grid-cols-1 gap-2.5 sm:grid-cols-3", presence.asleep && "opacity-65")}>
          {machine.cpu && (
            <div className="rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5">
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[var(--eh-text-muted)]">CPU ({machine.cpu.cores} cores)</span>
                <span className="tabular-nums font-semibold text-[var(--eh-text)]">{Math.round(cpuRatio * 100)}%</span>
              </div>
              <ProgressBar value={cpuRatio * 100} size="sm" tone={metricTone(cpuRatio)} />
              <div className="mt-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
                Load {machine.cpu.load1.toFixed(1)} · {machine.cpu.load5.toFixed(1)} · {machine.cpu.load15.toFixed(1)}
              </div>
            </div>
          )}

          {machine.memory && (
            <div className="rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5">
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[var(--eh-text-muted)]">RAM</span>
                <span className="tabular-nums font-semibold text-[var(--eh-text)]">
                  {formatBytesGb(memUsed)} / {formatBytesGb(machine.memory.total)}
                </span>
              </div>
              <ProgressBar
                value={memRatio * 100}
                size="sm"
                tone={
                  machine.memory.pressure === "critical" ? "danger" : machine.memory.pressure === "warn" ? "warn" : metricTone(memRatio)
                }
              />
              <div className="mt-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
                {formatBytesGb(machine.memory.available)} free · pressure {machine.memory.pressure}
              </div>
            </div>
          )}

          {machine.disks[0] && (
            <div className="rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5">
              <div className="mb-1 flex items-center justify-between text-[11.5px]">
                <span className="font-medium text-[var(--eh-text-muted)]">Disk ({machine.disks[0].path})</span>
                <span className="tabular-nums font-semibold text-[var(--eh-text)]">{formatBytesGb(machine.disks[0].free)} free</span>
              </div>
              <ProgressBar
                value={machine.disks[0].total > 0 ? ((machine.disks[0].total - machine.disks[0].free) / machine.disks[0].total) * 100 : 0}
                size="sm"
                tone="info"
              />
              <div className="mt-1 text-[11px] tabular-nums text-[var(--eh-text-faint)]">
                of {formatBytesGb(machine.disks[0].total)} total
              </div>
            </div>
          )}
        </div>

        {/* Account Quota Bars */}
        {accounts.length > 0 && (
          <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-faint)]">Accounts on this hut</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {accounts.map((acct) => (
                <div
                  key={acct.id}
                  className="flex flex-col gap-1.5 rounded-[8px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold text-[var(--eh-text)]">{acct.name}</div>
                      {acct.email && <div className="truncate text-[11px] text-[var(--eh-text-faint)]">{acct.email}</div>}
                    </div>
                    {acct.loggedIn === false ? (
                      <Badge tone="danger">Not logged in</Badge>
                    ) : acct.enabled === false ? (
                      <Badge tone="danger">Off</Badge>
                    ) : null}
                  </div>
                  {acct.used5h !== null && acct.used5h !== undefined && (
                    <ProgressBar
                      value={acct.used5h}
                      size="sm"
                      tone={quotaTone(acct.used5h)}
                      label={`5-hour ${formatResetTime(acct.resets5h)}`}
                      showValue
                    />
                  )}
                  {acct.used7d !== null && acct.used7d !== undefined && (
                    <ProgressBar
                      value={acct.used7d}
                      size="sm"
                      tone={quotaTone(acct.used7d)}
                      label={`Week ${formatResetTime(acct.resets7d)}`}
                      showValue
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Expandable Hardware, GPU Processes, Battery & 24h Sparkline */}
        <div>
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
          >
            <span className="flex items-center gap-1.5">
              {detailsOpen ? <Icon name="chevron-down" className="h-3.5 w-3.5" /> : <Icon name="chevron-right" className="h-3.5 w-3.5" />}
              <span>Details · GPUs, battery, sessions &amp; 24h history</span>
            </span>
            {machine.battery && (
              <span className="inline-flex items-center gap-1 text-[11.5px] tabular-nums">
                <Icon name="battery-charging" className="h-3.5 w-3.5" />
                {machine.battery.percent ?? 0}% {machine.battery.plugged ? "plugged in" : machine.battery.state}
              </span>
            )}
          </button>

          {detailsOpen && (
            <div className="mt-2.5 flex flex-col gap-3 border-t border-[var(--eh-border-subtle)] pt-3">
              {machine.history.length > 1 && (
                <div className="flex flex-col gap-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowSparkline((v) => !v)}
                      className="text-[11.5px] font-medium text-[var(--eh-accent)] hover:underline"
                    >
                      {showSparkline ? "Hide 24h sparkline" : "Show 24h sparkline"}
                    </button>
                  </div>
                  {showSparkline && (
                    <HutSparkline history={machine.history} memTotalBytes={machine.memory?.total} cpuCores={machine.cpu?.cores} />
                  )}
                </div>
              )}

              {/* GPUs & Holding Processes */}
              {machine.gpus.map((gpu) => {
                const vramRatio = gpu.memTotal > 0 ? (gpu.memUsed / gpu.memTotal) * 100 : 0;
                const displayName = gpu.name.replace(/^NVIDIA GeForce\s+/i, "").replace(/^NVIDIA\s+/i, "");
                return (
                  <div
                    key={gpu.index}
                    className="flex flex-col gap-2 rounded-[9px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--eh-text)]">
                        <Icon name="cpu" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />
                        <span>{displayName}</span>
                        {gpu.shared && <Badge tone="neutral">Unified</Badge>}
                      </div>
                      <span className="text-[11.5px] tabular-nums text-[var(--eh-text-muted)]">
                        {gpu.util !== null ? `${Math.round(gpu.util * 100)}% busy` : "Idle"}
                        {gpu.temp !== null ? ` · ${gpu.temp}°C` : ""}
                        {gpu.power !== null ? ` · ${gpu.power} W` : ""}
                      </span>
                    </div>
                    <ProgressBar
                      value={vramRatio}
                      size="sm"
                      tone={metricTone(vramRatio / 100)}
                      label={`${gpu.shared ? "Unified" : "VRAM"} ${formatBytesGb(gpu.memUsed)} / ${formatBytesGb(gpu.memTotal)}`}
                      showValue
                    />
                    {gpu.procs.length > 0 && (
                      <div className="flex flex-col gap-1 border-t border-[var(--eh-border-subtle)] pt-1.5">
                        <div className="text-[11px] font-semibold text-[var(--eh-text-faint)]">Holding VRAM</div>
                        {gpu.procs.map((proc) => (
                          <div key={proc.pid} className="flex items-center justify-between text-[11.5px] text-[var(--eh-text-muted)]">
                            <span className="truncate font-mono">
                              {proc.name} (pid {proc.pid}){proc.unit ? ` · ${proc.unit}` : ""}
                            </span>
                            <span className="tabular-nums">{formatBytesGb(proc.mem)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Disks & Battery & Runner Cap */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {machine.disks.slice(1).map((disk) => (
                  <div
                    key={disk.path}
                    className="flex items-center justify-between rounded-[8px] border border-[var(--eh-border-subtle)] px-3 py-2 text-[12px]"
                  >
                    <span className="flex items-center gap-1.5 font-mono text-[var(--eh-text)]">
                      <Icon name="hard-drive" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" />
                      {disk.path}
                    </span>
                    <span className="tabular-nums text-[var(--eh-text-muted)]">
                      {formatBytesGb(disk.free)} free of {formatBytesGb(disk.total)}
                    </span>
                  </div>
                ))}

                {machine.runner && (
                  <div className="flex flex-col gap-1 rounded-[8px] border border-[var(--eh-border-subtle)] px-3 py-2 text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--eh-text)]">Runner RSS</span>
                      <span className="tabular-nums text-[var(--eh-text-muted)]">{formatBytesGb(machine.runner.rss)}</span>
                    </div>
                    {machine.runner.cap?.max && (
                      <ProgressBar
                        value={((machine.runner.cap.used ?? machine.runner.rss) / machine.runner.cap.max) * 100}
                        size="sm"
                        tone="info"
                        label={`Cap ${formatBytesGb(machine.runner.cap.max)}${machine.runner.cap.by ? ` · ${machine.runner.cap.by}` : ""}`}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Active Sessions */}
              {machine.sessions.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--eh-text-faint)]">
                    Sessions here · {machine.sessions.length}
                  </div>
                  {machine.sessions.map((sess) => (
                    <div
                      key={sess.id}
                      className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--eh-border-subtle)] px-2.5 py-1.5 text-[12px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--eh-text)]">{sess.title || sess.id}</div>
                        <div className="truncate text-[11px] text-[var(--eh-text-muted)]">
                          {sess.running ? "Running" : sess.status}
                          {sess.doing ? ` · ${sess.doing}` : ""}
                          {sess.accountName ? ` · ${sess.accountName}` : ""}
                        </div>
                      </div>
                      {sess.used5h !== null && <Badge tone="neutral">{sess.used5h}% 5h</Badge>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
