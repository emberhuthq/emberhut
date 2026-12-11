import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenSecondApiClient } from "@/api/client.ts";
import type { ProviderInstance, ProviderPatch } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { resetProvidersStore } from "./providersStore.ts";
import { previewProvidersPage } from "@/state/previewProviders.ts";
import { SettingsProvidersPane } from "./SettingsProvidersPane.tsx";

afterEach(() => {
  cleanup();
  resetProvidersStore();
});

function renderPane(client?: Partial<OpenSecondApiClient>) {
  const store = createWorkspaceStore({ demoMode: null });
  if (client) {
    store.setState({ connectionMode: "live", getClient: () => client as unknown as OpenSecondApiClient });
  } else {
    store.getState().enablePreviewDemo();
  }
  render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <SettingsProvidersPane />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return store;
}

function liveClient(patchProvider: (device: string, id: string, patch: ProviderPatch) => Promise<ProviderInstance>) {
  return { getProviders: vi.fn().mockResolvedValue(previewProvidersPage()), patchProvider: vi.fn(patchProvider) };
}

describe("SettingsProvidersPane", () => {
  it("lists every instance with its badge, version, auth state and failover order (Preview Mode)", async () => {
    renderPane();
    const row = await screen.findByTestId("provider-row-Home (PC)/primary");
    expect(row).toHaveTextContent("Personal Claude");
    expect(row).toHaveTextContent("v2.1.341");
    expect(row).toHaveTextContent("Authenticated · max");
    expect(row).toHaveTextContent("1st");
    expect(within(row).getByTestId("provider-badge")).toHaveTextContent("PC");

    const off = screen.getByTestId("provider-row-Home (PC)/team-max-4");
    expect(off).toHaveAttribute("data-enabled", "false");
    expect(off).toHaveTextContent("Disabled");
    expect(off).not.toHaveTextContent("3rd");
    expect(screen.getByTestId("provider-row-Home (PC)/team-max")).toHaveTextContent("client group only");
    expect(screen.getByTestId("provider-row-MacBook/laptop")).toHaveTextContent("Not signed in");
    expect(screen.getByTestId("provider-row-Home (PC)/acp")).toHaveTextContent("agy 1.5.22");
    expect(screen.getByTestId("providers-unreachable")).toHaveTextContent("Build box");
    expect(screen.getByTestId("providers-checked")).toHaveTextContent("Checked 2 min ago");
  });

  it("filters by device", async () => {
    renderPane();
    await screen.findByTestId("provider-row-Home (PC)/primary");
    fireEvent.click(screen.getByRole("radio", { name: "MacBook" }));
    expect(screen.getByTestId("provider-row-MacBook/laptop")).toBeInTheDocument();
    expect(screen.queryByTestId("provider-row-Home (PC)/primary")).not.toBeInTheDocument();
    expect(screen.queryByTestId("provider-row-server/backup")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.getByTestId("provider-row-server/backup")).toBeInTheDocument();
  });

  it("turns an instance off at once and keeps what the server stored", async () => {
    const client = liveClient((_device, _id, patch) =>
      Promise.resolve({ ...previewProvidersPage().instances[1]!, enabled: patch.enabled ?? true, label: "Personal (stored)" }),
    );
    renderPane(client);
    await screen.findByTestId("provider-row-Home (PC)/primary");
    fireEvent.click(screen.getByRole("switch", { name: "Use Personal Claude" }));
    expect(client.patchProvider).toHaveBeenCalledWith("Home (PC)", "primary", { enabled: false });
    expect(screen.getByTestId("provider-row-Home (PC)/primary")).toHaveAttribute("data-enabled", "false");
    await waitFor(() => expect(screen.getByTestId("provider-row-Home (PC)/primary")).toHaveTextContent("Personal (stored)"));
  });

  it("puts the switch back and says why when the change fails", async () => {
    let fail: (err: Error) => void = () => undefined;
    const client = liveClient(() => new Promise<ProviderInstance>((_resolve, reject) => (fail = reject)));
    renderPane(client);
    await screen.findByTestId("provider-row-Home (PC)/team-max-4");
    const sw = screen.getByRole("switch", { name: "Use Team Max 4" });
    fireEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
    fail(new Error("MacBook is offline"));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Use Team Max 4" })).toHaveAttribute("aria-checked", "false"));
    expect(await screen.findByText("Could not change Team Max 4")).toBeInTheDocument();
    expect(screen.getByText("MacBook is offline")).toBeInTheDocument();
  });

  it("shows a row's detail and saves its label and accent", async () => {
    const client = liveClient((_device, _id, patch) =>
      Promise.resolve({ ...previewProvidersPage().instances[5]!, label: patch.label ?? "", accent: patch.accent || null }),
    );
    renderPane(client);
    fireEvent.click(await screen.findByRole("button", { name: "Laptop Claude details" }));
    const detail = screen.getByTestId("provider-detail");
    expect(detail).toHaveTextContent("laptop");
    expect(detail).toHaveTextContent("MacBook");
    expect(detail).toHaveTextContent("runner");
    expect(detail).toHaveTextContent("claude auth status: not logged in");

    fireEvent.change(within(detail).getByLabelText("Label"), { target: { value: "Travel Claude" } });
    fireEvent.click(within(detail).getByRole("radio", { name: "#2563EB" }));
    fireEvent.click(within(detail).getByRole("button", { name: "Save" }));
    expect(client.patchProvider).toHaveBeenCalledWith("MacBook", "laptop", { label: "Travel Claude", accent: "#2563EB" });
    await waitFor(() => expect(screen.getByTestId("provider-row-MacBook/laptop")).toHaveTextContent("Travel Claude"));
  });

  it("says when the providers can't be loaded and tries again", async () => {
    const getProviders = vi.fn().mockRejectedValueOnce(new Error("Not Found")).mockResolvedValue(previewProvidersPage());
    renderPane({ getProviders });
    await waitFor(() => expect(screen.getByTestId("providers-status")).toHaveTextContent("Couldn't load providers: Not Found"));
    fireEvent.click(screen.getByRole("button", { name: "Check providers again" }));
    expect(await screen.findByTestId("provider-row-Home (PC)/primary")).toBeInTheDocument();
  });
});
