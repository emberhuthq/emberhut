import { ROOM_ICON_PALETTE } from "@/design-system/theme/brandColors.ts";
import type {
  AcpRegistryAgent,
  AcpRegistryPage,
  ModeChoice,
  PickerInstance,
  PickerModel,
  PickerPage,
  ProviderCreate,
  ProviderDescriptor,
  ProviderField,
  ProviderInstance,
  ProvidersPage,
  ProviderWrite,
  RegistryInstallRequest,
  RegistryUpdateRequest,
} from "@/api/types.ts";

// Preview Mode's providers and model picker. Loaded on demand, so none of it is in the entry chunk.

const hue = (n: number): string => ROOM_ICON_PALETTE[n]?.deep ?? "";
const MODES = ["supervised", "auto-edits", "auto", "full"];
const LEVELS = ["Low", "Medium", "High", "Extra high", "Max"];
const lower = (s: string) => s.toLowerCase().replace(/\W+/g, "-");

const fld = (key: string, title: string, control: ProviderField["control"], extra?: Partial<ProviderField>): ProviderField => ({
  key,
  title,
  help: "",
  control,
  scope: "device",
  required: false,
  ...extra,
});

const drv = (
  driver: ProviderDescriptor["driver"],
  label: string,
  description: string,
  fields: ProviderField[],
  extra?: Partial<ProviderDescriptor>,
): ProviderDescriptor => ({ driver, label, description, featured: true, multiInstance: true, env: true, modes: MODES, fields, ...extra });

const CMD = fld("command", "Binary path", "path");
const ARGS = fld("args", "Launch arguments", "args");
const MODELS = fld("models", "Models", "list", { scope: "shared" });
const BASE = [CMD, ARGS, MODELS];

const DESCRIPTORS: ProviderDescriptor[] = [
  drv("claude", "Claude Code", "Claude Code login.", [
    CMD,
    fld("configDir", "CLAUDE_CONFIG_DIR path", "path"),
    fld("email", "Login email", "text"),
    ARGS,
  ]),
  drv("codex", "Codex", "Codex.", BASE),
  drv("opencode", "OpenCode", "OpenCode.", BASE, { featured: false }),
  drv(
    "acp",
    "ACP agent",
    "Local ACP command.",
    [fld("command", "Executable", "path", { required: true }), fld("args", "Arguments", "args"), MODELS],
    { modelPrefixes: ["gemini-"] },
  ),
  drv("http", "API key", "API key or AWS Bedrock.", [
    fld("endpoint", "Endpoint", "select", {
      required: true,
      options: [
        { value: "api", label: "API key" },
        { value: "bedrock", label: "AWS Bedrock" },
      ],
    }),
    fld("apiKey", "API key", "secret", { required: true, help: "Stored on the device only, never sent back." }),
    fld("baseUrl", "Base URL", "text", { visibleWhen: { key: "endpoint", anyOf: ["api"] } }),
    fld("region", "AWS region", "text", { required: true, visibleWhen: { key: "endpoint", anyOf: ["bedrock"] } }),
  ]),
];

