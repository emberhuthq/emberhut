import type { AreaTree, Issue, PlanStep, Project, TaskFilter, TaskState } from "@/api/types.ts";

export interface RollupCounts {
  done: number;
  working: number;
  needsYou: number;
  notStarted: number;
  openFindings: number;
}

export interface TaskHierarchyItem {
  issue: Issue;
  subtasks: Issue[];
}

export interface AreaHierarchyBranch {
  areaId: number | null;
  name: string;
  goal?: string | null;
  areaTree?: AreaTree;
  tasks: TaskHierarchyItem[];
  counts: RollupCounts;
}

export interface ProjectHierarchyGroup {
  projectId: number | null;
  name: string;
  goalId?: number | null;
  areas: AreaHierarchyBranch[];
  counts: RollupCounts;
}

export interface TaskStateSection {
  key: TaskState;
  label: string;
  items: TaskHierarchyItem[];
}

export interface PlanTopStep {
  step: PlanStep;
  substeps: PlanStep[];
}

export interface PlanBreakdown {
  topLevel: PlanTopStep[];
  countedLeaves: PlanStep[];
  total: number;
  done: number;
  doing: number;
  blocked: number;
  skipped: number;
  todo: number;
}

export const TASK_SECTION_ORDER: readonly { key: TaskState; label: string }[] = [
  { key: "needs_you", label: "Needs You" },
  { key: "blocked", label: "Blocked" },
  { key: "running", label: "Working Now" },
  { key: "waiting_others", label: "Waiting on Others" },
  { key: "idle", label: "Idle" },
  { key: "not_started", label: "Not Started" },
  { key: "done", label: "Done" },
  { key: "archived", label: "Archived" },
];

export function deriveTaskState(issue: Issue): TaskState {
  if (issue.section) return issue.section;
  if (issue.status === "done" || issue.status === "canceled") return "done";
  if (issue.status === "waiting") return issue.decision || issue.action ? "needs_you" : "waiting_others";
  if (issue.status === "working") {
    if (issue.live?.blocked || issue.plan?.blocker) return "blocked";
    if (issue.live?.run || issue.live?.state === "running") return "running";
    return "running";
  }
  return "not_started";
}

function addToRollup(target: RollupCounts, issue: Issue, findingsMap?: Map<number, number>): void {
  const st = deriveTaskState(issue);
  if (st === "done" || st === "archived") target.done += 1;
  else if (st === "running") target.working += 1;
  else if (st === "needs_you" || st === "blocked") target.needsYou += 1;
  else target.notStarted += 1;
  if (findingsMap) {
    target.openFindings += findingsMap.get(issue.id) ?? 0;
  }
}

function emptyRollup(): RollupCounts {
  return { done: 0, working: 0, needsYou: 0, notStarted: 0, openFindings: 0 };
}

/** Builds a hierarchical `Project > Area > Task > Subtask` tree with rolled-up status and finding counts. */
export function buildProjectAreaHierarchy(
  projects: readonly Project[],
  areas: readonly AreaTree[],
  issues: readonly Issue[],
): ProjectHierarchyGroup[] {
  const subtasksByParent = new Map<number, Issue[]>();
  const topIssues: Issue[] = [];

  for (const iss of issues) {
    if (iss.parent) {
      const list = subtasksByParent.get(iss.parent) ?? [];
      list.push(iss);
      subtasksByParent.set(iss.parent, list);
    } else {
      topIssues.push(iss);
    }
  }

  const areaById = new Map(areas.map((a) => [a.id, a]));
  const projectById = new Map(projects.map((p) => [p.id, p]));

  // Map open findings from AreaTree nodes onto task IDs where available.
  const openFindingsByTask = new Map<number, number>();
  for (const area of areas) {
    for (const node of area.tree) {
      if (node.findings?.open) openFindingsByTask.set(node.id, node.findings.open);
    }
  }

  const projectBuckets = new Map<number | null, ProjectHierarchyGroup>();

  const ensureProject = (pid: number | null, fallbackName?: string | null): ProjectHierarchyGroup => {
    const existing = projectBuckets.get(pid);
    if (existing) return existing;
    const known = pid !== null ? projectById.get(pid) : undefined;
    const created: ProjectHierarchyGroup = {
      projectId: pid,
      name: known?.name ?? fallbackName ?? "Unassigned",
      goalId: known?.goal ?? null,
      areas: [],
      counts: emptyRollup(),
    };
    projectBuckets.set(pid, created);
    return created;
  };

  for (const iss of topIssues) {
    const knownArea = iss.area !== null && iss.area !== undefined ? areaById.get(iss.area) : undefined;
    const pid = iss.pid ?? knownArea?.pid ?? null;
    const projGroup = ensureProject(pid, iss.project);

    const areaId = knownArea ? knownArea.id : (iss.area ?? null);
    let branch = projGroup.areas.find((a) => a.areaId === areaId);
    if (!branch) {
      branch = {
        areaId,
        name: knownArea?.name ?? (areaId ? `Area #${areaId}` : "General Tasks"),
        goal: knownArea?.goal ?? null,
        areaTree: knownArea,
        tasks: [],
        counts: emptyRollup(),
      };
      projGroup.areas.push(branch);
    }

    const subs = subtasksByParent.get(iss.id) ?? iss.subtasks ?? [];
    branch.tasks.push({ issue: iss, subtasks: subs });
    addToRollup(branch.counts, iss, openFindingsByTask);
    for (const sub of subs) {
      addToRollup(branch.counts, sub, openFindingsByTask);
    }
  }

  // Merge AreaTree unlanded findings & summarize project counts.
  const result = Array.from(projectBuckets.values()).map((proj) => {
    const projCounts = emptyRollup();
    for (const branch of proj.areas) {
      if (branch.areaTree && branch.counts.openFindings === 0) {
        branch.counts.openFindings = branch.areaTree.findings.notLanded + branch.areaTree.findings.partly;
      }
      projCounts.done += branch.counts.done;
      projCounts.working += branch.counts.working;
      projCounts.needsYou += branch.counts.needsYou;
      projCounts.notStarted += branch.counts.notStarted;
      projCounts.openFindings += branch.counts.openFindings;
    }
    proj.areas.sort((a, b) => {
      if (a.areaId === null && b.areaId !== null) return 1;
      if (a.areaId !== null && b.areaId === null) return -1;
      return a.name.localeCompare(b.name);
    });
    return { ...proj, counts: projCounts };
  });

  result.sort((a, b) => {
    if (a.projectId === null && b.projectId !== null) return 1;
    if (a.projectId !== null && b.projectId === null) return -1;
    return a.name.localeCompare(b.name);
  });

  return result;
}

