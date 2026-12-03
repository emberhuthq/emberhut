import { Check, Cloud, Copy, ExternalLink, KeyRound, LogOut, Plus, RefreshCw, Server, Trash2, UserCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cloudAccountApi, formatMachineLastSeen, isLoopbackServerUrl, linkLocalHutToAccount, relayConnectHint } from "@/api/account.ts";
import type { EmberhutApiClient } from "@/api/client.ts";
import { Badge, Button, Card, CardBody, Input, Select, useToast } from "@/design-system/index.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { AccountAuthState, AccountProviderConfig } from "@/shared/ipc.ts";

export interface AccountSignInPanelProps {
  variant?: "settings" | "connect";
  activeServerUrl?: string | null;
  getClient?: () => EmberhutApiClient | null;
  onSelectServerUrl?: (url: string) => void;
}

const DEFAULT_CUSTOM_CONFIG: AccountProviderConfig = {
  issuer: "https://emberhut.com",
  clientId: "",
  directoryUrl: "https://relay.emberhut.com",
  relayDomain: "relay.emberhut.com",
};

/** Hosted cloud account OIDC sign-in (PKCE browser + RFC 8628 device grant), multi-account switcher, and hut directory manager. */
export function AccountSignInPanel({
  variant = "settings",
  activeServerUrl = null,
  getClient,
  onSelectServerUrl,
}: AccountSignInPanelProps) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { pushToast } = useToast();

  const [auth, setAuth] = useState<AccountAuthState | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [providerDraft, setProviderDraft] = useState<AccountProviderConfig>(DEFAULT_CUSTOM_CONFIG);
  const [addingAnother, setAddingAnother] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlinkAskId, setUnlinkAskId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    let active = true;
    cloudAccountApi
      .getStatus()
      .then((initial) => {
        if (!active) return;
        setAuth(initial);
        if (initial.defaultConfig) {
          setProviderDraft(initial.defaultConfig);
        }
        if (initial.phase === "signed_in" && initial.machines === null) {
          cloudAccountApi.listMachines().catch(() => undefined);
        }
      })
      .catch(() => undefined);
    const unsub = cloudAccountApi.onChange((next) => {
      if (active) setAuth(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const effectiveConfig = (): AccountProviderConfig | undefined => {
    if (auth?.defaultConfig && !configOpen) return undefined;
    if (
      !providerDraft.issuer.trim() ||
      !providerDraft.clientId.trim() ||
      !providerDraft.directoryUrl.trim() ||
      !providerDraft.relayDomain.trim()
    ) {
      return auth?.defaultConfig ?? undefined;
    }
    return providerDraft;
  };

  const startDeviceSignIn = async () => {
    const cfg = effectiveConfig();
    if (!cfg && !auth?.configured) {
      setConfigOpen(true);
      pushToast({ title: "Enter your cloud provider issuer, client ID, directory, and relay domain", tone: "info" });
      return;
    }
    const next = await cloudAccountApi.startDeviceGrant(cfg);
    setAuth(next);
    setAddingAnother(false);
  };

  const startPkceSignIn = async () => {
    const cfg = effectiveConfig();
    if (!cfg && !auth?.configured) {
      setConfigOpen(true);
      pushToast({ title: "Enter your cloud provider issuer, client ID, directory, and relay domain", tone: "info" });
      return;
    }
    const next = await cloudAccountApi.startPkce(cfg);
    setAuth(next);
    setAddingAnother(false);
  };

  const handleLinkLocalHut = async () => {
    if (!auth?.activeAccount) return;
    setLinking(true);
    try {
      const client = getClient?.() ?? null;
      await linkLocalHutToAccount(client, activeServerUrl, auth.activeAccount);
      pushToast({ title: "Added this hut to your account", tone: "success" });
    } catch (err) {
      pushToast({
        title: "Could not link hut",
        description: err instanceof Error ? err.message : "Error",
        tone: "danger",
      });
    } finally {
      setLinking(false);
    }
  };

  const copyDeviceCode = (code: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).catch(() => undefined);
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  const active = auth?.activeAccount ?? null;
  const showSignInControls = !auth || auth.phase === "signed_out" || addingAnother;
  const canLinkLocal = Boolean(active && isLoopbackServerUrl(activeServerUrl) && getClient?.());

  return (
    <Card data-testid="cloud-account-panel">
      <CardBody className="flex flex-col gap-3.5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-[var(--eh-accent)]" aria-hidden="true" />
            <div>
              <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Cloud Account &amp; Hut Directory</div>
              <div className="text-[11.5px] text-[var(--eh-text-muted)]">
                {variant === "connect"
                  ? "Sign in with a hosted account to list your huts, or connect directly below."
                  : "Lists your huts across devices and enables relay discovery. Pairing codes remain device-scoped."}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {active && (
              <Badge tone="success" dot>
                {active.email ?? active.name ?? active.accountId}
              </Badge>
            )}
            <Button size="sm" variant="ghost" onClick={() => setConfigOpen((v) => !v)}>
              {configOpen ? "Hide provider" : "Provider"}
            </Button>
          </div>
        </div>

        {configOpen && (
          <div className="grid grid-cols-1 gap-2.5 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3 sm:grid-cols-2">
            <Input
              label="OIDC Issuer"
              value={providerDraft.issuer}
              onChange={(e) => setProviderDraft((p) => ({ ...p, issuer: e.target.value }))}
              placeholder="https://emberhut.com"
            />
            <Input
              label="OAuth Client ID"
              value={providerDraft.clientId}
              onChange={(e) => setProviderDraft((p) => ({ ...p, clientId: e.target.value }))}
              placeholder="emberhut-desktop"
            />
            <Input
              label="Directory URL"
              value={providerDraft.directoryUrl}
              onChange={(e) => setProviderDraft((p) => ({ ...p, directoryUrl: e.target.value }))}
              placeholder="https://relay.emberhut.com"
            />
            <Input
              label="Relay Domain"
              value={providerDraft.relayDomain}
              onChange={(e) => setProviderDraft((p) => ({ ...p, relayDomain: e.target.value }))}
              placeholder="relay.emberhut.com"
            />
          </div>
        )}

        {auth?.error && (
          <div
            data-testid="cloud-account-error"
            className="rounded-[8px] bg-[var(--eh-danger-soft)] px-3 py-2 text-[12px] text-[var(--eh-danger-text)]"
          >
            {auth.error}
          </div>
        )}

        {/* Active Sign-In Flow */}
        {auth?.phase === "signing_in" && auth.signIn && (
          <div
            data-testid="cloud-account-signing-in"
            className="flex flex-col gap-3 rounded-[10px] border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] p-3.5"
          >
            {auth.signIn.kind === "starting" && (
              <div className="text-[12.5px] text-[var(--eh-text-muted)]">Asking your account provider for a sign-in session…</div>
            )}

            {auth.signIn.kind === "device_code" && (
              <div className="flex flex-col gap-2.5">
                <div className="text-[12.5px] text-[var(--eh-text-muted)]">
                  Open the sign-in page in your browser and confirm this one-time code:
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <code
                    data-testid="cloud-account-user-code"
                    className="rounded-[8px] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-3 py-1.5 font-mono text-[20px] font-bold tracking-wider text-[var(--eh-text)]"
                  >
                    {auth.signIn.userCode}
                  </code>
                  {auth.signIn.userCode && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconLeft={copiedCode ? <Check className="h-3.5 w-3.5 text-[var(--eh-success)]" /> : <Copy className="h-3.5 w-3.5" />}
                      onClick={() => copyDeviceCode(auth.signIn?.userCode ?? "")}
                    >
                      {copiedCode ? "Copied" : "Copy code"}
                    </Button>
                  )}
                  {auth.signIn.pageUrl && (
                    <Button
                      size="sm"
                      variant="primary"
                      iconLeft={<ExternalLink className="h-3.5 w-3.5" />}
                      onClick={() => {
                        bridge.shell.openExternal(auth.signIn?.pageUrl ?? "").catch(() => undefined);
                      }}
                    >
                      Open sign-in page
                    </Button>
                  )}
                </div>
              </div>
            )}

            {auth.signIn.kind === "pkce_window" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] text-[var(--eh-text-muted)]">Finish signing in inside the browser window that opened.</span>
                {auth.signIn.pageUrl && (
                  <Button
                    size="sm"
                    variant="secondary"
                    iconLeft={<ExternalLink className="h-3.5 w-3.5" />}
                    onClick={() => {
                      bridge.shell.openExternal(auth.signIn?.pageUrl ?? "").catch(() => undefined);
                    }}
                  >
                    Reopen browser
                  </Button>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  cloudAccountApi.cancelSignIn().catch(() => undefined);
                }}
              >
                Cancel sign-in
              </Button>
            </div>
          </div>
        )}

        {/* Signed Out or Adding Another Account */}
        {showSignInControls && auth?.phase !== "signing_in" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              data-testid="cloud-signin-pkce"
              iconLeft={<UserCheck className="h-3.5 w-3.5" />}
              onClick={() => {
                startPkceSignIn().catch(() => undefined);
              }}
            >
              Sign in with Browser
            </Button>
            <Button
              size="sm"
              variant="secondary"
              data-testid="cloud-signin-device"
              iconLeft={<KeyRound className="h-3.5 w-3.5" />}
              onClick={() => {
                startDeviceSignIn().catch(() => undefined);
              }}
            >
              Sign in with Device Code
            </Button>
            {addingAnother && (
              <Button size="sm" variant="ghost" onClick={() => setAddingAnother(false)}>
                Done
              </Button>
            )}
          </div>
        )}

        {/* Signed In: Multi-Account Switcher & Linked Huts Directory */}
        {active && auth?.phase === "signed_in" && (
          <div className="flex flex-col gap-3">
            {active.unkeptReason && (
              <div className="text-[12px] text-[var(--eh-text-muted)]">Signed in until the app quits: {active.unkeptReason}</div>
            )}

            <div className="flex flex-wrap items-end justify-between gap-2">
              {auth.accounts.length > 1 ? (
                <div className="min-w-[220px] flex-1">
                  <Select
                    label="Active cloud account"
                    value={active.key}
                    onChange={(nextKey) => {
                      cloudAccountApi.switchAccount(nextKey).catch(() => undefined);
                    }}
                    options={auth.accounts.map((acc) => ({
                      value: acc.key,
                      label: acc.email ?? acc.name ?? acc.accountId,
                      description: acc.relayDomain,
                    }))}
                  />
                </div>
              ) : (
                <div className="text-[12.5px] text-[var(--eh-text-muted)]">
                  Signed in as <span className="font-medium text-[var(--eh-text)]">{active.email ?? active.accountId}</span> ·{" "}
                  <span className="font-mono">{active.relayDomain}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="ghost" iconLeft={<Plus className="h-3.5 w-3.5" />} onClick={() => setAddingAnother((v) => !v)}>
                  Add account
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  iconLeft={<RefreshCw className="h-3.5 w-3.5" />}
                  loading={auth.fetchingMachines}
                  onClick={() => {
                    cloudAccountApi.listMachines().catch(() => undefined);
                  }}
                >
                  Refresh
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  iconLeft={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() => {
                    cloudAccountApi.signOut(active.key).catch(() => undefined);
                  }}
                >
                  Sign out
                </Button>
              </div>
            </div>

            {/* Directory Machines List */}
            <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--eh-text-faint)]">
                  Linked Huts ({auth.machines?.length ?? 0})
                </span>
                {variant === "settings" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canLinkLocal || linking}
                    loading={linking}
                    onClick={() => {
                      handleLinkLocalHut().catch(() => undefined);
                    }}
                  >
                    Add this hut
                  </Button>
                )}
              </div>

              {auth.machines === null ? (
                <div className="text-[12px] text-[var(--eh-text-muted)]">Fetching your huts…</div>
              ) : auth.machines.length === 0 ? (
                <div className="text-[12px] text-[var(--eh-text-muted)]">No huts in your account yet.</div>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
                  {auth.machines.map((machine) => {
                    const askingUnlink = unlinkAskId === machine.id;
                    return (
                      <div key={machine.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              machine.connected ? "bg-[var(--eh-success)]" : "bg-[var(--eh-text-faint)]"
                            }`}
                          />
                          <Server className="h-3.5 w-3.5 shrink-0 text-[var(--eh-text-muted)]" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium text-[var(--eh-text)]">{machine.name}</div>
                            <div className="truncate text-[11.5px] text-[var(--eh-text-muted)]">
                              {machine.connected ? "Connected" : `Last seen ${formatMachineLastSeen(machine.lastSeen)}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {onSelectServerUrl && !askingUnlink && (
                            <Button size="sm" variant="subtle" onClick={() => onSelectServerUrl(relayConnectHint(machine))}>
                              Use hut
                            </Button>
                          )}
                          {!askingUnlink ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              data-testid={`unlink-machine-${machine.id}`}
                              iconLeft={<Trash2 className="h-3 w-3" />}
                              onClick={() => setUnlinkAskId(machine.id)}
                            >
                              Unlink
                            </Button>
                          ) : (
                            <>
                              <span className="text-[11.5px] text-[var(--eh-text-muted)]">Unlink {machine.name}?</span>
                              <Button size="sm" variant="ghost" onClick={() => setUnlinkAskId(null)}>
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                data-testid={`confirm-unlink-machine-${machine.id}`}
                                onClick={() => {
                                  setUnlinkAskId(null);
                                  cloudAccountApi.unlinkMachine(machine.id).catch((err) => {
                                    pushToast({
                                      title: "Could not unlink hut",
                                      description: err instanceof Error ? err.message : "Error",
                                      tone: "danger",
                                    });
                                  });
                                }}
                              >
                                Confirm
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {variant === "settings" && !canLinkLocal && (
                <div className="text-[11.5px] text-[var(--eh-text-faint)]">
                  Adding a hut works only while connected to a server running on this computer.
                </div>
              )}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
