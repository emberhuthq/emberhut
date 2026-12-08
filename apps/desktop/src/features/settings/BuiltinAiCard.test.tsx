import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmberhutApiClient } from "@/api/client.ts";
import type { BuiltinAiMode, BuiltinAiView } from "@/api/types.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { BuiltinAiCard } from "./BuiltinAiCard.tsx";
import { BUILTIN_AI_CARD_ID, requestBuiltinAiReveal } from "./builtinAiReveal.ts";

function view(mode: BuiltinAiMode = "ember_lite", extra: Partial<BuiltinAiView> = {}): BuiltinAiView {
  return {
    mode,
    inEffect: mode,
    liteUrl: "https://lite.emberhut.com/v1/chat/completions",
    signedIn: true,
    localReady: true,
    customUrl: null,
    customModel: null,
    customKeySaved: false,
    setByServer: false,
    ...extra,
  };
}

function renderWith(client: Partial<EmberhutApiClient> | null, connectionMode: "live" | "preview" = "live") {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({ connectionMode, getClient: () => client as unknown as EmberhutApiClient });
  render(
    <WorkspaceStoreProvider value={store}>
      <BuiltinAiCard />
    </WorkspaceStoreProvider>,
  );
}

afterEach(() => cleanup());

describe("BuiltinAiCard", () => {
  it("shows the copy and switches mode in one click", async () => {
    const getBuiltinAi = vi.fn().mockResolvedValue(view());
    const setBuiltinAi = vi.fn().mockResolvedValue(view("off"));
    renderWith({ getBuiltinAi, setBuiltinAi });

    const off = await screen.findByRole("radio", { name: /Manual only \(Off\)/ });
    const card = screen.getByTestId("settings-builtin-ai-card");
    expect(card).toHaveAttribute("id", BUILTIN_AI_CARD_ID);
    expect(card).toHaveTextContent("Built-in AI & Privacy");
    expect(card).toHaveTextContent("Choose how Emberhut's built-in services (Focus, Memory, Guided Setup) run.");
    expect(screen.getByRole("radio", { name: /Ember Lite.*Default/ })).toHaveAttribute("aria-checked", "true");
    expect(card).toHaveTextContent("Any OpenAI-compatible address, with a model and an optional key.");
    expect(card.textContent?.toLowerCase()).not.toContain("hut ");

    fireEvent.click(off);
    await waitFor(() => expect(setBuiltinAi).toHaveBeenCalledWith({ mode: "off" }));
    await waitFor(() => expect(off).toHaveAttribute("aria-checked", "true"));
  });

  it("shows the hint when what runs differs from the choice", async () => {
    renderWith({ getBuiltinAi: vi.fn().mockResolvedValue(view("ember_lite", { inEffect: "off", hint: "Sign in to use Ember Lite" })) });
    expect(await screen.findByTestId("builtin-ai-hint")).toHaveTextContent("Sign in to use Ember Lite");
  });

  it("shows the custom form only for Your own model and saves the key write-only", async () => {
    const getBuiltinAi = vi.fn().mockResolvedValue(view());
    const setBuiltinAi = vi
      .fn()
      .mockImplementation(({ mode }: { mode: BuiltinAiMode }) =>
        Promise.resolve(
          mode === "custom"
            ? view("custom", { customUrl: "https://models.example/v1", customModel: "small-reader", customKeySaved: true })
            : view(mode),
        ),
      );
    renderWith({ getBuiltinAi, setBuiltinAi });

    await screen.findByRole("radiogroup", { name: "Built-in AI" });
    expect(screen.queryByTestId("builtin-ai-custom-form")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Local on this device/ }));
    await waitFor(() => expect(screen.getByRole("radio", { name: /Local on this device/ })).toHaveAttribute("aria-checked", "true"));
    expect(screen.queryByTestId("builtin-ai-custom-form")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /Your own model/ }));
    expect(screen.getByTestId("builtin-ai-custom-form")).toBeInTheDocument();
    expect(setBuiltinAi).not.toHaveBeenCalledWith(expect.objectContaining({ mode: "custom" }));

    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "https://models.example/v1" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "small-reader" } });
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(setBuiltinAi).toHaveBeenLastCalledWith({
        mode: "custom",
        customUrl: "https://models.example/v1",
        customModel: "small-reader",
        customKey: "secret",
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("Key")).toHaveValue(""));
    expect(screen.getByLabelText("Key")).toHaveAttribute("placeholder", "Saved. Leave blank to keep it");

    fireEvent.click(screen.getByRole("radio", { name: /Ember Lite/ }));
    await waitFor(() => expect(screen.queryByTestId("builtin-ai-custom-form")).not.toBeInTheDocument());
  });

  it("runs Test and shows the result message, green or red", async () => {
    const testBuiltinAi = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, mode: "ember_lite", message: "Ember Lite read a sample message in 840 ms.", latencyMs: 840 })
      .mockResolvedValueOnce({ ok: false, mode: "ember_lite", message: "Ember Lite didn't answer. Check that you're signed in." });
    renderWith({ getBuiltinAi: vi.fn().mockResolvedValue(view()), testBuiltinAi });

    await screen.findByRole("radiogroup");
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Ember Lite read a sample message in 840 ms.")).toBeInTheDocument();
    expect(testBuiltinAi).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole("status").className).toContain("--eh-success");

    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Ember Lite didn't answer. Check that you're signed in.")).toBeInTheDocument();
    expect(screen.getByRole("status").className).toContain("--eh-danger-text");
  });

  it("locks the choices when the server set them at start", async () => {
    renderWith({ getBuiltinAi: vi.fn().mockResolvedValue(view("ember_lite", { setByServer: true })) });
    expect(await screen.findByRole("radio", { name: /Local on this device/ })).toBeDisabled();
  });

  it("answers from preview data without a server and glows when revealed", async () => {
    requestBuiltinAiReveal();
    renderWith(null, "preview");
    await screen.findByRole("radiogroup");
    expect(screen.getByTestId("settings-builtin-ai-card").className).toContain("ring-2");
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("Ember Lite read a sample message in 840 ms.")).toBeInTheDocument();
  });
});
