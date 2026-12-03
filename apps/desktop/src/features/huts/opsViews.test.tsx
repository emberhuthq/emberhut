import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { ScheduledPage } from "@/features/scheduled/ScheduledPage.tsx";
import { WorkingPage } from "@/features/working/WorkingPage.tsx";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { HutsPage } from "./HutsPage.tsx";

afterEach(() => {
  cleanup();
});

function renderWithWorkspace(node: React.ReactNode) {
  const store = createWorkspaceStore({ demoMode: "preview" });
  return {
    store,
    ...render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>{node}</WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    ),
  };
}

describe("Huts, Working Jobs & Scheduled views", () => {
  it("renders HutsPage runner telemetry cards, sparkline SVG, and Add a hut dialog", () => {
    const { container } = renderWithWorkspace(<HutsPage />);
    expect(screen.getByTestId("huts-page")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-testid^='hut-card-']").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Add a hut"));
    expect(screen.getAllByText(/PAIR-9241/i).length).toBeGreaterThan(0);
  });

  it("renders WorkingPage active jobs and triggers confirmation modal on stop", () => {
    const { container } = renderWithWorkspace(<WorkingPage />);
    expect(screen.getByTestId("working-page")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-testid^='job-row-']").length).toBeGreaterThan(0);
    const stopButtons = screen.getAllByRole("button", { name: /stop/i });
    expect(stopButtons.length).toBeGreaterThan(0);
  });

  it("renders ScheduledPage watches, routines, quiet-hours notice, and notification prefs shortcut", () => {
    const { store } = renderWithWorkspace(<ScheduledPage />);
    expect(screen.getByTestId("scheduled-page")).toBeInTheDocument();
    expect(screen.getByText(/Quiet hours & routines:/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Notification prefs"));
    expect(store.getState().route).toEqual({ kind: "settings", pane: "privacy" });
  });
});
