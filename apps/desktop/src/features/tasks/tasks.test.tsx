import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Plan, TaskPage } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { PREVIEW_AREAS, PREVIEW_ISSUES, PREVIEW_TASK_PAGES, PREVIEW_TASK_VIEWS } from "@/features/phase3Data.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { buildPreviewState } from "@/state/previewFixtures.ts";
import { TaskDetailPage } from "./TaskDetailPage.tsx";
import { TaskPlanChecklist } from "./TaskPlanChecklist.tsx";
import { TasksPage } from "./TasksPage.tsx";
import { CreateTaskDialog } from "./CreateTaskDialog.tsx";
import {
  buildProjectAreaHierarchy,
  computePlanBreakdown,
  filterWantsClosedTasks,
  isTaskLiveRunning,
  taskBreadcrumb,
} from "./taskHierarchy.ts";
import { buildTaskTimeline } from "./TaskThreadPanel.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it("computes leaf-step plan summary and groups nested substeps under parent top steps", () => {
    const plan = PREVIEW_TASK_PAGES[204]!.fullPlan!;
    const breakdown = computePlanBreakdown(plan.steps);
    expect(breakdown.total).toBe(6);
    expect(breakdown.done).toBe(4);
    expect(breakdown.doing).toBe(1);
    expect(breakdown.skipped).toBe(1);
    expect(breakdown.todo).toBe(1);
    expect(breakdown.countedLeaves.map((s) => s.id)).toEqual([1, 2, 3, 41, 42, 5]);
    const step4 = breakdown.topLevel.find((t) => t.step.id === 4);
    expect(step4?.substeps.map((s) => s.id)).toEqual([41, 42]);
  });

  it("counts leaf substeps rather than parent containers in multi-phase plans", () => {
    const breakdown = computePlanBreakdown([
      { id: 1, title: "Phase 1", state: "doing", updated: "2026-12-03T10:00:00Z" },
      { id: 2, parent: 1, title: "Leaf 1", state: "done", updated: "2026-12-03T10:00:00Z" },
      { id: 3, parent: 1, title: "Leaf 2", state: "done", updated: "2026-12-03T10:00:00Z" },
      { id: 4, parent: 1, title: "Leaf 3", state: "done", updated: "2026-12-03T10:00:00Z" },
      { id: 5, parent: 1, title: "Leaf 4", state: "done", updated: "2026-12-03T10:00:00Z" },
      { id: 6, parent: 1, title: "Leaf 5", state: "doing", updated: "2026-12-03T10:00:00Z" },
      { id: 7, parent: 1, title: "Leaf 6", state: "todo", updated: "2026-12-03T10:00:00Z" },
      { id: 8, title: "Phase 2", state: "todo", updated: "2026-12-03T10:00:00Z" },
      { id: 9, parent: 8, title: "Leaf 7", state: "todo", updated: "2026-12-03T10:00:00Z" },
      { id: 10, parent: 8, title: "Leaf 8", state: "todo", updated: "2026-12-03T10:00:00Z" },
      { id: 11, parent: 8, title: "Leaf 9", state: "todo", updated: "2026-12-03T10:00:00Z" },
    ]);

    expect(breakdown.total).toBe(9);
    expect(breakdown.done).toBe(4);
    expect(breakdown.doing).toBe(1);
    expect(breakdown.todo).toBe(4);
    expect(breakdown.countedLeaves).toHaveLength(9);
  });

  it("gates live running state strictly on live.state === 'running' and active task status", () => {
    expect(isTaskLiveRunning({ status: "working", live: { state: "running", alarm: false } })).toBe(true);
    expect(isTaskLiveRunning({ status: "todo", live: { state: "running", alarm: false } })).toBe(true);
    expect(isTaskLiveRunning({ status: "working", live: { state: "idle", alarm: false } })).toBe(false);
    expect(isTaskLiveRunning({ status: "working", live: { state: "queued", alarm: false } })).toBe(false);
    expect(isTaskLiveRunning({ status: "working", live: null })).toBe(false);
    expect(isTaskLiveRunning({ status: "waiting", live: { state: "running", alarm: false } })).toBe(false);
    expect(isTaskLiveRunning({ status: "done", live: { state: "running", alarm: false } })).toBe(false);
    expect(isTaskLiveRunning({ status: "canceled", live: { state: "running", alarm: false } })).toBe(false);
    expect(isTaskLiveRunning(null)).toBe(false);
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

    // Switch between My Tasks and With <AgentName> locus scopes
    cleanup();
    const storeLocus = createWorkspaceStore({ demoMode: null });
    const baseState = storeLocus.getState().state!;
    storeLocus.setState({
      state: {
        ...baseState,
        emberName: { name: "Nova", custom: true, at: null },
        issues: PREVIEW_ISSUES,
      },
    });
    renderWithProviders(<TasksPage initialOwner="assistant" />, storeLocus);
    expect(screen.getByRole("heading", { name: "With Nova" })).toBeInTheDocument();
    expect(screen.getByTestId("task-row-204")).toBeInTheDocument();
    expect(screen.queryByTestId("task-row-205")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "My Tasks" }));
    expect(screen.getByRole("heading", { name: "My Tasks" })).toBeInTheDocument();
    expect(screen.getByTestId("task-row-205")).toBeInTheDocument();
    expect(screen.queryByTestId("task-row-204")).not.toBeInTheDocument();
  });

  it("renders TaskPlanChecklist steps, findings, artifacts, sessions, and submits inline task message", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    const { container } = renderWithProviders(<TaskDetailPage taskId={204} isMac={false} onOpenExternal={() => undefined} />, store);

    const checklist = screen.getByTestId("task-plan-checklist");
    expect(checklist).toBeInTheDocument();
    expect(screen.getByTestId("plan-step-41")).toBeInTheDocument();
    expect(screen.getByText(/4 of 6 done · 1 active · 1 skipped/i)).toBeInTheDocument();
    expect(checklist.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByText(/ETA: about 35 minutes/i)).toBeInTheDocument();
    expect(screen.getByText(/F-302/)).toBeInTheDocument();
    expect(container).toBeInTheDocument();

    // Send inline reply to task thread
    const replyBox = screen.getByLabelText("Message or steer task");
    fireEvent.change(replyBox, { target: { value: "Please prioritize the diff viewer polish." } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByText("Please prioritize the diff viewer polish.")).toBeInTheDocument();
    });
  });

  it("renders active indicator and live timer when running, and calm paused state without timers when not running", () => {
    const staleStart = new Date(Date.now() - 107 * 3_600_000 - 35 * 60_000).toISOString();
    const nestedPlan: Plan = {
      summary: { done: 4, total: 9, current: { id: 6, title: "Leaf 5", state: "doing" } },
      steps: [
        { id: 1, title: "Phase 1", state: "doing", started: staleStart, updated: staleStart },
        { id: 2, parent: 1, title: "Leaf 1", state: "done", updated: staleStart },
        { id: 3, parent: 1, title: "Leaf 2", state: "done", updated: staleStart },
        { id: 4, parent: 1, title: "Leaf 3", state: "done", updated: staleStart },
        { id: 5, parent: 1, title: "Leaf 4", state: "done", updated: staleStart },
        { id: 6, parent: 1, title: "Leaf 5", state: "doing", started: staleStart, updated: staleStart },
        { id: 7, parent: 1, title: "Leaf 6", state: "todo", updated: staleStart },
        { id: 8, title: "Phase 2", state: "todo", updated: staleStart },
        { id: 9, parent: 8, title: "Leaf 7", state: "todo", updated: staleStart },
        { id: 10, parent: 8, title: "Leaf 8", state: "todo", updated: staleStart },
        { id: 11, parent: 8, title: "Leaf 9", state: "todo", updated: staleStart },
      ],
    };

    const { rerender } = renderWithProviders(<TaskPlanChecklist plan={nestedPlan} isRunning onOpenExternal={() => undefined} />);
    const runningChecklist = screen.getByTestId("task-plan-checklist");
    expect(screen.getByText(/4 of 9 done · 1 active/i)).toBeInTheDocument();
    expect(screen.getByText("44%")).toBeInTheDocument();
    expect(runningChecklist.querySelectorAll('[data-icon-name="loader"].animate-spin').length).toBeGreaterThan(0);
    expect(runningChecklist.textContent).toContain("107h 35m");

    rerender(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={createWorkspaceStore({ demoMode: null })}>
            <TaskPlanChecklist plan={nestedPlan} isRunning={false} onOpenExternal={() => undefined} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    const pausedChecklist = screen.getByTestId("task-plan-checklist");
    expect(screen.getByText(/4 of 9 done$/i)).toBeInTheDocument();
    expect(screen.getByText("44%")).toBeInTheDocument();
    expect(pausedChecklist.querySelector(".animate-spin")).toBeNull();
    expect(pausedChecklist.querySelector(".animate-pulse")).toBeNull();
    expect(pausedChecklist.querySelectorAll('[data-icon-name="pause-circle"]').length).toBeGreaterThan(0);
    expect(pausedChecklist.textContent).not.toMatch(/\bactive\b/i);
    expect(pausedChecklist.textContent).not.toContain("107h");
  });

  it("renders empty plan hint gracefully when no plan exists", () => {
    renderWithProviders(
      <TaskPlanChecklist
        summary={{ done: 0, total: 0, unplannedTurn: new Date(Date.now() - 120_000).toISOString() }}
        isRunning={false}
        onOpenExternal={() => undefined}
      />,
    );
    expect(screen.getByTestId("task-plan-empty")).toBeInTheDocument();
    expect(screen.getByText(/No plan written yet/i)).toBeInTheDocument();
  });
});

