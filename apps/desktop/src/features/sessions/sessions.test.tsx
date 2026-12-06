import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { SessionDetailPage } from "./SessionDetailPage.tsx";
import { SessionsPage } from "./SessionsPage.tsx";
import { createInitialSessionState, decodeSessionLiveEvent, reduceSessionStream } from "./sessionStream.ts";

afterEach(() => {
  cleanup();
});

function renderWithProviders(ui: ReactNode, store = createWorkspaceStore({ demoMode: null })) {
  const result = render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>{ui}</WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...result, store };
}

describe("Session SSE event decoder & stream reducer", () => {
  it("decodes head, step, delta, think, and tokens events cleanly and hands off without duplicate text", () => {
    const headEvt = decodeSessionLiveEvent(
      "message",
      JSON.stringify({ type: "head", session: { id: "r-1", title: "Live fix", status: "running", running: true } }),
    );
    const thinkEvt = decodeSessionLiveEvent("think", JSON.stringify({ turn: "t1", text: "Checking failing test", start: true }));
    const delta1 = decodeSessionLiveEvent("delta", JSON.stringify({ turn: "t1", text: "Found ", start: true }));
    const delta2 = decodeSessionLiveEvent("delta", JSON.stringify({ turn: "t1", text: "root cause." }));
    const tokEvt = decodeSessionLiveEvent("tokens", JSON.stringify({ turn: "t1", tokens: 950 }));
    const stepEvt = decodeSessionLiveEvent(
      "step",
      JSON.stringify({ step: { seq: 1, turn: "t1", at: "2026-12-03T08:00:00Z", kind: "assistant", text: "Found root cause." } }),
    );

    let st = createInitialSessionState(null, []);
    if (headEvt) st = reduceSessionStream(st, headEvt);
    if (thinkEvt) st = reduceSessionStream(st, thinkEvt);
    if (delta1) st = reduceSessionStream(st, delta1);
    if (delta2) st = reduceSessionStream(st, delta2);
    if (tokEvt) st = reduceSessionStream(st, tokEvt);

    expect(st.thinkingText).toBe("Checking failing test");
    expect(st.streamingText).toBe("Found root cause.");
    expect(st.tokens).toBe(950);

    // Authoritative step arrival clears transient streaming & thinking buffers
    if (stepEvt) st = reduceSessionStream(st, stepEvt);
    expect(st.steps).toHaveLength(1);
    expect(st.streamingText).toBe("");
    expect(st.thinkingText).toBe("");
  });
});

describe("SessionsPage & SessionDetailPage UI", () => {
  it("filters direct vs task sessions and opens New Session dialog", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<SessionsPage isMac={false} />, store);

    expect(screen.getByTestId("session-card-r-demo01")).toBeInTheDocument();
    expect(screen.getByTestId("session-card-r-demo02")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Direct" }));
    expect(screen.queryByTestId("session-card-r-demo01")).not.toBeInTheDocument();
    expect(screen.getByTestId("session-card-r-demo02")).toBeInTheDocument();

    // Launch New Session dialog
    fireEvent.click(screen.getByRole("button", { name: /New session/i }));
    const promptBox = await screen.findByLabelText("Initial instruction");
    fireEvent.change(promptBox, { target: { value: "Verify electron sidecar probe" } });
    fireEvent.click(screen.getByRole("button", { name: /Start session/i }));

    await waitFor(() => {
      expect(store.getState().route.kind).toBe("session");
    });
  });

  it("renders tool diffs, todo steps, subagent filters, interrupt, and sends messages in SessionDetailPage", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<SessionDetailPage sessionId="r-demo01" isMac={false} onOpenExternal={() => undefined} />, store);

    expect(screen.getByTestId("session-detail-r-demo01")).toBeInTheDocument();
    expect(screen.getByTestId("session-tool-2")).toBeInTheDocument();
    expect(screen.getAllByText(/RouteOutlet\.tsx/).length).toBeGreaterThan(0);

    const todoLoader = screen.getByTestId("session-tool-todo-loader");
    expect(todoLoader).toHaveTextContent("Verifying SSE delta handoff");
    expect(todoLoader.querySelector(".animate-spin")).toBeNull();

    const activeLoader = screen.getByTestId("session-active-loader");
    expect(activeLoader).toHaveTextContent("Checking diff rendering and tool execution cards");

    // Send a new message in preview session
    const input = screen.getByLabelText("Send message to session");
    fireEvent.change(input, { target: { value: "Run Playwright contrast check next" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByText("Run Playwright contrast check next")).toBeInTheDocument();
    });

    // Interrupt running session
    fireEvent.click(screen.getByRole("button", { name: /Interrupt/i }));
    expect(screen.getByText("interrupted")).toBeInTheDocument();
    expect(screen.queryByTestId("session-active-loader")).toBeNull();

    // 1-click navigation to parent Task Thread from SessionDetailPage
    fireEvent.click(screen.getByTestId("session-open-task-thread"));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 204 });
  });

  it("navigates from SessionsPage task badges and Task thread button to the parent Task Thread", () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<SessionsPage isMac={false} />, store);

    fireEvent.click(screen.getByTestId("session-parent-task-r-demo01-204"));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 204 });

    store.getState().navigate({ kind: "sessions" });
    fireEvent.click(within(screen.getByTestId("session-card-r-demo01")).getByRole("button", { name: /^Task thread$/i }));
    expect(store.getState().route).toEqual({ kind: "task", taskId: 204 });
  });
});
