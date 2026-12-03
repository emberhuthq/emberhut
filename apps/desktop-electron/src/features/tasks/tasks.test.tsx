import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { PREVIEW_AREAS, PREVIEW_ISSUES, PREVIEW_TASK_PAGES } from "@/features/phase3Data.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { buildPreviewState } from "@/state/previewFixtures.ts";
import { TaskDetailPage } from "./TaskDetailPage.tsx";
import { TaskPlanChecklist } from "./TaskPlanChecklist.tsx";
import { TasksPage } from "./TasksPage.tsx";
import { buildProjectAreaHierarchy, computePlanBreakdown } from "./taskHierarchy.ts";

afterEach(() => {
  cleanup();
});

function renderWithProviders(ui: ReactNode, store = createWorkspaceStore({ demoMode: null })) {
  const result = render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>{ui}</WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...result, store };
}

describe("Task hierarchy & plan breakdown math", () => {
  it("builds Project > Area > Task > Subtask hierarchy with rolled-up counts & findings", () => {
    const previewProjects = buildPreviewState().projects ?? [];
    const groups = buildProjectAreaHierarchy(previewProjects, PREVIEW_AREAS, PREVIEW_ISSUES);

    const desktopShell = groups.find((g) => g.projectId === 10);
    expect(desktopShell).toBeDefined();
    expect(desktopShell!.counts.done).toBeGreaterThanOrEqual(1);
    expect(desktopShell!.counts.working).toBeGreaterThanOrEqual(2);
    expect(desktopShell!.counts.openFindings).toBe(1);

    const area101 = desktopShell!.areas.find((a) => a.areaId === 101);
    expect(area101).toBeDefined();
    const task204Node = area101!.tasks.find((t) => t.issue.id === 204);
    expect(task204Node?.subtasks.map((s) => s.id)).toEqual([212, 213]);
  });

  it("computes plan summary and groups nested substeps under parent top steps", () => {
    const plan = PREVIEW_TASK_PAGES[204]!.fullPlan!;
    const breakdown = computePlanBreakdown(plan.steps);
    expect(breakdown.total).toBe(6);
    expect(breakdown.done).toBe(3);
    expect(breakdown.doing).toBe(1);
    expect(breakdown.skipped).toBe(1);
    expect(breakdown.todo).toBe(1);
    const step4 = breakdown.topLevel.find((t) => t.step.id === 4);
    expect(step4?.substeps.map((s) => s.id)).toEqual([41, 42]);
  });
});

describe("TasksPage & TaskDetailPage UI", () => {
  it("switches between Hierarchy & Sections, filters saved views, and opens Create Task dialog", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<TasksPage />, store);

    expect(screen.getByTestId("task-project-10")).toBeInTheDocument();
    expect(screen.getByTestId("task-row-204")).toBeInTheDocument();
    expect(screen.getByTestId("subtask-row-213")).toBeInTheDocument();

    // Switch layout to Sections
    fireEvent.click(screen.getByRole("radio", { name: /Sections/i }));
    expect(screen.getByTestId("task-section-running")).toBeInTheDocument();

    // Click saved view "Done" and confirm completed subtask & task surface
    fireEvent.click(screen.getByRole("button", { name: /^Done$/ }));
    expect(screen.getByTestId("task-row-210")).toBeInTheDocument();

    // Click saved view "Working"
    fireEvent.click(screen.getByRole("button", { name: /^Working$/ }));
    expect(screen.queryByTestId("task-row-205")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-row-204")).toBeInTheDocument();

    // Open New Task dialog and create a task
    fireEvent.click(screen.getByRole("button", { name: /New task/i }));
    const titleInput = await screen.findByLabelText("Title");
    fireEvent.change(titleInput, { target: { value: "Verify keyboard navigation in Tasks" } });
    fireEvent.click(screen.getByRole("button", { name: /Create task/i }));

    await waitFor(() => {
      expect(store.getState().route.kind).toBe("task");
    });
  });

  it("renders TaskPlanChecklist steps, findings, artifacts, sessions, and submits inline task message", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<TaskDetailPage taskId={204} isMac={false} onOpenExternal={() => undefined} />, store);

    expect(screen.getByTestId("task-plan-checklist")).toBeInTheDocument();
    expect(screen.getByTestId("plan-step-41")).toBeInTheDocument();
    expect(screen.getByText(/3 of 6 done/i)).toBeInTheDocument();
    expect(screen.getByText(/ETA: about 35 minutes/i)).toBeInTheDocument();
    expect(screen.getByText(/F-302/)).toBeInTheDocument();

    // Send inline reply to task thread
    const replyBox = screen.getByLabelText("Message or steer task");
    fireEvent.change(replyBox, { target: { value: "Please prioritize the diff viewer polish." } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByText("Please prioritize the diff viewer polish.")).toBeInTheDocument();
    });
  });

  it("renders empty plan hint gracefully when no plan exists", () => {
    renderWithProviders(
      <TaskPlanChecklist
        summary={{ done: 0, total: 0, unplannedTurn: new Date(Date.now() - 120_000).toISOString() }}
        onOpenExternal={() => undefined}
      />,
    );
    expect(screen.getByTestId("task-plan-empty")).toBeInTheDocument();
    expect(screen.getByText(/No plan written yet/i)).toBeInTheDocument();
  });
});
