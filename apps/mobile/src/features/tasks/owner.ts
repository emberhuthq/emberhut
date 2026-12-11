import { ASSISTANT, OWNER, type OpenSecondState, type Issue } from "@/api";

/**
 * The agent's display name for "With <AgentName>" labels, reading `state.emberName` from the server and falling back to
 * "Ember" when none or the generic default is set.
 */
export function agentDisplayName(state: Pick<OpenSecondState, "emberName"> | undefined): string {
  const ember = state?.emberName;
  const trimmed = ember?.name?.trim();
  if (!trimmed) return "Ember";
  if (ember?.custom) return trimmed;
  return trimmed.toLowerCase() === "your ember" ? "Ember" : trimmed;
}

export const isOwnerTask = (task: Pick<Issue, "owner">): boolean => task.owner === OWNER;

export const isAgentTask = (task: Pick<Issue, "owner">): boolean => task.owner === ASSISTANT;

/** Who does a task, on its own page: "My Task" or "With <AgentName>". */
export function ownerPillLabel(owner: string, agentName: string): string {
  return owner === OWNER ? "My Task" : `With ${agentName}`;
}
