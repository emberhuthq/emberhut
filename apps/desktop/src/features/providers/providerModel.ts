import type { ProviderDriver, ProviderInstance, ProvidersPage, SetupEngine, UnavailableModel } from "@/api/types.ts";
import { normalizeHex, readableOn } from "@/design-system/index.ts";

/** An initials badge's fill and ink: its accent with black or white text, whichever has more WCAG contrast; `null` for a neutral badge. */
export function badgeColors(accent: string | null | undefined): { backgroundColor: string; color: string } | null {
  const fill = accent ? normalizeHex(accent) : null;
  return fill?.length === 7 ? { backgroundColor: fill, color: readableOn(fill) } : null;
}

/** The driver that runs `model`: a descriptor's model prefix, else the driver of an instance named in `accounts`; `null` when the page can't tell. */
export function engineForModel(
  page: ProvidersPage | null | undefined,
  model: string,
  accounts: readonly (string | null | undefined)[] = [],
): ProviderDriver | null {
  const id = model.toLowerCase();
  return (
    page?.descriptors.find((d) => d.modelPrefixes?.some((p) => p && id.startsWith(p.toLowerCase())))?.driver ??
    page?.instances.find((i) => accounts.includes(i.id))?.driver ??
    null
  );
}

/** The engine a guided setup installs for an unavailable model: the server's word first, then the providers page; Claude Code otherwise. */
export function setupEngineFor(item: UnavailableModel, page?: ProvidersPage | null, accounts: readonly string[] = []): SetupEngine {
  return item.missingEngine ?? (engineForModel(page, item.model, accounts) === "acp" ? "acp" : "claude");
}

/** The instance that runs a model or an account row: an ACP model's `acp` instance, else the Claude instance one of `accounts` names; on `device` first. */
export function instanceFor(
  page: ProvidersPage | null | undefined,
  model: string,
  accounts: readonly (string | null | undefined)[],
  device: string,
): ProviderInstance | null {
  const acp = engineForModel(page, model, accounts) === "acp";
  const list = (page?.instances ?? []).filter((i) => (i.driver === "acp") === acp && (acp || accounts.includes(i.id)));
  return list.find((i) => i.device === device) ?? list[0] ?? null;
}

/** An instance's key: ids are unique per device only. */
export const instanceKey = (i: Pick<ProviderInstance, "device" | "id">): string => `${i.device}/${i.id}`;
