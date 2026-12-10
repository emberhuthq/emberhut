import { describe, expect, it } from "vitest";
import { ApiError, type ProvidersPage } from "@/api";
import { demoProviders as page } from "./fixtures";
import {
  activeFilter,
  applyOptimistic,
  authLook,
  checkedLine,
  deviceChoices,
  failoverPlace,
  filtered,
  lastChecked,
  ordinal,
  patched,
  readError,
  refusedLine,
  replaceInstance,
  rollback,
  rowLine,
  unreachableLine,
  validLabel,
} from "./list";

const find = (p: ProvidersPage, device: string, id: string) => p.instances.find((i) => i.device === device && i.id === id)!;

describe("the providers list", () => {
  it("offers All, then each device with instances, in the page's order", () => {
    expect(deviceChoices(page)).toEqual([
      { value: "all", label: "All" },
      { value: "server", label: "Server" },
      { value: "Home (PC)", label: "Home (PC)" },
    ]);
  });

  it("filters by device, and falls back to All for a device no longer listed", () => {
    expect(filtered(page, "all")).toHaveLength(5);
    expect(filtered(page, "Home (PC)").map((i) => i.id)).toEqual(["personal", "team", "team4", "acp"]);
    expect(filtered(page, "server").map((i) => i.id)).toEqual(["personal"]);
    expect(activeFilter(page, "MacBook")).toBe("all");
    expect(filtered(page, "MacBook")).toHaveLength(5);
  });

  it("counts places in the failover order 1st, 2nd…", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "101st",
      "111th",
    ]);
    const gapped = {
      ...page,
      instances: page.instances.map((i) => (i.device === "Home (PC)" && i.order ? { ...i, order: i.order * 10 } : i)),
    };
    expect(failoverPlace(gapped, find(gapped, "Home (PC)", "team"))).toBe(2);
    expect(failoverPlace(page, find(page, "Home (PC)", "team4"))).toBe(3);
    expect(failoverPlace(page, find(page, "Home (PC)", "acp"))).toBeUndefined();
  });

  it("says each row's version, driver, device and place", () => {
    expect(rowLine(page, find(page, "Home (PC)", "personal"))).toBe("v2.1.341 · Claude Code · Home (PC) · 1st");
    expect(rowLine(page, find(page, "Home (PC)", "acp"))).toBe("v1.5.22 · ACP agent · Home (PC)");
    expect(rowLine(page, find(page, "server", "personal"))).toBe("v2.1.341 · Claude Code · Server");
  });

  it("says the login in words", () => {
    const base = find(page, "Home (PC)", "team");
    expect(authLook(base)).toEqual({ label: "Signed in · Max", tone: "done" });
    expect(authLook({ ...base, health: { ...base.health, auth: "unauthenticated", authDetail: null } })).toEqual({
      label: "Not signed in",
      tone: "warning",
    });
    expect(authLook({ ...base, health: { ...base.health, auth: "unknown" } }).tone).toBe("muted");
    expect(authLook({ ...base, health: { installed: false, auth: "unknown" } })).toEqual({ label: "Not installed", tone: "danger" });
  });

  it("says when the newest check was", () => {
    const at = lastChecked(page)!;
    expect(at).toBe(Date.parse("2026-12-10T10:02:00Z"));
    expect(checkedLine(at, at + 59_000)).toBe("Checked just now");
    expect(checkedLine(at, at + 2 * 60_000)).toBe("Checked 2 min ago");
    expect(checkedLine(at, at + 3 * 3_600_000)).toBe("Checked 3 h ago");
    expect(checkedLine(at, at + 3 * 86_400_000)).toBe("Checked 3 days ago");
    expect(checkedLine(undefined, at)).toBe("Not checked yet");
    expect(lastChecked({ ...page, instances: [] })).toBeUndefined();
  });

  it("names the devices that didn't answer", () => {
    expect(unreachableLine(page)).toBe("MacBook didn't answer: its providers aren't listed.");
    expect(unreachableLine({ ...page, unreachable: ["MacBook", "server", "Laptop"] })).toBe(
      "MacBook, Server and Laptop didn't answer: their providers aren't listed.",
    );
    expect(unreachableLine({ ...page, unreachable: [] })).toBeNull();
    expect(unreachableLine({ ...page, unreachable: undefined })).toBeNull();
  });

  it("explains an older Home without the list", () => {
    expect(readError(new ApiError(404, "not found"))).toContain("doesn't list providers yet");
    expect(readError(new ApiError(500, "It broke"))).toBe("It broke");
  });

  it("takes a label of 1 to 60 characters", () => {
    expect(validLabel("  Team Max  ")).toBe("Team Max");
    expect(validLabel("   ")).toBeNull();
    expect(validLabel("x".repeat(60))).toHaveLength(60);
    expect(validLabel("x".repeat(61))).toBeNull();
  });
});

