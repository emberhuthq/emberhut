import { useMemo } from "react";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

/** The counts the sidebar and its rail share: what needs you, open tasks, and delegated work. */
export function useShellCounts() {
  const state = useWorkspace((s) => s.state);

  const openIssues = useMemo(
    () =>
      (state?.issues ?? []).filter(
        (i) => i.status !== "done" && i.status !== "canceled" && i.section !== "done" && i.section !== "archived",
      ),
    [state?.issues],
  );
  const delegatedCount = useMemo(() => openIssues.filter((i) => i.owner === "assistant").length, [openIssues]);
  const myTasksCount = useMemo(() => openIssues.filter((i) => i.owner === "owner").length, [openIssues]);
  const runningDelegated = useMemo(
    () => openIssues.some((i) => i.owner === "assistant" && (i.section === "running" || i.live?.state === "running")),
    [openIssues],
  );
  const fallbackNeedsTasks = useMemo(
    () => (state?.working ?? []).filter((w) => w.kind === "task" && !w.paused && (w.state === "needs_you" || Boolean(w.need))).length,
    [state?.working],
  );
  const pendingApprovals = useMemo(
    () => (state?.approvals ?? []).filter((a) => a.state === "pending" && a.waitsOnOwner !== false).length,
    [state?.approvals],
  );
  const needsCount = state?.needs?.total ?? fallbackNeedsTasks + pendingApprovals;

  return { openIssues, openTaskCount: openIssues.length, delegatedCount, myTasksCount, runningDelegated, pendingApprovals, needsCount };
}
