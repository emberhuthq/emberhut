import { useCallback, useEffect, useState } from "react";
import type { ChromePairing, ChromeProfile, EnvironmentsPage, SwitchPage } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, Input, Switch, useToast, Icon } from "@/design-system/index.ts";
import { PREVIEW_CHROME, PREVIEW_ENVIRONMENTS, PREVIEW_SWITCHES } from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const EMPTY_ENVS_PAGE: EnvironmentsPage = { at: "", summary: { ok: 0, warn: 0, down: 0 }, groups: [] };
const EMPTY_SWITCHES_PAGE: SwitchPage = { at: "", account: null, live: false, mcp: [], skills: [], note: null };

/** Settings pane: Connected Environments/Data Sources + MCP Tools & Skills switches. */
export function SettingsConnectionsPane() {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const isPreview = connectionMode === "preview";

  const [envPage, setEnvPage] = useState<EnvironmentsPage>(() => (isPreview ? PREVIEW_ENVIRONMENTS : EMPTY_ENVS_PAGE));
  const [switches, setSwitches] = useState<SwitchPage>(() => (isPreview ? PREVIEW_SWITCHES : EMPTY_SWITCHES_PAGE));
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const client = store.getState().getClient();
    if (!client || isPreview) {
      setEnvPage(isPreview ? PREVIEW_ENVIRONMENTS : EMPTY_ENVS_PAGE);
      setSwitches(isPreview ? PREVIEW_SWITCHES : EMPTY_SWITCHES_PAGE);
      return;
    }
    const [eRes, sRes] = await Promise.all([client.getEnvironments(), client.getSwitches()]);
    setEnvPage(eRes);
    setSwitches(sRes);
  }, [isPreview, store]);

  useEffect(() => {
    loadAll().catch(() => undefined);
  }, [loadAll]);

  const handleToggleSwitch = async (kind: "mcp" | "skill", name: string, on: boolean) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setSwitches((prev) => ({
        ...prev,
        mcp: kind === "mcp" ? prev.mcp.map((m) => (m.name === name ? { ...m, on, state: on ? "connected" : "off" } : m)) : prev.mcp,
        skills: kind === "skill" ? prev.skills.map((s) => (s.name === name ? { ...s, on } : s)) : prev.skills,
      }));
      return;
    }
    const next = await client.setSwitch({ kind, name, on });
    setSwitches(next);
  };

  const handleReconnect = async (name: string) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setSwitches((prev) => ({
        ...prev,
        mcp: prev.mcp.map((m) => (m.name === name ? { ...m, state: "connected", error: null, on: true } : m)),
      }));
      pushToast({ title: `Reconnected ${name}`, tone: "success" });
      return;
    }
    const next = await client.setSwitch({ kind: "reconnect", name });
    setSwitches(next);
  };

  const handleCheckEnv = async (id: string) => {
    const client = store.getState().getClient();
    if (!client || isPreview) {
      pushToast({ title: `Checked ${id} environment health`, tone: "info" });
      return;
    }
    setCheckingId(id);
    try {
      const next = await client.checkEnvironment(id, "check");
      setEnvPage(next);
    } catch (err) {
      pushToast({ title: "Environment check failed", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    } finally {
      setCheckingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5" data-testid="settings-pane-connections">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold text-[var(--eh-text)]">Connections, MCP &amp; Skills</h2>
          <p className="text-[12.5px] text-[var(--eh-text-muted)]">
            Data sources, local helper bridges, Model Context servers, and skills.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          iconLeft={<Icon name="external-link" className="h-3.5 w-3.5" />}
          onClick={() => store.getState().navigate({ kind: "environment" })}
        >
          Full Environments view
        </Button>
      </div>

      {/* Environments groups */}
      {envPage.groups.map((grp) => (
        <Card key={grp.id}>
          <CardBody className="flex flex-col gap-2.5 py-3.5">
            <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">{grp.title}</div>
            <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
              {grp.items.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2.5 py-2 first:pt-0.5 last:pb-0.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-[var(--eh-text)]">{item.name}</span>
                      <Badge
                        tone={
                          item.state === "ok" ? "success" : item.state === "warn" ? "warn" : item.state === "down" ? "danger" : "neutral"
                        }
                        dot
                      >
                        {item.status}
                      </Badge>
                    </div>
                    <div className="truncate text-[12px] text-[var(--eh-text-muted)]">{item.detail}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={checkingId === item.id}
                      onClick={() => {
                        handleCheckEnv(item.id).catch(() => undefined);
                      }}
                    >
                      Check
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => store.getState().navigate({ kind: "environment", environmentId: item.id })}
                    >
                      Inspect
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      ))}

      {/* MCP Servers */}
      <Card>
        <CardBody className="flex flex-col gap-2.5 py-3.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--eh-text)]">
            <Icon name="plug" className="h-4 w-4 text-[var(--eh-accent)]" />
            <span>MCP Servers ({switches.mcp.length})</span>
          </div>
          <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
            {switches.mcp.map((srv) => (
              <div key={srv.name} className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 first:pt-1 last:pb-1">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[12.5px] font-medium text-[var(--eh-text)]">{srv.name}</span>
                    <Badge
                      tone={
                        srv.state === "connected"
                          ? "success"
                          : srv.state === "failed"
                            ? "danger"
                            : srv.state === "needs-auth"
                              ? "warn"
                              : "neutral"
                      }
                    >
                      {srv.state}
                    </Badge>
                  </div>
                  {(srv.note || srv.error) && (
                    <div className="truncate text-[12px] text-[var(--eh-text-muted)]">{srv.error ?? srv.note}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {(srv.state === "failed" || srv.state === "needs-auth") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconLeft={<Icon name="refresh" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        handleReconnect(srv.name).catch(() => undefined);
                      }}
                    >
                      Reconnect
                    </Button>
                  )}
                  <Switch
                    checked={srv.on}
                    disabled={srv.fixed}
                    onCheckedChange={(checked) => {
                      handleToggleSwitch("mcp", srv.name, checked).catch(() => undefined);
                    }}
                    aria-label={`Toggle ${srv.name}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </CardBody>
      </Card>

      {/* Skills */}
      <Card>
        <CardBody className="flex flex-col gap-2.5 py-3.5">
          <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Agent Skills ({switches.skills.length})</div>
          <div className="flex flex-col divide-y divide-[var(--eh-border-subtle)]">
            {switches.skills.map((skill) => (
              <div key={skill.name} className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--eh-text)]">{skill.name}</div>
                  <div className="truncate text-[12px] text-[var(--eh-text-muted)]">{skill.description}</div>
                </div>
                <Switch
                  checked={skill.on}
                  onCheckedChange={(checked) => {
                    handleToggleSwitch("skill", skill.name, checked).catch(() => undefined);
                  }}
                  aria-label={`Toggle ${skill.name}`}
                />
              </div>
            ))}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/** Settings pane: Paired Chrome Extension Profiles CRUD, pause/resume, handback, and pairing links. */
export function SettingsChromePane() {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const state = useWorkspace((s) => s.state);
  const connectionMode = useWorkspace((s) => s.connectionMode);

  const isPreview = connectionMode === "preview";
  const [profiles, setProfiles] = useState<ChromeProfile[]>(() => [...(state?.chrome ?? (isPreview ? PREVIEW_CHROME : []))]);
  const [pairings, setPairings] = useState<ChromePairing[]>(() => [...(state?.chromePairing ?? [])]);
  const [newLabel, setNewLabel] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");

  useEffect(() => {
    if (state?.chrome) setProfiles([...state.chrome]);
    if (state?.chromePairing) setPairings([...state.chromePairing]);
  }, [state?.chrome, state?.chromePairing]);

  const runAction = async (
    action:
      | { kind: "add"; label: string }
      | { kind: "rename"; id: number; label: string }
      | { kind: "pause"; id: number; minutes?: number | null }
      | { kind: "handback"; id: number }
      | { kind: "takeover"; id: number }
      | { kind: "unpair"; id: number }
      | { kind: "cancel"; code: string },
  ) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      if (action.kind === "add") {
        const next: ChromeProfile = {
          id: Date.now(),
          name: action.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          label: action.label,
          email: null,
          machine: "local-browser",
          os: "Desktop",
          version: "1.4.2",
          browser: "Chrome",
          outdated: false,
          connected: false,
          seen: null,
          created: new Date().toISOString(),
          grant: null,
          paused: null,
          control: "owner",
          handoff: null,
          task: null,
          tasks: [],
        };
        setProfiles((prev) => [...prev, next]);
      } else if (action.kind === "rename") {
        setProfiles((prev) => prev.map((p) => (p.id === action.id ? { ...p, label: action.label } : p)));
      } else if (action.kind === "unpair") {
        setProfiles((prev) => prev.filter((p) => p.id !== action.id));
      } else if (action.kind === "pause") {
        setProfiles((prev) =>
          prev.map((p) =>
            p.id === action.id
              ? { ...p, paused: action.minutes === 0 ? null : { why: "Paused by user", until: Date.now() + 30 * 60_000 } }
              : p,
          ),
        );
      } else if (action.kind === "handback") {
        setProfiles((prev) => prev.map((p) => (p.id === action.id ? { ...p, control: "agent" } : p)));
      } else if (action.kind === "takeover") {
        setProfiles((prev) => prev.map((p) => (p.id === action.id ? { ...p, control: "owner" } : p)));
      }
      pushToast({ title: "Updated browser profile", tone: "success" });
      return;
    }

    const res = await client.chromeAction(action);
    if (res.chrome) setProfiles(res.chrome);
    if (res.chromePairing) setPairings(res.chromePairing);
    await store.getState().refreshRoomState();
  };

  return (
    <div className="flex flex-col gap-5" data-testid="settings-pane-chrome">
      <div>
        <h2 className="text-[16px] font-semibold text-[var(--eh-text)]">Chrome Extension Profiles</h2>
        <p className="text-[12.5px] text-[var(--eh-text-muted)]">
          Manage browser profiles allowed to share tabs, take over sessions, and hand control back to Ember.
        </p>
      </div>

      {/* Add profile */}
      <Card>
        <CardBody className="flex flex-wrap items-end gap-2.5 py-3.5">
          <div className="min-w-[200px] flex-1">
            <Input
              label="New browser profile label"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Work Chrome"
            />
          </div>
          <Button
            size="md"
            variant="primary"
            disabled={!newLabel.trim()}
            iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />}
            onClick={() => {
              const label = newLabel.trim();
              setNewLabel("");
              runAction({ kind: "add", label }).catch(() => undefined);
            }}
          >
            Add profile
          </Button>
        </CardBody>
      </Card>

      {/* Pending pairings */}
      {pairings.map((pair) => (
        <Card key={pair.code} className="border-[var(--eh-warn)]/40">
          <CardBody className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <div className="text-[13px] font-semibold text-[var(--eh-text)]">Pairing code for {pair.label}</div>
              <div className="font-mono text-[12px] text-[var(--eh-text-muted)]">
                {pair.code} · {pair.link}
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                runAction({ kind: "cancel", code: pair.code }).catch(() => undefined);
              }}
            >
              Cancel
            </Button>
          </CardBody>
        </Card>
      ))}

      {/* Profiles list */}
      <div className="flex flex-col gap-3">
        {profiles.map((prof) => {
          const isPaused = Boolean(prof.paused);
          const editing = renamingId === prof.id;
          return (
            <Card key={prof.id}>
              <CardBody className="flex flex-col gap-3 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon name="globe" className="h-4 w-4 text-[var(--eh-accent)]" />
                    <span className="text-[14px] font-semibold text-[var(--eh-text)]">{prof.label}</span>
                    <Badge tone={prof.connected ? "success" : "neutral"} dot>
                      {prof.connected ? "Connected" : "Offline"}
                    </Badge>
                    {isPaused && <Badge tone="warn">Paused</Badge>}
                    {prof.outdated && <Badge tone="danger">Extension update needed</Badge>}
                  </div>
                  <Badge tone="neutral">{prof.control === "agent" ? "Agent control" : "Owner control"}</Badge>
                </div>

                <div className="text-[12px] text-[var(--eh-text-muted)]">
                  {[prof.browser, prof.machine, prof.email, prof.version ? `v${prof.version}` : null].filter(Boolean).join(" · ")}
                </div>

                {editing ? (
                  <div className="flex items-center gap-2">
                    <Input value={renameText} onChange={(e) => setRenameText(e.target.value)} className="max-w-[220px]" />
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        const label = renameText.trim();
                        setRenamingId(null);
                        if (label) runAction({ kind: "rename", id: prof.id, label }).catch(() => undefined);
                      }}
                    >
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRenamingId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRenamingId(prof.id);
                        setRenameText(prof.label);
                      }}
                    >
                      Rename
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      iconLeft={isPaused ? <Icon name="play" className="h-3.5 w-3.5" /> : <Icon name="pause" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        runAction({ kind: "pause", id: prof.id, minutes: isPaused ? 0 : 30 }).catch(() => undefined);
                      }}
                    >
                      {isPaused ? "Resume" : "Pause 30m"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        runAction({ kind: prof.control === "agent" ? "takeover" : "handback", id: prof.id }).catch(() => undefined);
                      }}
                    >
                      {prof.control === "agent" ? "Take control" : "Hand back to agent"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      iconLeft={
                        prof.connected ? <Icon name="shield-off" className="h-3.5 w-3.5" /> : <Icon name="trash" className="h-3.5 w-3.5" />
                      }
                      onClick={() => {
                        runAction({ kind: "unpair", id: prof.id }).catch(() => undefined);
                      }}
                    >
                      Unpair
                    </Button>
                  </div>
                )}
              </CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
