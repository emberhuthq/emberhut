import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { PickerChange, PickerPage } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { RuntimeCapsule } from "@/features/chat/RuntimeCapsule.tsx";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { previewPickerPage } from "@/state/previewProviders.ts";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { changePicker, loadPicker, resetPickerStore, usePicker } from "./pickerStore.ts";
import { modelChoices, pickedOf, reasoningOf } from "./providerModel.ts";

afterEach(() => {
  cleanup();
  resetPickerStore();
});

function pickerClient(page: PickerPage | Error = previewPickerPage()) {
  return {
    getPicker: page instanceof Error ? vi.fn().mockRejectedValue(page) : vi.fn().mockResolvedValue(page),
    putPicker: vi.fn((_room: number, change: PickerChange) => Promise.resolve({ ...(page as PickerPage), ...change })),
    getRoomTarget: vi.fn().mockResolvedValue({ room: 1, target: "auto", current: null, pinnable: true, huts: [] }),
    refreshRoomState: vi.fn(),
  };
}

function renderCapsule(client: ReturnType<typeof pickerClient>, open = true, isMac = false) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({
    connectionMode: "live",
    getClient: () => client as unknown as EmberhutApiClient,
    loadRuntimeDetails: vi.fn().mockResolvedValue(undefined),
    refreshRoomState: vi.fn().mockResolvedValue(undefined),
    runtimePopoverOpen: open,
  });
  render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <RuntimeCapsule roomId={1} isMac={isMac} />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return store;
}

const lastSelection = (client: ReturnType<typeof pickerClient>) => client.putPicker.mock.calls.at(-1)?.[1].selection;

describe("composer chip", () => {
  it("shows the selected instance's badge, the model's short name and its effort", async () => {
    renderCapsule(pickerClient(), false);
    const chip = screen.getByTestId("room-runtime-capsule");
    await waitFor(() => expect(chip).toHaveTextContent("Sonnet 4.5 · High"));
    expect(within(chip).getByTestId("provider-badge")).toHaveTextContent("PC");
  });

  it("falls back to the room's model name when the picker can't be loaded", async () => {
    const client = pickerClient(new Error("Not Found"));
    renderCapsule(client);
    expect(await screen.findByText("Couldn't load this room's models.")).toBeInTheDocument();
    expect(screen.getByTestId("room-runtime-capsule")).toHaveTextContent("Claude Sonnet 4.5");
    expect(screen.queryByTestId("model-picker")).not.toBeInTheDocument();
  });
});

