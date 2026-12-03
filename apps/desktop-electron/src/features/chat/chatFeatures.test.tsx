import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, ThemeProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { ChatRoomView } from "./ChatRoomView.tsx";
import { LivePlanDock } from "./LivePlanDock.tsx";
import { LiveTurnView } from "./LiveTurnView.tsx";
import { PinnedMessagesBar } from "./PinnedMessagesBar.tsx";
import { TextPacer, chronicleHeaderLabel } from "./pacer.ts";
import { normalizeQuoteExcerpt, readDomMessageSelection, REPLY_QUOTE_MAX } from "./quoteSelection.ts";
import { QueuedMessagesTray } from "./QueuedMessagesTray.tsx";
import { RuntimeCapsule } from "./RuntimeCapsule.tsx";
import type { EmberhutState } from "@/api/types.ts";

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

function renderWithProviders(ui: React.ReactNode, store = createWorkspaceStore({ demoMode: null })) {
  const result = render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>{ui}</WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return { ...result, store };
}

describe("TextPacer & Chronicle Spine heading", () => {
  it("smoothly paces text deltas and snaps immediately when reducedMotion is true", () => {
    const pacer = new TextPacer();
    const target = "Hello world from Emberhut streaming pacer!";
    pacer.sync(1, target, false);
    expect(pacer.visible()).toBe("");
    expect(pacer.isCatchingUp()).toBe(true);

    pacer.tick(16, false);
    expect(pacer.visible().length).toBeGreaterThan(0);
    expect(pacer.visible().length).toBeLessThan(target.length);

    pacer.sync(1, target, true);
    expect(pacer.visible()).toBe(target);
    expect(pacer.isCatchingUp()).toBe(false);
  });

  it("deduplicates generic working lines in favor of concrete thinking headings", () => {
    expect(chronicleHeaderLabel("Working…", "Auditing IPC handlers")).toBe("Auditing IPC handlers");
    expect(chronicleHeaderLabel("Running Vitest suite", "Auditing IPC handlers")).toBe("Running Vitest suite");
    expect(chronicleHeaderLabel(null, null)).toBe("Working…");
  });
});

describe("Native DOM text-selection quoting", () => {
  it("normalizes excerpts and caps cleanly at 1000 characters", () => {
    expect(normalizeQuoteExcerpt("   \n\t  ")).toBeNull();
    expect(normalizeQuoteExcerpt("  selected phrase  ")).toBe("selected phrase");
    const longText = "a".repeat(REPLY_QUOTE_MAX + 50);
    expect(normalizeQuoteExcerpt(longText)?.length).toBe(REPLY_QUOTE_MAX);
  });

  it("extracts selection inside a single message bubble and ignores cross-bubble spans", () => {
    const container = document.createElement("div");
    const m1 = document.createElement("div");
    m1.dataset.messageId = "102";
    m1.textContent = "Highlighted clause inside bubble one.";
    const m2 = document.createElement("div");
    m2.dataset.messageId = "103";
    m2.textContent = "Different bubble two.";
    container.append(m1, m2);
    document.body.appendChild(container);

    const range = document.createRange();
    range.setStart(m1.firstChild!, 0);
    range.setEnd(m1.firstChild!, 18);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const single = readDomMessageSelection(container);
    expect(single?.messageId).toBe(102);
    expect(single?.excerpt).toBe("Highlighted clause");

    const cross = document.createRange();
    cross.setStart(m1.firstChild!, 0);
    cross.setEnd(m2.firstChild!, 5);
    sel.removeAllRanges();
    sel.addRange(cross);
    expect(readDomMessageSelection(container)).toBeNull();

    container.remove();
  });
});

