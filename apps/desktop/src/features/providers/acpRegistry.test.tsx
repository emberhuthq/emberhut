import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenSecondApiClient } from "@/api/client.ts";
import { OpenSecondApiClient as RealApiClient } from "@/api/client.ts";
import type { AcpRegistryAgent, Approval, RegistryInstallRequest, RegistryUpdateRequest } from "@/api/types.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { WorkspaceStoreProvider } from "@/state/WorkspaceContext.tsx";
import { previewInstallRegistry, previewProvidersPage, previewRegistryPage, previewUpdateRegistry } from "@/state/previewProviders.ts";
import { createWorkspaceStore } from "@/state/workspaceStore.ts";
import { resetProvidersStore } from "./providersStore.ts";
import { SettingsProvidersPane } from "./SettingsProvidersPane.tsx";

afterEach(() => {
  cleanup();
  resetProvidersStore();
  vi.useRealTimers();
});

const UNTRUSTED_ICON_AGENT: AcpRegistryAgent = {
  id: "custom-agent",
  name: "Custom Agent",
  version: "1.0.0",
  description: "Agent with non-CDN icon",
  website: "https://example.com/custom",
  icon: "https://cdn.agentclientprotocol.com.example.com/icon.svg",
  distribution: "binary",
  integrity: "sha256",
  sha256: "c".repeat(64),
  artifact: "https://example.com/custom-1.0.0.tar.gz",
};

function makeApproval(id = 42, payloadHash = "hash-123"): Approval {
  return {
    id,
    agent: "system",
    kind: "install_agent",
    target: "Home (PC)",
    summary: "Install ACP agent",
    payloadHash,
    approver: "owner",
    waitsOnOwner: true,
    state: "pending",
    createdAt: "2026-12-10T10:00:00Z",
  };
}

function registryClient(getAcpRegistryOverride?: ReturnType<typeof vi.fn>) {
  const catalog = previewRegistryPage();
  const basePage = previewProvidersPage();
  return {
    getProviders: vi.fn().mockResolvedValue(basePage),
    getAcpRegistry:
      getAcpRegistryOverride ??
      vi.fn((params?: { q?: string }) => {
        const q = params?.q?.trim().toLowerCase() ?? "";
        const agents = q ? catalog.agents.filter((a) => `${a.id} ${a.name} ${a.description}`.toLowerCase().includes(q)) : catalog.agents;
        return Promise.resolve({ ...catalog, agents, total: agents.length });
      }),
    installRegistryProvider: vi.fn((device: string, body: RegistryInstallRequest) => {
      if (!body.approvalId) {
        return Promise.resolve({ status: "approval_required", approval: makeApproval(77, "sha-install") });
      }
      return Promise.resolve({ status: "installed", instance: previewInstallRegistry(device, body) });
    }),
    updateRegistryProvider: vi.fn((device: string, id: string, body: RegistryUpdateRequest) => {
      const current = basePage.instances.find((i) => i.device === device && i.id === id)!;
      if (!body.approvalId) {
        return Promise.resolve({ status: "approval_required", approval: makeApproval(88, "sha-update") });
      }
      return Promise.resolve({ status: "installed", instance: previewUpdateRegistry(current, body) });
    }),
    decideApproval: vi.fn((id: number, decision: string, payloadHash: string) =>
      Promise.resolve({ ...makeApproval(id, payloadHash), state: decision === "approve" ? "approved" : "rejected" }),
    ),
  };
}

function renderPane(client = registryClient()) {
  const store = createWorkspaceStore({ demoMode: null });
  store.setState({ connectionMode: "live", getClient: () => client as unknown as OpenSecondApiClient });
  render(
    <ThemeProvider>
      <ToastProvider>
        <WorkspaceStoreProvider value={store}>
          <SettingsProvidersPane />
        </WorkspaceStoreProvider>
      </ToastProvider>
    </ThemeProvider>,
  );
  return client;
}

async function openAddDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Add provider" }));
  return within(await screen.findByRole("dialog"));
}