describe("model picker", () => {
  it("renders the rail, the selected instance's models, the effort pane and the access modes from the page", async () => {
    renderCapsule(pickerClient());
    const picker = await screen.findByTestId("model-picker");
    const tabs = within(picker).getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("aria-label"))).toEqual([
      "Favorites",
      "Personal Claude · Home (PC)",
      "Team Max · Home (PC)",
      "Gemini (agy) · Home (PC)",
      "Server Claude · Server",
      "Laptop Claude · MacBook · Not signed in on MacBook",
    ]);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[5]).toHaveAttribute("data-off");
    // The coloured badge picks black or white text by contrast; the server's own has none.
    expect(within(tabs[1]!).getByTestId("provider-badge").style.backgroundColor).not.toBe("");
    expect(within(tabs[4]!).getByTestId("provider-badge").style.backgroundColor).toBe("");

    const options = within(picker).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Claude Opus 4.5Ctrl+1", "Claude Sonnet 4.5Ctrl+2", "Claude Haiku 4.5Ctrl+3"]);
    expect(options[1]).toHaveAttribute("aria-selected", "true");

    const effort = within(screen.getByTestId("model-options")).getByRole("radiogroup", { name: "Effort" });
    expect(
      within(effort)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["Low", "Medium", "High", "Extra high", "Max"]);
    expect(within(effort).getByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");

    const modes = screen.getByRole("radiogroup", { name: "Access mode" });
    expect(within(modes).getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
    const full = within(modes).getByRole("radio", { name: "Full access" });
    expect(full).toBeDisabled();
    expect(full).toHaveAttribute("title", "Above the owner's ceiling (Auto).");
    expect(modes).toHaveTextContent("Full access: Above the owner's ceiling (Auto). Proof approvals still apply.");
  });

  it("writes the room's selection when a model, an effort or a mode is picked", async () => {
    const client = pickerClient();
    renderCapsule(client);
    fireEvent.click(await screen.findByRole("option", { name: /Claude Opus 4.5/ }));
    await waitFor(() =>
      expect(lastSelection(client)).toEqual({
        instanceId: "primary",
        model: "claude-opus-4-5",
        options: [{ id: "effort", value: "high" }],
        mode: "auto",
      }),
    );

    fireEvent.click(screen.getByRole("radio", { name: "Max" }));
    await waitFor(() => expect(lastSelection(client)?.options).toEqual([{ id: "effort", value: "max" }]));

    fireEvent.click(screen.getByRole("radio", { name: "Ask first" }));
    await waitFor(() => expect(lastSelection(client)?.mode).toBe("supervised"));
    expect(client.putPicker).toHaveBeenCalledTimes(3);
  });

  it("shows an ACP agent's thinking levels and nothing for a model without options", async () => {
    const client = pickerClient();
    renderCapsule(client);
    fireEvent.click(await screen.findByRole("tab", { name: "Gemini (agy) · Home (PC)" }));
    fireEvent.mouseEnter(screen.getByRole("option", { name: /Gemini 2.5 Pro/ }).parentElement!);
    const levels = screen.getByRole("radiogroup", { name: "Thinking level" });
    expect(
      within(levels)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["Low", "Medium", "High"]);
    expect(within(levels).getByRole("radio", { name: "Medium" })).toHaveAttribute("aria-checked", "true");

    fireEvent.mouseEnter(screen.getByRole("option", { name: /Gemini 2.5 Flash/ }).parentElement!);
    expect(screen.getByTestId("model-options")).toHaveTextContent("Gemini 2.5 Flash takes no options.");

    fireEvent.click(screen.getByRole("radio", { name: "Auto-accept edits" }));
    await waitFor(() => expect(lastSelection(client)?.mode).toBe("auto-edits"));
  });

  it("picks the visible rows with Ctrl+1 to Ctrl+8 while open (Cmd on a Mac)", async () => {
    const client = pickerClient();
    renderCapsule(client, true, true);
    expect(await screen.findByRole("option", { name: /Claude Haiku 4.5/ })).toHaveTextContent("⌘3");
    fireEvent.keyDown(window, { key: "3", ctrlKey: true });
    expect(client.putPicker).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    await waitFor(() => expect(lastSelection(client)?.model).toBe("claude-haiku-4-5"));
    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(client.putPicker).toHaveBeenCalledTimes(1);
  });

  it("filters by search and lists favourites across instances, starring and unstarring them", async () => {
    const client = pickerClient();
    renderCapsule(client);
    fireEvent.change(await screen.findByRole("textbox", { name: "Search models" }), { target: { value: "hai" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Claude Haiku 4.5Ctrl+1"]);

    fireEvent.click(screen.getByRole("button", { name: "Star Claude Haiku 4.5" }));
    await waitFor(() =>
      expect(client.putPicker).toHaveBeenLastCalledWith(1, {
        favorites: [
          { instanceId: "primary", model: "claude-opus-4-5" },
          { instanceId: "acp", model: "gemini-2.5-pro" },
          { instanceId: "primary", model: "claude-haiku-4-5" },
        ],
      }),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Search models" }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    const rows = screen.getAllByRole("option");
    expect(rows.map((o) => o.textContent)).toEqual(["PCClaude Opus 4.5Ctrl+1", "GAGemini 2.5 ProCtrl+2", "PCClaude Haiku 4.5Ctrl+3"]);
    fireEvent.click(screen.getByRole("button", { name: "Unstar Gemini 2.5 Pro" }));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
  });

  it("keeps an unavailable instance's models from being picked", async () => {
    const client = pickerClient();
    renderCapsule(client);
    fireEvent.click(await screen.findByRole("tab", { name: /Laptop Claude/ }));
    expect(screen.getByTestId("model-picker")).toHaveTextContent("Not signed in on MacBook");
    for (const row of screen.getAllByRole("option")) expect(row).toBeDisabled();
  });
});

describe("picker store", () => {
  it("puts the page back and rethrows when the server refuses a change", async () => {
    const client = pickerClient();
    client.putPicker.mockRejectedValueOnce(new Error("Room not found"));
    const src = { client: client as unknown as EmberhutApiClient, preview: false };
    const Probe = () => <span data-testid="favs">{usePicker(src, 7)?.favorites.length ?? "none"}</span>;
    render(<Probe />);
    loadPicker(src, 7);
    await waitFor(() => expect(screen.getByTestId("favs")).toHaveTextContent("2"));
    expect(client.getPicker).toHaveBeenCalledWith(7);
    let refused: unknown;
    await act(() => changePicker(src, 7, { favorites: [] }).catch((err: unknown) => void (refused = err)));
    expect(refused).toEqual(new Error("Room not found"));
    expect(client.putPicker).toHaveBeenCalledWith(7, { favorites: [] });
    expect(screen.getByTestId("favs")).toHaveTextContent("2");
  });

  it("derives the chip, the model list and the reasoning option from the page", () => {
    const page = previewPickerPage();
    expect(pickedOf(page)).toMatchObject({ instance: { id: "primary" }, model: { shortName: "Sonnet 4.5" }, reasoning: "High" });
    expect(pickedOf({ ...page, selection: undefined })).toBeNull();
    expect(modelChoices(page).map((m) => m.value)).toEqual([
      "claude-opus-4-5",
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "gemini-2.5-pro",
      "gemini-2.5-flash",
    ]);
    expect(modelChoices(page, "MacBook")).toHaveLength(3);
    expect(reasoningOf(page.instances[2]!.models[0])?.label).toBe("Thinking level");
    expect(reasoningOf(page.instances[2]!.models[1])).toBeUndefined();
  });
});
