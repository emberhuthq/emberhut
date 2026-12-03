import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RoomContextUsage } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { ContextIndicator } from "./ContextIndicator.tsx";
import { clampContextPercent, contextSeverity, formatCompactedLabel, formatTokenCount, hasDisplayableContext } from "./contextFormat.ts";

afterEach(() => {
  cleanup();
});

function renderIndicator(roomId = 1, customize?: (store: ReturnType<typeof createWorkspaceStore>) => void) {
  const store = createWorkspaceStore({ demoMode: null });
  customize?.(store);
  const view = render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <ContextIndicator roomId={roomId} />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...view, store };
}

describe("contextFormat utilities", () => {
  it("formats token counts across small, thousands, rounding boundary, and millions", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(850)).toBe("850");
    expect(formatTokenCount(14_388)).toBe("14.4k");
    expect(formatTokenCount(48_000)).toBe("48k");
    expect(formatTokenCount(120_400)).toBe("120k");
    expect(formatTokenCount(999_950)).toBe("1M");
    expect(formatTokenCount(1_000_000)).toBe("1M");
    expect(formatTokenCount(1_250_000)).toBe("1.3M");
  });

  it("clamps percent, derives severity, validates displayability, and formats compacted timestamps", () => {
    expect(clampContextPercent(-5)).toBe(0);
    expect(clampContextPercent(42.6)).toBe(43);
    expect(clampContextPercent(120)).toBe(100);

    expect(contextSeverity(40)).toBe("normal");
    expect(contextSeverity(75)).toBe("warning");
    expect(contextSeverity(90)).toBe("danger");

    expect(hasDisplayableContext(null)).toBe(false);
    expect(
      hasDisplayableContext({
        usedTokens: 0,
        maxTokens: 0,
        percent: 0,
        estimated: true,
        updatedAt: "2026-12-03T12:00:00Z",
      }),
    ).toBe(false);
    expect(
      hasDisplayableContext({
        usedTokens: 1_000,
        maxTokens: 200_000,
        percent: 1,
        estimated: false,
        updatedAt: "2026-12-03T12:00:00Z",
      }),
    ).toBe(true);

    const baseMs = Date.parse("2026-12-03T12:00:00Z");
    expect(formatCompactedLabel(null, baseMs)).toBeNull();
    expect(formatCompactedLabel("2026-12-03T11:59:30Z", baseMs)).toBe("just now");
    expect(formatCompactedLabel("2026-12-03T11:55:00Z", baseMs)).toBe("5m ago");
    expect(formatCompactedLabel("2026-12-03T09:00:00Z", baseMs)).toBe("3h ago");
    expect(formatCompactedLabel("2026-12-01T12:00:00Z", baseMs)).toBe("2d ago");
    expect(formatCompactedLabel("2026-11-20T12:00:00Z", baseMs)).toBe("2026-11-20");
  });
});

describe("ContextIndicator component & store sync", () => {
  it("stays hidden when no context is available or showContextIndicator is false", () => {
    const { rerender, store } = renderIndicator(1, (s) => {
      s.setState({ roomContextByRoom: {}, showContextIndicator: true, state: null });
    });
    expect(screen.queryByTestId("context-indicator-trigger")).toBeNull();

    const sample: RoomContextUsage = {
      usedTokens: 25_000,
      maxTokens: 200_000,
      percent: 13,
      estimated: false,
      updatedAt: "2026-12-03T12:00:00Z",
    };
    act(() => {
      store.getState().applyRoomContextEvent({ room: 1, context: sample });
    });
    expect(screen.getByTestId("context-indicator-trigger")).toHaveTextContent("13%");

    act(() => {
      store.setState({ showContextIndicator: false });
    });
    expect(screen.queryByTestId("context-indicator-trigger")).toBeNull();

    act(() => {
      store.setState({ showContextIndicator: true });
      store.getState().applyRoomContextEvent({ room: 1, context: null });
    });
    rerender(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <ContextIndicator roomId={1} />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByTestId("context-indicator-trigger")).toBeNull();
  });

  it("opens detail popover with token breakdown, estimated badge, warning banner, and hide action", async () => {
    const highUsage: RoomContextUsage = {
      usedTokens: 170_000,
      maxTokens: 200_000,
      percent: 85,
      inputTokens: 12_000,
      cacheReadTokens: 150_000,
      cacheWriteTokens: 8_000,
      model: "claude-sonnet-4-6",
      estimated: true,
      compactedAt: new Date(Date.now() - 120_000).toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const { store } = renderIndicator(1, (s) => {
      s.setState({
        showContextIndicator: true,
        roomContextByRoom: { 1: highUsage },
      });
    });

    const trigger = screen.getByTestId("context-indicator-trigger");
    expect(trigger).toHaveTextContent("85%");
    expect(trigger).toHaveAttribute("aria-label", "Context window 85% used, 170k of 200k tokens");

    fireEvent.click(trigger);
    const popover = screen.getByTestId("context-indicator-popover");
    expect(popover).toHaveTextContent("170k / 200k tokens");
    expect(popover).toHaveTextContent("Estimated");
    expect(popover).toHaveTextContent("Input");
    expect(popover).toHaveTextContent("12k");
    expect(popover).toHaveTextContent("Cache read");
    expect(popover).toHaveTextContent("150k");
    expect(popover).toHaveTextContent("Cache write");
    expect(popover).toHaveTextContent("8k");
    expect(popover).toHaveTextContent("claude-sonnet-4-6");
    expect(popover).toHaveTextContent("2m ago");
    expect(popover).toHaveTextContent("Approaching context limit");

    fireEvent.click(screen.getByTestId("context-indicator-hide"));
    await waitFor(() => {
      expect(store.getState().showContextIndicator).toBe(false);
    });
    expect(screen.queryByTestId("context-indicator-trigger")).toBeNull();
  });
});
