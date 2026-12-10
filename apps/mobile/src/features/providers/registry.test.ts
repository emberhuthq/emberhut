import { describe, expect, it } from "vitest";
import { ApiError } from "@/api";
import { demoProviders, demoRegistryAgent, demoRegistryInstance, demoRegistryPackageAgent, demoRegistryUnverifiedAgent } from "./fixtures";
import {
  SANDBOX_CHOICES,
  canInstallRegistryAgent,
  cleanVersion,
  distributionLabel,
  externalAgentUrl,
  isRegistryAgentInstalled,
  isSafeHttpsUrl,
  isTrustedCdnIcon,
  needsPackageManagerOptIn,
  needsUnverifiedOptIn,
  readRegistryError,
  registryAgentFromInstance,
  sandboxLabel,
  updateBadgeText,
} from "./registry";

describe("trusted CDN icons", () => {
  it("accepts https URLs on cdn.agentclientprotocol.com with no port or credentials", () => {
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com/registry/v1/latest/amp-acp.svg")).toBe(true);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com/agents/foo/icon.png")).toBe(true);
    expect(isTrustedCdnIcon("  https://cdn.agentclientprotocol.com/a.svg  ")).toBe(true);
  });

  it("rejects non-https, other hosts, ports, credentials, and missing paths", () => {
    expect(isTrustedCdnIcon(null)).toBe(false);
    expect(isTrustedCdnIcon(undefined)).toBe(false);
    expect(isTrustedCdnIcon("")).toBe(false);
    expect(isTrustedCdnIcon("http://cdn.agentclientprotocol.com/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://evil.test/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://sub.cdn.agentclientprotocol.com/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com.evil.test/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com:8443/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com:443/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://user:pass@" + "cdn.agentclientprotocol.com/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://@cdn.agentclientprotocol.com/a.svg")).toBe(false);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com")).toBe(false);
    expect(isTrustedCdnIcon("https://cdn.agentclientprotocol.com/")).toBe(false);
    expect(isTrustedCdnIcon("javascript:alert(1)")).toBe(false);
  });
});

describe("external links", () => {
  it("accepts clean https links and rejects non-https or embedded credentials", () => {
    expect(isSafeHttpsUrl("https://ampcode.com")).toBe(true);
    expect(isSafeHttpsUrl("http://ampcode.com")).toBe(false);
    expect(isSafeHttpsUrl("https://user:secret@example.com")).toBe(false);
    expect(isSafeHttpsUrl("https://@example.com")).toBe(false);
    expect(externalAgentUrl(demoRegistryAgent)).toBe("https://ampcode.com");
    expect(externalAgentUrl({ website: "http://insecure.test", repository: "https://github.com/example/repo" })).toBe(
      "https://github.com/example/repo",
    );
    expect(externalAgentUrl({ website: null, repository: null })).toBeNull();
  });
});

describe("registry safety opt-ins", () => {
  it("requires unverified opt-in only for binaries without a verified sha256", () => {
    expect(needsUnverifiedOptIn(demoRegistryAgent)).toBe(false);
    expect(needsUnverifiedOptIn(demoRegistryUnverifiedAgent)).toBe(true);
    expect(needsUnverifiedOptIn({ distribution: "binary", integrity: "sha256", sha256: null })).toBe(true);
    expect(needsUnverifiedOptIn(demoRegistryPackageAgent)).toBe(false);
  });

  it("requires package manager opt-in for npx, uvx, or package integrity", () => {
    expect(needsPackageManagerOptIn(demoRegistryAgent)).toBe(false);
    expect(needsPackageManagerOptIn(demoRegistryUnverifiedAgent)).toBe(false);
    expect(needsPackageManagerOptIn(demoRegistryPackageAgent)).toBe(true);
    expect(needsPackageManagerOptIn({ distribution: "uvx", integrity: "package" })).toBe(true);
  });

  it("gates installation until required opt-ins are toggled on", () => {
    expect(canInstallRegistryAgent(demoRegistryAgent, { allowUnverified: false, allowPackageManagers: false })).toBe(true);
    expect(canInstallRegistryAgent(demoRegistryUnverifiedAgent, { allowUnverified: false, allowPackageManagers: false })).toBe(false);
    expect(canInstallRegistryAgent(demoRegistryUnverifiedAgent, { allowUnverified: true, allowPackageManagers: false })).toBe(true);
    expect(canInstallRegistryAgent(demoRegistryPackageAgent, { allowUnverified: false, allowPackageManagers: false })).toBe(false);
    expect(canInstallRegistryAgent(demoRegistryPackageAgent, { allowUnverified: false, allowPackageManagers: true })).toBe(true);
  });
});

describe("update badge, sandbox choices, and helpers", () => {
  it("formats update badge text only when an update is available", () => {
    expect(updateBadgeText(demoRegistryInstance)).toBe("Update v0.13.0");
    expect(
      updateBadgeText({
        ...demoRegistryInstance,
        registry: { ...demoRegistryInstance.registry!, latestVersion: "v0.14.0" },
      }),
    ).toBe("Update v0.14.0");
    expect(
      updateBadgeText({
        ...demoRegistryInstance,
        registry: { ...demoRegistryInstance.registry!, updateAvailable: false },
      }),
    ).toBeNull();
    expect(updateBadgeText(demoProviders.instances[0]!)).toBeNull();
  });

  it("provides human labels for all sandbox modes and distributions", () => {
    expect(SANDBOX_CHOICES.map((c) => c.value)).toEqual(["auto", "bwrap", "sandbox-exec", "off"]);
    for (const choice of SANDBOX_CHOICES) {
      expect(choice.label.trim().length).toBeGreaterThan(0);
      expect(sandboxLabel(choice.value)).toBe(choice.label);
    }
    expect(distributionLabel("binary")).toBe("Binary");
    expect(distributionLabel("npx")).toBe("npx");
    expect(distributionLabel("uvx")).toBe("uvx");
    expect(cleanVersion("v1.2.3")).toBe("1.2.3");
  });

  it("detects already-installed registry agents on the target device", () => {
    const page = { instances: [...demoProviders.instances, demoRegistryInstance] };
    expect(isRegistryAgentInstalled(page, "Home (PC)", "amp-acp")).toBe(true);
    expect(isRegistryAgentInstalled(page, "MacBook", "amp-acp")).toBe(false);
    expect(isRegistryAgentInstalled(page, "Home (PC)", "pkg-acp")).toBe(false);
  });

  it("synthesizes fallback agent metadata and formats registry errors", () => {
    const fallback = registryAgentFromInstance(demoRegistryInstance, demoRegistryInstance.registry!);
    expect(fallback.id).toBe("amp-acp");
    expect(fallback.version).toBe("0.13.0");
    expect(fallback.integrity).toBe("sha256");
    expect(readRegistryError(new ApiError(404, "not found"))).toContain("doesn't support the ACP Registry");
    expect(readRegistryError(new ApiError(502, "Runner unreachable"))).toBe("Runner unreachable");
  });
});
