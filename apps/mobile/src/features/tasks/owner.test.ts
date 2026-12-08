import { describe, expect, it } from "vitest";
import { ASSISTANT, OWNER, taskKey, type Issue } from "@/api";
import { taskLine } from "./model";
import { agentDisplayName, isAgentTask, isOwnerTask, ownerPillLabel } from "./owner";

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return { id, key: taskKey(id), title: `Task ${id}`, owner: ASSISTANT, status: "todo", priority: 0, today: false, updated: "", ...fields };
}

describe("who does a task", () => {
  it("resolves the ember's real name with an Ember fallback", () => {
    expect(agentDisplayName(undefined)).toBe("Ember");
    expect(agentDisplayName({ emberName: null })).toBe("Ember");
    expect(agentDisplayName({ emberName: { name: "Your ember", custom: false, at: null } })).toBe("Ember");
    expect(agentDisplayName({ emberName: { name: "Nova", custom: true, at: null } })).toBe("Nova");
    expect(agentDisplayName({ emberName: { name: "  Pip  ", custom: true, at: null } })).toBe("Pip");
  });

  it("labels the owner on a task's page, and never badges your own task in a list", () => {
    expect(ownerPillLabel(OWNER, "Nova")).toBe("My Task");
    expect(ownerPillLabel(ASSISTANT, "Nova")).toBe("With Nova");
    expect(isOwnerTask(issue(1, { owner: OWNER }))).toBe(true);
    expect(isAgentTask(issue(2))).toBe(true);
    expect(taskLine(issue(1, { owner: ASSISTANT }), null, false, "Nova")).toBe("Nova");
    expect(taskLine(issue(2, { owner: OWNER }), null, false, "Nova")).toBe("");
  });
});
