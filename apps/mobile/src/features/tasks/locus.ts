import { ASSISTANT, OWNER, type EmberhutState, type Issue } from "@/api";
import { needsSummary } from "@/features/needsYou/model";
import { planLists, sectionOf } from "./planView";

/** Who owns the next step of a task: all open work, only your own tasks, or work delegated to your agent. */
export type TaskLocus = "all" | "mine" | "agent";

/**
 * The agent's display name for "With <AgentName>" headings and chips, reading `state.emberName` from the server and
 * falling back to "Ember" when none or the generic default is set.
 */
export function agentDisplayName(state: Pick<EmberhutState, "emberName"> | undefined): string {
  const ember = state?.emberName;
  const trimmed = ember?.name?.trim();
  if (!trimmed) return "Ember";
  if (ember?.custom) return trimmed;
  return trimmed.toLowerCase() === "your ember" ? "Ember" : trimmed;
}

export const isOwnerTask = (task: Pick<Issue, "owner">): boolean => task.owner === OWNER;

export const isAgentTask = (task: Pick<Issue, "owner">): boolean => task.owner === ASSISTANT;

/** Filters tasks by ownership locus without mutating the source array. */
export function filterIssuesByLocus(tasks: readonly Issue[], locus: TaskLocus): Issue[] {
  if (locus === "mine") return tasks.filter(isOwnerTask);
  if (locus === "agent") return tasks.filter(isAgentTask);
  return [...tasks];
}

export interface TaskLocusCounts {
  all: number;
  mine: number;
  agent: number;
  runningAgent: number;
  needsYou: number;
}

/**
 * Open task counts split by ownership locus, derived from the same `planLists` set the Tasks board displays plus the
 * server's `needsSummary` total.
 */
export function taskLocusCounts(state: EmberhutState | undefined, gone: ReadonlySet<number>): TaskLocusCounts {
  const open = planLists(state, gone).sections.flatMap((s) => s.tasks);
  let mine = 0;
  let agent = 0;
  let runningAgent = 0;
  for (const task of open) {
    if (isOwnerTask(task)) mine += 1;
    else if (isAgentTask(task)) {
      agent += 1;
      if (sectionOf(task) === "running") runningAgent += 1;
    }
  }
  return {
    all: open.length,
    mine,
    agent,
    runningAgent,
    needsYou: needsSummary(state, gone).total,
  };
}

export function locusTabLabel(locus: TaskLocus, agentName: string): string {
  if (locus === "mine") return "My Tasks";
  if (locus === "agent") return `With ${agentName}`;
  return "All";
}

export function ownerPillLabel(owner: string, agentName: string): string {
  return owner === OWNER ? "My Task" : `With ${agentName}`;
}
