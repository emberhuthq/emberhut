import { describe, expect, it } from "vitest";
import { taskKey, type OpenSecondState } from "@/api";
import { CARD_MAX_CHARS, cardCharCount, linkKindLabel, linkTargets, validateCardSummary } from "./nodeDetails";

describe("nodeDetails helpers", () => {
  it("counts Unicode code points and enforces the 1 500-char limit", () => {
    expect(cardCharCount("abc")).toBe(3);
    expect(cardCharCount("a🚀b")).toBe(3);
    expect(validateCardSummary("   ")).toBe("Card summary cannot be empty.");
    expect(validateCardSummary("Valid card")).toBeNull();
    expect(validateCardSummary("x".repeat(CARD_MAX_CHARS))).toBeNull();
    expect(validateCardSummary("x".repeat(CARD_MAX_CHARS + 1))).toContain("1500");
  });

  it("formats link kinds with direction arrows", () => {
    expect(linkKindLabel("depends_on", "outgoing")).toBe("depends_on →");
    expect(linkKindLabel("informs", "incoming")).toBe("informs ←");
    expect(linkKindLabel("relates_to", "mutual")).toBe("relates_to ↔");
  });

  it("collects unique link candidate rooms and task threads excluding current room", () => {
    const key12 = taskKey(12);
    const state = {
      on: true,
      busy: false,
      room: 2,
      rooms: [
        { id: 1, name: "Main", active: true, unread: false, needs: 0 },
        { id: 2, name: "API", active: true, unread: false, needs: 0 },
        { id: 3, name: "Archived", active: false, unread: false, needs: 0 },
        { id: 42, name: "Thread room", task: 12, active: true, unread: false, needs: 0 },
      ],
      taskThreads: [
        { room: 42, task: 12, key: key12, title: "Refactor storage", status: "working", replies: 1 },
        { room: 2, task: 9, key: taskKey(9), title: "Self thread", status: "todo", replies: 0 },
      ],
    } as unknown as OpenSecondState;

    expect(linkTargets(state, 2)).toEqual([
      { id: 1, name: "Main" },
      { id: 42, name: `${key12} · Refactor storage` },
    ]);
  });
});
