/**
 * Pure helpers for the ACP Registry catalog, Trust Sheet safety checks, CDN icon verification, sandbox choices, and
 * update badges. Kept free of React Native runtime imports so Vitest runs cleanly in Node.
 */

import {
  ApiError,
  type AcpRegistryAgent,
  type ProviderInstance,
  type ProviderRegistryInfo,
  type ProvidersPage,
  type RegistryDistribution,
  type SandboxMode,
} from "@/api";

export const REGISTRY_CDN_HOST = "cdn.agentclientprotocol.com";

export interface SandboxChoice {
  value: SandboxMode;
  label: string;
}

/** Sandbox options presented in the Trust Sheet, matching the contract order. */
export const SANDBOX_CHOICES: readonly SandboxChoice[] = [
  { value: "auto", label: "Auto" },
  { value: "bwrap", label: "Linux (bwrap)" },
  { value: "sandbox-exec", label: "macOS (sandbox-exec)" },
  { value: "off", label: "Off" },
] as const;

/** Strictly verifies `https://cdn.agentclientprotocol.com/...` with no port and no embedded credentials. */
export function isTrustedCdnIcon(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.hostname !== REGISTRY_CDN_HOST) return false;
  if (parsed.port !== "" || parsed.username !== "" || parsed.password !== "") return false;
  // Reject explicit default port (:443) or bare '@' userinfo normalized away by URL.
  if (!/^https:\/\/cdn\.agentclientprotocol\.com(?=\/)/i.test(trimmed)) return false;
  return parsed.pathname.length > 1;
}

/** Strictly verifies an external HTTPS URL with no embedded userinfo. */
export function isSafeHttpsUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (!parsed.hostname || parsed.username !== "" || parsed.password !== "") return false;
  if (/^https:\/\/[^/?#]*@/i.test(trimmed)) return false;
  return true;
}

/** Returns the first safe HTTPS external link (`website` then `repository`), or null. */
export function externalAgentUrl(agent: Pick<AcpRegistryAgent, "website" | "repository">): string | null {
  if (isSafeHttpsUrl(agent.website)) return agent.website!.trim();
  if (isSafeHttpsUrl(agent.repository)) return agent.repository!.trim();
  return null;
}

/** Whether installing this binary agent requires explicit opt-in because no SHA-256 checksum is present. */
export function needsUnverifiedOptIn(agent: Pick<AcpRegistryAgent, "distribution" | "integrity" | "sha256">): boolean {
  if (agent.distribution !== "binary") return false;
  return agent.integrity === "unverified" || !agent.sha256?.trim();
}

/** Whether installing this agent requires explicit opt-in to run a package manager (`npx` / `uvx`). */
export function needsPackageManagerOptIn(agent: Pick<AcpRegistryAgent, "distribution" | "integrity">): boolean {
  return agent.distribution === "npx" || agent.distribution === "uvx" || agent.integrity === "package";
}

/** Whether all required safety opt-ins are satisfied for `agent`. */
export function canInstallRegistryAgent(
  agent: Pick<AcpRegistryAgent, "distribution" | "integrity" | "sha256">,
  opts: { allowUnverified: boolean; allowPackageManagers: boolean },
): boolean {
  if (needsUnverifiedOptIn(agent) && !opts.allowUnverified) return false;
  if (needsPackageManagerOptIn(agent) && !opts.allowPackageManagers) return false;
  return true;
}

/** Strips any leading `v` prefix so version badges never double-prefix (`vv1.0.0`). */
export function cleanVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

/** Returns `"Update v<latest>"` when `instance.registry?.updateAvailable` is true, or null otherwise. */
export function updateBadgeText(instance: Pick<ProviderInstance, "registry">): string | null {
  const reg = instance.registry;
  if (!reg?.updateAvailable) return null;
  const latest = reg.latestVersion ? cleanVersion(reg.latestVersion) : "";
  return latest ? `Update v${latest}` : "Update available";
}

/** Human-readable label for a registry distribution kind. */
export function distributionLabel(distribution: RegistryDistribution): string {
  switch (distribution) {
    case "binary":
      return "Binary";
    case "npx":
      return "npx";
    case "uvx":
      return "uvx";
    default:
      return distribution;
  }
}

/** Human-readable label for an OS sandbox mode. */
export function sandboxLabel(mode: SandboxMode): string {
  return SANDBOX_CHOICES.find((c) => c.value === mode)?.label ?? mode;
}

/** Whether `agentId` is already installed on `device`. */
export function isRegistryAgentInstalled(page: Pick<ProvidersPage, "instances"> | undefined, device: string, agentId: string): boolean {
  return (page?.instances ?? []).some((i) => i.device === device && i.registry?.agentId === agentId);
}

/** Builds a fallback `AcpRegistryAgent` shape from an installed instance when catalog lookup is unavailable. */
export function registryAgentFromInstance(instance: ProviderInstance, reg: ProviderRegistryInfo): AcpRegistryAgent {
  const integrity = reg.distribution === "binary" ? (reg.sha256 ? "sha256" : "unverified") : "package";
  return {
    id: reg.agentId,
    name: instance.label,
    version: reg.latestVersion ?? reg.installedVersion,
    description: "",
    icon: reg.icon ?? null,
    distribution: reg.distribution,
    integrity,
    sha256: reg.sha256 ?? null,
    artifact: `${reg.agentId}@${reg.latestVersion ?? reg.installedVersion}`,
    envNames: [],
  };
}

/** Plain-language error for ACP Registry reads. */
export function readRegistryError(error: Error): string {
  if (error instanceof ApiError && error.status === 404) {
    return "This Home doesn't support the ACP Registry yet. Update it to browse registry agents.";
  }
  return error.message;
}