describe("ACP Registry search", () => {
  it("renders registry entries, debounces search queries, enforces CDN icons, and switches to Local ACP", async () => {
    const base = previewRegistryPage();
    const client = registryClient(
      vi.fn((params?: { q?: string }) => {
        const list = [UNTRUSTED_ICON_AGENT, ...base.agents];
        const q = params?.q?.trim().toLowerCase() ?? "";
        const agents = q ? list.filter((a) => `${a.id} ${a.name} ${a.description}`.toLowerCase().includes(q)) : list;
        return Promise.resolve({ ...base, agents, total: agents.length });
      }),
    );
    renderPane(client);
    const w = await openAddDialog();
    const list = await w.findByTestId("acp-registry-list");

    const ampRow = within(list).getByTestId("acp-registry-agent-amp-acp");
    expect(ampRow).toHaveTextContent("Amp");
    expect(ampRow).toHaveTextContent("v0.13.0");
    expect(ampRow).toHaveTextContent("SHA-256");
    expect(ampRow.querySelector("img")).toHaveAttribute("src", "https://cdn.agentclientprotocol.com/amp-acp.svg");
    const ext = within(ampRow).getByRole("link", { name: "Open Amp website" });
    expect(ext).toHaveAttribute("href", "https://ampcode.com");
    expect(ext).toHaveAttribute("target", "_blank");
    expect(within(ampRow).getByRole("button", { name: "Add" })).toBeEnabled();

    const customRow = within(list).getByTestId("acp-registry-agent-custom-agent");
    expect(customRow.querySelector("img")).toBeNull();
    expect(customRow).toHaveTextContent("CA");

    const autohandRow = within(list).getByTestId("acp-registry-agent-autohand");
    expect(within(autohandRow).getByRole("button", { name: "Added" })).toBeDisabled();

    const unverifiedRow = within(list).getByTestId("acp-registry-agent-demo-unverified");
    expect(unverifiedRow).toHaveTextContent("Unverified");

    const auggieRow = within(list).getByTestId("acp-registry-agent-auggie");
    expect(auggieRow).toHaveTextContent("npx");

    vi.useFakeTimers();
    fireEvent.change(w.getByTestId("acp-registry-search"), { target: { value: "aug" } });
    expect(client.getAcpRegistry).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    expect(client.getAcpRegistry).toHaveBeenCalledTimes(2);
    expect(client.getAcpRegistry).toHaveBeenLastCalledWith({ q: "aug", device: "Home (PC)" }, expect.any(AbortSignal));
    vi.useRealTimers();

    await waitFor(() => expect(within(w.getByTestId("acp-registry-list")).queryByTestId("acp-registry-agent-amp-acp")).toBeNull());
    expect(within(w.getByTestId("acp-registry-list")).getByTestId("acp-registry-agent-auggie")).toBeInTheDocument();

    fireEvent.click(w.getByTestId("local-acp-command-btn"));
    expect(w.getByRole("listitem", { current: "step" })).toHaveTextContent("Identity");
    expect(w.getByRole("textbox", { name: "Label" })).toHaveValue("Local ACP");
    expect(w.getByRole("textbox", { name: "Instance ID" })).toHaveValue("local-acp");
  });
});

describe("ACP Trust Sheet and Proof install", () => {
  it("enables SHA-256 install immediately and completes Proof approval + 201 install into store", async () => {
    const client = registryClient();
    renderPane(client);
    const w = await openAddDialog();
    const ampRow = await w.findByTestId("acp-registry-agent-amp-acp");
    fireEvent.click(within(ampRow).getByRole("button", { name: "Add" }));

    const sheet = await screen.findByTestId("acp-trust-sheet");
    expect(sheet).toHaveTextContent("Amp");
    expect(sheet).toHaveTextContent("v0.13.0");
    expect(sheet).toHaveTextContent("Sourcegraph");
    expect(sheet).toHaveTextContent("Apache-2.0");
    expect(sheet).toHaveTextContent("Binary");
    expect(sheet).toHaveTextContent("AMP_API_KEY");
    expect(sheet).toHaveTextContent("Installing creates an owner-only install_agent approval in Proof.");
    expect(within(sheet).queryByRole("checkbox")).toBeNull();

    const installBtn = within(sheet).getByRole("button", { name: "Install on Home (PC)" });
    expect(installBtn).toBeEnabled();
    fireEvent.click(installBtn);

    await waitFor(() => expect(client.installRegistryProvider).toHaveBeenCalledTimes(2));
    expect(client.installRegistryProvider.mock.calls[0]).toEqual([
      "Home (PC)",
      { agentId: "amp-acp", version: "0.13.0", label: "Amp", sandbox: "auto" },
    ]);
    expect(client.decideApproval).toHaveBeenCalledWith(77, "approve", "sha-install");
    expect(client.installRegistryProvider.mock.calls[1]).toEqual([
      "Home (PC)",
      { agentId: "amp-acp", version: "0.13.0", label: "Amp", sandbox: "auto", approvalId: 77 },
    ]);

    await waitFor(() => expect(screen.queryByTestId("acp-trust-sheet")).toBeNull());
    expect(await screen.findByTestId("provider-row-Home (PC)/amp-acp")).toBeInTheDocument();
  });

  it("blocks unverified binary install until SHA-256 opt-in is checked", async () => {
    const client = registryClient();
    renderPane(client);
    const w = await openAddDialog();
    const row = await w.findByTestId("acp-registry-agent-demo-unverified");
    fireEvent.click(within(row).getByRole("button", { name: "Add" }));

    const sheet = await screen.findByTestId("acp-trust-sheet");
    expect(sheet).toHaveTextContent("No SHA-256 checksum provided");
    const installBtn = within(sheet).getByRole("button", { name: "Install on Home (PC)" });
    expect(installBtn).toBeDisabled();

    const checkbox = within(sheet).getByRole("checkbox", { name: "Install without SHA-256 checksum verification" });
    expect(checkbox).toHaveAttribute("aria-checked", "false");
    fireEvent.click(checkbox);
    expect(installBtn).toBeEnabled();

    fireEvent.click(installBtn);
    await waitFor(() => expect(client.installRegistryProvider).toHaveBeenCalledTimes(2));
    expect(client.installRegistryProvider.mock.calls[0]?.[1]).toMatchObject({
      agentId: "demo-unverified",
      allowUnverified: true,
    });
  });

  it("blocks npx install until package manager opt-in is checked", async () => {
    const client = registryClient();
    renderPane(client);
    const w = await openAddDialog();
    const row = await w.findByTestId("acp-registry-agent-auggie");
    fireEvent.click(within(row).getByRole("button", { name: "Add" }));

    const sheet = await screen.findByTestId("acp-trust-sheet");
    const installBtn = within(sheet).getByRole("button", { name: "Install on Home (PC)" });
    expect(installBtn).toBeDisabled();

    const checkbox = within(sheet).getByRole("checkbox", { name: "Allow package manager install (--ignore-scripts)" });
    expect(checkbox).toHaveAttribute("aria-checked", "false");
    fireEvent.click(checkbox);
    expect(installBtn).toBeEnabled();

    fireEvent.click(installBtn);
    await waitFor(() => expect(client.installRegistryProvider).toHaveBeenCalledTimes(2));
    expect(client.installRegistryProvider.mock.calls[0]?.[1]).toMatchObject({
      agentId: "auggie",
      allowPackageManagers: true,
    });
  });
});

