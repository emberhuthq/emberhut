/**
 * The Add Provider wizard and the Edit configuration form, from the server's descriptors alone: no driver has form code
 * of its own. A descriptor's `fields` say what to ask (text, a path, arguments or words one per row, a secret, a select),
 * which are required and when each shows (`visibleWhen`). Secrets are write-only: typed once and sent, never read back;
 * editing shows only whether one is set, with its masked hint. The instance id is derived from the label and made unique
 * on its device with `_2`, `_3`….
 */

import type {
  ConfigValue,
  EnvView,
  EnvWrite,
  ProviderCreate,
  ProviderDescriptor,
  ProviderField,
  ProviderInstance,
  ProvidersPage,
  ProviderWrite,
  SecretState,
} from "@/api";
import { normalHex } from "@/features/settings/contrast";
import { validLabel } from "./list";

/** The id rule the runner holds an instance id to. */
export const instanceIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The hint under the instance id field. */
export const instanceIdHint = "Letters, digits, '-' or '_'";

const maxId = 64;

/** A label as an id: lowercase, every run of other characters one `-`, none at either end; up to 64 characters. */
export function slugOf(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxId)
    .replace(/-+$/, "");
}

/**
 * The id a new instance gets from its label: its slug (the driver's when the label has no letter or digit), with `_2`,
 * `_3`… after it while that is taken on its device.
 */
export function derivedId(label: string, taken: ReadonlySet<string>, driver: string): string {
  const base = slugOf(label) || slugOf(driver) || "provider";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const id = `${base.slice(0, maxId - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!taken.has(id)) return id;
  }
}

/** The ids already used on `device`. */
export function takenIds(page: Pick<ProvidersPage, "instances"> | undefined, device: string): Set<string> {
  return new Set((page?.instances ?? []).filter((i) => i.device === device).map((i) => i.id));
}

/** What's wrong with a typed id, in words; null when it may be used. */
export function idProblem(id: string, taken: ReadonlySet<string>, device: string): string | null {
  if (id === "") return "An instance needs an id.";
  if (!instanceIdPattern.test(id)) return `${instanceIdHint}, starting with a letter or digit, up to 64.`;
  if (taken.has(id)) return `${device} already has a provider with this id.`;
  return null;
}

/** The devices a provider can be added on: every runner the server lists, then any other runner with instances (never the server's own). */
export function addDevices(page: Pick<ProvidersPage, "instances" | "devices"> | undefined): string[] {
  const devices: string[] = [...(page?.devices ?? [])].filter((d) => d !== "server");
  for (const i of page?.instances ?? []) if (i.device !== "server" && !devices.includes(i.device)) devices.push(i.device);
  return devices;
}

/** The descriptor grid: the featured drivers first, the rest behind "Show more" (all at once when none is featured). */
export function descriptorGrid(descriptors: readonly ProviderDescriptor[]): { featured: ProviderDescriptor[]; more: ProviderDescriptor[] } {
  const featured = descriptors.filter((d) => d.featured);
  if (featured.length === 0) return { featured: [...descriptors], more: [] };
  return { featured, more: descriptors.filter((d) => !d.featured) };
}

/** Whether a device may hold one more instance of `driver` (a single-instance driver it already has may not). */
export function canAdd(descriptor: ProviderDescriptor, page: Pick<ProvidersPage, "instances"> | undefined, device: string): boolean {
  if (descriptor.multiInstance) return true;
  return !(page?.instances ?? []).some((i) => i.device === device && i.driver === descriptor.driver);
}

/** Whether the apps may change an instance: the server's own accounts are read-only here. */
export function editable(instance: Pick<ProviderInstance, "source">): boolean {
  return instance.source !== "server";
}

// ---- The draft -------------------------------------------------------------------------------------------------------

/** One Environment row as typed. `stored`: a sensitive value the device already has (kept unless a new one is typed). */
export interface EnvRow {
  /** The row's own key, for the list (not sent). */
  key: string;
  name: string;
  value: string;
  sensitive: boolean;
  stored?: SecretState;
}

/** What the form holds. Secrets typed are kept apart from the config, and never filled in from the server. */
export interface ProviderDraft {
  label: string;
  /** The id as typed; null while it follows the label. */
  id: string | null;
  /** `#rrggbb`, or "" for none. */
  accent: string;
  /** Every non-secret field's value by key. */
  config: Record<string, ConfigValue>;
  /** A new secret typed, by field key. */
  secrets: Record<string, string>;
  /** Stored secrets to remove, by field key. */
  clearSecrets: string[];
  env: EnvRow[];
}

