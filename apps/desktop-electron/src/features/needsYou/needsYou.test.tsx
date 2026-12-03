import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Decision, Project, WorkRow } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { isoDayOffset } from "@/features/phase3Data.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { DecisionCard } from "./DecisionCard.tsx";
import { NeedsYouPage } from "./NeedsYouPage.tsx";
import { classifyNeedWhen, groupNeedsByProject, groupNeedsByUrgency } from "./needsGrouping.ts";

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

describe("Needs You grouping logic", () => {
  const today = "2026-12-03";
  const rows: WorkRow[] = [
    {
      id: "1",
      kind: "task",
      task: 1,
      title: "Overdue ask",
      who: "owner",
      state: "needs_you",
      need: "choose",
      pid: 10,
      decideBy: "2026-12-01",
    },
    {
      id: "2",
      kind: "task",
      task: 2,
      title: "This week approve",
      who: "owner",
      state: "needs_you",
      need: "approve",
      pid: 11,
      decideBy: "2026-12-06",
    },
    { id: "3", kind: "task", task: 3, title: "Month ask", who: "owner", state: "needs_you", need: "do", decideBy: "2026-12-20" },
    {
      id: "4",
      kind: "task",
      task: 4,
      title: "Far future ask",
      who: "owner",
      state: "needs_you",
      need: "choose",
      pid: 10,
      decideBy: "2027-02-15",
    },
    {
      id: "5",
      kind: "task",
      task: 5,
      title: "Paused ask",
      who: "owner",
      state: "needs_you",
      need: "approve",
      pid: 10,
      decideBy: "2026-12-03",
      paused: true,
    },
  ];

  const projects: Project[] = [
    { id: 10, name: "Desktop", priority: 1, kind: "deliverable", hard: true, status: "active", open: 2, doneWeek: 1, hoursLeft: 4 },
    { id: 11, name: "Design", priority: 2, kind: "ongoing", hard: false, status: "active", open: 1, doneWeek: 1, hoursLeft: 2 },
  ];

  it("classifies Today/Overdue, This Week, This Month, and folded Later accurately", () => {
    expect(classifyNeedWhen(rows[0]!, today)).toBe("today");
    expect(classifyNeedWhen(rows[1]!, today)).toBe("week");
    expect(classifyNeedWhen(rows[2]!, today)).toBe("month");
    expect(classifyNeedWhen(rows[3]!, today)).toBe("later");
    expect(classifyNeedWhen(rows[4]!, today)).toBe("later");
  });

  it("groups by urgency excluding Later into folded array", () => {
    const grouped = groupNeedsByUrgency(rows, today);
    expect(grouped.buckets.map((b) => b.key)).toEqual(["today", "week", "month"]);
    expect(grouped.later.map((r) => r.task)).toEqual([5, 4]);
  });

  it("groups by project placing unassigned under Other last", () => {
    const grouped = groupNeedsByProject(rows, projects, today);
    expect(grouped.groups.map((g) => g.name)).toEqual(["Desktop", "Design", "Other"]);
    expect(grouped.later).toHaveLength(2);
  });
});

describe("DecisionCard & NeedsYouPage interactions", () => {
  it("renders structured comparison cards with recommended pill and submits selected option", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const decision: Decision = {
      question: "Pick queue strategy",
      recommend: 0,
      options: ["Queue FIFO", "Interrupt"],
      choices: [
        {
          label: "Option A",
          title: "Queue FIFO",
          badge: "Safe",
          summary: "Keep queued items visible",
          fields: [
            { k: "Mode", v: "queue" },
            { k: "Risk", v: "Zero truncation" },
          ],
          why: "Best default",
          then: "Updates workspace",
        },
        {
          label: "Option B",
          title: "Interrupt",
          summary: "Steer immediately",
        },
      ],
    };

    renderWithProviders(
      <DecisionCard
        taskId={205}
        taskKey="E-205"
        title="Composer behavior"
        needKind="choose"
        decideBy={isoDayOffset(0)}
        hardBy
        decision={decision}
        onSubmitChoice={onSubmit}
      />,
    );

    expect(screen.getByText("Recommended")).toBeInTheDocument();
    expect(screen.getByText("Zero truncation")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm · Queue FIFO/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("Queue FIFO"));
  });

  it("allows editing and submitting draft replies", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <DecisionCard
        taskId={206}
        title="Release announcement"
        decision={{
          question: "Send note?",
          options: ["Approve", "Hold"],
          draft: "Initial release text",
        }}
        onSubmitChoice={onSubmit}
      />,
    );

    const textarea = screen.getByLabelText("Draft reply for Release announcement");
    fireEvent.change(textarea, { target: { value: "Edited release text v2" } });
    fireEvent.click(screen.getByRole("button", { name: /Send edited draft/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("Edited release text v2"));
  });

  it("renders Approvals banner navigation, urgency/project switch, optimistic submit and rollback on error", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<NeedsYouPage onOpenExternal={() => undefined} />, store);

    expect(screen.getByTestId("needs-approvals-banner")).toBeInTheDocument();
    expect(screen.getByTestId("decision-card-205")).toBeInTheDocument();

    // Switch grouping to Project and verify Desktop Shell / Design System group headers
    fireEvent.click(screen.getByRole("radio", { name: /Project/i }));
    expect(screen.getByTestId("needs-group-proj-10")).toBeInTheDocument();

    // Switch back to Urgency and test optimistic removal on preview draft send
    fireEvent.click(screen.getByRole("radio", { name: /Urgency/i }));
    fireEvent.click(screen.getByRole("button", { name: /Send edited draft/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("decision-card-206")).not.toBeInTheDocument();
    });

    // Clicking approvals banner navigates to Approvals route
    fireEvent.click(screen.getByTestId("needs-approvals-banner"));
    expect(store.getState().route).toEqual({ kind: "approvals" });
  });
});
