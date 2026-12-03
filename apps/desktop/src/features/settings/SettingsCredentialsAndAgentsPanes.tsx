import { useCallback, useEffect, useState } from "react";
import type { Agent, AgentProvider, Approver, Policy, ProviderKind, TrustedRequester } from "@/api/types.ts";
import { Badge, Button, Card, CardBody, Dialog, Input, Select, Switch, Textarea, useToast, Icon } from "@/design-system/index.ts";
import {
  PREVIEW_AGENTS,
  PREVIEW_AGENT_POLICIES,
  PREVIEW_APPROVERS,
  PREVIEW_PROVIDER,
  PREVIEW_TRUSTED_REQUESTERS,
} from "@/features/phase4PreviewData.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const PROVIDERS: Array<{ id: ProviderKind; label: string; defaultUrl: string }> = [
  { id: "claude", label: "Claude Subscription / OAuth", defaultUrl: "" },
  { id: "anthropic", label: "Anthropic API", defaultUrl: "https://api.anthropic.com" },
  { id: "openai", label: "OpenAI API", defaultUrl: "https://api.openai.com/v1" },
  { id: "deepseek", label: "DeepSeek", defaultUrl: "https://api.deepseek.com" },
  { id: "openrouter", label: "OpenRouter", defaultUrl: "https://openrouter.ai/api/v1" },
  { id: "ollama", label: "Ollama (Local)", defaultUrl: "http://127.0.0.1:11434" },
  { id: "anthropic-compatible", label: "Anthropic-Compatible", defaultUrl: "" },
  { id: "openai-compatible", label: "OpenAI-Compatible", defaultUrl: "" },
];

const CORE_LOCKED_POLICIES = [
  { kind: "shell_destructive", label: "Destructive shell commands", status: "Always ask owner" },
  { kind: "credential_read", label: "Read secrets & keychain tokens", status: "Always ask owner" },
  { kind: "auth_change", label: "Change paired devices or keys", status: "Always ask owner" },
  { kind: "spend_exceed", label: "Exceed agent spend cap", status: "Always ask owner" },
  { kind: "external_transfer", label: "Fund transfers & billing actions", status: "Always ask owner" },
] as const;

const CONFIGURABLE_POLICY_KINDS = [
  { kind: "deploy", label: "Production deploy / push" },
  { kind: "send", label: "Send message / email as owner" },
  { kind: "create", label: "Create public PR / issue" },
  { kind: "schedule", label: "Schedule recurring jobs" },
  { kind: "browse_submit", label: "Submit external web forms" },
  { kind: "file_export", label: "Export archive outside workspace" },
] as const;

const EMPTY_PROVIDER: AgentProvider = { keySet: false, usable: false, inUse: false };

