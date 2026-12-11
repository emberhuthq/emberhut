// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccountAuthManager,
  AccountVault,
  buildAccountDeletionUrl,
  buildAccountKey,
  buildAuthorizeUrl,
  generatePkceFlow,
  mapDirectoryRefusal,
  parseDeviceGrantPoll,
  parseIdTokenSubject,
  parsePkceCallback,
  readOidcDiscovery,
  resolveAccountConfigFromEnv,
  validateWebOrigin,
} from "./accountAuth.ts";
import type { CipherBackend } from "./credentials.ts";
import { decodeHeicToPng, isHeicBuffer, isHeicFilename, MAX_HEIC_BYTES } from "./heic.ts";
import { AppLockController, createElectronLockBackend, DEFAULT_IDLE_TIMEOUT_MS, type LockAuthBackend } from "./lock.ts";
import { folderForServer, KEPT_MESSAGES, SnapshotCacheStore } from "./snapshotCache.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "opensecond-parity-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const xorCipher: CipherBackend = {
  isAvailable: () => true,
  encrypt: (plaintext: string) => Buffer.from(Buffer.from(plaintext, "utf8").map((b) => b ^ 0x42)),
  decrypt: (ciphertext: Buffer) => Buffer.from(ciphertext.map((b) => b ^ 0x42)).toString("utf8"),
};

