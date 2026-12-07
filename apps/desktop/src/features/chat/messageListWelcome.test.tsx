import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { MAIN_ROOM_STARTER_CHIPS, MessageList } from "./MessageList.tsx";

afterEach(() => {
  cleanup();
});

function baseProps(overrides: Partial<React.ComponentProps<typeof MessageList>> = {}): React.ComponentProps<typeof MessageList> {
  return {
    roomId: 1,
    roomName: "Emberhut",
    authorLabel: "Ember",
    messages: [],
    pinnedIds: new Set(),
    queued: [],
    liveTurn: null,
    failedSends: [],
    hasEarlier: false,
    loadingEarlier: false,
    jumpRequest: null,
    onClearJumpRequest: vi.fn(),
    onLoadEarlier: vi.fn().mockResolvedValue(undefined),
    onReply: vi.fn(),
    onJumpToMessage: vi.fn(),
    onPinToggle: vi.fn().mockResolvedValue(undefined),
    onRetryFailed: vi.fn(),
    onDismissFailed: vi.fn(),
    onOpenReport: vi.fn(),
    onOpenTrace: vi.fn(),
    onNavigate: vi.fn(),
    onOpenExternal: vi.fn(),
    onConnectHut: vi.fn(),
    isMac: false,
    ...overrides,
  };
}

describe("MessageList Main Room Day-0 welcome chips", () => {
  it("renders EmberMark and 4 clickable starter chips when Main Room has 0 messages and sends cleanly in preview mode", async () => {
    const store = createWorkspaceStore({ demoMode: "preview" });
    store.setState((cur) => ({
      ...cur,
      roomMessages: { ...cur.roomMessages, 1: [] },
      liveTurn: null,
    }));

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <MessageList {...baseProps({ connectionMode: "preview" })} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    const welcome = screen.getByTestId("main-room-welcome");
    expect(welcome).toBeInTheDocument();
    expect(screen.getByTestId("ember-mark")).toHaveAttribute("data-ember-variant", "welcome");

    const chips = welcome.querySelectorAll("[data-starter-chip]");
    expect(chips).toHaveLength(4);
    expect(MAIN_ROOM_STARTER_CHIPS).toHaveLength(4);

    const firstChip = MAIN_ROOM_STARTER_CHIPS[0]!;
    fireEvent.click(screen.getByTestId(`welcome-starter-chip-${firstChip.id}`));

    await waitFor(() => {
      const msgs = store.getState().roomMessages[1] ?? [];
      expect(msgs.some((m) => m.text === firstChip.prompt)).toBe(true);
    });
    store.getState().dispose();
  });

  it("populates the composer draft when clicking a starter chip offline and omits jargon", () => {
    const store = createWorkspaceStore({ demoMode: null });
    store.setState({ connectionMode: "offline" });

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <MessageList {...baseProps({ connectionMode: "offline" })} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    expect(document.body.textContent ?? "").not.toMatch(/\bhut\b/i);
    const secondChip = MAIN_ROOM_STARTER_CHIPS[1]!;
    fireEvent.click(screen.getByTestId(`welcome-starter-chip-${secondChip.id}`));
    expect(store.getState().drafts[1]).toBe(secondChip.prompt);
    store.getState().dispose();
  });

  it("renders standard EmptyState instead of Main Room starter chips for non-main project rooms", () => {
    const store = createWorkspaceStore({ demoMode: "preview" });

    render(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <MessageList {...baseProps({ roomId: 99, roomName: "Design Review", connectionMode: "preview" })} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );

    expect(screen.queryByTestId("main-room-welcome")).toBeNull();
    expect(screen.getByText("Design Review")).toBeInTheDocument();
    expect(screen.getByTestId("ember-mark")).toHaveAttribute("data-ember-variant", "compact");
    store.getState().dispose();
  });
});
