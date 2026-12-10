import { ROOM_ICON_PALETTE } from "@/design-system/theme/brandColors.ts";
import type {
  ModeChoice,
  PickerInstance,
  PickerModel,
  PickerPage,
  ProviderCreate,
  ProviderDescriptor,
  ProviderInstance,
  ProvidersPage,
  ProviderWrite,
} from "@/api/types.ts";

// Preview Mode's providers and model picker. Loaded on demand, so none of it is in the entry chunk.

const hue = (n: number): string => ROOM_ICON_PALETTE[n]?.deep ?? "";
const MODES = ["supervised", "auto-edits", "auto", "full"];
const LEVELS = ["Low", "Medium", "High", "Extra high", "Max"];
const lower = (s: string) => s.toLowerCase().replace(/\W+/g, "-");

const DESCRIPTORS: ProviderDescriptor[] = [
  {
    driver: "claude",
    label: "Claude Code",
    description: "Claude Code on a subscription login, each in its own folder.",
    featured: true,
    multiInstance: true,
    env: true,
    modes: MODES,
    fields: [
      {
        key: "command",
        title: "Binary path",
        help: "The Claude Code program. Empty: claude, found on the device's PATH.",
        placeholder: "claude",
        control: "path",
        scope: "device",
        required: false,
      },
      {
        key: "configDir",
        title: "CLAUDE_CONFIG_DIR path",
        help: "Keeps this login's .claude.json and .claude apart from the others.",
        placeholder: "~/.claude",
        control: "path",
        scope: "device",
        required: false,
      },
      {
        key: "email",
        title: "Login email",
        help: "The login this folder must hold; another login there is never picked.",
        placeholder: "you@example.com",
        control: "text",
        scope: "device",
        required: false,
      },
      {
        key: "args",
        title: "Launch arguments",
        help: "Added to every start of the program, one literal argument per row.",
        placeholder: "e.g. --chrome",
        control: "args",
        scope: "device",
        required: false,
      },
    ],
  },
  {
    driver: "acp",
    label: "ACP agent",
    description: "Any agent that speaks the Agent Client Protocol, run as a local command.",
    featured: true,
    multiInstance: true,
    modelPrefixes: ["gemini-"],
    env: true,
    modes: MODES,
    fields: [
      {
        key: "command",
        title: "Executable",
        help: "The agent's program, run on the device with the arguments below. It must speak the Agent Client Protocol on stdio.",
        placeholder: "e.g. agy",
        control: "path",
        scope: "device",
        required: true,
      },
      {
        key: "args",
        title: "Arguments",
        help: "One literal argument per row, passed as they are (no shell).",
        placeholder: "e.g. acp",
        control: "args",
        scope: "device",
        required: false,
      },
      {
        key: "models",
        title: "Models",
        help: "Model ids this agent runs, besides the ones it reports itself.",
        placeholder: "e.g. qwen-coder",
        control: "list",
        scope: "shared",
        required: false,
      },
    ],
  },
  {
    driver: "http",
    label: "API key",
    description: "Claude Code paid per token, through an API key or AWS Bedrock.",
    featured: true,
    multiInstance: true,
    env: true,
    modes: MODES,
    fields: [
      {
        key: "endpoint",
        title: "Endpoint",
        help: "How it reaches the model.",
        control: "select",
        options: [
          { value: "api", label: "API key" },
          { value: "bedrock", label: "AWS Bedrock" },
        ],
        scope: "device",
        required: true,
      },
      {
        key: "apiKey",
        title: "API key",
        help: "Stored on the device only, never sent back.",
        placeholder: "Not set",
        control: "secret",
        scope: "device",
        required: true,
      },
      {
        key: "baseUrl",
        title: "Base URL",
        help: "An Anthropic-compatible endpoint. Empty: Anthropic's.",
        placeholder: "https://api.anthropic.com",
        control: "text",
        scope: "device",
        required: false,
        visibleWhen: { key: "endpoint", anyOf: ["api"] },
      },
      {
        key: "region",
        title: "AWS region",
        help: "The Bedrock region the models are in.",
        placeholder: "us-east-1",
        control: "text",
        scope: "device",
        required: true,
        visibleWhen: { key: "endpoint", anyOf: ["bedrock"] },
      },
    ],
  },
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
        config: { command: "agy", args: ["acp", "--sandbox"], models: ["gemini-2.5-flash"] },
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
    ],
    unreachable: ["Build box"],
  };
}

const claudeModels = (): PickerModel[] =>
  ["Opus 4.5", "Sonnet 4.5", "Haiku 4.5"].map((short, i) => ({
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
            id: "gemini-2.5-pro",
            name: "Gemini 2.5 Pro",
            shortName: "2.5 Pro",
            isDefault: true,
            options: [{ kind: "select", id: "effort", label: "Thinking level", role: "reasoning", choices: thinking, default: "medium" }],
          },
          { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", shortName: "2.5 Flash", isDefault: false },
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
      { instanceId: "primary", model: "claude-opus-4-5" },
      { instanceId: "acp", model: "gemini-2.5-pro" },
    ],
    selection: { instanceId: "primary", model: "claude-sonnet-4-5", options: [{ id: "effort", value: "high" }], mode: "auto" },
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
