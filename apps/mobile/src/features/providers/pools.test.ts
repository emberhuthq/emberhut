import { describe, expect, it } from "vitest";
import type { ProviderInstance } from "@/api";
import { demoPools, demoProviders } from "./fixtures";
import {
  buildPoolWrite,
  compatibleInstances,
  continuationFamilyOf,
  familyChoices,
  moveMember,
  newPoolDraft,
  parseGroups,
  poolDraftFromView,
  poolsForInstance,
  poolSummaryLine,
  validatePoolDraft,
} from "./pools";

const codexA: ProviderInstance = {
  id: "codex-a",
  driver: "codex",
  continuationFamily: "codex:~/.codex",
  device: "Home (PC)",
  label: "Codex A",
  initials: "CA",
  enabled: true,
  health: { installed: true, auth: "authenticated" },
  source: "runner",
};

const codexOther: ProviderInstance = {
  id: "codex-b",
  driver: "codex",
  continuationFamily: "codex:/tmp/other-codex",
  device: "Home (PC)",
  label: "Codex B",
  initials: "CB",
  enabled: true,
  health: { installed: true, auth: "authenticated" },
  source: "runner",
};

describe("continuation families and compatible instances", () => {
  it("resolves explicit or driver-derived continuation families", () => {
    expect(continuationFamilyOf(demoProviders.instances[1]!)).toBe("claude");
    expect(continuationFamilyOf(demoProviders.instances[4]!)).toBe("acp:acp");
    expect(continuationFamilyOf({ id: "http-1", driver: "http" })).toBe("claude");
    expect(continuationFamilyOf({ id: "cx", driver: "codex" })).toBe("codex:~/.codex");
    expect(continuationFamilyOf({ id: "oc", driver: "opencode", config: { serverUrl: "http://127.0.0.1:4096" } })).toBe(
      "opencode:http://127.0.0.1:4096",
    );
  });

  it("filters compatible instances by family, optional device pin, and already-added members", () => {
    const all = [...demoProviders.instances, codexA, codexOther];
    const claudeAny = compatibleInstances(all, "claude");
    expect(claudeAny.map((i) => `${i.device}/${i.id}`)).toEqual([
      "server/personal",
      "Home (PC)/personal",
      "Home (PC)/team",
      "Home (PC)/team4",
    ]);

    const claudeHome = compatibleInstances(all, "claude", "Home (PC)", [{ device: "Home (PC)", instanceId: "personal" }]);
    expect(claudeHome.map((i) => i.id)).toEqual(["team", "team4"]);

    expect(compatibleInstances(all, "codex:~/.codex").map((i) => i.id)).toEqual(["codex-a"]);
  });

  it("lists distinct family choices across instances", () => {
    const choices = familyChoices([...demoProviders.instances, codexA]);
    expect(choices.map((c) => [c.family, c.count])).toEqual([
      ["claude", 4],
      ["acp:acp", 1],
      ["codex:~/.codex", 1],
    ]);
  });
});

describe("pool member reordering and validation", () => {
  it("moves members up and down safely and re-indexes order", () => {
    const draft = poolDraftFromView(demoPools.pools[0]!);
    const movedDown = moveMember(draft.members, 0, "down");
    expect(movedDown.map((m) => [m.instanceId, m.order])).toEqual([
      ["team", 0],
      ["personal", 1],
    ]);

    const movedUp = moveMember(movedDown, 1, "up");
    expect(movedUp.map((m) => [m.instanceId, m.order])).toEqual([
      ["personal", 0],
      ["team", 1],
    ]);

    // Clamps cleanly at boundaries
    expect(moveMember(movedUp, 0, "up").map((m) => m.instanceId)).toEqual(["personal", "team"]);
    expect(moveMember(movedUp, 1, "down").map((m) => m.instanceId)).toEqual(["personal", "team"]);
  });

  it("validates label, family, cooldown bounds, duplicate members, device pin, and compatibility", () => {
    const base = poolDraftFromView(demoPools.pools[0]!);
    expect(validatePoolDraft(base, demoProviders.instances).valid).toBe(true);

    expect(validatePoolDraft({ ...base, label: "   " }).labelError).toBe("A pool label is 1 to 60 characters.");
    expect(validatePoolDraft({ ...base, label: "a".repeat(61) }).labelError).toBe("A pool label is 1 to 60 characters.");
    expect(validatePoolDraft({ ...base, continuationFamily: "" }).familyError).toBe("Continuation family cannot be empty.");
    expect(validatePoolDraft({ ...base, cooldownSecsText: "30" }).cooldownError).toContain("60 and 86,400");
    expect(validatePoolDraft({ ...base, cooldownSecsText: "99999" }).cooldownError).toContain("60 and 86,400");
    expect(validatePoolDraft({ ...base, cooldownSecsText: "abc" }).cooldownError).toContain("60 and 86,400");

    const dup = { ...base, members: [base.members[0]!, base.members[0]!] };
    expect(validatePoolDraft(dup).memberError).toContain("listed twice");

    const wrongDevice = {
      ...base,
      device: "Home (PC)",
      members: [{ ...base.members[0]!, device: "server" }],
    };
    expect(validatePoolDraft(wrongDevice).memberError).toContain("not Home (PC)");

    const incompatible = {
      ...base,
      members: [{ ...base.members[0]!, instanceId: "acp", driver: "acp" }],
    };
    expect(validatePoolDraft(incompatible, demoProviders.instances).memberError).toContain('family "acp:acp"');
  });
});

describe("pool summaries and payload building", () => {
  it("formats concise pool summary lines", () => {
    const pool = demoPools.pools[0]!;
    expect(poolSummaryLine(pool)).toBe("Active · 2 members · all ready · Home (PC) · Relinks");

    const paused = {
      ...pool,
      enabled: false,
      device: null,
      relinkOnFailover: false,
      members: [pool.members[0]!, { ...pool.members[1]!, canWork: false }],
    };
    expect(poolSummaryLine(paused)).toBe("Paused · 2 members · 1 ready · Any device · Starts fresh");
  });

  it("builds PoolWrite payloads omitting empty optional fields", () => {
    const draft = newPoolDraft(demoProviders.instances, { id: "team", device: "Home (PC)" });
    draft.groupsText = "client, internal, client";
    draft.groupsOnly = true;
    draft.cooldownSecsText = "1800";
    draft.members[0]!.optIn = true;

    const write = buildPoolWrite(draft);
    expect(write).toEqual({
      label: "Team Max pool",
      continuationFamily: "claude",
      driver: "claude",
      device: "Home (PC)",
      groups: ["client", "internal"],
      groupsOnly: true,
      enabled: true,
      defaultCooldownSecs: 1800,
      relinkOnFailover: true,
      members: [
        {
          instanceId: "team",
          device: "Home (PC)",
          order: 0,
          groups: ["client"],
          groupsOnly: true,
          optIn: true,
          enabled: true,
        },
      ],
    });
    expect(parseGroups(" a, , b , a ")).toEqual(["a", "b"]);
  });

  it("finds pools containing an instance with 1-based priority rank", () => {
    const found = poolsForInstance(demoPools.pools, { id: "team", device: "Home (PC)" });
    expect(found).toHaveLength(1);
    expect(found[0]?.place).toBe(2);
    expect(poolsForInstance(demoPools.pools, { id: "acp", device: "Home (PC)" })).toEqual([]);
  });
});
