"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REQUIRED_ENV_VARS = [
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_SIGNING_ENDPOINT",
  "AZURE_SIGNING_ACCOUNT",
  "AZURE_SIGNING_PROFILE",
];

const DEFAULT_TIMESTAMP_URL = "http://timestamp.acs.microsoft.com";

const EXCLUDED_CREDENTIALS = [
  "ManagedIdentityCredential",
  "WorkloadIdentityCredential",
  "SharedTokenCacheCredential",
  "VisualStudioCredential",
  "VisualStudioCodeCredential",
  "AzureCliCredential",
  "AzurePowerShellCredential",
  "AzureDeveloperCliCredential",
  "InteractiveBrowserCredential",
];

const SUPPORTED_DIGESTS = new Set(["SHA256", "SHA384", "SHA512"]);
const ARTIFACT_SIGNING_HOST_SUFFIX = ".codesigning.azure.net";

let loggedUnsignedNotice = false;

function trimEnv(value) {
  return typeof value === "string" ? value.trim() : "";
}

function selectPathModule(targetPath) {
  return targetPath.includes("\\") || /^[A-Za-z]:/.test(targetPath) ? path.win32 : path;
}

function validateEndpointUrl(rawEndpoint) {
  let parsed;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    throw new Error(`Invalid AZURE_SIGNING_ENDPOINT URL: ${rawEndpoint}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`AZURE_SIGNING_ENDPOINT must use https:// (got ${parsed.protocol})`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(ARTIFACT_SIGNING_HOST_SUFFIX) || host.length <= ARTIFACT_SIGNING_HOST_SUFFIX.length) {
    throw new Error(`AZURE_SIGNING_ENDPOINT host must end with ${ARTIFACT_SIGNING_HOST_SUFFIX}`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("AZURE_SIGNING_ENDPOINT must not include credentials, query parameters, or fragments");
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new Error("AZURE_SIGNING_ENDPOINT must not include a path");
  }
  return parsed.origin;
}

function validateTimestampUrl(rawTimestampUrl) {
  let parsed;
  try {
    parsed = new URL(rawTimestampUrl);
  } catch {
    throw new Error(`Invalid AZURE_SIGNING_TIMESTAMP_URL URL: ${rawTimestampUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`AZURE_SIGNING_TIMESTAMP_URL must use http:// or https:// (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("AZURE_SIGNING_TIMESTAMP_URL must not include credentials");
  }
  return rawTimestampUrl;
}

function readSigningConfig(env = process.env) {
  const values = {};
  const missing = [];
  for (const key of REQUIRED_ENV_VARS) {
    const val = trimEnv(env[key]);
    values[key] = val;
    if (!val) {
      missing.push(key);
    }
  }

  if (missing.length === REQUIRED_ENV_VARS.length) {
    return null;
  }
  if (missing.length > 0) {
    throw new Error(`Azure Trusted Signing is partially configured; missing: ${missing.join(", ")}`);
  }

  const endpoint = validateEndpointUrl(values.AZURE_SIGNING_ENDPOINT);
  const rawTimestamp = trimEnv(env.AZURE_SIGNING_TIMESTAMP_URL);
  const timestampUrl = rawTimestamp ? validateTimestampUrl(rawTimestamp) : DEFAULT_TIMESTAMP_URL;

  return {
    tenantId: values.AZURE_TENANT_ID,
    clientId: values.AZURE_CLIENT_ID,
    clientSecret: values.AZURE_CLIENT_SECRET,
    endpoint,
    account: values.AZURE_SIGNING_ACCOUNT,
    profile: values.AZURE_SIGNING_PROFILE,
    timestampUrl,
  };
}

function compareVersionDesc(a, b) {
  const aParts = a.split(".").map((part) => Number(part));
  const bParts = b.split(".").map((part) => Number(part));
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    const av = aParts[i] || 0;
    const bv = bParts[i] || 0;
    if (av !== bv) {
      return bv - av;
    }
  }
  return 0;
}

function findSignTool(options = {}) {
  const { env = process.env, existsSync = fs.existsSync, readdirSync = fs.readdirSync } = options;
  const explicitPath = trimEnv(env.AZURE_SIGNTOOL_PATH);
  if (explicitPath) {
    if (!existsSync(explicitPath)) {
      throw new Error(`AZURE_SIGNTOOL_PATH does not exist: ${explicitPath}`);
    }
    return explicitPath;
  }

  const programRoots = [env["ProgramFiles(x86)"], env.ProgramFiles, "C:\\Program Files (x86)"].filter(
    (value, index, self) => Boolean(value) && self.indexOf(value) === index,
  );

  for (const root of programRoots) {
    const pathApi = selectPathModule(root);
    const binDir = pathApi.join(root, "Windows Kits", "10", "bin");
    if (!existsSync(binDir)) {
      continue;
    }

    let entries = [];
    try {
      entries = readdirSync(binDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    const versions = entries
      .map((entry) => {
        if (typeof entry === "string") {
          return entry;
        }
        return entry && typeof entry.isDirectory === "function" && entry.isDirectory() ? entry.name : null;
      })
      .filter((name) => Boolean(name) && /^\d+\.\d+\.\d+\.\d+$/.test(name))
      .sort(compareVersionDesc);

    for (const version of versions) {
      const candidate = pathApi.join(binDir, version, "x64", "signtool.exe");
      if (existsSync(candidate)) {
        return candidate;
      }
    }

    const directCandidate = pathApi.join(binDir, "x64", "signtool.exe");
    if (existsSync(directCandidate)) {
      return directCandidate;
    }
  }

  return "signtool.exe";
}

function findDlib(options = {}) {
  const { env = process.env, existsSync = fs.existsSync } = options;
  const explicitPath = trimEnv(env.AZURE_SIGNING_DLIB_PATH);
  if (explicitPath) {
    if (!existsSync(explicitPath)) {
      throw new Error(`AZURE_SIGNING_DLIB_PATH does not exist: ${explicitPath}`);
    }
    return explicitPath;
  }

  const localAppData = trimEnv(env.LOCALAPPDATA);
  if (localAppData) {
    const pathApi = selectPathModule(localAppData);
    const candidates = [
      pathApi.join(localAppData, "Microsoft", "MicrosoftArtifactSigningClientTools", "Azure.CodeSigning.Dlib.dll"),
      pathApi.join(localAppData, "Microsoft", "MicrosoftTrustedSigningClientTools", "Azure.CodeSigning.Dlib.dll"),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  throw new Error("Azure.CodeSigning.Dlib.dll not found. Set AZURE_SIGNING_DLIB_PATH or install Microsoft.ArtifactSigning.Client.");
}

function buildMetadata(config) {
  return {
    Endpoint: config.endpoint,
    CodeSigningAccountName: config.account,
    CertificateProfileName: config.profile,
    ExcludeCredentials: [...EXCLUDED_CREDENTIALS],
  };
}

function normalizeDigestAlgorithm(hash) {
  if (hash == null || String(hash).trim() === "") {
    return "SHA256";
  }
  const normalized = String(hash).trim().toUpperCase();
  if (!SUPPORTED_DIGESTS.has(normalized)) {
    throw new Error(`Unsupported signing digest algorithm "${hash}"; expected SHA256, SHA384, or SHA512.`);
  }
  return normalized;
}

function buildSignToolArgs({ filePath, dlibPath, metadataPath, timestampUrl, digestAlgorithm }) {
  return [
    "sign",
    "/v",
    "/fd",
    digestAlgorithm,
    "/tr",
    timestampUrl,
    "/td",
    digestAlgorithm,
    "/dlib",
    dlibPath,
    "/dmdf",
    metadataPath,
    filePath,
  ];
}

function isTransientSignError(output) {
  const text = String(output || "").toLowerCase();
  if (!text) {
    return false;
  }
  const hardFailurePatterns = ["401", "403", "unauthorized", "forbidden", "invalid_client", "aadsts"];
  if (hardFailurePatterns.some((pattern) => text.includes(pattern))) {
    return false;
  }
  const transientPatterns = [
    "timestamp",
    "timed out",
    "timeout",
    "429",
    "500",
    "502",
    "503",
    "504",
    "being used by another process",
    "temporarily unavailable",
    "could not be reached",
    "connection reset",
    "couldn't resolve host",
  ];
  return transientPatterns.some((pattern) => text.includes(pattern));
}

function sanitizeSecrets(text, secrets) {
  let result = String(text || "");
  for (const secret of secrets) {
    if (secret) {
      result = result.split(secret).join("[REDACTED]");
    }
  }
  return result;
}

function defaultRunProcess(cmd, args, env) {
  return childProcess.spawnSync(cmd, args, {
    env,
    encoding: "utf8",
    windowsHide: true,
  });
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function signFileWithAzure(filePath, options = {}) {
  const {
    hash,
    env = process.env,
    runProcess = defaultRunProcess,
    existsSync = fs.existsSync,
    readdirSync = fs.readdirSync,
    sleep = defaultSleep,
    maxAttempts = 3,
    log = console.log,
  } = options;

  const config = readSigningConfig(env);
  if (!config) {
    if (log !== console.log || !loggedUnsignedNotice) {
      if (log === console.log) {
        loggedUnsignedNotice = true;
      }
      log("[sign-windows] Azure Trusted Signing not configured; skipping Authenticode signing.");
    }
    return { signed: false };
  }

  if (!filePath || typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("Signing requires a non-empty file path.");
  }
  if (!existsSync(filePath)) {
    throw new Error(`File to sign does not exist: ${filePath}`);
  }

  const digestAlgorithm = normalizeDigestAlgorithm(hash);
  const signToolPath = findSignTool({ env, existsSync, readdirSync });
  const dlibPath = findDlib({ env, existsSync });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opensecond-azsign-"));
  const metadataPath = path.join(tmpDir, "metadata.json");

  try {
    fs.writeFileSync(metadataPath, JSON.stringify(buildMetadata(config), null, 2), { mode: 0o600 });
    const args = buildSignToolArgs({
      filePath,
      dlibPath,
      metadataPath,
      timestampUrl: config.timestampUrl,
      digestAlgorithm,
    });

    const childEnv = {
      ...env,
      AZURE_TENANT_ID: config.tenantId,
      AZURE_CLIENT_ID: config.clientId,
      AZURE_CLIENT_SECRET: config.clientSecret,
    };

    const attempts = Math.max(1, maxAttempts);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const result = runProcess(signToolPath, args, childEnv);
      if (result && !result.error && result.status === 0) {
        log(`[sign-windows] Signed ${filePath} (${digestAlgorithm})`);
        return { signed: true, filePath, digestAlgorithm };
      }

      const rawCombined = [result?.error?.message, result?.stderr, result?.stdout].filter(Boolean).join("\n");
      const combined = sanitizeSecrets(rawCombined, [config.clientSecret]);
      if (attempt < attempts && isTransientSignError(combined)) {
        const delayMs = attempt * 2000;
        log(`[sign-windows] Transient signing failure on attempt ${attempt}/${attempts}; retrying in ${delayMs}ms.`);
        await sleep(delayMs);
        continue;
      }

      const status = result?.error ? result.error.message : `exit ${String(result?.status ?? "unknown")}`;
      throw new Error(`signtool sign failed for ${filePath} (${status})${combined ? `: ${combined}` : ""}`);
    }

    throw new Error(`signtool sign failed for ${filePath}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function verifyFileSignature(filePath, options = {}) {
  const { env = process.env, runProcess = defaultRunProcess, existsSync = fs.existsSync, readdirSync = fs.readdirSync } = options;

  if (!filePath || typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("Signature verification requires a non-empty file path.");
  }
  if (!existsSync(filePath)) {
    throw new Error(`File to verify does not exist: ${filePath}`);
  }

  const signToolPath = findSignTool({ env, existsSync, readdirSync });
  const args = ["verify", "/pa", "/v", filePath];
  const result = runProcess(signToolPath, args, env);
  if (result && !result.error && result.status === 0) {
    return { verified: true, filePath };
  }

  const combined = sanitizeSecrets([result?.error?.message, result?.stderr, result?.stdout].filter(Boolean).join("\n"), [
    trimEnv(env.AZURE_CLIENT_SECRET),
  ]);
  const status = result?.error ? result.error.message : `exit ${String(result?.status ?? "unknown")}`;
  throw new Error(`signtool verify failed for ${filePath} (${status})${combined ? `: ${combined}` : ""}`);
}

async function sign(configuration) {
  if (!configuration || typeof configuration.path !== "string") {
    throw new Error("electron-builder signing configuration is missing a target file path.");
  }
  return signFileWithAzure(configuration.path, { hash: configuration.hash });
}

async function runCli(argv) {
  const verifyMode = argv.includes("--verify");
  const files = argv.filter((arg) => arg !== "--verify");
  if (files.length === 0) {
    console.error("Usage: node scripts/sign-windows.cjs [--verify] <file>...");
    process.exitCode = 1;
    return;
  }

  for (const filePath of files) {
    if (verifyMode) {
      verifyFileSignature(filePath);
      console.log(`[sign-windows] Verified Authenticode signature: ${filePath}`);
    } else {
      await signFileWithAzure(filePath);
    }
  }
}

if (require.main === module) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(`[sign-windows] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

module.exports = {
  REQUIRED_ENV_VARS,
  DEFAULT_TIMESTAMP_URL,
  EXCLUDED_CREDENTIALS,
  readSigningConfig,
  compareVersionDesc,
  findSignTool,
  findDlib,
  buildMetadata,
  normalizeDigestAlgorithm,
  buildSignToolArgs,
  isTransientSignError,
  signFileWithAzure,
  verifyFileSignature,
  sign,
  default: sign,
};