/** Preview Mode: a mix of providers on two devices and the server. */
export function previewProvidersPage(now = Date.now()): ProvidersPage {
  const health = {
    installed: true,
    version: "2.1.341",
    auth: "authenticated",
    authDetail: "max",
    checkedAt: new Date(now - 120_000).toISOString(),
  };
  const at = (device: string, id: string, label: string, initials: string, more: Partial<ProviderInstance> = {}): ProviderInstance => ({
    id,
    driver: "claude",
    device,
    label,
    initials,
    enabled: true,
    order: 1,
    health,
    source: "runner",
    config: { configDir: `~/.claude-${id}` },
    ...more,
  });
  return {
    descriptors: DESCRIPTORS,
    instances: [
      at("server", "backup", "Server Claude", "SC", { source: "server", config: {} }),
      at("Home (PC)", "primary", "Personal Claude", "PC", { accent: hue(5) }),
      at("Home (PC)", "team-max", "Team Max", "TM", { accent: hue(1), order: 2, groups: ["client"], groupsOnly: true }),
      at("Home (PC)", "team-max-4", "Team Max 4", "TM", { accent: hue(7), order: 3, groups: ["client"], enabled: false }),
      at("Home (PC)", "acp", "Gemini (agy)", "GA", {
        driver: "acp",
        accent: hue(4),
        order: null,
        health: { ...health, version: "agy 1.5.22", authDetail: "oauth-personal" },
        config: { command: "agy", args: ["acp", "--sandbox"], models: ["gemini-4-carbon"] },
        env: [
          { name: "GEMINI_API_KEY", sensitive: true, secret: { set: true, hint: "AIza••••" } },
          { name: "AGY_LOG", sensitive: false, value: "warn" },
        ],
      }),
      at("MacBook", "laptop", "Laptop Claude", "LC", {
        health: { ...health, auth: "unauthenticated", authDetail: "Run claude auth login", error: "claude auth status: not logged in" },
      }),
      at("MacBook", "bedrock", "Bedrock", "BR", {
        driver: "http",
        accent: hue(2),
        health: { installed: true, auth: "authenticated", authDetail: "us-east-1" },
        config: { endpoint: "bedrock", region: "us-east-1" },
        secrets: { apiKey: { set: true, hint: "sk-a••••" } },
      }),
      regInstance("Home (PC)", "autohand", "0.9.13", true, { accent: hue(6) }),
    ],
    unreachable: ["Build box"],
  };
}

const reg = (id: string, name: string, version: string, extra?: Partial<AcpRegistryAgent>): AcpRegistryAgent => ({
  id,
  name,
  version,
  description: name,
  distribution: "binary",
  integrity: "sha256",
  sha256: extra?.integrity ? null : "a".repeat(64),
  artifact: `${id}${extra?.distribution ? `@${version}` : ".tgz"}`,
  icon: extra?.integrity ? null : `https://cdn.agentclientprotocol.com/${id}.svg`,
  ...extra,
});

const PREVIEW_REGISTRY: AcpRegistryAgent[] = [
  reg("amp-acp", "Amp", "0.13.0", {
    authors: ["Sourcegraph"],
    license: "Apache-2.0",
    website: "https://ampcode.com",
    envNames: ["AMP_API_KEY"],
  }),
  reg("autohand", "Autohand", "0.9.14"),
  reg("demo-unverified", "Demo Unverified", "0.2.0", { integrity: "unverified" }),
  reg("auggie", "Auggie", "0.4.1", { distribution: "npx", integrity: "package" }),
];

export function previewRegistryPage(q?: string): AcpRegistryPage {
  const s = q?.trim().toLowerCase();
  const agents = s ? PREVIEW_REGISTRY.filter((a) => (a.id + a.name).toLowerCase().includes(s)) : PREVIEW_REGISTRY;
  return { agents, total: agents.length };
}

function regInstance(
  device: string,
  agentId: string,
  version: string,
  updateAvailable: boolean,
  more?: Partial<ProviderInstance>,
  sandbox = "auto",
): ProviderInstance {
  const a = PREVIEW_REGISTRY.find((x) => x.id === agentId);
  const label = more?.label || a?.name || agentId;
  return {
    id: agentId,
    driver: "acp",
    device,
    enabled: true,
    health: { installed: true, version, auth: "authenticated" },
    source: "runner",
    config: {},
    ...more,
    label,
    initials: initialsOf(label),
    registry: {
      agentId,
      installedVersion: version,
      latestVersion: a?.version ?? version,
      updateAvailable,
      distribution: a?.distribution ?? "binary",
      sha256: a?.sha256 ?? null,
      icon: a?.icon ?? null,
      sandbox,
    },
  };
}

export function previewInstallRegistry(device: string, r: RegistryInstallRequest): ProviderInstance {
  return regInstance(device, r.agentId, r.version, false, { id: r.id || r.agentId, accent: r.accent, label: r.label }, r.sandbox);
}

export function previewUpdateRegistry(i: ProviderInstance, r: RegistryUpdateRequest): ProviderInstance {
  const g = i.registry!;
  const ver = r.version ?? g.latestVersion ?? g.installedVersion;
  return {
    ...i,
    health: { ...i.health, version: ver },
    registry: { ...g, installedVersion: ver, updateAvailable: false, sandbox: r.sandbox ?? g.sandbox },
  };
}