describe("ACP Registry updates on SettingsProvidersPane", () => {
  it("shows update badge, displays registry provenance, and updates through Trust Sheet", async () => {
    const client = registryClient();
    renderPane(client);

    const row = await screen.findByTestId("provider-row-Home (PC)/autohand");
    expect(within(row).getByTestId("provider-update-badge")).toHaveTextContent("Update v0.9.14");

    fireEvent.click(within(row).getByRole("button", { name: "Autohand details" }));
    const detail = screen.getByTestId("provider-detail");
    expect(detail).toHaveTextContent("autohand");
    expect(detail).toHaveTextContent("v0.9.13");
    expect(detail).toHaveTextContent("auto");

    const updateBtn = within(detail).getByTestId("provider-update-btn");
    expect(updateBtn).toHaveTextContent("Update to v0.9.14");
    fireEvent.click(updateBtn);

    const sheet = await screen.findByTestId("acp-trust-sheet");
    expect(sheet).toHaveTextContent("v0.9.13 → v0.9.14");
    fireEvent.click(within(sheet).getByRole("button", { name: "Update on Home (PC)" }));

    await waitFor(() => expect(client.updateRegistryProvider).toHaveBeenCalledTimes(2));
    expect(client.decideApproval).toHaveBeenCalledWith(88, "approve", "sha-update");
    expect(client.updateRegistryProvider.mock.calls[1]).toEqual([
      "Home (PC)",
      "autohand",
      { version: "0.9.14", sandbox: "auto", approvalId: 88 },
    ]);

    await waitFor(() => expect(screen.queryByTestId("acp-trust-sheet")).toBeNull());
    expect(within(screen.getByTestId("provider-row-Home (PC)/autohand")).queryByTestId("provider-update-badge")).toBeNull();
  });

  it("calls the registry API routes with encoded path segments and query params", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const client = new RealApiClient({
      baseUrl: "http://127.0.0.1:18990",
      accessToken: "tok",
      fetchImpl: (input, init) => {
        calls.push({
          url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        return Promise.resolve(new Response(JSON.stringify({ agents: [], total: 0 }), { status: 200 }));
      },
    });

    await client.getAcpRegistry({ q: "amp", device: "Home (PC)", limit: 10, refresh: true });
    await client.installRegistryProvider("Home (PC)", { agentId: "amp-acp", version: "0.13.0" });
    await client.updateRegistryProvider("Home (PC)", "amp-acp", { version: "0.14.0" });

    expect(calls.map((c) => `${c.method} ${c.url.replace("http://127.0.0.1:18990", "")}`)).toEqual([
      "GET /api/acp-registry?q=amp&device=Home+%28PC%29&limit=10&refresh=true",
      "POST /api/providers/Home%20(PC)/registry",
      "POST /api/providers/Home%20(PC)/amp-acp/update",
    ]);
  });
});
