import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ToastProvider } from "@/design-system/index.ts";
import { AccountSignInPanel } from "@/features/account/AccountSignInPanel.tsx";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { AccountAuthState, AccountProviderConfig, AccountSignInProvider } from "@/shared/ipc.ts";

const originalBridge = window.opensecond;

afterEach(() => {
  cleanup();
  if (originalBridge) window.opensecond = originalBridge;
  else delete window.opensecond;
});

// What main reports when the app was built with the hosted account's settings (the client id is made up).
const BUILT_IN: AccountProviderConfig = {
  issuer: "https://clerk.opensecond.ai",
  clientId: "example-desktop-client",
  directoryUrl: "https://relay.opensecond.ai",
  relayDomain: "relay.opensecond.ai",
  associatedDomain: "opensecond.ai",
};

function signedOut(defaultConfig: AccountProviderConfig | null): AccountAuthState {
  return {
    configured: defaultConfig !== null,
    defaultConfig,
    phase: "signed_out",
    activeAccount: null,
    accounts: [],
    signIn: null,
    machines: null,
    fetchingMachines: false,
    error: null,
  };
}

function mountWith(status: () => Promise<AccountAuthState>) {
  const startPkce = vi.fn<(cfg?: AccountProviderConfig, provider?: AccountSignInProvider) => Promise<AccountAuthState>>(() => status());
  const startDeviceGrant = vi.fn<(cfg?: AccountProviderConfig) => Promise<AccountAuthState>>(() => status());
  const base = getDesktopBridge();
  window.opensecond = {
    ...base,
    account: { ...base.account, getStatus: status, startPkce, startDeviceGrant, onChange: () => () => undefined },
  };
  render(
    <ThemeProvider>
      <ToastProvider>
        <AccountSignInPanel variant="settings" />
      </ToastProvider>
    </ThemeProvider>,
  );
  return { startPkce, startDeviceGrant };
}

describe("AccountSignInPanel with the provider built in", () => {
  it("starts Continue with Google and Continue with Email straight away, with no Provider form", async () => {
    const { startPkce } = mountWith(() => Promise.resolve(signedOut(BUILT_IN)));

    fireEvent.click(await screen.findByTestId("cloud-signin-google"));
    await waitFor(() => expect(startPkce).toHaveBeenLastCalledWith(undefined, "google"));
    fireEvent.click(screen.getByTestId("cloud-signin-email"));
    await waitFor(() => expect(startPkce).toHaveBeenLastCalledWith(undefined, "email"));
    expect(screen.queryByLabelText("OAuth Client ID")).toBeNull();
  });

  it("asks main before deciding when the status hasn't arrived yet", async () => {
    let calls = 0;
    // The first answer (the panel's own load) never comes; the click's own ask does.
    const { startPkce } = mountWith(() => {
      calls += 1;
      return calls === 1 ? new Promise<AccountAuthState>(() => undefined) : Promise.resolve(signedOut(BUILT_IN));
    });
    fireEvent.click(await screen.findByTestId("cloud-signin-google"));
    await waitFor(() => expect(startPkce).toHaveBeenCalledWith(undefined, "google"));
    expect(screen.queryByLabelText("OAuth Client ID")).toBeNull();
  });

  it("opens the Provider form instead when the app has no provider at all", async () => {
    const { startPkce, startDeviceGrant } = mountWith(() => Promise.resolve(signedOut(null)));
    fireEvent.click(await screen.findByTestId("cloud-signin-google"));
    expect(await screen.findByLabelText("OAuth Client ID")).toBeInTheDocument();
    expect(screen.getByLabelText("OIDC Issuer")).toHaveValue("https://clerk.opensecond.ai");
    fireEvent.click(screen.getByTestId("cloud-signin-device"));
    await waitFor(() => expect(screen.getByLabelText("OAuth Client ID")).toBeInTheDocument());
    expect(startPkce).not.toHaveBeenCalled();
    expect(startDeviceGrant).not.toHaveBeenCalled();
  });
});
