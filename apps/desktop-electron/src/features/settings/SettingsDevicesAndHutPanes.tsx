import { useCallback, useEffect, useMemo, useState } from "react";
import type { AuthDevice, PairingCode } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, EmptyState, Switch, useToast, Icon } from "@/design-system/index.ts";
import { PREVIEW_AUTH_DEVICES } from "@/features/phase4PreviewData.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { HutStatusSnapshot } from "@/shared/ipc.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { QrMatrixSvg } from "./QrMatrixSvg.tsx";

export interface SettingsDevicesPaneProps {
  onStartHut: () => Promise<HutStatusSnapshot>;
  onStopHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
}

/** Settings pane: Paired Devices, Mobile/Desktop QR Pairing Generator, Server Failover, and Local Hut Sidecar controls + logs. */
export function SettingsDevicesPane({ onStartHut, onStopHut, onMintLocalPairCode }: SettingsDevicesPaneProps) {
  const store = useWorkspaceStoreApi();
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { pushToast } = useToast();

  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const primaryUrl = useWorkspace((s) => s.primaryUrl);
  const fallbackUrl = useWorkspace((s) => s.fallbackUrl);
  const activeUrl = useWorkspace((s) => s.activeUrl);
  const failover = useWorkspace((s) => s.failover);
  const hutStatus = useWorkspace((s) => s.hutStatus);

  const devices: readonly AuthDevice[] =
    state?.auth?.devices && state.auth.devices.length > 0 ? state.auth.devices : connectionMode === "preview" ? PREVIEW_AUTH_DEVICES : [];

  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [mintingPair, setMintingPair] = useState(false);
  const [logs, setLogs] = useState<string>("");
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [hutBusy, setHutBusy] = useState(false);
  const [tryingPrimary, setTryingPrimary] = useState(false);

  const refreshLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const content = await bridge.hut.readLogs(200);
      setLogs(content);
    } finally {
      setLoadingLogs(false);
    }
  }, [bridge]);

  useEffect(() => {
    refreshLogs().catch(() => undefined);
  }, [refreshLogs]);

  const handleMintPairCode = async () => {
    setMintingPair(true);
    try {
      const client = store.getState().getClient();
      if (client && connectionMode !== "preview") {
        const res = await client.mintPairingCode();
        setPairing(res);
      } else {
        const localCode = await onMintLocalPairCode().catch(() => "PAIR-4829");
        setPairing({
          ok: true,
          code: localCode,
          expires: new Date(Date.now() + 10 * 60_000).toISOString(),
          link: `emberhut://connect?code=${encodeURIComponent(localCode)}&server=${encodeURIComponent(activeUrl ?? "http://127.0.0.1:18990")}`,
        });
      }
    } finally {
      setMintingPair(false);
    }
  };

  const handleRevokeDevice = async (deviceId: number) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      pushToast({ title: `Signed out device #${deviceId} (preview)`, tone: "info" });
      return;
    }
    await client.applySettings({ authRevoke: deviceId });
    await store.getState().refreshRoomState();
    pushToast({ title: "Device signed out", tone: "success" });
  };

  const handleSetKeepLit = async (patch: { whenClosed?: boolean; atLogin?: boolean }) => {
    const cur = hutStatus?.keep ?? { whenClosed: false, atLogin: false };
    const nextStatus = await bridge.hut.setKeepLit({
      whenClosed: patch.whenClosed ?? cur.whenClosed,
      atLogin: patch.atLogin ?? cur.atLogin,
    });
    store.getState().setHutStatus(nextStatus);
  };

  const copyText = (value: string, label: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).catch(() => undefined);
    }
    pushToast({ title: `Copied ${label}`, tone: "info" });
  };

  const qrPayload = pairing?.link ?? pairing?.code ?? "";

  return (
    <div className="flex flex-col gap-5" data-testid="settings-pane-devices">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold text-[var(--eh-text)]">Devices, Huts &amp; Local Sidecar</h2>
          <p className="text-[12.5px] text-[var(--eh-text-muted)]">
            Pair mobile or companion devices, inspect server failover, and manage your local Hut process.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            data-testid="settings-switch-hut"
            onClick={() => store.getState().navigate({ kind: "connect" })}
          >
            Switch Hut
          </Button>
          <Button
            size="sm"
            variant="secondary"
            iconLeft={<Icon name="server" className="h-3.5 w-3.5" />}
            onClick={() => store.getState().navigate({ kind: "machines" })}
          >
            Huts &amp; Machines
          </Button>
        </div>
      </div>

      {/* Pairing Code & QR */}
      <Card>
        <CardBody className="flex flex-col gap-3.5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Pair another device</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                One-time code valid for 10 minutes over encrypted session pairing.
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={mintingPair}
              iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />}
              onClick={() => {
                handleMintPairCode().catch(() => undefined);
              }}
            >
              Generate pairing code
            </Button>
          </div>

          {pairing && (
            <div className="flex flex-wrap items-center gap-4 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3.5">
              <QrMatrixSvg value={qrPayload} sizePx={128} label="Device pairing QR" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span data-testid="pairing-code-value" className="font-mono text-[18px] font-bold tracking-widest text-[var(--eh-text)]">
                    {pairing.code}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    iconLeft={<Icon name="copy" className="h-3.5 w-3.5" />}
                    onClick={() => copyText(pairing.code, "pairing code")}
                  >
                    Copy code
                  </Button>
                </div>
                {pairing.link && <div className="truncate font-mono text-[11.5px] text-[var(--eh-text-muted)]">{pairing.link}</div>}
                <div className="text-[11.5px] text-[var(--eh-text-faint)]">
                  Expires {new Date(pairing.expires).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                </div>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Paired Devices */}
      <Card>
        <CardBody className="flex flex-col gap-2.5 py-3.5">
          <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Signed-in devices ({devices.length})</div>
          {devices.length === 0 ? (
            <EmptyState title="No paired devices yet" description="Generate a pairing code above to link a laptop or phone." />
          ) : (
            <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
              {devices.map((dev) => {
                const isMobile = /phone|ios|android|ipad/i.test(`${dev.name ?? ""} ${dev.model ?? ""}`);
                const seenIso = dev.lastSeen ?? dev.seen ?? dev.created;
                return (
                  <div key={dev.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isMobile ? (
                        <Icon name="smartphone" className="h-4 w-4 shrink-0 text-[var(--eh-accent)]" />
                      ) : (
                        <Icon name="laptop" className="h-4 w-4 shrink-0 text-[var(--eh-info)]" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[var(--eh-text)]">{dev.name ?? `Device #${dev.id}`}</div>
                        <div className="truncate text-[11.5px] text-[var(--eh-text-muted)]">
                          {dev.model ?? "Desktop / Web"} {seenIso ? `· Last seen ${new Date(seenIso).toLocaleDateString()}` : ""}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      iconLeft={<Icon name="log-out" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        handleRevokeDevice(dev.id).catch(() => undefined);
                      }}
                    >
                      Sign out
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>

      {/* Servers & Failover */}
      <Card>
        <CardBody className="flex flex-col gap-3 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Hut Servers &amp; Failover</div>
              <div className="text-[12px] text-[var(--eh-text-muted)]">
                Active endpoint: <span className="font-mono text-[var(--eh-text)]">{activeUrl ?? primaryUrl ?? "Preview sandbox"}</span>
              </div>
            </div>
            {fallbackUrl && (
              <Button
                size="sm"
                variant="secondary"
                loading={tryingPrimary}
                onClick={() => {
                  setTryingPrimary(true);
                  store
                    .getState()
                    .tryPrimary()
                    .finally(() => setTryingPrimary(false))
                    .catch(() => undefined);
                }}
              >
                Try primary
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
            <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5">
              <div className="text-[11px] uppercase tracking-wide text-[var(--eh-text-faint)]">Primary</div>
              <div className="truncate font-mono text-[var(--eh-text)]">{primaryUrl ?? "http://127.0.0.1:18990"}</div>
            </div>
            <div className="rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-2.5">
              <div className="text-[11px] uppercase tracking-wide text-[var(--eh-text-faint)]">Fallback</div>
              <div className="truncate font-mono text-[var(--eh-text)]">
                {fallbackUrl ?? "None configured"} {failover?.role === "fallback" ? "(Active)" : ""}
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Local Hut Sidecar & Logs */}
      <Card>
        <CardBody className="flex flex-col gap-3.5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Icon name="terminal" className="h-4 w-4 text-[var(--eh-accent)]" />
              <div>
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--eh-text)]">
                  <span>Local Hut Sidecar</span>
                  <Badge tone={hutStatus?.running ? "success" : hutStatus?.available ? "warn" : "neutral"} dot>
                    {hutStatus?.running ? "Running" : hutStatus?.available ? "Stopped" : "External / Unavailable"}
                  </Badge>
                </div>
                <div className="font-mono text-[11.5px] text-[var(--eh-text-muted)]">
                  {hutStatus?.logPath ?? "~/.local/state/emberhut/hut.log"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {hutStatus?.running ? (
                <Button
                  size="sm"
                  variant="danger"
                  loading={hutBusy}
                  iconLeft={<Icon name="square" className="h-3 w-3" />}
                  onClick={() => {
                    setHutBusy(true);
                    onStopHut()
                      .then(() => refreshLogs())
                      .finally(() => setHutBusy(false))
                      .catch(() => undefined);
                  }}
                >
                  Stop Hut
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={hutBusy}
                  iconLeft={<Icon name="play" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setHutBusy(true);
                    onStartHut()
                      .then(() => refreshLogs())
                      .finally(() => setHutBusy(false))
                      .catch(() => undefined);
                  }}
                >
                  Start Hut
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2.5 border-t border-[var(--eh-border-subtle)] pt-3">
            <Switch
              checked={hutStatus?.keep.whenClosed ?? false}
              onCheckedChange={(checked) => {
                handleSetKeepLit({ whenClosed: checked }).catch(() => undefined);
              }}
              label="Keep the Hut lit when window closes"
              description="Leave your local server running in the background after closing the desktop window."
            />
            <Switch
              checked={hutStatus?.keep.atLogin ?? false}
              onCheckedChange={(checked) => {
                handleSetKeepLit({ atLogin: checked }).catch(() => undefined);
              }}
              label="Launch Hut automatically at login"
              description="Register OS background agent so tasks and watches stay responsive on startup."
            />
          </div>

          <div className="flex flex-col gap-2 border-t border-[var(--eh-border-subtle)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--eh-text-muted)]">Recent Sidecar Logs</span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  iconLeft={<Icon name="copy" className="h-3.5 w-3.5" />}
                  onClick={() => copyText(logs, "hut logs")}
                >
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={loadingLogs}
                  iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    refreshLogs().catch(() => undefined);
                  }}
                >
                  Refresh
                </Button>
              </div>
            </div>
            <pre
              data-testid="hut-logs-viewer"
              className="max-h-[180px] overflow-auto rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-code-bg)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--eh-text)]"
            >
              {logs || "No log output captured yet."}
            </pre>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