/** Settings pane: Model Provider Credentials (API keys, custom endpoints, Test / Save / Forget). */
export function SettingsCredentialsPane() {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const isPreview = connectionMode === "preview";

  const [current, setCurrent] = useState<AgentProvider>(() => (isPreview ? PREVIEW_PROVIDER : EMPTY_PROVIDER));
  const [provider, setProvider] = useState<ProviderKind>(isPreview ? (PREVIEW_PROVIDER.provider ?? "anthropic") : "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(isPreview ? (PREVIEW_PROVIDER.baseUrl ?? "") : "");
  const [model, setModel] = useState(isPreview ? (PREVIEW_PROVIDER.model ?? "") : "");
  const [fastModel, setFastModel] = useState(isPreview ? (PREVIEW_PROVIDER.fastModel ?? "") : "");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  useEffect(() => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") return undefined;
    const ctrl = new AbortController();
    client
      .getAgentProvider(ctrl.signal)
      .then((res) => {
        setCurrent(res);
        if (res.provider) setProvider(res.provider);
        setBaseUrl(res.baseUrl ?? "");
        setModel(res.model ?? "");
        setFastModel(res.fastModel ?? "");
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [connectionMode, store]);

  const handleTest = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setDiscoveredModels(["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-5"]);
      pushToast({ title: "Provider verified (3 models available)", tone: "success" });
      return;
    }
    setTesting(true);
    try {
      const res = await client.testAgentProvider({
        provider,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
      });
      setDiscoveredModels(res.models.map((m) => m.id));
      pushToast({
        title: res.checked ? `Connected (${res.models.length} models)` : "Check returned warnings",
        tone: res.checked ? "success" : "warn",
      });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Provider test failed", tone: "danger" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setCurrent({
        provider,
        keySet: Boolean(apiKey.trim() || current.keySet),
        keyHint: apiKey.trim() ? `…${apiKey.trim().slice(-4)}` : current.keyHint,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        fastModel: fastModel.trim() || undefined,
        usable: true,
        inUse: true,
      });
      setApiKey("");
      pushToast({ title: "Saved provider credentials", tone: "success" });
      return;
    }
    setSaving(true);
    try {
      const next = await client.saveAgentProvider({
        provider,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        ...(fastModel.trim() ? { fastModel: fastModel.trim() } : {}),
      });
      setCurrent(next);
      setApiKey("");
      pushToast({ title: "Provider credentials saved", tone: "success" });
    } catch (err) {
      pushToast({ title: err instanceof Error ? err.message : "Could not save credentials", tone: "danger" });
    } finally {
      setSaving(false);
    }
  };

  const handleForget = async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setCurrent({ provider, keySet: false, usable: false, inUse: false });
      setApiKey("");
      pushToast({ title: "Cleared stored API key", tone: "info" });
      return;
    }
    const next = await client.forgetAgentProvider();
    setCurrent(next);
    setApiKey("");
    pushToast({ title: "API key removed from server vault", tone: "info" });
  };

  return (
    <div className="flex flex-col gap-5" data-testid="settings-pane-credentials">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold text-[var(--eh-text)]">Model Credentials</h2>
          <p className="text-[12.5px] text-[var(--eh-text-muted)]">
            Configure upstream API keys, compatible base URLs, and default model IDs.
          </p>
        </div>
        <Badge tone={current.usable ? "success" : "neutral"} dot>
          {current.usable ? `Active${current.keyHint ? ` (${current.keyHint})` : ""}` : "Not configured"}
        </Badge>
      </div>

      <Card>
        <CardBody className="flex flex-col gap-3.5 py-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              label="Provider"
              value={provider}
              onChange={(val) => {
                setProvider(val);
                const meta = PROVIDERS.find((p) => p.id === val);
                if (meta && !baseUrl) setBaseUrl(meta.defaultUrl);
              }}
              options={PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
            />
            <Input
              label="API Key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={current.keySet ? `Stored (${current.keyHint ?? "set"}) — enter to replace` : "Enter API key"}
            />
          </div>

          <Input
            label="Base URL (optional for default cloud endpoints)"
            monospace
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.anthropic.com"
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Primary model"
              monospace
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="claude-sonnet-4-5"
            />
            <Input
              label="Fast / utility model"
              monospace
              value={fastModel}
              onChange={(e) => setFastModel(e.target.value)}
              placeholder="claude-haiku-4-5"
            />
          </div>

          {discoveredModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--eh-text-muted)]">
              <span>Verified models:</span>
              {discoveredModels.slice(0, 8).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setModel(id)}
                  className="rounded border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-2 py-0.5 font-mono hover:border-[var(--eh-accent)]"
                >
                  {id}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eh-border-subtle)] pt-3">
            <Button
              size="sm"
              variant="ghost"
              disabled={!current.keySet}
              onClick={() => {
                handleForget().catch(() => undefined);
              }}
            >
              Forget key
            </Button>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={testing}
                iconLeft={<Icon name="check-circle" className="h-3.5 w-3.5" />}
                onClick={() => {
                  handleTest().catch(() => undefined);
                }}
              >
                Test connection
              </Button>
              <Button
                size="sm"
                variant="primary"
                loading={saving}
                iconLeft={<Icon name="key" className="h-3.5 w-3.5" />}
                onClick={() => {
                  handleSave().catch(() => undefined);
                }}
              >
                Save credentials
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/** Settings pane: Multi-agent configuration, 5 core locked + 6 configurable approval policies, Trusted Requesters, and External Approvers. */
export function SettingsAgentsPane() {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const connectionMode = useWorkspace((s) => s.connectionMode);
  const isPreview = connectionMode === "preview";

  const [agents, setAgents] = useState<Agent[]>(() => (isPreview ? [...PREVIEW_AGENTS] : []));
  const [selectedId, setSelectedId] = useState<string>(isPreview ? (PREVIEW_AGENTS[0]?.id ?? "main") : "");
  const [policiesByAgent, setPoliciesByAgent] = useState<Record<string, Policy[]>>(() => (isPreview ? { ...PREVIEW_AGENT_POLICIES } : {}));
  const [approvers, setApprovers] = useState<Approver[]>(() => (isPreview ? [...PREVIEW_APPROVERS] : []));
  const [requesters, setRequesters] = useState<TrustedRequester[]>(() => (isPreview ? [...PREVIEW_TRUSTED_REQUESTERS] : []));

  const [newAgentOpen, setNewAgentOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPersona, setNewPersona] = useState("");
  const [newApproverName, setNewApproverName] = useState("");
  const [newApproverWebhook, setNewApproverWebhook] = useState("");
  const [newReqLabel, setNewReqLabel] = useState("");

  const loadAll = useCallback(async () => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") return;
    const [aList, appList, trRes] = await Promise.all([client.listAgents(), client.listApprovers(), client.getTrustedRequesters()]);
    setAgents(aList);
    setApprovers(appList);
    setRequesters(trRes.requesters);
    if (aList[0]) {
      setSelectedId((cur) => (aList.some((a) => a.id === cur) ? cur : aList[0]!.id));
    }
  }, [connectionMode, store]);

  useEffect(() => {
    loadAll().catch(() => undefined);
  }, [loadAll]);

  useEffect(() => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview" || !selectedId) return undefined;
    const ctrl = new AbortController();
    client
      .getAgent(selectedId, ctrl.signal)
      .then((res) => {
        setPoliciesByAgent((prev) => ({ ...prev, [selectedId]: res.policies }));
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [connectionMode, selectedId, store]);

  const selected = agents.find((a) => a.id === selectedId) ?? agents[0] ?? null;
  const currentPolicies = selected ? (policiesByAgent[selected.id] ?? []) : [];

  const toggleEnabled = async (agent: Agent, enabled: boolean) => {
    const client = store.getState().getClient();
    const prevAgents = agents;
    setAgents((prev) => prev.map((a) => (a.id === agent.id ? { ...a, enabled } : a)));
    if (!client || isPreview) return;
    try {
      const res = await client.updateAgent(agent.id, { enabled });
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? res.agent : a)));
    } catch (err) {
      setAgents(prevAgents);
      pushToast({ title: "Could not update agent", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    }
  };

  const handleDeleteAgent = async (agent: Agent) => {
    const prevAgents = agents;
    const remaining = agents.filter((a) => a.id !== agent.id);
    setAgents(remaining);
    if (selectedId === agent.id) setSelectedId(remaining[0]?.id ?? "");
    const client = store.getState().getClient();
    if (!client || isPreview) {
      pushToast({ title: `Deleted ${agent.name}`, tone: "info" });
      return;
    }
    try {
      const next = await client.deleteAgent(agent.id);
      setAgents(next.agents);
      if (!next.agents.some((a) => a.id === selectedId)) {
        setSelectedId(next.agents[0]?.id ?? "");
      }
      pushToast({ title: `Deleted ${agent.name}`, tone: "info" });
    } catch (err) {
      setAgents(prevAgents);
      setSelectedId(agent.id);
      pushToast({ title: "Could not delete agent", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    }
  };

  const setPolicyApprover = async (kind: string, approver: string) => {
    if (!selected) return;
    const prevMap = policiesByAgent;
    const nextPolicies: Policy[] = [...currentPolicies.filter((p) => p.kind !== kind), { kind, approver, approvers: [approver] }];
    setPoliciesByAgent((prev) => ({ ...prev, [selected.id]: nextPolicies }));
    const client = store.getState().getClient();
    if (!client || isPreview) return;
    try {
      const res = await client.replaceAgentPolicies(selected.id, { policies: nextPolicies });
      setPoliciesByAgent((prev) => ({ ...prev, [selected.id]: res.policies }));
    } catch (err) {
      setPoliciesByAgent(prevMap);
      pushToast({ title: "Could not save policy", description: err instanceof Error ? err.message : "Error", tone: "danger" });
    }
  };

  const handleCreateAgent = async () => {
    const name = newName.trim();
    if (!name) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      const created: Agent = {
        id,
        name,
        principal: `agent:${id}`,
        room: 1,
        enabled: true,
        pendingApprovals: 0,
        persona: newPersona.trim() || null,
      };
      setAgents((prev) => [...prev, created]);
      setSelectedId(id);
      setNewAgentOpen(false);
      setNewName("");
      setNewPersona("");
      return;
    }
    const res = await client.createAgent({ id, name, principal: `agent:${id}`, persona: newPersona.trim() || null, enabled: true });
    setAgents((prev) => [...prev, res.agent]);
    setSelectedId(res.agent.id);
    setNewAgentOpen(false);
    setNewName("");
    setNewPersona("");
  };

  const handleAddApprover = async () => {
    const name = newApproverName.trim();
    if (!name) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const payload: Approver = {
      id,
      name,
      webhookUrl: newApproverWebhook.trim() || null,
      link: true,
    };
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setApprovers((prev) => [...prev, payload]);
      setNewApproverName("");
      setNewApproverWebhook("");
      return;
    }
    const created = await client.createApprover(payload);
    setApprovers((prev) => [...prev, created]);
    setNewApproverName("");
    setNewApproverWebhook("");
  };

  const handleRemoveApprover = async (id: string) => {
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setApprovers((prev) => prev.filter((a) => a.id !== id));
      return;
    }
    const next = await client.deleteApprover(id);
    setApprovers(next);
  };

  const handleAddRequester = async () => {
    const label = newReqLabel.trim();
    if (!label) return;
    const next: TrustedRequester[] = [...requesters, { requester: label, agent: selected?.id ?? null, channel_kind: "app" }];
    const client = store.getState().getClient();
    if (!client || connectionMode === "preview") {
      setRequesters(next);
      setNewReqLabel("");
      return;
    }
    const res = await client.replaceTrustedRequesters({ requesters: next });
    setRequesters(res.requesters);
    setNewReqLabel("");
  };

  const approverOptions = [
    { value: "owner", label: "Owner approval" },
    { value: "none", label: "Auto-allow" },
    ...approvers.map((a) => ({ value: a.id, label: `External: ${a.name}` })),
  ];

  return (
    <div className="flex flex-col gap-5" data-testid="settings-pane-agents">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold text-[var(--eh-text)]">Agents &amp; Approval Policies</h2>
          <p className="text-[12.5px] text-[var(--eh-text-muted)]">
            Configure autonomous agents, immutable core safety gates, custom policies, and trusted approvers.
          </p>
        </div>
        <Button size="sm" variant="primary" iconLeft={<Icon name="plus" className="h-3.5 w-3.5" />} onClick={() => setNewAgentOpen(true)}>
          New agent
        </Button>
      </div>

      {/* Agent selector pills */}
      <div className="flex flex-wrap gap-2">
        {agents.map((ag) => (
          <Button
            key={ag.id}
            size="sm"
            variant={selected?.id === ag.id ? "primary" : "secondary"}
            iconLeft={<Icon name="bot" className="h-3.5 w-3.5" />}
            onClick={() => setSelectedId(ag.id)}
          >
            {ag.name}
          </Button>
        ))}
      </div>

      {selected && (
        <Card>
          <CardBody className="flex flex-col gap-3.5 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--eh-text)]">
                  <span>{selected.name}</span>
                  <Badge tone="neutral">{selected.principal}</Badge>
                </div>
                {selected.persona && <div className="text-[12.5px] text-[var(--eh-text-muted)]">{selected.persona}</div>}
              </div>
              <div className="flex items-center gap-2">
                {agents.length > 1 && selected.id !== "main" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    iconLeft={<Icon name="trash" className="h-3.5 w-3.5" />}
                    onClick={() => {
                      handleDeleteAgent(selected).catch(() => undefined);
                    }}
                  >
                    Delete
                  </Button>
                )}
                <Switch
                  checked={selected.enabled}
                  onCheckedChange={(checked) => {
                    toggleEnabled(selected, checked).catch(() => undefined);
                  }}
                  aria-label={`Enable ${selected.name}`}
                />
              </div>
            </div>

            {/* 5 Core locked gates */}
            <div className="border-t border-[var(--eh-border-subtle)] pt-3">
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--eh-text)]">
                <Icon name="shield-check" className="h-3.5 w-3.5 text-[var(--eh-success)]" />
                <span>Core Safety Gates (locked)</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {CORE_LOCKED_POLICIES.map((core) => (
                  <div
                    key={core.kind}
                    className="flex items-center justify-between gap-2 rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-2.5 py-1.5 text-[12px]"
                  >
                    <span className="truncate text-[var(--eh-text)]">{core.label}</span>
                    <Badge tone="success">{core.status}</Badge>
                  </div>
                ))}
              </div>
            </div>

            {/* 6 Configurable policies */}
            <div className="border-t border-[var(--eh-border-subtle)] pt-3">
              <div className="mb-2 text-[12px] font-semibold text-[var(--eh-text)]">Configurable Action Policies</div>
              <div className="flex flex-col gap-2">
                {CONFIGURABLE_POLICY_KINDS.map((pKind) => {
                  const found = currentPolicies.find((p) => p.kind === pKind.kind);
                  return (
                    <div key={pKind.kind} className="flex items-center justify-between gap-3">
                      <span className="text-[12.5px] text-[var(--eh-text)]">{pKind.label}</span>
                      <div className="w-[180px] shrink-0">
                        <Select
                          value={found?.approver ?? "owner"}
                          onChange={(val) => {
                            setPolicyApprover(pKind.kind, val).catch(() => undefined);
                          }}
                          options={approverOptions}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      {/* External Approvers & Trusted Requesters */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardBody className="flex flex-col gap-3 py-3.5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--eh-text)]">
              <Icon name="users" className="h-4 w-4 text-[var(--eh-info)]" />
              <span>External Approvers</span>
            </div>
            {approvers.map((app) => (
              <div
                key={app.id}
                className="flex items-center justify-between gap-2 rounded border border-[var(--eh-border-subtle)] px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium text-[var(--eh-text)]">{app.name}</div>
                  <div className="truncate text-[11px] text-[var(--eh-text-muted)]">
                    {app.webhookUrl ?? (app.slackUser ? `Slack ${app.slackUser}` : "Signed link")}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  iconLeft={<Icon name="trash" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    handleRemoveApprover(app.id).catch(() => undefined);
                  }}
                >
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex flex-col gap-2 pt-1">
              <Input placeholder="Approver name" value={newApproverName} onChange={(e) => setNewApproverName(e.target.value)} />
              <div className="flex items-center gap-2">
                <Input
                  placeholder="Webhook URL (optional)"
                  value={newApproverWebhook}
                  onChange={(e) => setNewApproverWebhook(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!newApproverName.trim()}
                  onClick={() => {
                    handleAddApprover().catch(() => undefined);
                  }}
                >
                  Add
                </Button>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="flex flex-col gap-3 py-3.5">
            <div className="text-[13.5px] font-semibold text-[var(--eh-text)]">Verified Trusted Requesters</div>
            {requesters.map((req, idx) => (
              <div
                key={`${req.requester}-${idx}`}
                className="flex items-center justify-between gap-2 rounded border border-[var(--eh-border-subtle)] px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium text-[var(--eh-text)]">{req.requester}</div>
                  <div className="text-[11px] text-[var(--eh-text-muted)]">Agent: {req.agent ?? "Any"}</div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const next = requesters.filter((_, i) => i !== idx);
                    setRequesters(next);
                    const client = store.getState().getClient();
                    if (client && connectionMode !== "preview") {
                      client.replaceTrustedRequesters({ requesters: next }).catch(() => undefined);
                    }
                    pushToast({ title: "Updated trusted requesters", tone: "info" });
                  }}
                >
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <Input placeholder="Trusted source / service name" value={newReqLabel} onChange={(e) => setNewReqLabel(e.target.value)} />
              <Button
                size="sm"
                variant="secondary"
                disabled={!newReqLabel.trim()}
                onClick={() => {
                  handleAddRequester().catch(() => undefined);
                }}
              >
                Add
              </Button>
            </div>
          </CardBody>
        </Card>
      </div>

      <Dialog
        open={newAgentOpen}
        onOpenChange={setNewAgentOpen}
        title="Create Agent"
        description="Add a dedicated agent identity with scoped approval policies."
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewAgentOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!newName.trim()}
              onClick={() => {
                handleCreateAgent().catch(() => undefined);
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input label="Name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Triage Bot" />
          <Textarea
            label="Persona (optional)"
            value={newPersona}
            onChange={(e) => setNewPersona(e.target.value)}
            placeholder="Role & constraints"
          />
        </div>
      </Dialog>
    </div>
  );
}