describe("Flagship Chat UI surfaces", () => {
  it("renders Chronicle Spine drawer, Subagent cards, and collapsible Plan Dock", () => {
    render(
      <ThemeProvider initialReducedMotion={true}>
        <div>
          <LiveTurnView
            onOpenLink={vi.fn()}
            live={{
              turn: 5,
              doing: "Thinking…",
              thinkingHeading: "Verifying SSE handoff",
              thinking: "Reviewing authoritative handoff across rooms.",
              text: "All invariants verified cleanly.",
              startedAt: new Date(Date.now() - 10_000).toISOString(),
              groups: [{ id: "g1", kind: "read", summary: "Read 2 files", status: "done", count: 2 }],
              subagents: [
                {
                  id: "s1",
                  role: "API Reviewer",
                  model: "claude-sonnet",
                  status: "running",
                  currentStep: "Inspecting openapi.json",
                  toolCount: 3,
                },
              ],
            }}
          />
          <LivePlanDock
            items={[
              { id: "1", title: "Wire API client", status: "done" },
              { id: "2", title: "Verify UI parity", status: "in_progress", activeLabel: "Testing Chronicle Spine" },
            ]}
          />
        </div>
      </ThemeProvider>,
    );

    expect(screen.getByText("Verifying SSE handoff")).toBeInTheDocument();
    expect(screen.getByText("API Reviewer")).toBeInTheDocument();
    expect(screen.getByText("All invariants verified cleanly.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /1 groups/i }));
    expect(screen.getByTestId("chronicle-spine-drawer")).toBeInTheDocument();
    expect(screen.getByText("Read 2 files")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Turn plan: 1 of 2 done/i }));
    expect(screen.getByText("Wire API client")).toBeInTheDocument();
  });

  it("renders PinnedMessagesBar popover with Jump and optimistic Unpin rollback on failure", async () => {
    const onJump = vi.fn();
    const onUnpin = vi.fn(() => Promise.reject(new Error("Network offline")));

    render(
      <ThemeProvider>
        <ToastProvider>
          <PinnedMessagesBar
            roomId={1}
            pinned={[
              {
                id: 102,
                mine: false,
                at: "2026-12-03T06:00:00Z",
                pinnedAt: "2026-12-03T06:01:00Z",
                text: "Deploy checklist verified",
              },
            ]}
            onJumpToMessage={onJump}
            onUnpinMessage={onUnpin}
          />
        </ToastProvider>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /View 1 pinned message/i }));
    const popover = screen.getByTestId("pinned-messages-popover");
    expect(popover).toBeInTheDocument();
    fireEvent.click(popover.querySelector("button")!);
    expect(onJump).toHaveBeenCalledWith(102);

    fireEvent.click(screen.getByRole("button", { name: /View 1 pinned message/i }));
    fireEvent.click(screen.getByRole("button", { name: /Unpin/i }));
    expect(onUnpin).toHaveBeenCalledWith(102);
    await waitFor(() => {
      expect(screen.getByText("Could not unpin message")).toBeInTheDocument();
    });
  });

  it("supports QueuedMessagesTray Run now / Cancel and Composer Queue-vs-Interrupt toggle", async () => {
    const store = createWorkspaceStore({ demoMode: "queue" });
    renderWithProviders(<ChatRoomView roomId={1} isMac={false} onOpenExternal={vi.fn()} />, store);

    expect(screen.getByTestId("queued-messages-tray")).toBeInTheDocument();
    expect(screen.getByTestId("stop-turn-button")).toBeInTheDocument();
    expect(screen.queryByTestId("send-message-button")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Check status next" } });
    expect(screen.getByTestId("send-message-button")).toHaveAttribute("aria-label", "Queue");
    expect(screen.getByTestId("stop-turn-button")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("busy-send-mode-toggle"));
    await waitFor(() => {
      expect(screen.getByTestId("send-message-button")).toHaveAttribute("aria-label", "Interrupt & send");
    });

    const cancelButtons = screen.getAllByRole("button", { name: /Cancel queued message/i });
    fireEvent.click(cancelButtons[0]!);
    await waitFor(() => {
      expect(store.getState().queuedByRoom[1]).toHaveLength(1);
    });

    const runNowBtn = screen.getByRole("button", { name: /Run now/i });
    fireEvent.click(runNowBtn);
    await waitFor(() => {
      expect(store.getState().queuedByRoom[1]).toHaveLength(0);
    });
  });

  it("opens HTML report side-by-side inside sandboxed iframe SplitPane", async () => {
    const store = createWorkspaceStore({ demoMode: null });
    renderWithProviders(<ChatRoomView roomId={1} isMac={false} onOpenExternal={vi.fn()} />, store);

    fireEvent.click(screen.getByRole("button", { name: /Electron \+ Rust Hut Runtime Profile/i }));
    await waitFor(() => {
      expect(screen.getByTestId("report-panel")).toBeInTheDocument();
    });
    const iframe = screen.getByTitle("Electron + Rust Hut Runtime Profile");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");

    fireEvent.click(screen.getByRole("button", { name: /Close report/i }));
    expect(screen.queryByTestId("report-panel")).not.toBeInTheDocument();
  });

  it("shows quota micro-bars ONLY for usage-backed providers and never synthetic bars on Gemini", () => {
    const store = createWorkspaceStore({ demoMode: null });
    const baseState: EmberhutState = store.getState().state!;
    store.setState({
      state: {
        ...baseState,
        emberModel: { provider: "gemini", model: "gemini-2.5-pro", label: "Gemini 2.5 Pro", own: false, available: true },
        roomAccount: {
          provider: "gemini",
          mode: "providerManaged",
          own: false,
          label: "Gemini ACP",
          available: true,
          providerInfo: { kind: "gemini", label: "Gemini ACP", status: "connected", supportsUsage: false },
        },
      },
    });
    const { rerender } = renderWithProviders(<RuntimeCapsule roomId={1} isMac={false} variant="inline" />, store);
    expect(screen.queryByTestId("runtime-micro-meters")).not.toBeInTheDocument();

    store.setState({
      state: {
        ...baseState,
        emberModel: { provider: "claude", model: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", own: true, available: true },
        roomAccount: {
          provider: "claude",
          mode: "auto",
          own: false,
          label: "Work Account",
          available: true,
          used5h: 34,
          used7d: 48,
          providerInfo: { kind: "claude", label: "Claude Max", status: "connected", supportsUsage: true },
        },
      },
    });
    rerender(
      <ThemeProvider>
        <ToastProvider>
          <WorkspaceStoreProvider value={store}>
            <RuntimeCapsule roomId={1} isMac={false} variant="inline" />
          </WorkspaceStoreProvider>
        </ToastProvider>
      </ThemeProvider>,
    );
    expect(screen.getByTestId("runtime-micro-meters")).toBeInTheDocument();
    expect(screen.getByTestId("runtime-capsule-own")).toBeInTheDocument();
  });
});

