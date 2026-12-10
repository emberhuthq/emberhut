import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmberhutApiClient } from "@/api/client.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { RuntimeCapsule } from "@/features/chat/RuntimeCapsule.tsx";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { PREVIEW_MODELS, PREVIEW_ROOM_ACCOUNT, PREVIEW_ROOM_TARGET } from "@/state/previewFixtures.ts";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { resetProvidersStore } from "./providersStore.ts";
import { previewProvidersPage } from "@/state/previewFixtures.ts";

afterEach(() => {
  cleanup();
  resetProvidersStore();
});

function renderCapsule(client: Partial<EmberhutApiClient>) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({
    connectionMode: "live",
    getClient: () => client as unknown as EmberhutApiClient,
    loadRuntimeDetails: vi.fn().mockResolvedValue(undefined),
    runtimePopoverOpen: true,
    runtime: { models: PREVIEW_MODELS, target: PREVIEW_ROOM_TARGET, account: PREVIEW_ROOM_ACCOUNT, loading: false, error: null },
  });
  render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <RuntimeCapsule roomId={1} isMac={false} />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

describe("RuntimeCapsule provider badges", () => {
  it("shows the matching instance's initials on account and ACP model rows", async () => {
    renderCapsule({ getProviders: vi.fn().mockResolvedValue(previewProvidersPage()) });
    const gemini = (await screen.findByText("Gemini 2.5 Pro")).closest("button")!;
    await waitFor(() => expect(within(gemini).getByTestId("provider-badge")).toHaveTextContent("GA"));
    const work = screen.getByText("Work Account").closest("button")!;
    expect(within(work).getByTestId("provider-badge")).toHaveTextContent("PC");
    // The research account is the server's own: no accent, so a neutral badge.
    const research = screen.getByText("Research Account").closest("button")!;
    const neutral = within(research).getByTestId("provider-badge");
    expect(neutral).toHaveTextContent("SC");
    expect(neutral.style.backgroundColor).toBe("");
  });

  it("renders without badges when providers can't be loaded", async () => {
    const getProviders = vi.fn().mockRejectedValue(new Error("Not Found"));
    renderCapsule({ getProviders });
    await screen.findByText("Gemini 2.5 Pro");
    await waitFor(() => expect(getProviders).toHaveBeenCalled());
    expect(screen.queryByTestId("provider-badge")).not.toBeInTheDocument();
  });
});
