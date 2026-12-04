import { describe, expect, it } from "vitest";
import type { StateStorage } from "zustand/middleware";
import { ASSISTANT, OWNER, taskKey, type EmberhutState, type Issue, type Project } from "@/api";
import { createPrefsStore, selectSetTaskLocus, selectTaskLocus } from "@/state/prefs";
import { agentDisplayName, filterIssuesByLocus, locusTabLabel, ownerPillLabel, taskLocusCounts } from "./locus";
import { flatTasks, taskLine, taskOverview } from "./model";
import { planLists } from "./planView";

function issue(id: number, fields: Partial<Issue> = {}): Issue {
  return {
    id,
    key: taskKey(id),
    title: `Task ${id}`,
    owner: ASSISTANT,
    status: "todo",
    priority: 0,
    today: false,
    updated: "",
    ...fields,
  };
}

function project(id: number, fields: Partial<Project> = {}): Project {
  return {
    id,
    name: `Project ${id}`,
    priority: 0,
    kind: "deliverable",
    hard: false,
    status: "active",
    open: 0,
    doneWeek: 0,
    hoursLeft: 0,
    ...fields,
  };
}

function memoryStorage(): StateStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("Tasks Locus of Control split (My Tasks vs With <AgentName>)", () => {
  it("resolves real emberName with Ember fallback", () => {
    expect(agentDisplayName(undefined)).toBe("Ember");
    expect(agentDisplayName({ emberName: null })).toBe("Ember");
    expect(agentDisplayName({ emberName: { name: "Your ember", custom: false, at: null } })).toBe("Ember");
    expect(agentDisplayName({ emberName: { name: "Nova", custom: true, at: null } })).toBe("Nova");
    expect(agentDisplayName({ emberName: { name: "  Pip  ", custom: true, at: null } })).toBe("Pip");
  });

  it("formats locus labels and owner pill text", () => {
    expect(locusTabLabel("all", "Nova")).toBe("All");
    expect(locusTabLabel("mine", "Nova")).toBe("My Tasks");
    expect(locusTabLabel("agent", "Nova")).toBe("With Nova");
    expect(ownerPillLabel(OWNER, "Nova")).toBe("My Task");
    expect(ownerPillLabel(ASSISTANT, "Nova")).toBe("With Nova");
    expect(taskLine(issue(1, { owner: ASSISTANT }), null, false, "Nova")).toBe("Nova");
    expect(taskLine(issue(2, { owner: OWNER }), null, false, "Nova")).toBe("");
  });

  it("counts and filters My Tasks and With <AgentName> across planLists, taskOverview, and flatTasks", () => {
    const state = {
      projects: [project(1)],
      today: [1, 2],
      needs: { total: 1, tasks: 1, subtasks: 0, sessions: 0, approvals: 0, later: 0 },
      issues: [
        issue(1, { pid: 1, owner: OWNER, status: "todo" }),
        issue(2, { pid: 1, owner: ASSISTANT, status: "working", live: { state: "running", alarm: false } }),
        issue(3, { pid: 1, owner: ASSISTANT, status: "waiting" }),
        issue(4, { pid: 1, owner: OWNER, status: "done" }),
        issue(5, { pid: 1, owner: ASSISTANT, parent: 2, status: "working", live: { state: "running", alarm: false } }),
      ],
    } as EmberhutState;

    const counts = taskLocusCounts(state, new Set());
    expect(counts).toEqual({
      all: 4,
      mine: 1,
      agent: 3,
      runningAgent: 2,
      needsYou: 1,
    });

    expect(filterIssuesByLocus(state.issues!, "mine").map((t) => t.id)).toEqual([1, 4]);
    expect(filterIssuesByLocus(state.issues!, "agent").map((t) => t.id)).toEqual([2, 3, 5]);

    const minePlan = planLists(state, new Set(), "mine").sections.flatMap((s) => s.tasks.map((t) => t.id));
    expect(minePlan).toEqual([1]);

    const agentPlan = planLists(state, new Set(), "agent").sections.flatMap((s) => s.tasks.map((t) => t.id));
    expect(agentPlan).toEqual([3, 2, 5]);

    const mineOverview = taskOverview(state, new Set(), "mine");
    expect(mineOverview.groups.map((g) => g.tasks.map((t) => t.id))).toEqual([[1]]);

    const agentFlat = flatTasks(state, new Set(), "agent");
    expect([agentFlat.needs.map((t) => t.id), agentFlat.today.map((t) => t.id)]).toEqual([[3], [2]]);
  });

  it("keeps taskLocus Zustand selectors Object.is stable", () => {
    const prefs = createPrefsStore(memoryStorage());
    const s0 = prefs.getState();
    expect(Object.is(selectTaskLocus(s0), selectTaskLocus(s0))).toBe(true);
    expect(Object.is(selectSetTaskLocus(s0), selectSetTaskLocus(s0))).toBe(true);
    prefs.getState().setTaskLocus("mine");
    const s1 = prefs.getState();
    expect(selectTaskLocus(s1)).toBe("mine");
    expect(Object.is(selectSetTaskLocus(s0), selectSetTaskLocus(s1))).toBe(true);
  });
});