describe("a change shown at once", () => {
  it("applies a patch as the server would, an empty accent clearing it", () => {
    const team = find(page, "Home (PC)", "team");
    expect(patched(team, { enabled: false }).enabled).toBe(false);
    expect(patched(team, { label: "Team" }).label).toBe("Team");
    expect(patched(team, { accent: "" }).accent).toBeNull();
    expect(patched(team, { accent: "#15803D" }).accent).toBe("#15803D");
  });

  it("changes only the instance on its device", () => {
    const { next, before } = applyOptimistic(page, "Home (PC)", "personal", { enabled: false });
    expect(before?.enabled).toBe(true);
    expect(find(next, "Home (PC)", "personal").enabled).toBe(false);
    expect(find(next, "server", "personal").enabled).toBe(true);
    expect(find(page, "Home (PC)", "personal").enabled).toBe(true);
  });

  it("leaves the page alone for an instance it doesn't have", () => {
    const { next, before } = applyOptimistic(page, "MacBook", "personal", { enabled: false });
    expect(next).toBe(page);
    expect(before).toBeUndefined();
    expect(rollback(page, before, { enabled: false })).toBe(page);
  });

  it("rolls back a refused switch, keeping another change made since", () => {
    const first = applyOptimistic(page, "Home (PC)", "team", { enabled: false });
    const second = applyOptimistic(first.next, "Home (PC)", "acp", { enabled: false });
    const third = applyOptimistic(second.next, "Home (PC)", "team", { label: "Team (client)" });
    // The switch on Team Max is refused; its rename and Gemini's switch stay.
    const back = rollback(third.next, first.before, { enabled: false });
    expect(find(back, "Home (PC)", "team").enabled).toBe(true);
    expect(find(back, "Home (PC)", "team").label).toBe("Team (client)");
    expect(find(back, "Home (PC)", "acp").enabled).toBe(false);
  });

  it("rolls back a refused accent to the one it had", () => {
    const { next, before } = applyOptimistic(page, "Home (PC)", "acp", { accent: "" });
    expect(find(next, "Home (PC)", "acp").accent).toBeNull();
    expect(find(rollback(next, before, { accent: "" }), "Home (PC)", "acp").accent).toBe("#1D4ED8");
  });

  it("keeps the server's answer once it comes", () => {
    const answer = { ...find(page, "Home (PC)", "team4"), enabled: true, label: "Team Max 4 (on)" };
    const kept = replaceInstance(page, answer);
    expect(find(kept, "Home (PC)", "team4")).toEqual(answer);
    expect(replaceInstance(page, { ...answer, device: "MacBook" })).toBe(page);
  });

  it("says what was refused", () => {
    const team = find(page, "Home (PC)", "team");
    expect(refusedLine(team, { enabled: false }, "The runner is offline")).toBe("Couldn't turn off Team Max: The runner is offline");
    expect(refusedLine(team, { enabled: true }, "No")).toBe("Couldn't turn on Team Max: No");
    expect(refusedLine(team, { label: "x" }, "No")).toBe("Couldn't rename Team Max: No");
    expect(refusedLine(team, { accent: "" }, "No")).toBe("Couldn't recolour Team Max: No");
  });
});
