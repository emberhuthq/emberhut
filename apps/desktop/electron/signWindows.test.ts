// @vitest-environment node
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

interface SigningConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  endpoint: string;
  account: string;
  profile: string;
  timestampUrl: string;
}

interface ProcessResult {
  status: number | null;
  stdout?: string;
  stderr?: string;
  error?: Error;
}

interface SignWindowsModule {
  REQUIRED_ENV_VARS: readonly string[];
  DEFAULT_TIMESTAMP_URL: string;
  EXCLUDED_CREDENTIALS: readonly string[];
  readSigningConfig: (env?: NodeJS.ProcessEnv) => SigningConfig | null;
  findSignTool: (options?: {
    env?: NodeJS.ProcessEnv;
    existsSync?: (p: string) => boolean;
    readdirSync?: (p: string, opts?: unknown) => Array<string | { name: string; isDirectory: () => boolean }>;
  }) => string;
  findDlib: (options?: { env?: NodeJS.ProcessEnv; existsSync?: (p: string) => boolean }) => string;
  buildMetadata: (config: SigningConfig) => {
    Endpoint: string;
    CodeSigningAccountName: string;
    CertificateProfileName: string;
    ExcludeCredentials: string[];
  };
  normalizeDigestAlgorithm: (hash?: string) => string;
  buildSignToolArgs: (params: {
    filePath: string;
    dlibPath: string;
    metadataPath: string;
    timestampUrl: string;
    digestAlgorithm: string;
  }) => string[];
  isTransientSignError: (output: string) => boolean;
  signFileWithAzure: (
    filePath: string,
    options?: {
      hash?: string;
      env?: NodeJS.ProcessEnv;
      runProcess?: (cmd: string, args: string[], env: NodeJS.ProcessEnv) => ProcessResult;
      existsSync?: (p: string) => boolean;
      readdirSync?: (p: string, opts?: unknown) => Array<string | { name: string; isDirectory: () => boolean }>;
      sleep?: (ms: number) => Promise<void>;
      maxAttempts?: number;
      log?: (message: string) => void;
    },
  ) => Promise<{ signed: boolean; filePath?: string; digestAlgorithm?: string }>;
  verifyFileSignature: (
    filePath: string,
    options?: {
      env?: NodeJS.ProcessEnv;
      runProcess?: (cmd: string, args: string[], env: NodeJS.ProcessEnv) => ProcessResult;
      existsSync?: (p: string) => boolean;
      readdirSync?: (p: string, opts?: unknown) => Array<string | { name: string; isDirectory: () => boolean }>;
    },
  ) => { verified: boolean; filePath: string };
  sign: (configuration: { path: string; hash?: string }) => Promise<{ signed: boolean }>;
  default: (configuration: { path: string; hash?: string }) => Promise<{ signed: boolean }>;
}

const loadCjs = createRequire(import.meta.url);
const signWindows = loadCjs("../scripts/sign-windows.cjs") as SignWindowsModule;

function configuredEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    AZURE_TENANT_ID: "test-tenant",
    AZURE_CLIENT_ID: "test-client",
    AZURE_CLIENT_SECRET: "test-secret",
    AZURE_SIGNING_ENDPOINT: "https://eus.codesigning.azure.net",
    AZURE_SIGNING_ACCOUNT: "opensecond-signing",
    AZURE_SIGNING_PROFILE: "opensecond-public",
    AZURE_SIGNTOOL_PATH: "/mock/signtool.exe",
    AZURE_SIGNING_DLIB_PATH: "/mock/Azure.CodeSigning.Dlib.dll",
    ...overrides,
  };
}

