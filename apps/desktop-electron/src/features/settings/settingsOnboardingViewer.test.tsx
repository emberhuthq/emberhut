import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDeepLink } from "@/app/routes.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { FileViewerHost } from "@/features/fileViewer/FileViewerModal.tsx";
import { OnboardingFlow } from "@/features/onboarding/OnboardingFlow.tsx";
import { PREVIEW_SAMPLE_FILES } from "@/features/phase4PreviewData.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { SettingsPage } from "./SettingsPage.tsx";

afterEach(() => {
  cleanup();
});

const NOOP_HUT = {
  available: true,
  running: false,
  url: "http://127.0.0.1:18990",
  port: 18990,
  binaryPath: null,
  dataDir: "~/.local/share/emberhut/hut",
  logPath: "~/.local/state/emberhut/hut.log",
  keep: { whenClosed: false, atLogin: false },
  error: null,
};

function renderInApp(node: React.ReactNode, customize?: (store: ReturnType<typeof createWorkspaceStore>) => void) {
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

describe("Settings, Onboarding, File Viewer & Deep Links", () => {
  it("switches SettingsPage across Ember, Appearance, Devices/Logs, and Shortcuts", async () => {
    const { store } = renderInApp(
      <SettingsPage
        isMac={false}
        onStartHut={() => Promise.resolve({ ...NOOP_HUT, running: true })}
        onStopHut={() => Promise.resolve(NOOP_HUT)}
        onMintLocalPairCode={() => Promise.resolve("PAIR-1122")}
        onSyncServerTheme={vi.fn()}
      />,
    );

    expect(screen.getByTestId("settings-pane-ember")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Interrupt now"));
    expect(store.getState().busySendMode).toBe("interrupt");

    fireEvent.click(screen.getByTestId("settings-nav-appearance"));
    expect(screen.getByTestId("settings-pane-appearance")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("settings-nav-devices"));
    expect(screen.getByTestId("settings-pane-devices")).toBeInTheDocument();
    expect(screen.getByTestId("hut-logs-viewer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Generate pairing code/i }));
    expect(await screen.findByTestId("pairing-code-value")).toHaveTextContent("PAIR-1122");
    expect(screen.getByTestId("qr-matrix-svg")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("settings-nav-advanced"));
    expect(screen.getByTestId("settings-pane-advanced")).toBeInTheDocument();
    expect(screen.getByText("Open Spotlight command palette")).toBeInTheDocument();
  });

  it("advances OnboardingFlow across optional Account step + Steps 1-4 and finishes into Room 1", () => {
    const { store } = renderInApp(
      <OnboardingFlow
        onStartHut={() => Promise.resolve({ ...NOOP_HUT, running: true })}
        onMintLocalPairCode={() => Promise.resolve("PAIR-3344")}
        onSaveSession={() => Promise.resolve()}
        onSyncServerTheme={vi.fn()}
      />,
    );

    expect(screen.getByTestId("onboarding-step-account")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("onboarding-skip-account"));
    expect(screen.getByTestId("onboarding-step-1")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Step 2"));
    expect(screen.getByTestId("onboarding-step-2")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Configure later"));
    expect(screen.getByTestId("onboarding-step-3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Continue$/i }));
    expect(screen.getByTestId("onboarding-step-4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Say hello/i }));
    expect(store.getState().route).toEqual({ kind: "room", roomId: 1 });
  });

  it("renders FileViewerHost for image/code/executable-warning files and toggles modal <-> split pane", () => {
    renderInApp(
      <FileViewerHost>
        <div>workspace-child</div>
      </FileViewerHost>,
      (st) => {
        st.getState().openFileViewer(PREVIEW_SAMPLE_FILES[0]!, "modal");
      },
    );

    expect(screen.getByTestId("file-viewer-panel")).toBeInTheDocument();
    expect(screen.getByTestId("viewer-image-stage")).toBeInTheDocument();

    // Switch preview tab to shell script and verify program safety notice appears
    fireEvent.click(screen.getByText("deploy-bundle.sh"));
    expect(screen.getByText("Program guard")).toBeInTheDocument();

    // Toggle modal -> split pane
    fireEvent.click(screen.getByLabelText("Dock to split pane"));
    expect(screen.getByTestId("file-viewer-panel")).toBeInTheDocument();
  });

  it("parses all Phase 4 emberhut:// deep links cleanly", () => {
    expect(parseDeepLink("emberhut://projects")?.route).toEqual({ kind: "projects" });
    expect(parseDeepLink("emberhut://project/10")?.route).toEqual({ kind: "project", projectId: 10 });
    expect(parseDeepLink("emberhut://goals")?.route).toEqual({ kind: "goals" });
    expect(parseDeepLink("emberhut://goal/2")?.route).toEqual({ kind: "goal", goalId: 2 });
    expect(parseDeepLink("emberhut://people")?.route).toEqual({ kind: "people" });
    expect(parseDeepLink("emberhut://person/alex")?.route).toEqual({ kind: "person", personId: "alex" });
    expect(parseDeepLink("emberhut://report")?.route).toEqual({ kind: "report" });
    expect(parseDeepLink("emberhut://weekly")?.route).toEqual({ kind: "report" });
    expect(parseDeepLink("emberhut://machines")?.route).toEqual({ kind: "machines" });
    expect(parseDeepLink("emberhut://huts")?.route).toEqual({ kind: "machines" });
    expect(parseDeepLink("emberhut://environment/env-local")?.route).toEqual({ kind: "environment", environmentId: "env-local" });
    expect(parseDeepLink("emberhut://jobs")?.route).toEqual({ kind: "jobs" });
    expect(parseDeepLink("emberhut://working")?.route).toEqual({ kind: "jobs" });
    expect(parseDeepLink("emberhut://job/job-1")?.route).toEqual({ kind: "job", jobId: "job-1" });
    expect(parseDeepLink("emberhut://scheduled")?.route).toEqual({ kind: "scheduled" });
    expect(parseDeepLink("emberhut://node/4")?.route).toEqual({ kind: "nodeDetails", roomId: 4 });
    expect(parseDeepLink("emberhut://settings/devices")?.route).toEqual({ kind: "settings", pane: "devices" });
    expect(parseDeepLink("emberhut://calendar")?.route).toEqual({ kind: "calendar" });
    expect(parseDeepLink("emberhut://diary")?.route).toEqual({ kind: "diary" });
    expect(parseDeepLink("emberhut://note")?.route).toEqual({ kind: "note" });
    expect(parseDeepLink("emberhut://party/3")?.route).toEqual({ kind: "party", partyId: 3 });
    expect(parseDeepLink("emberhut://dark")?.route).toEqual({ kind: "dark" });
    expect(parseDeepLink("emberhut://browser")?.route).toEqual({ kind: "browser" });
    expect(parseDeepLink("emberhut://onboarding")?.route).toEqual({ kind: "onboarding" });
    expect(parseDeepLink("emberhut://connect")?.route).toEqual({ kind: "connect" });
    expect(parseDeepLink("emberhut://gallery")?.route).toEqual({ kind: "gallery" });
  });
});