describe("TasksPage against a live hut", () => {
  const openTask = {
    ...PREVIEW_ISSUES.find((i) => i.id === 204)!,
    id: 901,
    key: "E-901",
    title: "An open task",
    status: "todo",
    section: undefined,
  };
  const doneTask = {
    ...PREVIEW_ISSUES.find((i) => i.id === 204)!,
    id: 902,
    key: "E-902",
    title: "A done task",
    status: "done",
    section: undefined,
  };

  function liveHut() {
    const asked: URLSearchParams[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      let body: unknown = {};
      if (url.pathname === "/api/task-views") body = { views: PREVIEW_TASK_VIEWS };
      if (url.pathname === "/api/tasks") {
        asked.push(url.searchParams);
        body = { tasks: url.searchParams.get("closed") === "1" ? [doneTask] : [openTask] };
      }
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const store = createWorkspaceStore({ demoMode: null });
    store.setState({ connectionMode: "live", activeUrl: "http://100.64.0.5:8787" });
    return { store, asked };
  }

  it("opens on the open tasks, and loads closed ones only when a view asks for them", async () => {
    const { store, asked } = liveHut();
    renderWithProviders(<TasksPage />, store);

    expect(await screen.findByTestId("task-row-901")).toBeInTheDocument();
    expect(screen.queryByTestId("task-row-902")).not.toBeInTheDocument();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.get("closed")).toBeNull();
    expect(asked[0]?.get("status")).toBe("todo,working,waiting");

    fireEvent.click(screen.getByRole("button", { name: /^Done$/ }));
    expect(await screen.findByTestId("task-row-902")).toBeInTheDocument();
    expect(screen.queryByTestId("task-row-901")).not.toBeInTheDocument();
    expect(asked.some((q) => q.get("closed") === "1")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^All open$/ }));
    expect(await screen.findByTestId("task-row-901")).toBeInTheDocument();
    expect(screen.queryByTestId("task-row-902")).not.toBeInTheDocument();
  });

  it("a filter wants closed tasks only when its state asks for done or archived", () => {
    expect(filterWantsClosedTasks({ text: "", facets: [] })).toBe(false);
    expect(filterWantsClosedTasks({ text: "", facets: [{ facet: "state", values: ["running", "needs_you"] }] })).toBe(false);
    expect(filterWantsClosedTasks({ text: "", facets: [{ facet: "owner", values: ["owner"] }] })).toBe(false);
    expect(filterWantsClosedTasks({ text: "", facets: [{ facet: "state", values: ["done"] }] })).toBe(true);
    expect(filterWantsClosedTasks({ text: "", facets: [{ facet: "state", values: ["archived"] }] })).toBe(true);
  });

  it.each(["waiting", "done", "canceled", "idle"] as const)(
    "gates TaskDetailPage checklist spinners and timers off for %s tasks with stale doing steps",
    async (caseKind) => {
      const staleStart = new Date(Date.now() - 107 * 3_600_000 - 35 * 60_000).toISOString();
      const base = PREVIEW_ISSUES.find((i) => i.id === 204)!;
      const taskPage: TaskPage = {
        ...base,
        id: 910,
        key: "E-910",
        title: `Non-running ${caseKind} task`,
        status: caseKind === "idle" ? "todo" : caseKind,
        section: caseKind === "idle" ? "idle" : undefined,
        live: { state: caseKind === "waiting" ? "waiting" : "idle", alarm: false },
        plan: { done: 1, total: 2, current: { id: 2, title: "Stale doing step", state: "doing" } },
        fullPlan: {
          summary: { done: 1, total: 2, current: { id: 2, title: "Stale doing step", state: "doing" } },
          steps: [
            { id: 1, title: "Finished step", state: "done", updated: staleStart },
            { id: 2, title: "Stale doing step", state: "doing", started: staleStart, updated: staleStart },
          ],
        },
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(new Response(JSON.stringify(taskPage), { status: 200, headers: { "content-type": "application/json" } })),
        ),
      );
      const store = createWorkspaceStore({ demoMode: null });
      store.setState({ connectionMode: "live", activeUrl: "http://100.64.0.5:8787" });

      renderWithProviders(<TaskDetailPage taskId={910} isMac={false} onOpenExternal={() => undefined} />, store);

      const checklist = await screen.findByTestId("task-plan-checklist");
      expect(screen.getByText(/1 of 2 done$/i)).toBeInTheDocument();
      expect(checklist.querySelector(".animate-spin")).toBeNull();
      expect(checklist.querySelector(".animate-pulse")).toBeNull();
      expect(checklist.querySelector('[data-icon-name="pause-circle"]')).not.toBeNull();
      expect(checklist.textContent).not.toMatch(/\bactive\b/i);
      expect(checklist.textContent).not.toContain("107h");
    },
  );
  it.each([
    [404, "Task #4040 not found", "no such task"],
    [500, "Could not load task", "server broke"],
  ])("shows a task the server answers %i for as quietly missing only when it isn't there", async (status, title, error) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } }))),
    );
    const store = createWorkspaceStore({ demoMode: null });
    store.setState({ connectionMode: "live", activeUrl: "http://100.64.0.5:8787" });

    renderWithProviders(<TaskDetailPage taskId={4040} isMac={false} onOpenExternal={() => undefined} />, store);

    expect(await screen.findByText(title)).toBeInTheDocument();
    if (status === 404) expect(screen.queryByText(error)).not.toBeInTheDocument();
  });
});

