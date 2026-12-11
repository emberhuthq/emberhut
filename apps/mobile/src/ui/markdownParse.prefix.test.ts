import { afterEach, describe, expect, it, vi } from "vitest";

// A build with its own task-key prefix (EXPO_PUBLIC_OPENSECOND_TASK_KEY_PREFIX) talking to a server that writes the contract's keys.
describe("a build with its own task-key prefix", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("links its own keys, the server's and older ones", async () => {
    vi.stubEnv("EXPO_PUBLIC_OPENSECOND_TASK_KEY_PREFIX", "WK-");
    vi.resetModules();
    const { parseInline, TASK_REF_PREFIXES } = await import("./markdownParse");
    expect(TASK_REF_PREFIXES).toEqual(["WK-", "OT-", "T-"]);
    const links = parseInline(`${"WK-"}1, ${"T-"}42 and ${"OT-"}3; not ${"XT-"}2`, { taskRefs: true })
      .filter((s) => s.link !== undefined)
      .map((s) => [s.text, s.link]);
    expect(links).toEqual([
      [`${"WK-"}1`, "opensecond://task/1"],
      [`${"T-"}42`, "opensecond://task/42"],
      [`${"OT-"}3`, "opensecond://task/3"],
    ]);
  });

  it("links the server's keys in a build whose prefix is the older one", async () => {
    vi.stubEnv("EXPO_PUBLIC_OPENSECOND_TASK_KEY_PREFIX", "OT-");
    vi.resetModules();
    const { parseInline, TASK_REF_PREFIXES } = await import("./markdownParse");
    expect(TASK_REF_PREFIXES).toEqual(["OT-", "T-"]);
    expect(parseInline(`a check (${"T-"}42).`, { taskRefs: true })).toEqual([
      { text: "a check (" },
      { text: `${"T-"}42`, link: "opensecond://task/42" },
      { text: ")." },
    ]);
  });
});
