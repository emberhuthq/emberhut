import { describe, expect, it } from "vitest";
import type { Policy, TrustedRequester } from "@/api";
import { policyTarget, removeAgentRequester, requestersForAgent, setPolicyMode, togglePolicyApprover, upsertAgentRequester } from "./model";

describe("agent policy helpers", () => {
  it("reads single, legacy csv, multi-approver, none, and defaults safely", () => {
    const policies: Policy[] = [
      { kind: "post", approver: "lead-a" },
      { kind: "deploy", approver: "", approvers: ["lead-a", "lead-b"] },
      { kind: "create", approver: "none" },
    ];
    expect(policyTarget(policies, "post")).toEqual({ mode: "external", approvers: ["lead-a"] });
    expect(policyTarget(policies, "deploy")).toEqual({ mode: "external", approvers: ["lead-a", "lead-b"] });
    expect(policyTarget(policies, "create")).toEqual({ mode: "none" });
    expect(policyTarget(policies, "merge")).toEqual({ mode: "owner" });
    expect(policyTarget([{ kind: "payment", approver: "lead-a" }], "payment")).toEqual({ mode: "owner" });
  });

  it("toggles between owner, single, and multiple external approvers without altering fixed core", () => {
    let policies: Policy[] = [{ kind: "post", approver: "lead-a" }];
    policies = togglePolicyApprover(policies, "post", "lead-b");
    expect(policies).toEqual([{ kind: "post", approver: "", approvers: ["lead-a", "lead-b"] }]);

    policies = togglePolicyApprover(policies, "post", "lead-a");
    expect(policies).toEqual([{ kind: "post", approver: "lead-b" }]);

    policies = setPolicyMode(policies, "payment", "none");
    expect(policyTarget(policies, "payment")).toEqual({ mode: "owner" });
    expect(policies.every((p) => p.kind !== "payment")).toBe(true);
  });
});

describe("verified trusted requester helpers", () => {
  it("adds and removes rows per agent in snake_case wire format without touching other agents", () => {
    const start: TrustedRequester[] = [
      { requester: "Peer B", agent: "client-b", channel_kind: "slack", workspace: "T0EXAMPLE", user: "U0PEER" },
    ];
    const added = upsertAgentRequester(start, {
      agent: "client-a",
      requester: "Trusted Lead",
      channelKind: "slack",
      workspace: "T0EXAMPLE",
      user: "U0TRUSTED",
    });
    expect(added).toHaveLength(2);
    expect(requestersForAgent(added, "client-a")).toHaveLength(1);
    expect(requestersForAgent(added, "client-b")).toHaveLength(1);

    const addedRow = requestersForAgent(added, "client-a")[0];
    expect(addedRow).toBeDefined();
    if (addedRow) {
      expect(removeAgentRequester(added, addedRow)).toEqual(start);
    }
  });
});
