// @vitest-environment node
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import { accountBuildEnv } from "../scripts/accountBuildEnv.ts";
import {
  AccountAuthManager,
  AccountVault,
  BUILD_ACCOUNT_ENV,
  buildAuthorizeUrl,
  generatePkceFlow,
  OIDC_SCOPES,
  readOidcDiscovery,
  resolveAccountConfig,
  UNIVERSAL_CALLBACK_URL,
} from "./accountAuth.ts";
import type { CipherBackend } from "./credentials.ts";

const desktopRoot = fileURLToPath(new URL("..", import.meta.url));
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensecond-account-build-"));
  tempDirs.push(dir);
  return dir;
}

const xorCipher: CipherBackend = {
  isAvailable: () => true,
  encrypt: (plaintext: string) => Buffer.from(Buffer.from(plaintext, "utf8").map((b) => b ^ 0x42)),
  decrypt: (ciphertext: Buffer) => Buffer.from(ciphertext.map((b) => b ^ 0x42)).toString("utf8"),
};

// A build's settings, shaped like the official ones (the client id is made up).
const BUILD_ENV = {
  OPENSECOND_ACCOUNT_ISSUER: "https://clerk.opensecond.ai",
  OPENSECOND_ACCOUNT_CLIENT_ID: "example-desktop-client",
  OPENSECOND_DIRECTORY_URL: "https://relay.opensecond.ai",
  OPENSECOND_RELAY_DOMAIN: "relay.opensecond.ai",
  OPENSECOND_ASSOCIATED_DOMAIN: "opensecond.ai",
};