const claudeModels = (): PickerModel[] =>
  ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"].map((short, i) => ({
    id: `claude-${lower(short)}`,
    name: `Claude ${short}`,
    shortName: short,
    isDefault: i === 1,
    options: [
      {
        kind: "select",
        id: "effort",
        label: "Effort",
        role: "reasoning",
        choices: LEVELS.map((label) => ({ value: label === "Extra high" ? "xhigh" : lower(label), label })),
        default: "high",
      },
    ],
  }));

const modes = (ceiling: number, offered = MODES): ModeChoice[] =>
  MODES.map((mode, i) => ({
    mode,
    label: ["Ask first", "Auto-accept edits", "Auto", "Full access"][i]!,
    allowed: i <= ceiling && offered.includes(mode),
    ...(i > ceiling
      ? { reason: "Above the owner's ceiling (Auto)." }
      : offered.includes(mode)
        ? {}
        : { reason: "This provider doesn't offer it." }),
  }));

/** Preview Mode: a room's model picker, with an ACP agent that reports thinking levels and a mode above the ceiling. */
export function previewPickerPage(): PickerPage {
  const claude = (id: string, device: string, label: string, initials: string, accent?: string, more?: Partial<PickerInstance>) => ({
    id,
    driver: "claude",
    device,
    label,
    initials,
    ...(accent ? { accent } : {}),
    auth: "authenticated",
    available: true,
    models: claudeModels(),
    modes: modes(2),
    ...more,
  });
  const thinking = ["low", "medium", "high"].map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }));
  return {
    instances: [
      claude("primary", "Home (PC)", "Personal Claude", "PC", hue(5)),
      claude("team-max", "Home (PC)", "Team Max", "TM", hue(1)),
      {
        id: "acp",
        driver: "acp",
        device: "Home (PC)",
        label: "Gemini (agy)",
        initials: "GA",
        accent: hue(4),
        auth: "authenticated",
        available: true,
        models: [
          {
            id: "gemini-4-neon",
            name: "Gemini 4 Neon",
            shortName: "4 Neon",
            isDefault: true,
            options: [{ kind: "select", id: "effort", label: "Thinking level", role: "reasoning", choices: thinking, default: "medium" }],
          },
          { id: "gemini-4-carbon", name: "Gemini 4 Carbon", shortName: "4 Carbon", isDefault: false },
        ],
        modes: modes(2, ["supervised", "auto-edits", "full"]),
      },
      claude("backup", "server", "Server Claude", "SC"),
      claude("laptop", "MacBook", "Laptop Claude", "LC", undefined, {
        auth: "unauthenticated",
        available: false,
        why: "Not signed in on MacBook",
      }),
    ],
    favorites: [
      { instanceId: "primary", model: "claude-opus-5-5" },
      { instanceId: "acp", model: "gemini-4-neon" },
    ],
    selection: { instanceId: "primary", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "high" }], mode: "auto" },
    ceiling: "auto",
  };
}

const initialsOf = (label: string) =>
  label
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** Preview Mode: an instance as a runner would store `write`: the fields in `secretKeys` kept as a hint, never their text. */
export function previewWrite(base: ProviderInstance | ProviderCreate, write: ProviderWrite, secretKeys: string[]): ProviderInstance {
  const old = "health" in base ? base : null;
  const config = { ...old?.config };
  const secrets = { ...old?.secrets };
  for (const [k, v] of Object.entries(write.config ?? {})) {
    if (secretKeys.includes(k)) secrets[k] = v ? { set: true, hint: `${String(v).slice(0, 4)}••••` } : { set: false };
    else config[k] = v;
  }
  const label = write.label ?? base.label;
  return {
    id: base.id ?? "",
    driver: base.driver,
    device: base.device,
    initials: initialsOf(label),
    enabled: true,
    health: { installed: true, auth: "unknown" },
    source: "runner",
    ...old,
    label,
    accent: write.accent === undefined ? old?.accent : write.accent || null,
    config,
    secrets,
    env: write.env
      ? write.env.map(({ name, value, sensitive }) =>
          sensitive
            ? {
                name,
                sensitive,
                secret: value ? { set: true, hint: "••••" } : (old?.env?.find((e) => e.name === name)?.secret ?? { set: false }),
              }
            : { name, sensitive, value: value ?? "" },
        )
      : old?.env,
  };
}
