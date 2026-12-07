import { describe, expect, it } from "vitest";
import { navDrawerGroups } from "./navDrawer";

describe("navigation drawer", () => {
  it("opens with the flat primary group, then the quiet Vault and Tools groups, and Settings at the foot", () => {
    const { groups, footer } = navDrawerGroups();
    expect(groups.map((g) => g.title ?? null)).toEqual([null, "Vault", "Tools"]);
    expect(groups[0]!.items.map((i) => i.label)).toEqual(["Chat", "Needs you", "Tasks", "Rooms"]);
    expect(footer).toMatchObject({ label: "Settings", target: { kind: "screen", screen: "Settings" } });
  });

  it("sends the tabs to their tab and everything else to a screen of its own, each row once", () => {
    const { groups, footer } = navDrawerGroups();
    const items = [...groups.flatMap((g) => g.items), footer];
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.filter((i) => i.target.kind === "tab").map((i) => i.target)).toEqual([
      { kind: "tab", tab: "Chat" },
      { kind: "tab", tab: "NeedsYou" },
      { kind: "tab", tab: "Tasks" },
    ]);
    expect(items.find((i) => i.id === "memory")?.target).toEqual({ kind: "screen", screen: "AboutYou" });
  });
});
