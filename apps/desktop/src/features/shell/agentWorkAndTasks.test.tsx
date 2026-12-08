import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { RoomIsland } from "@/features/chat/RoomIsland.tsx";
import { TaskDetailPage } from "@/features/tasks/TaskDetailPage.tsx";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { formatRunningFor } from "./LiveAgentPill.tsx";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { WorkspaceRail } from "./WorkspaceRail.tsx";
import { WorkspaceSidebar } from "./WorkspaceSidebar.tsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderWith(ui: ReactNode, store = createWorkspaceStore({ demoMode: null })) {
  render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>{ui}</WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return store;
}

describe("Ambient live agent pill", () => {
  it("shows what runs across rooms, jumps into a thread, and links to all activity", () => {
    const store = renderWith(<WorkspaceSidebar isMac={false} />);

    // Preview Mode runs one assistant task and one device run.
    const pill = screen.getByTestId("live-agent-pill");
    expect(pill).toHaveTextContent("2 working");
    fireEvent.click(pill);
    const popover = screen.getByTestId("live-work-popover");
    expect(within(popover).getByTestId("live-work-task:301")).toHaveTextContent("Design System");
    expect(within(popover).getByTestId("live-work-task:301")).toHaveTextContent("3/7");
    expect(within(popover).getByTestId("live-work-task:301")).toHaveTextContent("Write component tests");
    expect(within(popover).getByTestId("live-work-run:r-demo01")).toHaveTextContent("Port flagship chat");

    fireEvent.click(within(popover).getByTestId("live-work-task:301"));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 301 });

    fireEvent.click(screen.getByTestId("live-agent-pill"));
    fireEvent.click(screen.getByTestId("live-work-all-activity"));
    expect(store.getState().route).toEqual({ kind: "settings", pane: "activity" });
  });

  it("is gone entirely, in the sidebar and the rail, when nothing runs", () => {
    const idle = createWorkspaceStore({ demoMode: "idle" });
    renderWith(
      <>
        <WorkspaceSidebar isMac={false} />
        <WorkspaceRail isMac={false} />
      </>,
      idle,
    );
    expect(screen.queryByTestId("live-agent-pill")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rail-live-agent")).not.toBeInTheDocument();
  });

  it("puts a breathing dot with its count on the collapsed rail", () => {
    renderWith(<WorkspaceRail isMac={false} />);
    expect(screen.getByTestId("rail-live-agent")).toHaveAccessibleName("Agent work: 2 working");
  });

  it("says how long work has run in a few calm words", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(formatRunningFor("2026-12-09T11:59:40Z", now)).toBe("now");
    expect(formatRunningFor("2026-12-09T11:46:00Z", now)).toBe("14m");
    expect(formatRunningFor("2026-12-09T10:56:00Z", now)).toBe("1h 4m");
    expect(formatRunningFor(null, now)).toBe("");
  });
});

describe("Tasks badge", () => {
  it("counts only the person's open tasks", () => {
    const store = createWorkspaceStore({ demoMode: null });
    const base = store.getState().state!;
    const issue = { ...base.issues![0]!, status: "todo" as const, section: null };
    store.setState({
      state: {
        ...base,
        issues: [
          { ...issue, id: 1, owner: "owner" },
          { ...issue, id: 2, owner: "owner" },
          { ...issue, id: 3, owner: "owner", status: "done" as const },
          { ...issue, id: 4, owner: "assistant" },
          { ...issue, id: 5, owner: "assistant" },
        ],
      },
    });
    renderWith(<WorkspaceSidebar isMac={false} />, store);
    expect(screen.getByTestId("sidebar-nav-tasks")).toHaveTextContent("2");
  });
});

describe("Room-scoped agent work", () => {
  it("floats a compact island with the lead thread, its progress and +N, opening into every thread", () => {
    const store = renderWith(<RoomIsland roomId={3} roomName="Design System" />);
    const pill = screen.getByTestId("room-island-pill");
    // The running thread leads; one of the others waits on you, so the dot is amber.
    expect(pill).toHaveTextContent("Ship the onboarding checklist redesign");
    expect(pill).toHaveTextContent("3/7");
    // The lead's ring runs at 3/7; another thread waits on you, so the +N carries an amber dot.
    expect(pill.querySelector("[data-ring-state]")).toHaveAttribute("data-ring-state", "running");
    expect(pill.querySelector("[data-ring-state]")).toHaveAttribute("data-ring-fraction", "0.43");
    expect(screen.getByTestId("room-island-more")).toHaveTextContent("+3");
    expect(screen.getByTestId("room-island-more").querySelector("[data-tone]")).toHaveAttribute("data-tone", "waiting");

    fireEvent.click(pill);
    const island = screen.getByTestId("room-island");
    expect(island).toHaveAttribute("data-open", "true");
    expect(island).toHaveTextContent("Active in Design System");
    expect(within(island).getByTestId("room-thread-301")).toHaveTextContent("3/7 · Write component tests");
    expect(within(island).getByTestId("room-thread-302")).toHaveTextContent("2/4 · Waiting on you");
    expect(within(island).getByTestId("room-thread-303")).toHaveTextContent("0/4 · Not started");
    // A run whose steps are all done reads as ready for review, with a closed ring — never as working.
    expect(within(island).getByTestId("room-thread-304")).toHaveTextContent("5/5 · Ready for review");
    expect(within(island).getByTestId("room-thread-304").querySelector("[data-ring-state]")).toHaveAttribute("data-ring-state", "done");

    // Escape and a click outside fold it back.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("room-island")).toHaveAttribute("data-open", "false");
    fireEvent.click(screen.getByTestId("room-island-pill"));
    fireEvent.mouseDown(document.body);
    expect(screen.getByTestId("room-island")).toHaveAttribute("data-open", "false");

    fireEvent.click(screen.getByTestId("room-island-pill"));
    fireEvent.click(screen.getByTestId("room-thread-301"));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 301 });
  });

  it("draws nothing in a room with no agent threads", () => {
    renderWith(<RoomIsland roomId={7} roomName="Launch Checklist" />);
    expect(screen.queryByTestId("room-island")).not.toBeInTheDocument();
  });

  it("launches Run on device from the room's menu", () => {
    const store = createWorkspaceStore({ demoMode: null });
    store.getState().selectRoom(3);
    renderWith(<WorkspaceHeader isMac={false} />, store);
    fireEvent.click(screen.getByTestId("room-actions-trigger"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Run on device/ }));
    expect(store.getState().taskLauncher).toEqual({ mode: "run" });
  });
});

describe("Task Thread back link", () => {
  it("goes back to Tasks for a personal task, which can be handed off", () => {
    const store = renderWith(<TaskDetailPage taskId={311} isMac={false} onOpenExternal={() => undefined} />);
    expect(screen.getByTestId("task-back-home")).toHaveTextContent("Tasks");
    expect(screen.getByTestId("task-handoff")).toHaveTextContent("Hand off to Ember");
    expect(screen.queryByTestId("task-run-on-device")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("task-back-home"));
    expect(store.getState().route).toEqual({ kind: "tasks" });
  });

  it("goes back to its Room for an agent thread", () => {
    const store = renderWith(<TaskDetailPage taskId={301} isMac={false} onOpenExternal={() => undefined} />);
    expect(screen.getByTestId("task-back-home")).toHaveTextContent("Design System");
    fireEvent.click(screen.getByTestId("task-back-home"));
    expect(store.getState().route).toEqual({ kind: "room", roomId: 3 });
  });
});