// Clerk's discovery document as clerk.opensecond.ai serves it (the fields the app reads, and the ones that tell it apart).
const CLERK_DISCOVERY = {
  issuer: "https://clerk.opensecond.ai",
  authorization_endpoint: "https://clerk.opensecond.ai/oauth/authorize",
  token_endpoint: "https://clerk.opensecond.ai/oauth/token",
  revocation_endpoint: "https://clerk.opensecond.ai/oauth/token/revoke",
  userinfo_endpoint: "https://clerk.opensecond.ai/oauth/userinfo",
  device_authorization_endpoint: "https://clerk.opensecond.ai/oauth/device_authorization",
  jwks_uri: "https://clerk.opensecond.ai/.well-known/jwks.json",
  scopes_supported: ["openid", "offline_access", "user:org:read", "email", "profile", "public_metadata", "private_metadata"],
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:device_code"],
  token_endpoint_auth_methods_supported: ["client_secret_basic", "none", "client_secret_post"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
};

function unsignedJwt(claims: Record<string, unknown>): string {
  const enc = (val: unknown) => Buffer.from(JSON.stringify(val), "utf8").toString("base64url");
  return `${enc({ alg: "RS256" })}.${enc(claims)}.sig`;
}

describe("The account settings a build carries", () => {
  it("takes the set ones from the build's environment and names the required ones a partial set lacks", () => {
    expect(accountBuildEnv({})).toEqual({ values: {}, missing: [] });
    expect(accountBuildEnv({ ...BUILD_ENV, OPENSECOND_ACCOUNT_ISSUER: " https://clerk.opensecond.ai ", OTHER: "x" })).toEqual({
      values: BUILD_ENV,
      missing: [],
    });
    expect(accountBuildEnv({ OPENSECOND_ACCOUNT_ISSUER: "https://clerk.opensecond.ai", OPENSECOND_RELAY_DOMAIN: "  " })).toEqual({
      values: { OPENSECOND_ACCOUNT_ISSUER: "https://clerk.opensecond.ai" },
      missing: ["OPENSECOND_ACCOUNT_CLIENT_ID", "OPENSECOND_DIRECTORY_URL", "OPENSECOND_RELAY_DOMAIN"],
    });
  });

  it("are baked into the main bundle the way build-electron.ts defines them, and are empty without", async () => {
    const dir = tempDir();
    const bundle = async (values: Record<string, string>) => {
      const out = path.join(dir, `probe-${Object.keys(values).length}.cjs`);
      await build({
        absWorkingDir: desktopRoot,
        stdin: { contents: 'export { BUILD_ACCOUNT_ENV } from "./electron/accountAuth.ts";', resolveDir: desktopRoot, loader: "ts" },
        outfile: out,
        bundle: true,
        platform: "node",
        format: "cjs",
        external: ["electron"],
        logLevel: "silent",
        define: { __OPENSECOND_BUILD_ACCOUNT_ENV__: JSON.stringify(values) },
      });
      return (createRequire(import.meta.url)(out) as { BUILD_ACCOUNT_ENV: Record<string, string> }).BUILD_ACCOUNT_ENV;
    };
    expect(await bundle(accountBuildEnv(BUILD_ENV).values)).toEqual(BUILD_ENV);
    expect(await bundle({})).toEqual({});
    // Under tests and `pnpm dev` nothing is defined, so there's no built-in provider.
    expect(BUILD_ACCOUNT_ENV).toEqual({});
  });

  it("are the default provider unless the app's own environment names a whole one", () => {
    const official = {
      issuer: "https://clerk.opensecond.ai",
      clientId: "example-desktop-client",
      directoryUrl: "https://relay.opensecond.ai",
      relayDomain: "relay.opensecond.ai",
      associatedDomain: "opensecond.ai",
    };
    expect(resolveAccountConfig({}, BUILD_ENV)).toEqual(official);
    // Part of a set at run time doesn't replace the build's.
    expect(resolveAccountConfig({ OPENSECOND_ACCOUNT_ISSUER: "https://auth.example.org" }, BUILD_ENV)).toEqual(official);
    // A self-hoster's whole set wins, and doesn't inherit the build's associated domain.
    expect(
      resolveAccountConfig(
        {
          OPENSECOND_ACCOUNT_ISSUER: "https://auth.example.org/",
          OPENSECOND_ACCOUNT_CLIENT_ID: "self-hosted-client",
          OPENSECOND_DIRECTORY_URL: "https://relay.example.org",
          OPENSECOND_RELAY_DOMAIN: "relay.example.org",
        },
        BUILD_ENV,
      ),
    ).toEqual({
      issuer: "https://auth.example.org",
      clientId: "self-hosted-client",
      directoryUrl: "https://relay.example.org",
      relayDomain: "relay.example.org",
    });
    expect(resolveAccountConfig({}, {})).toBeNull();
    expect(resolveAccountConfig({}, { OPENSECOND_ACCOUNT_ISSUER: "https://clerk.opensecond.ai" })).toBeNull();
  });
});

describe("Sign-in against Clerk with the built-in provider", () => {
  it("reads Clerk's discovery and asks for a PKCE code at the one redirect Clerk has registered", () => {
    const discovery = readOidcDiscovery(CLERK_DISCOVERY, "https://clerk.opensecond.ai/");
    expect(discovery).toEqual({
      issuer: "https://clerk.opensecond.ai",
      authorizationEndpoint: "https://clerk.opensecond.ai/oauth/authorize",
      tokenEndpoint: "https://clerk.opensecond.ai/oauth/token",
      deviceAuthorizationEndpoint: "https://clerk.opensecond.ai/oauth/device_authorization",
      userinfoEndpoint: "https://clerk.opensecond.ai/oauth/userinfo",
    });
    for (const scope of OIDC_SCOPES.split(" ")) expect(CLERK_DISCOVERY.scopes_supported).toContain(scope);

    const flow = generatePkceFlow(UNIVERSAL_CALLBACK_URL);
    const url = new URL(buildAuthorizeUrl(discovery.authorizationEndpoint, "example-desktop-client", flow, "google"));
    expect(`${url.origin}${url.pathname}`).toBe("https://clerk.opensecond.ai/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "example-desktop-client",
      redirect_uri: "https://opensecond.ai/oauth/callback",
      scope: "openid offline_access email profile",
      state: flow.state,
      code_challenge: flow.challenge,
      code_challenge_method: "S256",
      // Clerk ignores the hint (its sign-in page offers every way); it's harmless and kept for providers that read it.
      provider: "google",
    });
  });

  it("signs in from Continue with Google: no loopback, the opensecond.ai callback handed on as opensecond://", async () => {
    const opened: string[] = [];
    const posts: Record<string, string>[] = [];
    const fetchImpl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://clerk.opensecond.ai/.well-known/openid-configuration") {
        return Promise.resolve(Response.json(CLERK_DISCOVERY));
      }
      if (url === "https://clerk.opensecond.ai/oauth/token" && init?.method === "POST") {
        posts.push(Object.fromEntries(new URLSearchParams(init.body as string)));
        return Promise.resolve(
          Response.json({
            access_token: "access-placeholder",
            refresh_token: "refresh-placeholder",
            expires_in: 3600,
            id_token: unsignedJwt({
              iss: "https://clerk.opensecond.ai",
              aud: "example-desktop-client",
              sub: "user_example",
              email: "person@example.com",
              exp: Math.floor(Date.now() / 1000) + 600,
            }),
          }),
        );
      }
      return Promise.resolve(Response.json([], { status: 200 }));
    };
    const manager = new AccountAuthManager({
      vault: new AccountVault(path.join(tempDir(), "accounts.vault.json"), xorCipher),
      fetchImpl,
      defaultConfig: resolveAccountConfig({}, BUILD_ENV),
      openExternal: (url) => {
        opened.push(url);
        return Promise.resolve(true);
      },
    });
    expect(manager.getState().configured).toBe(true);

    const started = await manager.startPkceSignIn(undefined, "google");
    expect(started.error).toBeNull();
    expect(started.signIn).toMatchObject({ kind: "pkce_window", provider: "google" });
    const authorize = new URL(opened[0] ?? "");
    expect(authorize.searchParams.get("redirect_uri")).toBe(UNIVERSAL_CALLBACK_URL);
    const state = authorize.searchParams.get("state");

    // opensecond.ai/oauth/callback passes Clerk's answer on unchanged (site/shared/oauth.js).
    const handled = await manager.handleOAuthCallback(
      `opensecond://oauth/callback?code=example-code&state=${state}&iss=${encodeURIComponent("https://clerk.opensecond.ai")}`,
    );
    expect(handled).toBe(true);
    expect(posts[0]).toMatchObject({
      grant_type: "authorization_code",
      client_id: "example-desktop-client",
      code: "example-code",
      redirect_uri: UNIVERSAL_CALLBACK_URL,
    });
    expect(posts[0]?.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const after = manager.getState();
    expect(after.phase).toBe("signed_in");
    expect(after.activeAccount).toMatchObject({ accountId: "user_example", email: "person@example.com" });
    manager.dispose();
  });
});
