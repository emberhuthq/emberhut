import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { BrowserPage } from "@/features/browser/BrowserPage.tsx";
import { DarkRoomPage } from "@/features/darkRoom/DarkRoomPage.tsx";
import { DiaryPage } from "@/features/diary/DiaryPage.tsx";
import { PartyPage } from "@/features/party/PartyPage.tsx";
import { QuickNoteModal } from "@/features/quickNote/QuickNoteModal.tsx";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { CalendarPage } from "./CalendarPage.tsx";

beforeAll(() => {
  if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => undefined;
  }
});

afterEach(() => {
  cleanup();
});

function renderWithWorkspace(node: React.ReactNode, customize?: (store: ReturnType<typeof createWorkspaceStore>) => void) {
  const store = createWorkspaceStore({ demoMode: "preview" });
  customize?.(store);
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

describe("Calendar, Diary, QuickNote, Party, DarkRoom & Browser views", () => {
  it("renders CalendarPage with conflict badge and opens Add Event dialog", () => {
    renderWithWorkspace(<CalendarPage />);
    expect(screen.getByTestId("calendar-page")).toBeInTheDocument();
    expect(screen.getByText(/Desktop Parity Freeze Window/i)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /^Add$/i })[0]!);
    expect(screen.getByText("Add Calendar Event")).toBeInTheDocument();
  });

  it("renders DiaryPage daily notes stream and QuickNoteModal capture dialog", () => {
    renderWithWorkspace(<DiaryPage />);
    expect(screen.getByTestId("diary-page")).toBeInTheDocument();
    cleanup();

    const { store } = renderWithWorkspace(<QuickNoteModal />, (st) => {
      st.getState().setQuickNoteOpen(true);
    });
    expect(screen.getByText("Quick note")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /^Close$/i })[0]!);
    expect(store.getState().quickNoteOpen).toBe(false);
  });

  it("renders PartyPage conversation list and opens PartyRoomView transcript", () => {
    renderWithWorkspace(<PartyPage />);
    expect(screen.getByTestId("party-page")).toBeInTheDocument();
    const rowButton = screen.getByTestId("party-row-1").querySelector("button");
    expect(rowButton).not.toBeNull();
    fireEvent.click(rowButton!);
    expect(screen.getByTestId("party-room-view")).toBeInTheDocument();
  });

  it("renders DarkRoomPage and toggles distraction-free Zen mode", () => {
    renderWithWorkspace(<DarkRoomPage />);
    const root = screen.getByTestId("dark-room-page");
    expect(root.getAttribute("data-zen")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Enter Zen mode/i }));
    expect(root.getAttribute("data-zen")).toBe("true");
  });

  it("renders BrowserPage URL bar and agent takeover/handback transition", () => {
    renderWithWorkspace(<BrowserPage />);
    expect(screen.getByTestId("browser-page")).toBeInTheDocument();
    const takeOver = screen.getByTestId("browser-takeover-btn");
    fireEvent.click(takeOver);
    expect(screen.getByTestId("browser-handback-btn")).toBeInTheDocument();
  });
});
