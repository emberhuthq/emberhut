import { describe, expect, it } from "vitest";
import { proposalLabel, proposalLine } from "./proposals";

const base = { id: 1, kind: "task", title: "Tidy", summary: "Group the fixes.", state: "proposed" } as const;

describe("proposal cards", () => {
  it("show the scope, else the summary", () => {
    expect(proposalLine({ ...base, scope: "Docs only" })).toBe("Docs only");
    expect(proposalLine({ ...base, scope: "  " })).toBe("Group the fixes.");
    expect(proposalLine(base)).toBe("Group the fixes.");
  });

  it("say whether they would start a task or a routine", () => {
    expect(proposalLabel(base)).toBe("PROPOSED TASK");
    expect(proposalLabel({ ...base, kind: "routine" })).toBe("PROPOSED ROUTINE");
  });
});
