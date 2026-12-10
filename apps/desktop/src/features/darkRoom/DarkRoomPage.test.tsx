import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { DarkRoomPage } from "./DarkRoomPage.tsx";

beforeAll(() => {
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => undefined;
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderPreviewDarkRoom() {
  const store = createWorkspaceStore({ demoMode: "preview" });
  return render(
    <ThemeProvider initialAppearance="light">
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <DarkRoomPage />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
}

function sendPreviewMessage(text: string) {
  fireEvent.change(screen.getByPlaceholderText("Message off the record…"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send off-the-record message" }));
}

describe("DarkRoomPage timers", () => {
  it("answers a preview message once its reply timer fires", () => {
    vi.useFakeTimers();
    renderPreviewDarkRoom();
    sendPreviewMessage("Timer check");
    expect(screen.getByTestId("dark-room-activity-loader")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByTestId("dark-room-activity-loader")).not.toBeInTheDocument();
    expect(screen.getByText(/Off-the-record note on "Timer check"/)).toBeInTheDocument();
  });

  it("clears its pending reply timer when it unmounts", () => {
    vi.useFakeTimers();
    const { unmount } = renderPreviewDarkRoom();
    const before = vi.getTimerCount();
    sendPreviewMessage("Leave before the reply");
    expect(vi.getTimerCount()).toBe(before + 1);

    unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(before);
  });

  it("drops the Copied mark after a moment and cancels that timer when it unmounts", () => {
    vi.useFakeTimers();
    const { unmount } = renderPreviewDarkRoom();
    const copy = screen.getAllByRole("button", { name: "Copy response" })[0]!;
    fireEvent.click(copy);
    expect(copy.querySelector('[data-icon-name="check"]')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(copy.querySelector('[data-icon-name="copy"]')).not.toBeNull();

    const before = vi.getTimerCount();
    fireEvent.click(copy);
    expect(vi.getTimerCount()).toBe(before + 1);
    unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(before);
  });
});

describe("DarkRoomPage overlays", () => {
  it("keeps Zen mode's buttons out of the header's drag region and its confirm dialog on the page's dark theme", () => {
    renderPreviewDarkRoom();
    const page = screen.getByTestId("dark-room-page");
    fireEvent.click(screen.getByRole("button", { name: "Enter Zen mode" }));
    expect(page).toHaveClass("fixed");
    expect(page).not.toHaveClass("eh-no-drag");
    expect(screen.getByRole("button", { name: "Exit Zen mode" }).closest(".eh-no-drag")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    const overlay = screen.getByRole("dialog", { name: "Clear the Dark room?" }).parentElement!;
    expect(page.style.getPropertyValue("--eh-bg")).not.toBe("");
    expect(overlay.style.getPropertyValue("--eh-bg")).toBe(page.style.getPropertyValue("--eh-bg"));
  });
});