function makeUnsignedJwt(claims: Record<string, unknown>): string {
  const enc = (val: unknown) =>
    Buffer.from(JSON.stringify(val), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${enc({ alg: "RS256" })}.${enc(claims)}.sig`;
}

describe("AppLockController & Touch ID backend", () => {
  it("stays open at launch when disabled, locks on launch when enabled unless openAtLaunch, and enforces hide/idle rules", async () => {
    const dir = makeTempDir();
    const prefsPath = path.join(dir, "lock-prefs.json");
    let nowMs = 1_000_000;
    let promptOutcome: { ok: boolean; unavailable?: boolean; cancelled?: boolean; error?: string } = { ok: true };

    const backend: LockAuthBackend = {
      platformSupportsTouchId: true,
      isBiometricAvailable: () => true,
      promptUnlock: vi.fn(() => Promise.resolve(promptOutcome)),
    };

    const ctrl = new AppLockController({ prefsPath, backend, now: () => nowMs });
    expect(ctrl.getSnapshot().locked).toBe(false);
    expect(ctrl.getSnapshot().covered).toBe(false);

    ctrl.updatePrefs({ enabled: true, lockOnHide: true, idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS });
    if (process.platform !== "win32") {
      expect(fs.statSync(prefsPath).mode & 0o777).toBe(0o600);
    }

    // Re-launching from persisted prefs starts locked
    const relaunched = new AppLockController({ prefsPath, backend, now: () => nowMs });
    expect(relaunched.getSnapshot().locked).toBe(true);
    expect(relaunched.getSnapshot().covered).toBe(true);

    // Open-at-launch override stays unlocked initially
    const opened = new AppLockController({ prefsPath, backend, openAtLaunch: true, now: () => nowMs });
    expect(opened.getSnapshot().locked).toBe(false);

    // Hiding obscures the window (`covered: true`, `locked: false`), and returning briefly stays open
    opened.onWindowHidden();
    expect(opened.getSnapshot().covered).toBe(true);
    expect(opened.getSnapshot().locked).toBe(false);
    nowMs += 60_000;
    opened.onWindowShown();
    expect(opened.getSnapshot().covered).toBe(false);
    expect(opened.getSnapshot().locked).toBe(false);

    // Staying hidden past idleTimeoutMs locks upon return
    opened.onWindowHidden();
    nowMs += DEFAULT_IDLE_TIMEOUT_MS + 1000;
    opened.onWindowShown();
    expect(opened.getSnapshot().locked).toBe(true);
    expect(opened.getSnapshot().covered).toBe(true);

    // System error sets couldntAsk; cancel clears couldntAsk; success unlocks
    promptOutcome = { ok: false, error: "Biometry hardware failure" };
    await opened.unlock();
    expect(opened.getSnapshot().locked).toBe(true);
    expect(opened.getSnapshot().couldntAsk).toBe(true);

    promptOutcome = { ok: false, cancelled: true, error: "User canceled" };
    await opened.unlock();
    expect(opened.getSnapshot().locked).toBe(true);
    expect(opened.getSnapshot().couldntAsk).toBe(false);

    promptOutcome = { ok: true };
    await opened.unlock();
    expect(opened.getSnapshot().locked).toBe(false);

    // System idle threshold locks when enabled
    opened.checkSystemIdle(DEFAULT_IDLE_TIMEOUT_MS / 1000);
    expect(opened.getSnapshot().locked).toBe(true);

    // Unavailable Touch ID unlocks cleanly rather than trapping the user
    promptOutcome = { ok: false, unavailable: true, error: "Passcode not set" };
    await opened.unlock();
    expect(opened.getSnapshot().locked).toBe(false);
  });

  it("handles macOS systemPreferences Touch ID outcomes and Linux/Windows fallback cleanly", async () => {
    const macOk = createElectronLockBackend("darwin", {
      canPromptTouchID: () => true,
      promptTouchID: () => Promise.resolve(undefined),
    });
    expect(macOk.platformSupportsTouchId).toBe(true);
    expect(macOk.isBiometricAvailable()).toBe(true);
    expect(await macOk.promptUnlock("unlock")).toEqual({ ok: true });

    const macPasscodeMissing = createElectronLockBackend("darwin", {
      canPromptTouchID: () => false,
      promptTouchID: () => Promise.reject(new Error("Passcode not set on device")),
    });
    expect(await macPasscodeMissing.promptUnlock("unlock")).toMatchObject({ ok: false, unavailable: true });

    const linuxFallback = createElectronLockBackend("linux");
    expect(linuxFallback.platformSupportsTouchId).toBe(false);
    expect(linuxFallback.isBiometricAvailable()).toBe(false);
    expect(await linuxFallback.promptUnlock("unlock")).toEqual({ ok: true });
  });
});

describe("Cloud Account OIDC, PKCE, Device Grant, Vault & Directory", () => {
  it("validates origins, env configuration, discovery, ID tokens, and directory refusals", () => {
    expect(validateWebOrigin("https://example.com/")).toBe("https://example.com");
    expect(validateWebOrigin("http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080");
    expect(validateWebOrigin("http://example.com")).toBeNull();
    expect(validateWebOrigin("https://user:pass@example.com")).toBeNull();

    expect(
      resolveAccountConfigFromEnv({
        OPENSECOND_ACCOUNT_ISSUER: "https://auth.example.com/",
        OPENSECOND_ACCOUNT_CLIENT_ID: "desktop-client",
        OPENSECOND_DIRECTORY_URL: "https://relay.example.com/",
        OPENSECOND_RELAY_DOMAIN: "RELAY.EXAMPLE.COM",
      }),
    ).toEqual({
      issuer: "https://auth.example.com",
      clientId: "desktop-client",
      directoryUrl: "https://relay.example.com",
      relayDomain: "relay.example.com",
    });

    expect(
      readOidcDiscovery(
        {
          issuer: "https://auth.example.com/",
          authorization_endpoint: "https://auth.example.com/authorize",
          token_endpoint: "https://auth.example.com/token",
          device_authorization_endpoint: "https://auth.example.com/device",
        },
        "https://auth.example.com",
      ).tokenEndpoint,
    ).toBe("https://auth.example.com/token");
    expect(() =>
      readOidcDiscovery(
        {
          issuer: "https://other.example.com",
          authorization_endpoint: "https://other.example.com/authorize",
          token_endpoint: "https://other.example.com/token",
        },
        "https://auth.example.com",
      ),
    ).toThrow(/another issuer/);

    const jwt = makeUnsignedJwt({
      iss: "https://auth.example.com",
      aud: ["desktop-client"],
      exp: 2_000,
      sub: "acct_123",
      email: "user@example.com",
    });
    expect(parseIdTokenSubject(jwt, "https://auth.example.com", "desktop-client", 1_500)).toEqual({
      sub: "acct_123",
      email: "user@example.com",
    });
    expect(parseIdTokenSubject(jwt, "https://auth.example.com", "desktop-client", 2_500)).toBeNull();

    expect(parseDeviceGrantPoll(400, { error: "authorization_pending" })).toEqual({ kind: "pending" });
    expect(parseDeviceGrantPoll(429, { error: "invalid_grant" })).toEqual({ kind: "slow_down", retryAfterSec: undefined });
    expect(parseDeviceGrantPoll(400, { error: "access_denied" })).toEqual({ kind: "denied" });

    expect(mapDirectoryRefusal(401, {}).kind).toBe("sign_in");
    expect(mapDirectoryRefusal(429, {}, "30").message).toContain("30 seconds");
    expect(mapDirectoryRefusal(409, { code: "account-full", error: "full" }).message).toContain("Unlink one first");
  });

  it("matches RFC 7636 Appendix B PKCE S256 vector and verifies callback state", () => {
    const rfcVerifier = new Uint8Array([
      116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83,
      132, 141, 121,
    ]);
    const state = new Uint8Array(16).fill(1);
    let call = 0;
    const flow = generatePkceFlow("https://opensecond.ai/oauth/callback", () => {
      call += 1;
      return call === 1 ? rfcVerifier : state;
    });
    expect(flow.verifier).toBe("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    expect(flow.challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");

    const authUrl = buildAuthorizeUrl("https://auth.example.com/authorize", "cli-1", flow);
    expect(authUrl).toContain("code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(authUrl).toContain("code_challenge_method=S256");
    expect(new URL(authUrl).searchParams.get("provider")).toBeNull();

    expect(new URL(buildAuthorizeUrl("https://auth.example.com/authorize", "cli-1", flow, "apple")).searchParams.get("provider")).toBe(
      "apple",
    );
    expect(new URL(buildAuthorizeUrl("https://auth.example.com/authorize", "cli-1", flow, "google")).searchParams.get("provider")).toBe(
      "google",
    );
    expect(new URL(buildAuthorizeUrl("https://auth.example.com/authorize", "cli-1", flow, "github")).searchParams.get("provider")).toBe(
      "github",
    );
    expect(new URL(buildAuthorizeUrl("https://auth.example.com/authorize", "cli-1", flow, "email")).searchParams.get("provider")).toBe(
      "email",
    );

    expect(buildAccountDeletionUrl("https://auth.example.com/")).toBe("https://auth.example.com/user");
    expect(buildAccountDeletionUrl("http://auth.example.com")).toBeNull();
    expect(buildAccountDeletionUrl("https://user:pass@example.com")).toBeNull();

    expect(parsePkceCallback(flow, `https://opensecond.ai/oauth/callback?code=abc123&state=${flow.state}`)).toEqual({
      ok: true,
      code: "abc123",
    });
    expect(parsePkceCallback(flow, "https://opensecond.ai/oauth/callback?code=abc123&state=wrong")).toMatchObject({
      ok: false,
      kind: "not_ours",
    });
    expect(parsePkceCallback(flow, `opensecond://oauth/callback?code=deepcode&state=${flow.state}`)).toEqual({
      ok: true,
      code: "deepcode",
    });
  });

  it("persists multiple encrypted accounts in AccountVault and completes PKCE, Device Grant, token renewal & directory CRUD", async () => {
    const dir = makeTempDir();
    const vaultPath = path.join(dir, "accounts.vault.json");
    const vault = new AccountVault(vaultPath, xorCipher);
    const cfg = {
      issuer: "https://auth.example.com",
      clientId: "desktop-client",
      directoryUrl: "https://relay.example.com",
      relayDomain: "relay.example.com",
    };

    const rawRecord = {
      version: 1,
      key: buildAccountKey(cfg.issuer, "acct-1"),
      config: cfg,
      accountId: "acct-1",
      email: "one@example.com",
      accessToken: "secret-access-1",
      refreshToken: "secret-refresh-1",
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };
    vault.saveAccount(rawRecord, true);
    expect(fs.readFileSync(vaultPath, "utf8")).not.toContain("secret-access-1");
    if (process.platform !== "win32") {
      expect(fs.statSync(vaultPath).mode & 0o777).toBe(0o600);
    }

    let openedUrl = "";
    let machineListCalls = 0;
    let unlinkedId = "";
    const fakeNow = 1_700_000_000_000;
    const futureExp = Math.floor(fakeNow / 1000) + 3600;
    const secondJwt = makeUnsignedJwt({
      iss: cfg.issuer,
      aud: cfg.clientId,
      exp: futureExp,
      sub: "acct-2",
      email: "two@example.com",
    });

    const fetchMock: typeof fetch = vi.fn((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/.well-known/openid-configuration")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              issuer: cfg.issuer,
              authorization_endpoint: `${cfg.issuer}/authorize`,
              token_endpoint: `${cfg.issuer}/token`,
              device_authorization_endpoint: `${cfg.issuer}/device`,
            }),
            { status: 200 },
          ),
        );
      }
      if (url === `${cfg.issuer}/token`) {
        const body = typeof init?.body === "string" ? init.body : "";
        if (body.includes("grant_type=authorization_code")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ access_token: "acc-2-access", refresh_token: "acc-2-refresh", expires_in: 3600, id_token: secondJwt }),
              { status: 200 },
            ),
          );
        }
        if (body.includes("grant_type=refresh_token")) {
          return Promise.resolve(new Response(JSON.stringify({ access_token: "acc-2-renewed", expires_in: 3600 }), { status: 200 }));
        }
      }
      if (url === `${cfg.directoryUrl}/v1/machines` && (!init?.method || init.method === "GET")) {
        machineListCalls += 1;
        const authHdr = (init?.headers as Record<string, string> | undefined)?.Authorization;
        if (machineListCalls === 1 && authHdr === "Bearer acc-2-access") {
          return Promise.resolve(new Response(JSON.stringify({ error: "expired", code: "sign-in", signIn: true }), { status: 401 }));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              machines: [
                {
                  id: "mach-1",
                  publicKey: "pk-1",
                  name: "Studio Mac",
                  relayUrl: "wss://relay.example.com/v1/sealed/mach-1",
                  connected: true,
                  lastSeen: fakeNow,
                  linkedAt: fakeNow - 10_000,
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url === `${cfg.directoryUrl}/v1/machines` && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "mach-2",
              publicKey: "pk-2",
              name: "Local Desktop",
              relayUrl: "wss://relay.example.com/v1/sealed/mach-2",
              connected: true,
              lastSeen: fakeNow,
              linkedAt: fakeNow,
            }),
            { status: 200 },
          ),
        );
      }
      if (url.startsWith(`${cfg.directoryUrl}/v1/machines/`) && init?.method === "DELETE") {
        unlinkedId = decodeURIComponent(url.split("/").pop() ?? "");
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    const manager = new AccountAuthManager({
      vault,
      fetchImpl: fetchMock,
      defaultConfig: cfg,
      now: () => fakeNow,
      openExternal: (url) => {
        openedUrl = url;
        return Promise.resolve(true);
      },
    });

    expect(manager.getState().accounts).toHaveLength(1);
    const pkceState = await manager.startPkceSignIn();
    expect(pkceState.phase).toBe("signing_in");
    expect(openedUrl).toContain("code_challenge_method=S256");

    const parsedAuth = new URL(openedUrl);
    const redirectUri = parsedAuth.searchParams.get("redirect_uri")!;
    const stateParam = parsedAuth.searchParams.get("state")!;
    const handled = await manager.handleOAuthCallback(`${redirectUri}?code=pkce-code-1&state=${encodeURIComponent(stateParam)}`);
    expect(handled).toBe(true);

    // 401 on first directory call should automatically refresh and succeed on retry
    expect(manager.getState().phase).toBe("signed_in");
    expect(manager.getState().activeAccount?.accountId).toBe("acct-2");
    expect(manager.getState().accounts).toHaveLength(2);
    expect(manager.getState().machines?.[0]?.name).toBe("Studio Mac");

    const linked = await manager.linkMachine({
      publicKey: "pk-2",
      name: "Local Desktop",
      account: "acct-2",
      relayDomain: cfg.relayDomain,
      time: fakeNow,
      signature: "sig-2",
    });
    expect(linked.id).toBe("mach-2");

    await manager.unlinkMachine("mach-2");
    expect(unlinkedId).toBe("mach-2");

    await manager.switchAccount(buildAccountKey(cfg.issuer, "acct-1"));
    expect(manager.getState().activeAccount?.accountId).toBe("acct-1");

    manager.dispose();
  });

  it("deletes account remotely when /v1/me succeeds or falls back to portal deletion while wiping local vault tokens", async () => {
    const dir = makeTempDir();
    const vaultPath = path.join(dir, "accounts-delete.vault.json");
    const vault = new AccountVault(vaultPath, xorCipher);
    const cfg = {
      issuer: "https://auth.example.com",
      clientId: "desktop-client",
      directoryUrl: "https://relay.example.com",
      relayDomain: "relay.example.com",
    };

    const acct1Key = buildAccountKey(cfg.issuer, "acct-del-1");
    const acct2Key = buildAccountKey(cfg.issuer, "acct-del-2");
    vault.saveAccount(
      {
        version: 1,
        key: acct1Key,
        config: cfg,
        accountId: "acct-del-1",
        email: "del1@example.com",
        accessToken: "tok-del-1",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
      true,
    );
    vault.saveAccount(
      {
        version: 1,
        key: acct2Key,
        config: cfg,
        accountId: "acct-del-2",
        email: "del2@example.com",
        accessToken: "tok-del-2",
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
      false,
    );

    const openedUrls: string[] = [];
    const fetchMock: typeof fetch = vi.fn((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${cfg.issuer}/v1/me` && init?.method === "DELETE") {
        const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
        if (auth === "Bearer tok-del-1") {
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    const manager = new AccountAuthManager({
      vault,
      fetchImpl: fetchMock,
      defaultConfig: cfg,
      openExternal: (url) => {
        openedUrls.push(url);
        return Promise.resolve(true);
      },
    });

    // Direct deletion via DELETE /v1/me: removes local vault token cleanly without opening browser
    const firstDelete = await manager.deleteAccount(acct1Key);
    expect(firstDelete.deletedRemotely).toBe(true);
    expect(firstDelete.openedManagementUrl).toBeNull();
    expect(firstDelete.state.accounts).toHaveLength(1);
    expect(firstDelete.state.activeAccount?.key).toBe(acct2Key);
    expect(openedUrls).toHaveLength(0);

    // Portal fallback when issuer returns 404 on DELETE /v1/me: wipes local vault and opens /user portal
    const secondDelete = await manager.deleteAccount(acct2Key);
    expect(secondDelete.deletedRemotely).toBe(false);
    expect(secondDelete.openedManagementUrl).toBe("https://auth.example.com/user");
    expect(secondDelete.state.phase).toBe("signed_out");
    expect(secondDelete.state.accounts).toHaveLength(0);
    expect(openedUrls).toEqual(["https://auth.example.com/user"]);
    expect(vault.loadAll().accounts).toHaveLength(0);

    manager.dispose();
  });
});

describe("HEIC image decoding", () => {
  it("recognizes HEIC extensions and ISO BMFF ftyp container headers", () => {
    expect(isHeicFilename("IMG_0001.HEIC")).toBe(true);
    expect(isHeicFilename("photo.heif?token=abc")).toBe(true);
    expect(isHeicFilename("photo.png")).toBe(false);

    const heicBytes = Buffer.from([0x00, 0x00, 0x00, 0x18, ...Buffer.from("ftypheic"), 0, 0, 0, 0]);
    const mif1Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, ...Buffer.from("ftypmif1"), 0, 0, 0, 0]);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

    expect(isHeicBuffer(heicBytes)).toBe(true);
    expect(isHeicBuffer(mif1Bytes)).toBe(true);
    expect(isHeicBuffer(pngBytes)).toBe(false);
  });

  it("decodes via sips on macOS, falls back gracefully on unsupported tools, and cleans up temp directories", async () => {
    const tempRoot = makeTempDir("heic-temp-");
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

    const macRes = await decodeHeicToPng(new Uint8Array([1, 2, 3, 4]), {
      platform: "darwin",
      tempRoot,
      runner: (cmd, args) => {
        expect(cmd).toBe("/usr/bin/sips");
        const outIdx = args.indexOf("--out");
        expect(outIdx).toBeGreaterThan(-1);
        fs.writeFileSync(args[outIdx + 1]!, fakePng);
        return Promise.resolve({ exitCode: 0 });
      },
    });
    expect(macRes.ok).toBe(true);
    expect(macRes.mimeType).toBe("image/png");
    expect(Buffer.from(macRes.bytes!).equals(fakePng)).toBe(true);
    expect(fs.readdirSync(tempRoot)).toHaveLength(0);

    const linuxMissing = await decodeHeicToPng(new Uint8Array([1, 2, 3]), {
      platform: "linux",
      tempRoot,
      runner: () => Promise.resolve({ exitCode: 127, stderr: "not found" }),
    });
    expect(linuxMissing.ok).toBe(false);
    expect(linuxMissing.reason).toBe("not found");
    expect(fs.readdirSync(tempRoot)).toHaveLength(0);

    const emptyRes = await decodeHeicToPng(new Uint8Array(0), { tempRoot });
    expect(emptyRes.ok).toBe(false);

    const oversized = await decodeHeicToPng(new Uint8Array(MAX_HEIC_BYTES + 1), { tempRoot });
    expect(oversized.ok).toBe(false);
  });
});

describe("SnapshotCacheStore (offline on-disk cache)", () => {
  it("isolates server folders without collision, caps at 200 messages, enforces 0700/0600 modes, and drops stale/cleared writes", () => {
    const root = makeTempDir("snapshot-cache-");
    const store = new SnapshotCacheStore(root);

    expect(folderForServer("https://opensecond.example.com")).not.toBe(folderForServer("https://opensecond-example.com"));
    expect(folderForServer("http://a:8080")).not.toBe(folderForServer("http://a-8080"));

    const serverUrl = "https://hut.example.com:8443";
    const msgs = Array.from({ length: 250 }, (_, idx) => ({ id: idx + 1, mine: false, text: `msg ${idx + 1}`, time: "12:00" }));
    expect(store.writeRoom({ serverUrl, roomId: 2, savedAt: "2026-12-03T12:00:00Z", messages: msgs })).toBe(true);

    const readBack = store.readRoom(serverUrl, 2);
    expect(readBack?.messages).toHaveLength(KEPT_MESSAGES);
    expect((readBack?.messages[0] as { id: number }).id).toBe(51);
    expect(store.readRoom(serverUrl, 1)).toBeNull();

    const serverFolderPath = path.join(root, folderForServer(serverUrl));
    if (process.platform !== "win32") {
      expect(fs.statSync(serverFolderPath).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.join(serverFolderPath, "chat-2.json")).mode & 0o777).toBe(0o600);
    }

    // Corrupt file reads as null
    fs.writeFileSync(path.join(serverFolderPath, "chat-9.json"), "{");
    expect(store.readRoom(serverUrl, 9)).toBeNull();

    // Older save committed after newer save is dropped
    const older = store.prepareRoomWrite({
      serverUrl,
      roomId: 3,
      savedAt: "2026-12-03T12:00:00Z",
      messages: [{ id: 1, mine: false, text: "old", time: "12:00" }],
    });
    const newer = store.prepareRoomWrite({
      serverUrl,
      roomId: 3,
      savedAt: "2026-12-03T12:01:00Z",
      messages: [
        { id: 1, mine: false, text: "old", time: "12:00" },
        { id: 2, mine: false, text: "new", time: "12:01" },
      ],
    });
    expect(store.commitPreparedRoomWrite(newer)).toBe(true);
    expect(store.commitPreparedRoomWrite(older)).toBe(false);
    expect(store.readRoom(serverUrl, 3)?.messages).toHaveLength(2);

    // Clearing removes folder and drops writes prepared before the clear
    const beforeClear = store.prepareRoomWrite({
      serverUrl,
      roomId: 4,
      savedAt: "2026-12-03T12:02:00Z",
      messages: [{ id: 9, mine: false, text: "late", time: "12:02" }],
    });
    store.clearServer(serverUrl);
    expect(fs.existsSync(serverFolderPath)).toBe(false);
    expect(store.commitPreparedRoomWrite(beforeClear)).toBe(false);
    expect(fs.existsSync(serverFolderPath)).toBe(false);

    // Hash helper sanity check
    expect(folderForServer(serverUrl)).toBe(crypto.createHash("sha256").update(serverUrl, "utf8").digest("hex").slice(0, 32));
  });
});
