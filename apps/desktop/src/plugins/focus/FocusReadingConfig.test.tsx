import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { FocusConfigView } from "@/api/types.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { FocusReadingConfig } from "./FocusReadingConfig.tsx";

function config(mode: FocusConfigView["mode"] = "auto_lite"): FocusConfigView {
  return {
    mode,
    liteUrl: "https://lite.emberhut.com/v1/chat/completions",
    signedIn: true,
    customUrl: null,
    customModel: null,
    customKeySaved: false,
    setByServer: false,
    perceiveReady: true,
    status: {
      mode,
      configuredMode: mode,
      label: "Auto · Ember Lite",
      perceiveReady: true,
      structuredConfigured: false,
      abstainedTurns: 0,
    },
  };
}

function renderWith(client: Partial<EmberhutApiClient>, onChanged = vi.fn()) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({ connectionMode: "live", getClient: () => client as unknown as EmberhutApiClient });
  render(
    <WorkspaceStoreProvider value={store}>
      <FocusReadingConfig onChanged={onChanged} />
    </WorkspaceStoreProvider>,
  );
  return onChanged;
}

afterEach(() => cleanup());

describe("FocusReadingConfig", () => {
  it("switches mode in one click and reports the new status", async () => {
    const saved = config("manual_and_tasks_only");
    const getFocusConfig = vi.fn().mockResolvedValue(config());
    const setFocusConfig = vi.fn().mockResolvedValue(saved);
    const onChanged = renderWith({ getFocusConfig, setFocusConfig });

    const tasks = await screen.findByRole("radio", { name: /Tasks & Manual/ });
    expect(screen.getByRole("radio", { name: /Auto · Ember Lite/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Uses https://lite.emberhut.com/v1/chat/completions")).toBeInTheDocument();
    fireEvent.click(tasks);

    await waitFor(() => expect(setFocusConfig).toHaveBeenCalledWith({ mode: "manual_and_tasks_only" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(saved.status));
    expect(screen.getByRole("radio", { name: /Tasks & Manual/ })).toHaveAttribute("aria-checked", "true");
  });

  it("shows the custom form only for Custom model and saves the key write-only", async () => {
    const getFocusConfig = vi.fn().mockResolvedValue(config());
    const setFocusConfig = vi
      .fn()
      .mockResolvedValue({ ...config("custom_endpoint"), customUrl: "https://models.example/v1", customKeySaved: true });
    renderWith({ getFocusConfig, setFocusConfig });

    await screen.findByRole("radiogroup");
    expect(screen.queryByLabelText("Address")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Custom model/ }));
    expect(setFocusConfig).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://models.example/v1" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "small-reader" } });
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(setFocusConfig).toHaveBeenCalledWith({
        mode: "custom_endpoint",
        customUrl: "https://models.example/v1",
        customModel: "small-reader",
        customKey: "secret",
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("Key")).toHaveValue(""));
    expect(screen.getByLabelText("Key")).toHaveAttribute("placeholder", "Saved. Leave blank to keep it");
  });

  it("runs Test and shows the plain result message", async () => {
    const getFocusConfig = vi.fn().mockResolvedValue(config());
    const testFocusConfig = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, mode: "auto_lite", message: "Ember Lite read a sample message in 840 ms.", latencyMs: 840 })
      .mockResolvedValueOnce({ ok: false, mode: "auto_lite", message: "Ember Lite didn't answer. Check that you're signed in." });
    renderWith({ getFocusConfig, testFocusConfig });

    await screen.findByRole("radiogroup");
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Ember Lite read a sample message in 840 ms.")).toBeInTheDocument();
    expect(testFocusConfig).toHaveBeenCalledWith(undefined);

    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Ember Lite didn't answer. Check that you're signed in.")).toBeInTheDocument();
  });

  it("locks the switcher when the hut was started with its own settings", async () => {
    renderWith({ getFocusConfig: vi.fn().mockResolvedValue({ ...config(), setByServer: true }) });
    await screen.findByRole("radiogroup");
    expect(screen.getByRole("radio", { name: /Local · Perceive/ })).toBeDisabled();
  });
});