const isSecret = (field: ProviderField) => field.control === "secret";
const isList = (field: ProviderField) => field.control === "args" || field.control === "list";

/** A value as one line (the first of a list); "" for none. */
export function textOf(value: ConfigValue | undefined): string {
  if (value === undefined) return "";
  return Array.isArray(value) ? (value[0] ?? "") : value;
}

/** A value as rows; a line as one row. */
export function rowsOf(value: ConfigValue | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : value === "" ? [] : [value];
}

/** Whether `field` shows with the config as it is. */
export function fieldVisible(field: ProviderField, config: Readonly<Record<string, ConfigValue>>): boolean {
  if (!field.visibleWhen) return true;
  return field.visibleWhen.anyOf.includes(textOf(config[field.visibleWhen.key]));
}

/** The fields that show with the config as it is, in the descriptor's order. */
export function visibleFields(
  descriptor: Pick<ProviderDescriptor, "fields">,
  config: Readonly<Record<string, ConfigValue>>,
): ProviderField[] {
  return (descriptor.fields ?? []).filter((f) => fieldVisible(f, config));
}

/** A new draft: an empty form, each select on its first choice. */
export function newDraft(descriptor: ProviderDescriptor): ProviderDraft {
  const config: Record<string, ConfigValue> = {};
  for (const f of descriptor.fields ?? []) {
    if (f.control === "select" && f.options?.[0]) config[f.key] = f.options[0].value;
  }
  return { label: descriptor.label, id: null, accent: "", config, secrets: {}, clearSecrets: [], env: [] };
}

let rowSeq = 0;
/** A fresh row key. */
export const rowKey = (): string => `row-${++rowSeq}`;

/** An Environment row from what the server shows: a sensitive one keeps its stored value, never shown. */
export function envRowOf(view: EnvView): EnvRow {
  return view.sensitive
    ? { key: rowKey(), name: view.name, value: "", sensitive: true, ...(view.secret ? { stored: view.secret } : {}) }
    : { key: rowKey(), name: view.name, value: view.value ?? "", sensitive: false };
}

/** A new Environment row: sensitive unless said otherwise. */
export function newEnvRow(): EnvRow {
  return { key: rowKey(), name: "", value: "", sensitive: true };
}

/** A draft of an instance as it stands: its config (selects on their first choice when unset), no secret text. */
export function draftOf(descriptor: ProviderDescriptor, instance: ProviderInstance): ProviderDraft {
  const config: Record<string, ConfigValue> = {};
  for (const f of descriptor.fields ?? []) {
    if (isSecret(f)) continue;
    const value = instance.config?.[f.key];
    if (value !== undefined) config[f.key] = value;
    else if (f.control === "select" && f.options?.[0]) config[f.key] = f.options[0].value;
  }
  return {
    label: instance.label,
    id: instance.id,
    accent: instance.accent ? (normalHex(instance.accent) ?? "") : "",
    config,
    secrets: {},
    clearSecrets: [],
    env: (instance.env ?? []).map(envRowOf),
  };
}

/** The id the draft will use: the one typed, else one derived from its label. */
export function draftId(draft: ProviderDraft, taken: ReadonlySet<string>, driver: string): string {
  return draft.id ?? derivedId(draft.label, taken, driver);
}

/** A secret's line on edit: "Set · sk-a••••", "Set", or "Not set". */
export function secretLine(state: SecretState | undefined): string {
  if (!state?.set) return "Not set";
  return state.hint ? `Set · ${state.hint}` : "Set";
}

/** Whether a secret field will have a value after the write: one typed, or one stored and not removed. */
function secretWillBeSet(field: ProviderField, draft: ProviderDraft, instance?: ProviderInstance): boolean {
  if ((draft.secrets[field.key] ?? "") !== "") return true;
  return Boolean(instance?.secrets?.[field.key]?.set) && !draft.clearSecrets.includes(field.key);
}

function filled(field: ProviderField, draft: ProviderDraft, instance?: ProviderInstance): boolean {
  if (isSecret(field)) return secretWillBeSet(field, draft, instance);
  if (isList(field)) return rowsOf(draft.config[field.key]).some((r) => r.trim() !== "");
  return textOf(draft.config[field.key]).trim() !== "";
}

/** The titles of the required fields showing that are still empty. */
export function missingFields(descriptor: ProviderDescriptor, draft: ProviderDraft, instance?: ProviderInstance): string[] {
  return visibleFields(descriptor, draft.config)
    .filter((f) => f.required && !filled(f, draft, instance))
    .map((f) => f.title);
}

