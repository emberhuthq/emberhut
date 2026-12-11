import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { otherHomes } from "@/api/account.ts";
import type { OpenSecondApiClient } from "@/api/client.ts";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
import { HomeSetupStep, groupByHome } from "@/features/account/accountComputers.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { AccountAuthState, AccountLinkedMachine, AccountSignedLink, OpenSecondBridge } from "@/shared/ipc.ts";

const originalBridge = typeof window !== "undefined" ? window.opensecond : undefined;

afterEach(() => {
  cleanup();
  if (originalBridge) window.opensecond = originalBridge;
  else delete window.opensecond;
});

const THIS_KEY = "this-computer-key";

function machine(id: string, extra: Partial<AccountLinkedMachine> = {}): AccountLinkedMachine {
  return {
    id,
    publicKey: `${id}-key`,
    name: id === "studio" ? "Studio Mac" : id,
    relayUrl: `wss://relay.example/v1/sealed/${id}`,
    connected: true,
    lastSeen: 1_795_000_000_000,
    linkedAt: 1_795_000_000_000,
    ...extra,
  };
}

function signedIn(machines: AccountLinkedMachine[] | null): AccountAuthState {
  const account = {
    key: "acct",
    issuer: "https://opensecond.example",
    accountId: "user_1",
    relayDomain: "relay.example",
    email: "person@example.com",
    name: null,
  };
  return {
    configured: true,
    defaultConfig: null,
    phase: "signed_in",
    activeAccount: account,
    accounts: [account],
    signIn: null,
    machines,
    fetchingMachines: false,
    error: null,
  } as unknown as AccountAuthState;
}

function client(): OpenSecondApiClient {
  return {
    linkStatement: vi.fn(() =>
      Promise.resolve({
        publicKey: THIS_KEY,
        name: "Laptop",
        account: "user_1",
        relayDomain: "relay.example",
        time: 1_795_000_000_000,
        signature: "sig",
      }),
    ),
  } as unknown as OpenSecondApiClient;
}

function bridgeWith(account: Partial<OpenSecondBridge["account"]>) {
  const base = getDesktopBridge();
  window.opensecond = { ...base, account: { ...base.account, ...account } };
}

function renderStep(auth: AccountAuthState, api = client()) {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <HomeSetupStep auth={auth} serverUrl="http://127.0.0.1:18990" getClient={() => api} />
      </ToastProvider>
    </ThemeProvider>,
  );
}

describe("the Home step after sign-in", () => {
  it("lists the other Homes, connected first, never this computer or a Device", () => {
    const homes = otherHomes(
      [
        machine("old", { connected: false, linkedAt: 1 }),
        machine("studio"),
        machine("me", { publicKey: THIS_KEY }),
        machine("tablet", { role: "device", homeMachineId: "studio" }),
      ],
      THIS_KEY,
    );
    expect(homes.map((h) => h.id)).toEqual(["studio", "old"]);
  });

  it("makes this computer the Home when the account has none", async () => {
    const linkMachine = vi.fn((link: AccountSignedLink) => Promise.resolve(machine("me", { publicKey: link.publicKey, role: link.role })));
    bridgeWith({ linkMachine });
    renderStep(signedIn([]));
    await waitFor(() => expect(linkMachine).toHaveBeenCalledTimes(1));
    expect(linkMachine.mock.calls[0]?.[0]).toMatchObject({ publicKey: THIS_KEY });
    expect(linkMachine.mock.calls[0]?.[0].role).toBeUndefined();
    expect(linkMachine.mock.calls[0]?.[0].homeMachineId).toBeUndefined();
    expect(await screen.findByTestId("home-setup-done")).toHaveTextContent("This computer is your Home");
  });

  it("offers to join the existing Home as a Device, in one click", async () => {
    const linkMachine = vi.fn((link: AccountSignedLink) =>
      Promise.resolve(machine("me", { publicKey: link.publicKey, role: link.role, homeMachineId: link.homeMachineId ?? null })),
    );
    const joinHome = vi.fn(() => Promise.resolve({ status: "joined" as const, message: "This computer joined Studio Mac." }));
    bridgeWith({ linkMachine, joinHome });
    renderStep(signedIn([machine("studio")]));
    const join = await screen.findByTestId("home-setup-join");
    expect(join).toHaveTextContent("Join Studio Mac as a Device");
    expect(join).toHaveTextContent("Recommended");
    expect(screen.getByTestId("home-setup-separate")).toHaveTextContent("Start a separate Home");
    expect(linkMachine).not.toHaveBeenCalled();

    fireEvent.click(join);
    await waitFor(() => expect(joinHome).toHaveBeenCalledWith("studio"));
    expect(linkMachine.mock.calls[0]?.[0]).toMatchObject({ role: "device", homeMachineId: "studio" });
    expect(await screen.findByTestId("home-setup-done")).toHaveTextContent("This computer joined Studio Mac");
  });

  it("starts a separate Home when asked, and shows a failed join in words", async () => {
    const linkMachine = vi.fn((link: AccountSignedLink) => Promise.resolve(machine("me", { publicKey: link.publicKey, role: link.role })));
    const joinHome = vi.fn(() => Promise.resolve({ status: "failed" as const, message: "Your account sign-in has expired." }));
    bridgeWith({ linkMachine, joinHome });
    renderStep(signedIn([machine("studio")]));
    fireEvent.click(await screen.findByTestId("home-setup-join"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your account sign-in has expired.");

    fireEvent.click(screen.getByTestId("home-setup-separate"));
    await waitFor(() => expect(linkMachine).toHaveBeenCalledTimes(2));
    expect(linkMachine.mock.calls[1]?.[0].role).toBeUndefined();
    expect(await screen.findByTestId("home-setup-done")).toHaveTextContent("This computer is your Home");
  });

  it("says what this computer already is", async () => {
    bridgeWith({});
    renderStep(signedIn([machine("studio"), machine("me", { publicKey: THIS_KEY, role: "device", homeMachineId: "studio" })]));
    expect(await screen.findByTestId("home-setup-done")).toHaveTextContent("This computer is a Device of your Home");
  });
});

describe("Settings › Devices: the account's computers", () => {
  it("groups each Home with the Devices that joined it", () => {
    const grouped = groupByHome([
      machine("studio"),
      machine("laptop", { role: "device", homeMachineId: "studio" }),
      machine("office"),
      machine("orphan", { role: "device", homeMachineId: null }),
    ]);
    expect(grouped.homes.map((g) => [g.home.id, g.devices.map((d) => d.id)])).toEqual([
      ["studio", ["laptop"]],
      ["office", []],
    ]);
    expect(grouped.loose.map((d) => d.id)).toEqual(["orphan"]);
  });

  it("shows Home and Device badges without jargon", async () => {
    const state = signedIn([machine("studio"), machine("laptop", { role: "device", homeMachineId: "studio" })]);
    bridgeWith({ getStatus: () => Promise.resolve(state), onChange: () => () => undefined });
    render(
      <ThemeProvider>
        <ToastProvider>
          <AccountSignInPanel variant="devices" />
        </ToastProvider>
      </ThemeProvider>,
    );
    const card = await screen.findByTestId("account-computers-card");
    expect(screen.getByTestId("account-computer-studio")).toHaveTextContent("Home");
    expect(screen.getByTestId("account-computer-laptop")).toHaveTextContent("Joined Studio Mac");
    expect(screen.getByTestId("account-computer-laptop")).toHaveTextContent("Device");
    expect(card.textContent ?? "").not.toMatch(/\b(hut|runner)s?\b/i);
  });
});