export function groupTasksBySection(issues: readonly Issue[]): TaskStateSection[] {
  const subtasksByParent = new Map<number, Issue[]>();
  const topIssues: Issue[] = [];

  for (const iss of issues) {
    if (iss.parent) {
      const list = subtasksByParent.get(iss.parent) ?? [];
      list.push(iss);
      subtasksByParent.set(iss.parent, list);
    } else {
      topIssues.push(iss);
    }
  }

  const byState = new Map<TaskState, TaskHierarchyItem[]>();
  for (const iss of topIssues) {
    const key = deriveTaskState(iss);
    const list = byState.get(key) ?? [];
    list.push({ issue: iss, subtasks: subtasksByParent.get(iss.id) ?? iss.subtasks ?? [] });
    byState.set(key, list);
  }

  const sections: TaskStateSection[] = [];
  for (const def of TASK_SECTION_ORDER) {
    const items = byState.get(def.key);
    if (items && items.length > 0) {
      sections.push({ key: def.key, label: def.label, items });
    }
  }
  return sections;
}

/** Whether a filter asks for finished tasks (done or archived), which the Tasks page loads only then. */
export function filterWantsClosedTasks(filter: TaskFilter): boolean {
  return filter.facets.some((pick) => pick.facet === "state" && pick.values.some((v) => v === "done" || v === "archived"));
}

export function applyLocalTaskFilter(issues: readonly Issue[], filter: TaskFilter, options?: { ultraOnly?: boolean }): Issue[] {
  const text = filter.text.trim().toLowerCase();
  const facetMap = new Map<string, string[]>();
  for (const pick of filter.facets) {
    if (pick.values.length > 0) facetMap.set(pick.facet, pick.values);
  }

  const stateVals = facetMap.get("state");
  const ownerVals = facetMap.get("owner");
  const projectVals = facetMap.get("project");
  const areaVals = facetMap.get("area");

  return issues.filter((iss) => {
    if (options?.ultraOnly && !iss.ultra) return false;
    if (stateVals && !stateVals.includes(deriveTaskState(iss))) return false;
    if (ownerVals && !ownerVals.includes(iss.owner)) return false;
    if (projectVals) {
      const matchesProj =
        (iss.pid !== null && iss.pid !== undefined && projectVals.includes(String(iss.pid))) ||
        (iss.project && projectVals.includes(iss.project));
      if (!matchesProj) return false;
    }
    if (areaVals && (!iss.area || !areaVals.includes(String(iss.area)))) return false;

    if (!text) return true;
    const hay = `${iss.key} ${iss.title} ${iss.body ?? ""} ${iss.project ?? ""} ${iss.action ?? ""}`.toLowerCase();
    return hay.includes(text);
  });
}

/** Whether a task currently has an active live run (`task.live?.state === "running"`). */
export function isTaskLiveRunning(task: Pick<Issue, "status" | "live"> | null | undefined): boolean {
  if (!task) return false;
  if (task.status === "done" || task.status === "canceled" || task.status === "waiting") return false;
  return task.live?.state === "running";
}

export function computePlanBreakdown(steps: readonly PlanStep[]): PlanBreakdown {
  const topIds = new Set(steps.filter((s) => s.parent == null).map((s) => s.id));
  const topSteps: PlanStep[] = [];
  const childrenByParent = new Map<number, PlanStep[]>();
  const parentIds = new Set<number>();

  for (const step of steps) {
    if (step.parent != null) {
      parentIds.add(step.parent);
    }
    if (step.parent != null && topIds.has(step.parent)) {
      const arr = childrenByParent.get(step.parent) ?? [];
      arr.push(step);
      childrenByParent.set(step.parent, arr);
    } else {
      topSteps.push(step);
    }
  }

  // Match server plan::summary: a parent with substeps counts via its leaves, and skipped leaves are excluded from total/done.
  const leaves = steps.filter((step) => step.parent != null || !parentIds.has(step.id));
  const countedLeaves: PlanStep[] = [];
  let done = 0;
  let doing = 0;
  let blocked = 0;
  let skipped = 0;
  let todo = 0;

  for (const step of leaves) {
    if (step.state === "skipped") {
      skipped += 1;
      continue;
    }
    countedLeaves.push(step);
    if (step.state === "done") done += 1;
    else if (step.state === "doing") doing += 1;
    else if (step.state === "blocked") blocked += 1;
    else todo += 1;
  }

  return {
    topLevel: topSteps.map((step) => ({
      step,
      substeps: childrenByParent.get(step.id) ?? [],
    })),
    countedLeaves,
    total: countedLeaves.length,
    done,
    doing,
    blocked,
    skipped,
    todo,
  };
}
