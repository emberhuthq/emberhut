import { Suspense, lazy } from "react";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

const CreateTaskDialog = lazy(() => import("./CreateTaskDialog.tsx").then((m) => ({ default: m.CreateTaskDialog })));
const RunOnDeviceDialog = lazy(() => import("./RunOnDeviceDialog.tsx").then((m) => ({ default: m.RunOnDeviceDialog })));

/** The app-wide New Task / Run on device launcher, opened from the command palette, Activity and a task's header. */
export function TaskLauncherHost() {
  const store = useWorkspaceStoreApi();
  const launcher = useWorkspace((s) => s.taskLauncher);
  const projects = useWorkspace((s) => s.state?.projects);
  const goals = useWorkspace((s) => s.state?.goals);
  if (!launcher) return null;
  const onOpenChange = (open: boolean) => {
    if (!open) store.getState().openTaskLauncher(null);
  };
  return (
    <Suspense fallback={null}>
      {launcher.mode === "create" ? (
        <CreateTaskDialog
          open
          onOpenChange={onOpenChange}
          projects={projects ?? []}
          goals={goals ?? []}
          defaultOwner={launcher.owner}
          onCreated={(created) => {
            if (created) store.getState().navigate({ kind: "task", taskId: created.id });
          }}
        />
      ) : (
        <RunOnDeviceDialog open onOpenChange={onOpenChange} taskId={launcher.taskId} taskTitle={launcher.title} />
      )}
    </Suspense>
  );
}