const envName = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What's wrong with the Environment rows, in words: a bad or repeated name, a new sensitive one with no value. */
export function envProblems(rows: readonly EnvRow[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.name.trim();
    if (name === "") {
      problems.push("Every variable needs a name.");
      continue;
    }
    if (!envName.test(name) || name.length > 128) problems.push(`${name}: letters, digits and '_', not starting with a digit.`);
    if (seen.has(name)) problems.push(`${name} is listed twice.`);
    seen.add(name);
    if (row.sensitive && row.value === "" && !row.stored?.set) problems.push(`${name} needs a value.`);
  }
  return problems;
}

/** Whether the label reads as one the server takes. */
export function labelProblem(label: string): string | null {
  return validLabel(label) === null ? "A label is 1 to 60 characters." : null;
}

/** What the accent field holds as a colour: "" for none, `#RRGGBB`, or null when it isn't one. */
export function accentOf(input: string): string | null {
  if (input.trim() === "") return "";
  return normalHex(input.trim()) ?? null;
}

function envWrites(rows: readonly EnvRow[]): EnvWrite[] {
  return rows.map((row) => {
    const name = row.name.trim();
    // A sensitive row with nothing typed keeps the value the device has; anything typed replaces it.
    if (row.sensitive && row.value === "") return { name, sensitive: true };
    return { name, value: row.value, sensitive: row.sensitive };
  });
}

/** A field's value as sent: list rows trimmed and the empty ones dropped; text as typed. */
function sentValue(field: ProviderField, value: ConfigValue | undefined): ConfigValue {
  if (isList(field)) return rowsOf(value).filter((r) => r.trim() !== "");
  return textOf(value);
}

const sameValue = (a: ConfigValue, b: ConfigValue | undefined): boolean =>
  Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]) : a === (b ?? "");

/** `POST /api/providers`'s body: the showing fields that have a value, the typed secrets, and the environment. */
export function createBody(descriptor: ProviderDescriptor, draft: ProviderDraft, device: string, id: string): ProviderCreate {
  const config: Record<string, ConfigValue> = {};
  for (const f of visibleFields(descriptor, draft.config)) {
    if (isSecret(f)) {
      const secret = draft.secrets[f.key] ?? "";
      if (secret !== "") config[f.key] = secret;
      continue;
    }
    const value = sentValue(f, draft.config[f.key]);
    if (Array.isArray(value) ? value.length > 0 : value.trim() !== "") config[f.key] = value;
  }
  const accent = accentOf(draft.accent);
  return {
    device,
    id,
    driver: descriptor.driver,
    label: draft.label.trim(),
    ...(accent ? { accent } : {}),
    ...(Object.keys(config).length > 0 ? { config } : {}),
    ...(descriptor.env && draft.env.length > 0 ? { env: envWrites(draft.env) } : {}),
  };
}

const sameEnv = (rows: readonly EnvRow[], views: readonly EnvView[]): boolean =>
  rows.length === views.length &&
  rows.every((row, i) => {
    const view = views[i]!;
    if (row.name.trim() !== view.name || row.sensitive !== view.sensitive) return false;
    return row.sensitive ? row.value === "" : row.value === (view.value ?? "");
  });

/**
 * `PUT /api/providers/{device}/{id}`'s body: only what changed. A showing field changed is sent ("" when emptied); a
 * secret only when a new one was typed, or "" to remove it; the environment whole when any row changed.
 */
export function writeBody(descriptor: ProviderDescriptor, draft: ProviderDraft, instance: ProviderInstance): ProviderWrite {
  const write: ProviderWrite = {};
  const label = draft.label.trim();
  if (label !== instance.label) write.label = label;
  const accent = accentOf(draft.accent);
  const before = instance.accent ? (normalHex(instance.accent) ?? "") : "";
  if (accent !== null && accent !== before) write.accent = accent;
  const config: Record<string, ConfigValue> = {};
  for (const f of visibleFields(descriptor, draft.config)) {
    if (isSecret(f)) {
      const secret = draft.secrets[f.key] ?? "";
      if (secret !== "") config[f.key] = secret;
      else if (draft.clearSecrets.includes(f.key) && instance.secrets?.[f.key]?.set) config[f.key] = "";
      continue;
    }
    const value = sentValue(f, draft.config[f.key]);
    const was = instance.config?.[f.key];
    if (was === undefined ? (Array.isArray(value) ? value.length > 0 : value !== "") : !sameValue(value, was)) config[f.key] = value;
  }
  if (Object.keys(config).length > 0) write.config = config;
  if (descriptor.env && !sameEnv(draft.env, instance.env ?? [])) write.env = envWrites(draft.env);
  return write;
}

/** Whether a write changes nothing. */
export const emptyWrite = (write: ProviderWrite): boolean => Object.keys(write).length === 0;
