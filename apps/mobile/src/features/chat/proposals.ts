import type { TaskProposal } from "@/api";

/** What a proposal's card says under its title: the scope, else the summary. */
export function proposalLine(proposal: TaskProposal): string {
  return proposal.scope?.trim() || proposal.summary;
}

/** The card's label: what starting it would make. */
export function proposalLabel(proposal: TaskProposal): string {
  return proposal.kind === "routine" ? "PROPOSED ROUTINE" : "PROPOSED TASK";
}
