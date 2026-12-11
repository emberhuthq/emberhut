import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { ConnectScreen } from "./ConnectScreen.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const STOPPED_LOCAL = {
  available: true,
  running: false,
  url: null,
  port: 18990,
  binaryPath: "/opt/bin/opensecond-server",
  dataDir: "~/.local/share/opensecond/hut",
  logPath: "~/.local/state/opensecond/hut.log",
  keep: { whenClosed: false, atLogin: false },
  error: null,
};

const RUNNING_LOCAL = {
  ...STOPPED_LOCAL,
  running: true,
  url: "http://127.0.0.1:18990",
};

describe("ConnectScreen", () => {
  it("silently auto-starts the local server on mount, omits jargon, and hides remote server behind a collapsible disclosure", async () => {
    const onStartHut = vi.fn().mockResolvedValue(RUNNING_LOCAL);

    render(
      <ThemeProvider>
        <ToastProvider>
          <ConnectScreen
            initialServerUrl="http://127.0.0.1:18990"
            hutStatus={STOPPED_LOCAL}
            onStartHut={onStartHut}
            onStopHut={vi.fn().mockResolvedValue(STOPPED_LOCAL)}
            onMintLocalPairCode={vi.fn().mockResolvedValue("PAIR-2233")}
            onSaveSession={vi.fn().mockResolvedValue(undefined)}
            onConnected={vi.fn()}
            onNavigateRoute={vi.fn()}
          />
        </ToastProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(onStartHut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("connect-local-primary")).toHaveTextContent("Continue on this computer"));

    expect(screen.getByTestId("ember-mark")).toBeInTheDocument();
    expect(screen.queryByTestId("connect-remote-disclosure-panel")).toBeNull();
    expect(document.body.textContent ?? "").not.toMatch(/\bhut\b/i);

    const disclosureBtn = screen.getByTestId("connect-remote-disclosure-toggle");
    expect(disclosureBtn).toHaveTextContent("Connect to an existing or remote server");
    expect(disclosureBtn).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(disclosureBtn);
    expect(disclosureBtn).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByTestId("connect-remote-disclosure-panel");
    expect(panel).toBeInTheDocument();
    expect(screen.getByLabelText("Server address")).toBeInTheDocument();
    expect(screen.getByLabelText("Pairing code or link")).toBeInTheDocument();
  });

  it("connects in one click on this computer by minting a local pairing code and saving the session", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url).pathname === "/api/auth/pair") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, access: "tok-local-1", refresh: "ref-local-1", device: 7 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const onMintLocalPairCode = vi.fn().mockResolvedValue("ABCD-9876");
    const onSaveSession = vi.fn().mockResolvedValue(undefined);
    const onConnected = vi.fn();

    render(
      <ThemeProvider>
        <ToastProvider>
          <ConnectScreen
            initialServerUrl="http://127.0.0.1:18990"
            hutStatus={RUNNING_LOCAL}
            onStartHut={vi.fn().mockResolvedValue(RUNNING_LOCAL)}
            onStopHut={vi.fn().mockResolvedValue(STOPPED_LOCAL)}
            onMintLocalPairCode={onMintLocalPairCode}
            onSaveSession={onSaveSession}
            onConnected={onConnected}
            onNavigateRoute={vi.fn()}
          />
        </ToastProvider>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByTestId("connect-local-primary"));
    await waitFor(() => expect(onMintLocalPairCode).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSaveSession).toHaveBeenCalledTimes(1));
    expect(onConnected).toHaveBeenCalledWith(
      "http://127.0.0.1:18990",
      expect.objectContaining({
        serverUrl: "http://127.0.0.1:18990",
        accessToken: "tok-local-1",
      }),
    );
  });
});
