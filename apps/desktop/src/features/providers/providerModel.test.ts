import { describe, expect, it } from "vitest";
import type { ProviderInstance, ProvidersPage } from "@/api/types.ts";
import { contrastRatio } from "@/design-system/index.ts";
import { badgeColors, engineForModel, instanceFor, setupEngineFor } from "./providerModel.ts";
import { authState, failoverRanks } from "./SettingsProvidersPane.tsx";

function inst(over: Partial<ProviderInstance> & Pick<ProviderInstance, "id">): ProviderInstance {
  return {
    driver: "claude",
    device: "pc",
    label: over.id,
    initials: "XX",
    enabled: true,
    health: { installed: true, auth: "authenticated" },
    source: "runner",
    ...over,
  };
}

const PAGE: ProvidersPage = {
  descriptors: [
    { driver: "claude", label: "Claude", multiInstance: true },
    { driver: "acp", label: "ACP", multiInstance: false, modelPrefixes: ["Gem"] },
  ],
  instances: [
    inst({ id: "personal", device: "server", source: "server" }),
    inst({ id: "personal", device: "pc" }),
    inst({ id: "team", device: "pc", order: 2 }),
    inst({ id: "agy", driver: "acp", device: "pc" }),
    inst({ id: "agy", driver: "acp", device: "laptop" }),
  ],
};

describe("badgeColors", () => {
  it("is neutral without a valid accent", () => {
    expect(badgeColors(undefined)).toBeNull();
    expect(badgeColors("")).toBeNull();
    expect(badgeColors("orange")).toBeNull();
    expect(badgeColors("#abcd")).toBeNull();
  });

  it("picks black or white text by WCAG contrast", () => {
    for (const fill of ["#FFFFFF", "#FBBF24", "#A3E635", "#2563EB", "#7C3AED", "#000000", "#C2410C", "#6B7280"]) {
      const colors = badgeColors(fill);
      expect(colors?.backgroundColor).toBe(fill);
      const ink = colors?.color ?? "";
      const other = ink === "#FFFFFF" ? "#0B0D10" : "#FFFFFF";
      expect(contrastRatio(ink, fill)).toBeGreaterThanOrEqual(contrastRatio(other, fill));
    }
    expect(badgeColors("#fbbf24")?.color).not.toBe("#FFFFFF");
    expect(badgeColors("#1e3a8a")?.color).toBe("#FFFFFF");
  });
});

describe("engineForModel and setupEngineFor", () => {
  it("takes a descriptor's model prefix, case-insensitively, then an instance the model lists", () => {
    expect(engineForModel(PAGE, "gem-2", ["team"])).toBe("acp");
    expect(engineForModel(PAGE, "claude-opus", ["agy"])).toBe("acp");
    expect(engineForModel(PAGE, "claude-opus", ["team"])).toBe("claude");
    expect(engineForModel(PAGE, "claude-sonnet")).toBeNull();
    expect(engineForModel(null, "gemini-2.5-pro")).toBeNull();
  });

  it("keeps the server's missingEngine first and never guesses from the model name alone", () => {
    expect(setupEngineFor({ model: "gemini-2.5-pro", why: "", missingEngine: "claude" }, PAGE)).toBe("claude");
    expect(setupEngineFor({ model: "gem-x", why: "" }, PAGE)).toBe("acp");
    expect(setupEngineFor({ model: "gemini-2.5-pro", why: "" }, null)).toBe("claude");
    expect(setupEngineFor({ model: "other", why: "" }, PAGE, ["agy"])).toBe("acp");
  });
});

describe("instanceFor", () => {
  it("matches a Claude account by id, on the room's device first", () => {
    expect(instanceFor(PAGE, "", ["personal"], "pc")?.device).toBe("pc");
    expect(instanceFor(PAGE, "", ["personal"], "server")?.device).toBe("server");
    expect(instanceFor(PAGE, "", ["personal"], "elsewhere")?.device).toBe("server");
    expect(instanceFor(PAGE, "", [null], "pc")).toBeNull();
    expect(instanceFor(null, "", ["personal"], "pc")).toBeNull();
  });

  it("gives an ACP model its acp instance and a Claude model its account's", () => {
    expect(instanceFor(PAGE, "gem-1", [], "laptop")).toMatchObject({ id: "agy", device: "laptop" });
    expect(instanceFor(PAGE, "claude-opus", ["team"], "pc")?.id).toBe("team");
    expect(instanceFor(PAGE, "claude-opus", [], "pc")).toBeNull();
  });
});

describe("row text", () => {
  it("numbers failover per device and driver, numbered ones first, disabled left out", () => {
    const ranks = failoverRanks([
      inst({ id: "a", order: 5 }),
      inst({ id: "b" }),
      inst({ id: "c", order: 1 }),
      inst({ id: "d", order: 0, enabled: false }),
      inst({ id: "e", device: "mac" }),
      inst({ id: "f", driver: "acp" }),
    ]);
    expect(["pc/c", "pc/a", "pc/b", "pc/d", "mac/e", "pc/f"].map((k) => ranks.get(k))).toEqual([
      "1st",
      "2nd",
      "3rd",
      undefined,
      "1st",
      "1st",
    ]);
    const many = failoverRanks(Array.from({ length: 23 }, (_, n) => inst({ id: `n${n}`, order: n })));
    expect(["n3", "n10", "n11", "n12", "n20", "n21", "n22"].map((id) => many.get(`pc/${id}`))).toEqual([
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
    ]);
  });

  it("says auth states in words", () => {
    const say = (over: Partial<ProviderInstance>) => authState(inst({ id: "x", ...over }))[0];
    expect(say({ health: { installed: true, auth: "authenticated", authDetail: "max" } })).toBe("Authenticated · max");
    expect(say({ health: { installed: true, auth: "authenticated", authDetail: "oauth-personal" } })).toBe(
      "Authenticated · oauth-personal",
    );
    expect(say({ health: { installed: true, auth: "unauthenticated" } })).toBe("Not signed in");
    expect(say({ health: { installed: false, auth: "unknown" } })).toBe("Unknown");
    expect(say({ enabled: false })).toBe("Disabled");
  });
});