describe("QueuedMessagesTray standalone", () => {
  it("calls callbacks cleanly for FIFO items", () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn().mockResolvedValue(undefined);
    render(
      <ThemeProvider>
        <ToastProvider>
          <QueuedMessagesTray
            queued={[{ id: 7, text: "Verify queue item", at: "2026-12-03T06:00:00Z" }]}
            onRunNow={onRun}
            onCancel={onCancel}
          />
        </ToastProvider>
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Run now/i }));
    expect(onRun).toHaveBeenCalledWith(7);
  });

  it("performs authoritative SSE v3 turn handoff cleanly with zero duplicate bubble and clears Stop button", async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      'event: delta\ndata: {"turn":21,"seq":1,"start":true,"text":"Streaming reply..."}\n\n',
      'event: chat_message\ndata: {"turn":21,"message":{"id":777,"mine":false,"text":"Committed reply.","time":"Now"}}\n\n',
      'event: turn_end\ndata: {"turn":21,"seq":2,"reason":"replied","messageId":777}\n\n',
    ].join("");

    const store = createWorkspaceStore({
      demoMode: null,
      fetchImpl: (input) => {
        const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
        if (u.pathname === "/api/state") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                on: true,
                busy: false,
                unread: false,
                pending: 0,
                room: 1,
                rooms: [{ id: 1, name: "Emberhut", unread: 0, needs: 0, busy: false, active: true }],
                chat: [{ id: 777, mine: false, text: "Committed reply.", time: "Now" }],
                earlier: false,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (u.pathname === "/api/live") {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(ssePayload));
              controller.close();
            },
          });
          return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
        }
        if (u.pathname === "/api/theme") {
          return Promise.resolve(new Response(JSON.stringify({ error: "skip" }), { status: 404 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
        );
      },
    });

    renderWithProviders(<ChatRoomView roomId={1} isMac={false} onOpenExternal={vi.fn()} />, store);
    await store.getState().connect({ primaryUrl: "http://127.0.0.1:18990" });

    await waitFor(() => {
      const msgs = store.getState().roomMessages[1] ?? [];
      expect(msgs.filter((m) => m.id === 777)).toHaveLength(1);
    });
    expect(store.getState().liveTurn).toBeNull();
    expect(screen.queryByTestId("streaming-bubble")).not.toBeInTheDocument();
    expect(screen.queryByTestId("stop-turn-button")).not.toBeInTheDocument();
    store.getState().dispose();
  });
});