describe("Task creation assignment, immediate kickoff, live Working SSE & idle diagnostics", () => {
  it("CreateTaskDialog renders explicit assignment, brief guidance, and submits single payload for immediate assistant kickoff", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    const baseState = store.getState().state!;
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    const createdIssue = {
      ...PREVIEW_ISSUES.find((i) => i.id === 204)!,
      id: 951,
      key: "E-951",
      title: "Generate release notes",
      owner: "assistant" as const,
      status: "working" as const,
      body: "Summarize commits since last release.",
      live: { state: "running", alarm: false, doing: "Starting worker…" },
      updated: "2026-12-06T00:00:00Z",
    };

    const settingsPayloads: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.pathname === "/api/settings") {
          settingsPayloads.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, ...baseState, issues: [createdIssue] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url.pathname === "/api/state") {
          return Promise.resolve(
            new Response(JSON.stringify({ ...baseState, issues: [createdIssue] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
      }),
    );

    const onCreated = vi.fn();
    renderWithProviders(
      <CreateTaskDialog
        open
        onOpenChange={() => undefined}
        projects={baseState.projects ?? []}
        goals={baseState.goals ?? []}
        onCreated={onCreated}
      />,
      store,
    );

    expect(screen.getByTestId("create-task-owner-assistant")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("create-task-owner-owner")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("create-task-brief-hint")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Create task$/ })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Generate release notes" } });
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Summarize commits since last release." } });

    expect(screen.queryByTestId("create-task-brief-hint")).not.toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: /^Create & start$/ });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(settingsPayloads).toHaveLength(1);
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 951, status: "working" }));
    });
    expect(settingsPayloads[0]).toEqual({
      taskCreate: "Generate release notes",
      owner: "assistant",
      body: "Summarize commits since last release.",
    });
    expect(await screen.findByText("Task created & started")).toBeInTheDocument();
  });

  it("CreateTaskDialog submits owner='owner' when Me is selected", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    const baseState = store.getState().state!;
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    const createdOwner = {
      ...PREVIEW_ISSUES.find((i) => i.id === 205)!,
      id: 952,
      key: "E-952",
      title: "Renew passport",
      owner: "owner" as const,
      status: "todo" as const,
      body: null,
      live: { state: "todo", alarm: false },
      updated: "2026-12-06T00:00:00Z",
    };

    const settingsPayloads: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.pathname === "/api/settings") {
          settingsPayloads.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, ...baseState, issues: [createdOwner] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ...baseState, issues: [createdOwner] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );

    renderWithProviders(
      <CreateTaskDialog
        open
        onOpenChange={() => undefined}
        projects={baseState.projects ?? []}
        goals={baseState.goals ?? []}
        onCreated={() => undefined}
      />,
      store,
    );

    fireEvent.click(screen.getByTestId("create-task-owner-owner"));
    expect(screen.queryByTestId("create-task-brief-hint")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Renew passport" } });
    fireEvent.click(screen.getByRole("button", { name: /^Create task$/ }));

    await waitFor(() => {
      expect(settingsPayloads).toHaveLength(1);
    });
    expect(settingsPayloads[0]).toEqual({
      taskCreate: "Renew passport",
      owner: "owner",
    });
  });

  it("TasksPage shows idle diagnostics with actions and updates live Working/Starting badges from task_live SSE events", async () => {
    const base = PREVIEW_ISSUES.find((i) => i.id === 204)!;
    const readyTask = {
      ...base,
      id: 960,
      key: "E-960",
      title: "Live stream test task",
      owner: "assistant" as const,
      status: "todo" as const,
      body: "Check test runner.",
      live: {
        state: "todo",
        alarm: false,
        idle: { code: "ready_to_start" as const, message: "Ready to start — click Start now or wait for the next worker check." },
      },
      updated: "2026-12-06T00:00:00Z",
    };
    const noBriefTask = {
      ...base,
      id: 961,
      key: "E-961",
      title: "Missing brief task",
      owner: "assistant" as const,
      status: "todo" as const,
      body: null,
      live: {
        state: "todo",
        alarm: false,
        idle: { code: "no_brief" as const, message: "Add a short brief so the assistant knows what to do." },
      },
      updated: "2026-12-06T00:00:00Z",
    };
    const noAgentTask = {
      ...base,
      id: 962,
      key: "E-962",
      title: "No runtime task",
      owner: "assistant" as const,
      status: "todo" as const,
      body: "Needs setup.",
      live: {
        state: "todo",
        alarm: false,
        idle: { code: "no_agent" as const, message: "No agent CLI is configured on this server yet." },
      },
      updated: "2026-12-06T00:00:00Z",
    };
    const slotsBusyTask = {
      ...base,
      id: 963,
      key: "E-963",
      title: "Queued slot task",
      owner: "assistant" as const,
      status: "todo" as const,
      body: "Wait for slot.",
      live: {
        state: "todo",
        alarm: false,
        idle: {
          code: "slots_busy" as const,
          message: "Queued behind 1/1 active worker slots. It will start automatically when a slot opens.",
        },
      },
      updated: "2026-12-06T00:00:00Z",
    };

    const settingsPayloads: unknown[] = [];
    const store = createWorkspaceStore({ demoMode: null });
    const baseState = store.getState().state!;
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.pathname === "/api/task-views") {
          return Promise.resolve(
            new Response(JSON.stringify({ views: PREVIEW_TASK_VIEWS }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url.pathname === "/api/tasks") {
          return Promise.resolve(
            new Response(JSON.stringify({ tasks: [readyTask, noBriefTask, noAgentTask, slotsBusyTask] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url.pathname === "/api/settings") {
          settingsPayloads.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
          const started = {
            ...readyTask,
            status: "working" as const,
            live: { state: "running", alarm: false, doing: "Starting worker…" },
          };
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, ...baseState, issues: [started, noBriefTask, noAgentTask, slotsBusyTask] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url.pathname === "/api/state") {
          return Promise.resolve(
            new Response(JSON.stringify({ ...baseState, issues: [readyTask, noBriefTask, noAgentTask, slotsBusyTask] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
      }),
    );

    renderWithProviders(<TasksPage />, store);

    expect(await screen.findByTestId("task-idle-reason-960")).toHaveTextContent("Ready to start");
    expect(screen.getByTestId("task-idle-reason-961")).toHaveTextContent("Add a short brief");
    expect(screen.getByTestId("task-idle-reason-962")).toHaveTextContent("No agent CLI is configured");
    expect(screen.getByTestId("task-idle-reason-963")).toHaveTextContent("Queued behind 1/1 active worker slots");

    // Start now triggers { taskStart: 960 }
    fireEvent.click(screen.getByRole("button", { name: /^Start now$/ }));
    await waitFor(() => {
      expect(settingsPayloads).toContainEqual({ taskStart: 960 });
    });

    // SSE Starting… then active Working state with doing line + plan step
    store.getState().applyTaskLiveEvent({
      taskId: 960,
      status: "working",
      state: "running",
      doing: "Starting worker…",
      updatedAt: "2026-12-06T00:01:00Z",
    });
    expect(await screen.findByTestId("task-live-badge-960")).toHaveTextContent("Starting…");

    store.getState().applyTaskLiveEvent({
      taskId: 960,
      status: "working",
      state: "running",
      doing: "Running cargo test",
      planStep: "Verify SSE badge",
      updatedAt: "2026-12-06T00:02:00Z",
    });
    expect(await screen.findByTestId("task-live-badge-960")).toHaveTextContent("Working");
    expect(screen.getByTestId("task-live-activity-960")).toHaveTextContent("Running cargo test");
    expect(screen.getByTestId("task-live-activity-960")).toHaveTextContent("Verify SSE badge");
    expect(screen.queryByTestId("task-idle-reason-960")).not.toBeInTheDocument();

    // Direct diagnostics recovery actions navigate cleanly
    fireEvent.click(screen.getByRole("button", { name: /^Add brief$/ }));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 961 });

    fireEvent.click(screen.getByRole("button", { name: /^Open Setup$/ }));
    expect(store.getState().route).toEqual({ kind: "onboarding" });
  });

  it("TaskDetailPage renders idle diagnostics, direct Setup/Claude/brief actions, and live Working SSE banner", async () => {
    const base = PREVIEW_ISSUES.find((i) => i.id === 204)!;
    const providerBlockedPage: TaskPage = {
      ...base,
      id: 970,
      key: "E-970",
      title: "Provider blocked detail task",
      owner: "assistant",
      status: "todo",
      body: "Write documentation.",
      live: {
        state: "todo",
        alarm: false,
        idle: {
          code: "provider_not_ready",
          message: "Claude CLI is signed out. Open Setup to sign in or choose a model provider.",
        },
      },
      updated: "2026-12-06T00:00:00Z",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(providerBlockedPage), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      ),
    );
    const store = createWorkspaceStore({ demoMode: null });
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    renderWithProviders(<TaskDetailPage taskId={970} isMac={false} onOpenExternal={() => undefined} />, store);

    const banner = await screen.findByTestId("task-idle-diagnostic");
    expect(banner).toHaveTextContent("Claude CLI is signed out.");

    fireEvent.click(screen.getByRole("button", { name: /^Check Claude$/ }));
    expect(store.getState().route).toEqual({ kind: "settings", pane: "credentials" });

    fireEvent.click(screen.getByRole("button", { name: /^Open Setup$/ }));
    expect(store.getState().route).toEqual({ kind: "onboarding" });

    // Live task_live SSE update switches banner to Working with activity & plan step
    store.getState().applyTaskLiveEvent({
      taskId: 970,
      status: "working",
      state: "running",
      doing: "Drafting guide sections",
      planStep: "Write overview",
      updatedAt: "2026-12-06T00:03:00Z",
    });

    const workingBanner = await screen.findByTestId("task-live-working-banner");
    expect(workingBanner).toHaveTextContent("Ember is working");
    expect(workingBanner).toHaveTextContent("Drafting guide sections");
    expect(workingBanner).toHaveTextContent("Step: Write overview");
    expect(screen.queryByTestId("task-idle-diagnostic")).not.toBeInTheDocument();
  });

  it("TaskDetailPage opens brief editor from Add brief diagnostic action and saves brief via taskSet", async () => {
    const base = PREVIEW_ISSUES.find((i) => i.id === 204)!;
    const noBriefPage: TaskPage = {
      ...base,
      id: 971,
      key: "E-971",
      title: "Add brief on detail",
      owner: "assistant",
      status: "todo",
      body: null,
      live: {
        state: "todo",
        alarm: false,
        idle: {
          code: "no_brief",
          message: "Add a short brief so the assistant knows what to do.",
        },
      },
      updated: "2026-12-06T00:00:00Z",
    };

    const settingsPayloads: unknown[] = [];
    const store = createWorkspaceStore({ demoMode: null });
    const baseState = store.getState().state!;
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.pathname === "/api/tasks/971") {
          return Promise.resolve(
            new Response(JSON.stringify(noBriefPage), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (url.pathname === "/api/settings") {
          settingsPayloads.push(JSON.parse(typeof init?.body === "string" ? init.body : "{}"));
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                ...baseState,
                issues: [{ ...noBriefPage, body: "Write rollout checklist.", status: "working" }],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify(baseState), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    );

    renderWithProviders(<TaskDetailPage taskId={971} isMac={false} onOpenExternal={() => undefined} />, store);

    expect(await screen.findByTestId("task-idle-diagnostic")).toHaveTextContent("Brief needed");
    fireEvent.click(screen.getByRole("button", { name: /^Add brief$/ }));

    const briefInput = await screen.findByLabelText("Task brief");
    fireEvent.change(briefInput, { target: { value: "Write rollout checklist." } });
    fireEvent.click(screen.getByRole("button", { name: /^Save brief$/ }));

    await waitFor(() => {
      expect(settingsPayloads).toContainEqual({
        taskSet: { id: 971, body: "Write rollout checklist." },
      });
    });
  });

  it("TaskDetailPage shows one Task Thread: messages, lazy traces, runs in place, node card/links, one composer", async () => {
    const base = PREVIEW_ISSUES.find((i) => i.id === 204)!;
    const taskPage: TaskPage = {
      ...base,
      id: 980,
      key: "E-980",
      title: "Unified thread inspection",
      status: "working",
      threadRoom: 9802,
      thread: { room: 9802, parent: 1, parentName: "General", task: 980, anchor: 102, running: true },
      sessions: [],
      runs: [],
      updated: "2026-12-06T00:00:00Z",
    };
    const steerCalls: unknown[] = [];
    const sessionSendCalls: unknown[] = [];
    const store = createWorkspaceStore({ demoMode: null });
    const baseState = store.getState().state!;
    store.setState({ connectionMode: "live", activeUrl: "http://localhost:8787" });

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        const body: unknown = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        if (url.pathname === "/api/tasks/980") {
          return Promise.resolve(new Response(JSON.stringify(taskPage), { status: 200 }));
        }
        if (url.pathname === "/api/runner/sessions") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessions: [
                  {
                    id: "r-980",
                    machine: "hut-1",
                    place: "Workstation",
                    title: "Implement thread panel",
                    project: "Desktop",
                    status: "running",
                    updatedAt: "2026-12-06T00:00:00Z",
                    doing: "Editing view",
                    account: null,
                    accountName: null,
                    cwd: "/srv/app",
                    branch: "feat/thread",
                    ask: null,
                    last: null,
                    statusLine: null,
                    since: null,
                    direct: false,
                    model: null,
                    effort: null,
                    question: null,
                    tasks: [980],
                    room: 9802,
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/runner/sessions/r-980/transcript") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  id: "r-980",
                  title: "Implement thread panel",
                  status: "running",
                  running: true,
                  place: "Workstation",
                  tasks: [980],
                },
                events: [{ seq: 1, turn: "t1", at: "2026-12-06T00:00:00Z", kind: "assistant", text: "Session step ready" }],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/runner/sessions/r-980/send") {
          sessionSendCalls.push(body);
          return Promise.resolve(new Response(JSON.stringify({ ok: true, queued: false }), { status: 200 }));
        }
        if (url.pathname === "/api/state") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ...baseState,
                room: 9802,
                chat: [
                  {
                    id: 501,
                    mine: false,
                    time: "10:00",
                    text: "Thread reply from assistant",
                    trace: { steps: 1, files: 1, added: 10, removed: 2, commands: 1 },
                  },
                ],
                nodeCard: { room: 9802, summary: "Unified thread goal summary", updatedAt: "2026-12-06T00:00:00Z" },
                nodeLinks: [
                  {
                    id: 88,
                    from: 9802,
                    to: 1,
                    peer: 1,
                    peerName: "General",
                    kind: "informs",
                    direction: "outgoing",
                    note: "Reports progress",
                    createdAt: "2026-12-06T00:00:00Z",
                    updatedAt: "2026-12-06T00:00:00Z",
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/rooms/9802/card") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                room: 9802,
                card: { room: 9802, summary: "Unified thread goal summary", updatedAt: "2026-12-06T00:00:00Z" },
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/rooms/9802/links") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                room: 9802,
                links: [
                  {
                    id: 88,
                    from: 9802,
                    to: 1,
                    peer: 1,
                    peerName: "General",
                    kind: "informs",
                    direction: "outgoing",
                    note: "Reports progress",
                    createdAt: "2026-12-06T00:00:00Z",
                    updatedAt: "2026-12-06T00:00:00Z",
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/messages/501/trace") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                message: 501,
                summary: { steps: 1, files: 1, added: 10, removed: 2, commands: 1 },
                steps: [
                  { id: "s1", kind: "run", label: "Run desktop unit tests", status: "done", detail: { command: "pnpm test", exit: 0 } },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.pathname === "/api/rooms/9802/steer") {
          steerCalls.push(body);
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, room: 9802, task: 980, message: 502, to: "session" }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }),
    );

    renderWithProviders(<TaskDetailPage taskId={980} isMac={false} onOpenExternal={() => undefined} />, store);

    expect(await screen.findByTestId("task-breadcrumb-room")).toHaveTextContent("General");
    expect(screen.getByTestId("task-breadcrumb")).toHaveTextContent("E-980");
    expect(screen.queryByRole("radiogroup", { name: /view mode/i })).not.toBeInTheDocument();
    expect(await screen.findByText("Thread reply from assistant")).toBeInTheDocument();
    expect(await screen.findByTestId("task-linked-session-r-980")).toHaveTextContent("Implement thread panel");
    fireEvent.click(screen.getByRole("button", { name: /Details/i }));
    expect(await screen.findByTestId("node-link-88")).toHaveTextContent("General");
    expect(screen.getByTestId("task-node-context")).toHaveTextContent("Unified thread goal summary");

    // Expand lazy inline glass-box trace
    fireEvent.click(screen.getByTestId("inline-turn-trace-501"));
    expect(await screen.findByText("Run desktop unit tests")).toBeInTheDocument();
    expect(screen.getByText("pnpm test")).toBeInTheDocument();

    // Steer active thread via shared composer
    const composer = screen.getByLabelText("Message or steer task");
    fireEvent.change(composer, { target: { value: "Continue verifying traces" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    await waitFor(() => {
      expect(steerCalls).toHaveLength(1);
    });
    expect(steerCalls[0]).toMatchObject({ text: "Continue verifying traces" });

    // The running run is open in place in the thread; its Reply points the one composer at it
    expect(await screen.findByText("Session step ready")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("task-run-reply-r-980"));
    fireEvent.change(screen.getByLabelText("Message or steer task"), { target: { value: "Check build logs" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    await waitFor(() => {
      expect(sessionSendCalls).toHaveLength(1);
    });
    expect(sessionSendCalls[0]).toMatchObject({ text: "Check build logs" });
  });

  it("TasksPage shows running session badges, plan steps, and hides orphan sessions unless taskless sessions exist", () => {
    const baseState = buildPreviewState(1);
    const taskLinkedSession = { ...baseState.sessions![0]!, id: "r-linked", title: "Live worker", status: "running", tasks: [204] };
    const idleTaskWithPlan = {
      ...PREVIEW_ISSUES[0]!,
      id: 299,
      key: "E-299",
      title: "Paused task with next step",
      status: "todo" as const,
      live: { state: "todo", alarm: false },
      plan: { done: 1, total: 3, current: { id: 9, title: "Write migration notes", state: "doing" as const } },
    };

    const storeNoOrphans = createWorkspaceStore({ demoMode: null });
    storeNoOrphans.setState({
      state: {
        ...baseState,
        issues: [PREVIEW_ISSUES[0]!, PREVIEW_ISSUES[1]!, idleTaskWithPlan],
        sessions: [taskLinkedSession],
        mySessions: [],
      },
    });
    const { unmount } = renderWithProviders(<TasksPage />, storeNoOrphans);
    expect(screen.getByTestId("task-running-session-204")).toHaveTextContent("Live worker");
    expect(screen.getByTestId("task-plan-step-299")).toHaveTextContent("Step: Write migration notes");
    expect(screen.queryByTestId("tasks-orphan-sessions")).not.toBeInTheDocument();
    unmount();

    const storeWithOrphan = createWorkspaceStore({ demoMode: null });
    storeWithOrphan.setState({
      state: {
        ...baseState,
        issues: [PREVIEW_ISSUES[0]!],
        sessions: [taskLinkedSession, { ...taskLinkedSession, id: "r-orphan", title: "Loose scratch run", tasks: [] }],
      },
    });
    renderWithProviders(<TasksPage />, storeWithOrphan);
    const orphanBox = screen.getByTestId("tasks-orphan-sessions");
    expect(orphanBox).toHaveTextContent("Loose scratch run");
    expect(orphanBox).toHaveTextContent("Track as task");
  });
});

describe("Task Thread hierarchy (ADR 0038)", () => {
  it("places a subtask under its room and parent: Room › Parent › Task", () => {
    const parent = { ...PREVIEW_ISSUES[0]!, id: 10, key: "E-10", parent: null, pid: 7 };
    const sub = { ...PREVIEW_ISSUES[0]!, id: 11, key: "E-11", parent: 10, pid: 7 };
    const rooms = [
      { id: 1, name: "Main" },
      { id: 4, name: "Desktop app", project: 7 },
      { id: 90, name: "E-10 thread", project: 7, task: 10 },
    ] as unknown as import("@/api/types.ts").RoomRow[];
    expect(taskBreadcrumb(sub, [parent, sub], rooms, "Ember").map((c) => c.label)).toEqual(["Desktop app", "E-10", "E-11"]);
    const loose = { ...sub, id: 12, key: "E-12", parent: null, pid: null };
    expect(taskBreadcrumb(loose, [loose], rooms, "Ember")).toEqual([{ label: "Main", room: 1 }, { label: "E-12" }]);
  });

  it("merges turns, runs, moments, files and subtasks into one timeline by time", () => {
    const at = (m: number) => `2026-12-08T10:${String(m).padStart(2, "0")}:00Z`;
    const items = buildTaskTimeline(
      [
        { id: 1, mine: true, text: "go", time: "", at: at(1) },
        { id: 2, mine: false, text: "ok", time: "" },
      ],
      [{ ...buildPreviewState(1).sessions![0]!, id: "r-1", since: at(3) }],
      [{ at: at(2), who: "assistant", text: "Plan written" }],
      [{ id: 5, kind: "link", name: "PR", url: "https://example.com/pull/5", at: at(4) }],
      [{ ...PREVIEW_ISSUES[0]!, id: 20, updated: at(0) }],
    );
    expect(items.map((i) => i.kind)).toEqual(["subtask", "msg", "msg", "moment", "run", "artifact"]);
  });
});
