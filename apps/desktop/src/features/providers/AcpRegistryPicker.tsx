import { useEffect, useState } from "react";
import type { AcpRegistryAgent, AcpRegistryPage, ProviderInstance, SandboxMode } from "@/api/types.ts";
import type { IconName } from "@/design-system/primitives/Icon.tsx";
import { Badge, Button, Card, Dialog, Icon, Input, Select, useToast } from "@/design-system/index.ts";
import { ProviderBadge } from "./ProviderBadge.tsx";
import { initials } from "./ProviderEditor.tsx";
import type { ProvidersSource } from "./providersStore.ts";
import { installRegistryProvider, searchAcpRegistry, updateRegistryProvider } from "./providerWrites.ts";

const CDN = "https://cdn.agentclientprotocol.com/";
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Failed.");
const MO = "font-mono text-micro";
const FAINT = `${MO} text-[var(--eh-text-faint)]`;
const UNSPEC = "Unspecified";
const ic = (name: IconName) => <Icon name={name} className="h-3.5 w-3.5 shrink-0" />;
const SANDBOX: { value: SandboxMode; label: string }[] = [
  { value: "auto", label: "Auto (bwrap / sandbox-exec)" },
  { value: "off", label: "Off" },
  { value: "bwrap", label: "Linux bwrap" },
  { value: "sandbox-exec", label: "macOS sandbox-exec" },
];
const ROW_GAP = "flex items-center gap-1.5";

export type AcpRegistryPickerProps =
  | {
      mode: "search";
      src: ProvidersSource;
      device: string;
      installedIds: readonly string[];
      onSelectLocal: () => void;
      onPickAgent: (agent: AcpRegistryAgent) => void;
    }
  | {
      mode: "trust";
      src: ProvidersSource;
      device: string;
      agent?: AcpRegistryAgent;
      instance?: ProviderInstance;
      onBack?: () => void;
      onClose: (done?: ProviderInstance) => void;
    };

function AgentIcon({ icon, name }: { icon?: string | null; name: string }) {
  const [err, setErr] = useState(false);
  return !err && icon?.startsWith(CDN) ? (
    <img src={icon} alt="" onError={() => setErr(true)} className="h-8 w-8 shrink-0 rounded-[var(--eh-radius-md)]" />
  ) : (
    <ProviderBadge instance={{ label: name, initials: initials(name || "?") }} size="md" />
  );
}