describe("Windows Azure Trusted Signing script", () => {
  it("fails open when none of the Azure signing environment variables are set", async () => {
    expect(signWindows.readSigningConfig({})).toBeNull();

    const runProcess = vi.fn<() => ProcessResult>();
    const log = vi.fn();
    const result = await signWindows.signFileWithAzure("/mock/OpenSecond.exe", {
      env: {},
      runProcess,
      log,
    });

    expect(result).toEqual({ signed: false });
    expect(runProcess).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("[sign-windows] Azure Trusted Signing not configured; skipping Authenticode signing.");
  });

  it("throws a clear error listing missing variable names when partially configured", () => {
    expect(() =>
      signWindows.readSigningConfig({
        AZURE_TENANT_ID: "test-tenant",
        AZURE_SIGNING_ENDPOINT: "https://eus.codesigning.azure.net",
      }),
    ).toThrow(
      "Azure Trusted Signing is partially configured; missing: AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_PROFILE",
    );
  });

  it("validates AZURE_SIGNING_ENDPOINT URL requirements", () => {
    const validTrailing = signWindows.readSigningConfig(configuredEnv({ AZURE_SIGNING_ENDPOINT: "https://eus.codesigning.azure.net/" }));
    expect(validTrailing?.endpoint).toBe("https://eus.codesigning.azure.net");

    expect(() => signWindows.readSigningConfig(configuredEnv({ AZURE_SIGNING_ENDPOINT: "http://eus.codesigning.azure.net" }))).toThrow(
      "https://",
    );
    expect(() => signWindows.readSigningConfig(configuredEnv({ AZURE_SIGNING_ENDPOINT: "https://example.com" }))).toThrow(
      ".codesigning.azure.net",
    );
    const credentialEndpoint = ["https://user:pass", "eus.codesigning.azure.net"].join("@");
    expect(() => signWindows.readSigningConfig(configuredEnv({ AZURE_SIGNING_ENDPOINT: credentialEndpoint }))).toThrow("credentials");
  });

  it("rejects sha1 and accepts sha256, sha384, and sha512 digest algorithms", () => {
    expect(signWindows.normalizeDigestAlgorithm(undefined)).toBe("SHA256");
    expect(signWindows.normalizeDigestAlgorithm("sha256")).toBe("SHA256");
    expect(signWindows.normalizeDigestAlgorithm("sha384")).toBe("SHA384");
    expect(signWindows.normalizeDigestAlgorithm("SHA512")).toBe("SHA512");
    expect(() => signWindows.normalizeDigestAlgorithm("sha1")).toThrow("Unsupported signing digest algorithm");
  });

  it("writes metadata.json, runs signtool with expected arguments, and cleans up temp dir on success and failure", async () => {
    const tempDirsBefore = new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("opensecond-azsign-")));
    let capturedMetadata = "";
    let capturedMetadataPath = "";

    const runProcess = vi.fn((cmd: string, args: string[]) => {
      expect(cmd).toBe("/mock/signtool.exe");
      const dmdfIndex = args.indexOf("/dmdf");
      expect(dmdfIndex).toBeGreaterThan(-1);
      capturedMetadataPath = args[dmdfIndex + 1] ?? "";
      capturedMetadata = fs.readFileSync(capturedMetadataPath, "utf8");
      expect(args).toEqual([
        "sign",
        "/v",
        "/fd",
        "SHA256",
        "/tr",
        "http://timestamp.acs.microsoft.com",
        "/td",
        "SHA256",
        "/dlib",
        "/mock/Azure.CodeSigning.Dlib.dll",
        "/dmdf",
        capturedMetadataPath,
        "/mock/OpenSecond.exe",
      ]);
      return { status: 0, stdout: "Successfully signed", stderr: "" };
    });

    const log = vi.fn();
    const signed = await signWindows.signFileWithAzure("/mock/OpenSecond.exe", {
      hash: "sha256",
      env: configuredEnv(),
      existsSync: () => true,
      runProcess,
      log,
    });

    expect(signed).toEqual({
      signed: true,
      filePath: "/mock/OpenSecond.exe",
      digestAlgorithm: "SHA256",
    });
    expect(JSON.parse(capturedMetadata)).toEqual({
      Endpoint: "https://eus.codesigning.azure.net",
      CodeSigningAccountName: "opensecond-signing",
      CertificateProfileName: "opensecond-public",
      ExcludeCredentials: [...signWindows.EXCLUDED_CREDENTIALS],
    });
    expect(fs.existsSync(path.dirname(capturedMetadataPath))).toBe(false);

    // Also cleans up temp dir and redacts client secret when signtool fails
    let failedMetadataPath = "";
    const failingRun = vi.fn((_cmd: string, args: string[]) => {
      failedMetadataPath = args[args.indexOf("/dmdf") + 1] ?? "";
      return { status: 1, stderr: "403 Forbidden test-secret", stdout: "" };
    });
    await expect(
      signWindows.signFileWithAzure("/mock/OpenSecond.exe", {
        env: configuredEnv(),
        existsSync: () => true,
        runProcess: failingRun,
        log,
      }),
    ).rejects.toThrow(/403 Forbidden \[REDACTED\]/);
    expect(fs.existsSync(path.dirname(failedMetadataPath))).toBe(false);

    const tempDirsAfter = new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("opensecond-azsign-")));
    expect(tempDirsAfter).toEqual(tempDirsBefore);
  });

  it("retries transient timestamp errors and fails immediately on 403 auth errors", async () => {
    const sleep = vi.fn(() => Promise.resolve());
    const log = vi.fn();

    let attempt = 0;
    const transientThenPass = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return { status: 1, stderr: "SignTool Error: The specified timestamp server could not be reached.", stdout: "" };
      }
      return { status: 0, stdout: "Signed", stderr: "" };
    });

    const ok = await signWindows.signFileWithAzure("/mock/OpenSecond.exe", {
      env: configuredEnv(),
      existsSync: () => true,
      runProcess: transientThenPass,
      sleep,
      log,
    });
    expect(ok.signed).toBe(true);
    expect(transientThenPass).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);

    const authFail = vi.fn(() => ({
      status: 1,
      stderr: "403 Forbidden: caller lacks Artifact Signing Certificate Profile Signer role",
      stdout: "",
    }));
    const sleepAuth = vi.fn(() => Promise.resolve());
    await expect(
      signWindows.signFileWithAzure("/mock/OpenSecond.exe", {
        env: configuredEnv(),
        existsSync: () => true,
        runProcess: authFail,
        sleep: sleepAuth,
        log,
      }),
    ).rejects.toThrow("403 Forbidden");
    expect(authFail).toHaveBeenCalledTimes(1);
    expect(sleepAuth).not.toHaveBeenCalled();
  });

  it("selects the highest Windows SDK version in findSignTool and honors AZURE_SIGNTOOL_PATH", () => {
    const explicit = signWindows.findSignTool({
      env: { AZURE_SIGNTOOL_PATH: "C:\\tools\\signtool.exe" },
      existsSync: (p) => p === "C:\\tools\\signtool.exe",
    });
    expect(explicit).toBe("C:\\tools\\signtool.exe");

    expect(() =>
      signWindows.findSignTool({
        env: { AZURE_SIGNTOOL_PATH: "C:\\missing\\signtool.exe" },
        existsSync: () => false,
      }),
    ).toThrow("AZURE_SIGNTOOL_PATH does not exist");

    const kitRoot = "/mock/ProgramFilesX86";
    const binDir = path.join(kitRoot, "Windows Kits", "10", "bin");
    const newest = path.join(binDir, "10.0.26100.0", "x64", "signtool.exe");
    const older = path.join(binDir, "10.0.22621.0", "x64", "signtool.exe");

    const found = signWindows.findSignTool({
      env: { "ProgramFiles(x86)": kitRoot },
      existsSync: (p) => p === binDir || p === newest || p === older,
      readdirSync: () => ["10.0.22621.0", "10.0.26100.0", "x64"],
    });
    expect(found).toBe(newest);
  });

  it("verifies Authenticode signatures with signtool verify /pa /v", () => {
    const runPass = vi.fn(() => ({ status: 0, stdout: "Successfully verified", stderr: "" }));
    const verified = signWindows.verifyFileSignature("/mock/OpenSecond.exe", {
      env: { AZURE_SIGNTOOL_PATH: "/mock/signtool.exe" },
      existsSync: () => true,
      runProcess: runPass,
    });
    expect(verified).toEqual({ verified: true, filePath: "/mock/OpenSecond.exe" });
    expect(runPass).toHaveBeenCalledWith("/mock/signtool.exe", ["verify", "/pa", "/v", "/mock/OpenSecond.exe"], expect.any(Object));

    const runFail = vi.fn(() => ({ status: 1, stderr: "SignTool Error: No signature found.", stdout: "" }));
    expect(() =>
      signWindows.verifyFileSignature("/mock/OpenSecond.exe", {
        env: { AZURE_SIGNTOOL_PATH: "/mock/signtool.exe" },
        existsSync: () => true,
        runProcess: runFail,
      }),
    ).toThrow("signtool verify failed");
  });

  it("supports the electron-builder sign hook in fail-open mode", async () => {
    const originalEnv = { ...process.env };
    for (const key of signWindows.REQUIRED_ENV_VARS) {
      delete process.env[key];
    }
    try {
      await expect(signWindows.sign({ path: "/mock/OpenSecond.exe", hash: "sha256" })).resolves.toEqual({ signed: false });
      await expect(signWindows.default({ path: "/mock/OpenSecond.exe", hash: "sha256" })).resolves.toEqual({ signed: false });
    } finally {
      process.env = originalEnv;
    }
  });
});
