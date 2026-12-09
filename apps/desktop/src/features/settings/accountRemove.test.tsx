import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { SettingsAccountPane, mergeAccountCards } from "./SettingsEmberAndAppearancePanes.tsx";

afterEach(() => {
  cleanup();
});

describe("mergeAccountCards", () => {
  it("lists every account once, disabled and scoped ones too, with its devices and use", () => {
    const cards = mergeAccountCards(
      [
        { id: "work", name: "Work (team)", email: "work@example.com", machine: "build", place: "Build box", enabled: true, scope: "any" },
        { id: "work", name: "Work (team)", machine: "laptop", place: "Laptop", enabled: true, scope: "any" },
        { id: "home", name: "Home", machine: "laptop", place: "Laptop", enabled: false, scope: "any" },
        { id: "client", name: "Client", machine: "build", enabled: true, scope: "groups:client" },
      ],
      [{ id: "work", name: "Work", used5h: 40, used7d: 10, places: ["Build box", "Laptop"] }],
    );
    expect(cards.map((c) => [c.id, c.name, c.enabled, c.places])).toEqual([
      ["work", "Work", true, ["Build box", "Laptop"]],
      ["home", "Home", false, ["Laptop"]],
      ["client", "Client", true, ["build"]],
    ]);
    expect(cards[0]?.email).toBe("work@example.com");
    expect(cards[0]?.used5h).toBe(40);
  });
});

describe("SettingsAccountPane remove", () => {
  it("confirms in a dialog that keeps the CLI login folder, then removes the card", async () => {
    const store = createWorkspaceStore();
    store.getState().enablePreviewDemo();
    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <SettingsAccountPane />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const spare = await screen.findByTestId("remove-account-spare");
    const card = screen.getByTestId("account-card-spare");
    expect(within(card).getByText("Disabled")).toBeInTheDocument();
    expect(within(card).queryByText("Pin account")).not.toBeInTheDocument();

    fireEvent.click(spare);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/CLI login folder stays on disk/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId("remove-account-confirm"));

    await waitFor(() => {
      expect(screen.queryByTestId("remove-account-spare")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("remove-account-primary")).toBeInTheDocument();
  });
});