function RegistrySearch({ src, device, installedIds, onSelectLocal, onPickAgent }: Extract<AcpRegistryPickerProps, { mode: "search" }>) {
  const [query, setQuery] = useState("");
  const [res, setRes] = useState<AcpRegistryPage | string>();

  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(
      () => {
        void searchAcpRegistry(src, query, device, ac.signal).then(
          (page) => !ac.signal.aborted && setRes(page),
          (e: unknown) => !ac.signal.aborted && setRes(errMsg(e)),
        );
      },
      query ? 200 : 0,
    );
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [src, device, query]);

  const agents = typeof res === "object" ? res.agents : null;
  const errStr = typeof res === "string" ? res : "";

  return (
    <div className="pe-form">
      <div className="pe-row">
        <span className="pe-label">ACP Registry</span>
        <Button size="sm" variant="ghost" data-testid="local-acp-command-btn" iconLeft={ic("terminal")} onClick={onSelectLocal}>
          Local ACP command
        </Button>
      </div>
      <Input
        inputSize="sm"
        data-testid="acp-registry-search"
        placeholder="Search ACP Registry…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        leading={ic("search")}
      />
      {agents?.length ? (
        <Card data-testid="acp-registry-list" className="max-h-60 overflow-y-auto">
          {agents.map((a) => {
            const added = installedIds.includes(a.id);
            const pkg = a.distribution !== "binary";
            const ok = !pkg && a.integrity === "sha256" && a.sha256;
            const url = a.website || a.repository;
            return (
              <div key={a.id} data-testid={`acp-registry-agent-${a.id}`} className={`${ROW_GAP} px-3 py-2`}>
                <AgentIcon icon={a.icon} name={a.name} />
                <div className="min-w-0 flex-1">
                  <div className={ROW_GAP}>
                    <span className="truncate pe-title">{a.name}</span>
                    <span className={FAINT}>v{a.version}</span>
                    <Badge tone={pkg ? "neutral" : ok ? "success" : "warn"}>{pkg ? a.distribution : ok ? "SHA-256" : "Unverified"}</Badge>
                  </div>
                  <p className="truncate pe-help">{a.description}</p>
                </div>
                {url && /^https?:/i.test(url) && (
                  <a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${a.name} website`} className="pe-help">
                    {ic("link")}
                  </a>
                )}
                <Button size="sm" disabled={added || !device} onClick={() => onPickAgent(a)}>
                  {added ? "Added" : "Add"}
                </Button>
              </div>
            );
          })}
        </Card>
      ) : (
        <p role={errStr ? "alert" : undefined} className={errStr ? "pe-error" : "pe-help"}>
          {errStr || (agents ? "No matches." : "Loading…")}
        </p>
      )}
    </div>
  );
}

function TrustSheet({ src, device, agent: initialAgent, instance, onBack, onClose }: Extract<AcpRegistryPickerProps, { mode: "trust" }>) {
  const { pushToast } = useToast();
  const reg = instance?.registry;
  const agentId = initialAgent?.id ?? reg?.agentId ?? instance?.id ?? "";
  const [fetched, setFetched] = useState<AcpRegistryAgent>();
  const [sandbox, setSandbox] = useState<SandboxMode>(reg?.sandbox ?? "auto");
  const [optIn, setOptIn] = useState(false);
  const [status, setStatus] = useState<string | true>("");

  useEffect(() => {
    if (initialAgent || !agentId) return;
    const ac = new AbortController();
    searchAcpRegistry(src, agentId, device, ac.signal).then(
      (p) => !ac.signal.aborted && setFetched(p.agents.find((a) => a.id === agentId)),
      () => {},
    );
    return () => ac.abort();
  }, [src, device, agentId, initialAgent]);

  const a = initialAgent ?? fetched;
  const name = a?.name ?? instance?.label ?? agentId;
  const targetVer = a?.version ?? reg?.latestVersion ?? reg?.installedVersion ?? "";
  const dist = a?.distribution ?? reg?.distribution ?? "binary";
  const sha = a ? a.sha256 : reg?.sha256;
  const isPkg = dist !== "binary";
  const needsGate = isPkg || a?.integrity === "unverified" || !sha;
  const busy = status === true;

  const body = { sandbox, ...(optIn && (isPkg ? { allowPackageManagers: true } : { allowUnverified: true })) };
  const rows: [string, React.ReactNode][] = [
    ["Publisher", a?.authors?.join(", ") || UNSPEC],
    ["License", a?.license || UNSPEC],
    ["Distribution", isPkg ? dist : "Binary"],
    ["Source artifact", <span className={MO}>{a?.artifact || `${agentId}@${targetVer}`}</span>],
    [
      "SHA-256",
      isPkg ? (
        dist
      ) : (
        <span title={sha || undefined} className={`${ROW_GAP} ${sha ? `${MO} text-[var(--eh-success)]` : "text-[var(--eh-danger)]"}`}>
          {ic("shield")}
          {sha ? `${sha.slice(0, 12)}…${sha.slice(-8)}` : "No SHA-256 checksum provided"}
        </span>
      ),
    ],
    ["Environment", (a?.envNames ?? instance?.env?.map((e) => e.name))?.join(", ") || "None"],
  ];

  const close = () => onClose();

  return (
    <Dialog
      open
      data-testid="acp-trust-sheet"
      onOpenChange={close}
      title={
        <span className={ROW_GAP}>
          <AgentIcon icon={a?.icon ?? reg?.icon} name={name} />
          {name}
          <span className={FAINT}>{`${instance ? `v${reg?.installedVersion} → ` : ""}v${targetVer}`}</span>
        </span>
      }
      footer={
        <>
          {!busy && status && (
            <p role="alert" className="pe-error">
              {status}
            </p>
          )}
          <Button variant="ghost" onClick={onBack ?? close}>
            {onBack ? "Back" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy || !device || (needsGate && !optIn)}
            onClick={() => {
              setStatus(true);
              (instance
                ? updateRegistryProvider(src, instance, { version: targetVer || undefined, ...body })
                : installRegistryProvider(src, device, { agentId, version: targetVer, label: name, ...body })
              ).then(
                (done) => {
                  pushToast({ title: `${instance ? "Updated" : "Added"} ${name}`, tone: "success" });
                  onClose(done);
                },
                (e: unknown) => setStatus(errMsg(e)),
              );
            }}
          >
            {`${instance ? "Update" : "Install"} on ${device}`}
          </Button>
        </>
      }
    >
      <div className="pe-form">
        <dl className="pe-field">
          {rows.map(([k, v]) => (
            <div key={k} className="pe-row">
              <dt className="pe-help">{k}</dt>
              <dd className="pe-label min-w-0 truncate">{v}</dd>
            </div>
          ))}
        </dl>
        <Select<SandboxMode> label="OS Sandbox mode" value={sandbox} onChange={setSandbox} options={SANDBOX} />
        {needsGate && (
          <label className={`${ROW_GAP} pe-label`}>
            <input type="checkbox" checked={optIn} aria-checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
            {isPkg ? "Allow package manager install (--ignore-scripts)" : "Install without SHA-256 checksum verification"}
          </label>
        )}
        <p className={`${ROW_GAP} pe-help`}>
          {ic("info")}
          Installing creates an owner-only install_agent approval in Proof.
        </p>
      </div>
    </Dialog>
  );
}

export default function AcpRegistryPicker(props: AcpRegistryPickerProps) {
  return props.mode === "search" ? <RegistrySearch {...props} /> : <TrustSheet {...props} />;
}
