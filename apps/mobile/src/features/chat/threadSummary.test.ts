import { describe, expect, it } from "vitest";
import type { AnchorThread } from "@/api";
import { branchTitleFromText, formatAnchorSummary } from "./threadSummary";

describe("threadSummary", () => {
  it("formats an anchor thread summary matching the contract", () => {
    const thread: AnchorThread = {
      room: 42,
      task: 12,
      key: "T-12",
      title: "Migrate database",
      status: "working",
      live: "running",
      planDone: 3,
      planTotal: 7,
      replies: 4,
      unread: 2,
    };
    expect(formatAnchorSummary(thread)).toBe("↳ Migrate database · running · 3/7 · 4 replies");
    expect(formatAnchorSummary({ ...thread, live: null, planTotal: 0, replies: 1 })).toBe("↳ Migrate database · working · 1 reply");
  });

  it("extracts a clean default branch title from message text", () => {
    expect(branchTitleFromText("## Fix auth token refresh\nDetails here")).toBe("Fix auth token refresh");
    expect(branchTitleFromText("   ")).toBe("Follow-up task");
  });
});
