/**
 * Which provider a model or an account runs on, read from `GET /api/providers`: a model whose id starts with one of a
 * driver's `modelPrefixes` runs on that driver (Gemini's on the ACP agent); a Claude account's id is its instance's id.
 * Before the providers are read (or from a server without them), the option's own `provider` decides, and a model with
 * neither runs on Claude Code, as the server's choices default to.
 */

import type { ProviderDescriptor, ProviderDriver, ProviderInstance, ProvidersPage } from "@/api";

/** The model provider the older routes name (`ModelOption.provider`), as its driver. */
const driverOfProvider: Record<string, ProviderDriver> = { claude: "claude", gemini: "acp" };

/**
 * The driver `model` runs on: the descriptor whose prefix it starts with, else what the server's option says
 * (`provider`), else Claude Code.
 */
export function driverOfModel(
  model: string,
  descriptors: readonly ProviderDescriptor[] | null | undefined,
  provider?: string | null,
): ProviderDriver {
  for (const d of descriptors ?? []) {
    if ((d.modelPrefixes ?? []).some((prefix) => prefix !== "" && model.startsWith(prefix))) return d.driver;
  }
  if (provider) return driverOfProvider[provider] ?? provider;
  return "claude";
}

/** Whether `model` runs on a runner's ACP agent rather than Claude Code. */
export function runsOnAcp(model: string, descriptors?: readonly ProviderDescriptor[] | null, provider?: string | null): boolean {
  return driverOfModel(model, descriptors, provider) === "acp";
}

/** The instance with `id`, the one on `device` first when it is on more than one. */
export function instanceById(page: ProvidersPage | null | undefined, id: string, device?: string | null): ProviderInstance | undefined {
  const all = page?.instances.filter((i) => i.id === id) ?? [];
  return (device ? all.find((i) => i.device === device) : undefined) ?? all[0];
}

/**
 * The instance a model's badge shows: none for a Claude model (its account says which), else the driver's own instance
 * (id `acp` for the ACP agent), else the first of that driver that may be picked.
 */
export function instanceForModel(
  page: ProvidersPage | null | undefined,
  model: string,
  provider?: string | null,
  device?: string | null,
): ProviderInstance | undefined {
  if (!page) return undefined;
  const driver = driverOfModel(model, page.descriptors, provider);
  if (driver === "claude") return undefined;
  const own = instanceById(page, driver, device);
  if (own && own.driver === driver) return own;
  const ofDriver = page.instances.filter((i) => i.driver === driver);
  return ofDriver.find((i) => i.enabled && (!device || i.device === device)) ?? ofDriver.find((i) => i.enabled) ?? ofDriver[0];
}
