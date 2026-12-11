import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type {
  AccountAuthState,
  AccountDeleteResult,
  AccountLinkedMachine,
  AccountProviderConfig,
  AccountSignedLink,
  AccountSignInFlow,
  AccountSignInProvider,
  AccountSummary,
} from "../src/shared/ipc.ts";
import type { CipherBackend } from "./credentials.ts";

/** `email` and `profile` put the address and name in the ID token, so the app can show who is signed in. */
export const OIDC_SCOPES = "openid offline_access email profile";
export const UNIVERSAL_CALLBACK_URL = "https://opensecond.ai/oauth/callback";
export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
const RENEW_BEFORE_SEC = 60;
const ASSUMED_LIFETIME_SEC = 3600;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const POLL_SLOW_DOWN_STEP_MS = 5_000;
const MAX_POLL_INTERVAL_MS = 60_000;
const MAX_DEVICE_LIFETIME_MS = 60 * 60 * 1000;
const PKCE_CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Validates that a provider origin is HTTPS (or loopback HTTP for local testing) with no credentials. */
export function validateWebOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    const isHttps = parsed.protocol === "https:";
    const isLoopbackHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]" || parsed.hostname === "::1");
    if (!isHttps && !isLoopbackHttp) return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

/** Normalizes a relay domain (lowercase host, optional port, no scheme or path). */
export function normalizeRelayDomain(raw: string): string | null {
  const trimmed = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (!trimmed || /[\s/@?#]/.test(trimmed)) return null;
  return trimmed;
}

/** The account variables `scripts/build-electron.ts` baked in (official builds); undefined under tests and dev. */
declare const __OPENSECOND_BUILD_ACCOUNT_ENV__: Record<string, string | undefined> | undefined;

/** The hosted account's settings this build carries; empty in builds from source. */
export const BUILD_ACCOUNT_ENV: Record<string, string | undefined> =
  typeof __OPENSECOND_BUILD_ACCOUNT_ENV__ === "object" && __OPENSECOND_BUILD_ACCOUNT_ENV__ ? __OPENSECOND_BUILD_ACCOUNT_ENV__ : {};

/** The default provider: the app's own environment when it names a whole one (self-hosters, dev, tests), else the build's. */
export function resolveAccountConfig(
  runtimeEnv: Record<string, string | undefined>,
  buildEnv: Record<string, string | undefined> = BUILD_ACCOUNT_ENV,
): AccountProviderConfig | null {
  return resolveAccountConfigFromEnv(runtimeEnv) ?? resolveAccountConfigFromEnv(buildEnv);
}

/** Reads optional build/runtime hosted-account configuration from environment variables. */
export function resolveAccountConfigFromEnv(env: Record<string, string | undefined>): AccountProviderConfig | null {
  const rawIssuer = env.OPENSECOND_ACCOUNT_ISSUER?.trim();
  const rawClientId = env.OPENSECOND_ACCOUNT_CLIENT_ID?.trim();
  const rawDirectory = env.OPENSECOND_DIRECTORY_URL?.trim();
  const rawRelay = env.OPENSECOND_RELAY_DOMAIN?.trim();
  if (!rawIssuer || !rawClientId || !rawDirectory || !rawRelay) return null;

  const issuer = validateWebOrigin(rawIssuer);
  const directoryUrl = validateWebOrigin(rawDirectory);
  const relayDomain = normalizeRelayDomain(rawRelay);
  if (!issuer || !directoryUrl || !relayDomain) return null;

  const associatedDomain = env.OPENSECOND_ASSOCIATED_DOMAIN?.trim() || null;
  return {
    issuer,
    clientId: rawClientId,
    directoryUrl,
    relayDomain,
    ...(associatedDomain ? { associatedDomain } : {}),
  };
}

function base64UrlEncode(buf: Uint8Array): string {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(segment: string): Buffer {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${pad}`, "base64");
}

export interface PkceFlow {
  verifier: string;
  challenge: string;
  state: string;
  callbackUrl: string;
}

/** Generates a PKCE S256 verifier, challenge, and CSRF state (RFC 7636). */
export function generatePkceFlow(
  callbackUrl = UNIVERSAL_CALLBACK_URL,
  randomBytes: (size: number) => Uint8Array = (size) => crypto.randomBytes(size),
): PkceFlow {
  const verifierBytes = randomBytes(32);
  const stateBytes = randomBytes(16);
  const verifier = base64UrlEncode(verifierBytes);
  const state = base64UrlEncode(stateBytes);
  const challenge = base64UrlEncode(crypto.createHash("sha256").update(verifier, "ascii").digest());
  return { verifier, challenge, state, callbackUrl };
}

export const VALID_ACCOUNT_PROVIDERS = ["apple", "google", "github", "email"] as const;

export function isAccountSignInProvider(value: unknown): value is AccountSignInProvider {
  return typeof value === "string" && (VALID_ACCOUNT_PROVIDERS as readonly string[]).includes(value);
}

/** Builds a validated self-service account management / deletion URL for the configured OIDC issuer. */
export function buildAccountDeletionUrl(issuer: string): string | null {
  const validIssuer = validateWebOrigin(issuer);
  return validIssuer ? `${validIssuer}/user` : null;
}

/** Builds an OIDC authorization request URL with PKCE S256 parameters and optional social/email provider hint. */
export function buildAuthorizeUrl(
  authorizationEndpoint: string,
  clientId: string,
  flow: PkceFlow,
  provider?: AccountSignInProvider,
): string {
  const url = new URL(authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", flow.callbackUrl);
  url.searchParams.set("scope", OIDC_SCOPES);
  url.searchParams.set("state", flow.state);
  url.searchParams.set("code_challenge", flow.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (provider) {
    url.searchParams.set("provider", provider);
  }
  return url.toString();
}

export type PkceCallbackResult = { ok: true; code: string } | { ok: false; kind: "not_ours" | "refused" | "no_code"; message: string };

/** Parses and verifies an incoming OAuth redirect callback URL against the active PKCE flow. */
export function parsePkceCallback(flow: PkceFlow, rawCallbackUrl: string): PkceCallbackResult {
  let parsed: URL;
  try {
    parsed = new URL(rawCallbackUrl);
  } catch {
    return { ok: false, kind: "not_ours", message: "The sign-in callback URL is invalid." };
  }

  let expected: URL;
  try {
    expected = new URL(flow.callbackUrl);
  } catch {
    return { ok: false, kind: "not_ours", message: "Invalid configured callback URL." };
  }

  const sameHttpCallback = parsed.origin === expected.origin && parsed.pathname === expected.pathname;
  const isDeepLinkCallback = parsed.protocol === "opensecond:" && parsed.hostname === "oauth" && parsed.pathname === "/callback";
  if (!sameHttpCallback && !isDeepLinkCallback) {
    return { ok: false, kind: "not_ours", message: "The sign-in came back for another request." };
  }

  const state = parsed.searchParams.get("state");
  if (state !== flow.state) {
    return { ok: false, kind: "not_ours", message: "The sign-in came back for another request." };
  }

  const error = parsed.searchParams.get("error");
  if (error) {
    return { ok: false, kind: "refused", message: `The account's provider refused the sign-in (${error}).` };
  }

  const code = parsed.searchParams.get("code")?.trim();
  if (!code) {
    return { ok: false, kind: "no_code", message: "The sign-in came back without a code." };
  }

  return { ok: true, code };
}

export interface OidcDiscovery {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  deviceAuthorizationEndpoint?: string;
  userinfoEndpoint?: string;
}

/** Validates an OIDC discovery document against the expected issuer. */
export function readOidcDiscovery(rawJson: unknown, expectedIssuer: string): OidcDiscovery {
  if (!rawJson || typeof rawJson !== "object") {
    throw new Error("The account's provider sent a discovery document this app can't read.");
  }
  const doc = rawJson as Record<string, unknown>;
  if (typeof doc.issuer !== "string" || typeof doc.authorization_endpoint !== "string" || typeof doc.token_endpoint !== "string") {
    throw new Error("The account's provider sent a discovery document this app can't read.");
  }
  const normalizedExpected = expectedIssuer.replace(/\/+$/, "");
  const normalizedDocIssuer = doc.issuer.replace(/\/+$/, "");
  if (normalizedDocIssuer !== normalizedExpected) {
    throw new Error("The account's provider says it is another issuer.");
  }

  const authorizationEndpoint = validateWebOrigin(doc.authorization_endpoint);
  const tokenEndpoint = validateWebOrigin(doc.token_endpoint);
  if (!authorizationEndpoint || !tokenEndpoint) {
    throw new Error("The account's provider gave an endpoint that isn't HTTPS.");
  }

  let deviceAuthorizationEndpoint: string | undefined;
  if (typeof doc.device_authorization_endpoint === "string" && doc.device_authorization_endpoint.trim()) {
    const validated = validateWebOrigin(doc.device_authorization_endpoint);
    if (!validated) throw new Error("The account's provider gave an endpoint that isn't HTTPS.");
    deviceAuthorizationEndpoint = validated;
  }

  let userinfoEndpoint: string | undefined;
  if (typeof doc.userinfo_endpoint === "string" && doc.userinfo_endpoint.trim()) {
    const validated = validateWebOrigin(doc.userinfo_endpoint);
    if (!validated) throw new Error("The account's provider gave an endpoint that isn't HTTPS.");
    userinfoEndpoint = validated;
  }

  return {
    issuer: normalizedDocIssuer,
    authorizationEndpoint,
    tokenEndpoint,
    deviceAuthorizationEndpoint,
    userinfoEndpoint,
  };
}

export interface IdTokenSubject {
  sub: string;
  email?: string;
  name?: string;
}

/** Extracts and validates `iss`, `aud`, `exp`, and `sub` from an OIDC ID token payload. */
export function parseIdTokenSubject(
  idToken: string,
  expectedIssuer: string,
  clientId: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): IdTokenSubject | null {
  const parts = idToken.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const claims = JSON.parse(base64UrlDecode(parts[1]).toString("utf8")) as Record<string, unknown>;
    if (typeof claims.iss !== "string" || typeof claims.sub !== "string" || typeof claims.exp !== "number") {
      return null;
    }
    if (claims.iss.replace(/\/+$/, "") !== expectedIssuer.replace(/\/+$/, "")) return null;
    const audMatches =
      typeof claims.aud === "string" ? claims.aud === clientId : Array.isArray(claims.aud) && claims.aud.some((item) => item === clientId);
    if (!audMatches) return null;
    if (claims.exp <= nowSec) return null;
    const sub = claims.sub.trim();
    if (!sub || sub.length > 255) return null;
    return {
      sub,
      ...(typeof claims.email === "string" && claims.email.trim() ? { email: claims.email.trim() } : {}),
      ...(typeof claims.name === "string" && claims.name.trim() ? { name: claims.name.trim() } : {}),
    };
  } catch {
    return null;
  }
}

export interface OAuthTokenAnswer {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
}

export type DevicePollOutcome =
  | { kind: "granted"; answer: OAuthTokenAnswer }
  | { kind: "pending" }
  | { kind: "slow_down"; retryAfterSec?: number }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "unavailable"; retryAfterSec?: number }
  | { kind: "failed"; error: string };

function parseRetryAfterSec(headerValue?: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const numeric = Number.parseInt(trimmed, 10);
  if (Number.isFinite(numeric) && numeric >= 0 && String(numeric) === trimmed) {
    return numeric;
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
  }
  return undefined;
}

/** Interprets RFC 8628 device grant token endpoint polling responses. */
export function parseDeviceGrantPoll(status: number, body: unknown, retryAfterHeader?: string | null): DevicePollOutcome {
  const retryAfterSec = parseRetryAfterSec(retryAfterHeader);
  if (status === 429) {
    return { kind: "slow_down", retryAfterSec };
  }
  if (status >= 500) {
    return { kind: "unavailable", retryAfterSec };
  }
  if (status >= 200 && status < 300 && body && typeof body === "object") {
    const obj = body as Partial<OAuthTokenAnswer>;
    if (typeof obj.access_token === "string" && obj.access_token) {
      return { kind: "granted", answer: obj as OAuthTokenAnswer };
    }
    return { kind: "failed", error: "missing access_token" };
  }
  if (status >= 400 && status < 500 && body && typeof body === "object") {
    const errCode = (body as { error?: unknown }).error;
    if (typeof errCode === "string") {
      if (errCode === "authorization_pending") return { kind: "pending" };
      if (errCode === "slow_down") return { kind: "slow_down", retryAfterSec };
      if (errCode === "access_denied") return { kind: "denied" };
      if (errCode === "expired_token") return { kind: "expired" };
      return { kind: "failed", error: errCode };
    }
  }
  return { kind: "failed", error: `status ${status}` };
}

export type DirectoryRefusal =
  | { kind: "sign_in"; message: string }
  | { kind: "later"; retryAfterSec?: number; message: string }
  | { kind: "refused"; code: string; message: string }
  | { kind: "unreadable"; status: number; message: string };

function formatLaterMessage(retryAfterSec?: number): string {
  if (typeof retryAfterSec === "number" && retryAfterSec >= 1 && retryAfterSec <= 90) {
    return `The account is busy right now. Try again in ${retryAfterSec} seconds.`;
  }
  if (typeof retryAfterSec === "number" && retryAfterSec > 90) {
    return `The account is busy right now. Try again in ${Math.ceil(retryAfterSec / 60)} minutes.`;
  }
  return "The account is busy right now. Try again in a minute.";
}

/** Maps directory HTTP errors and `DirectoryErrorCode` values to user-facing messages. */
export function mapDirectoryRefusal(status: number, body: unknown, retryAfterHeader?: string | null): DirectoryRefusal {
  if (status === 401) {
    return { kind: "sign_in", message: "You're signed out of your account. Sign in again." };
  }
  if (status === 429 || status === 503) {
    const retryAfterSec = parseRetryAfterSec(retryAfterHeader);
    return { kind: "later", retryAfterSec, message: formatLaterMessage(retryAfterSec) };
  }
  if (body && typeof body === "object") {
    const candidate = body as { code?: unknown; error?: unknown };
    if (typeof candidate.code === "string") {
      const serverMsg = typeof candidate.error === "string" && candidate.error ? candidate.error : `Directory error (${candidate.code})`;
      switch (candidate.code) {
        case "account-full":
          return {
            kind: "refused",
            code: candidate.code,
            message: "This account has all the huts it can hold. Unlink one first.",
          };
        case "linked-elsewhere":
          return {
            kind: "refused",
            code: candidate.code,
            message: "This hut is linked to another account. Unlink it there first.",
          };
        case "stale":
          return {
            kind: "refused",
            code: candidate.code,
            message:
              "The link is too old: this computer's clock is more than 5 minutes off, or the hut was linked or unlinked after it was signed. Check the clock and try again.",
          };
        case "replayed":
          return {
            kind: "refused",
            code: candidate.code,
            message: "That link was already used. Try again.",
          };
        case "not-found":
          return {
            kind: "refused",
            code: candidate.code,
            message: "That hut isn't in this account any more.",
          };
        default:
          return { kind: "refused", code: candidate.code, message: serverMsg };
      }
    }
  }
  return { kind: "unreadable", status, message: `The account's service sent an answer this app can't read (status ${status}).` };
}

export interface StoredAccountRecord {
  version: number;
  key: string;
  config: AccountProviderConfig;
  accountId: string;
  email?: string | null;
  name?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: number;
  unkeptReason?: string | null;
}

interface AccountVaultEnvelope {
  encrypted: boolean;
  data: string;
}

interface AccountVaultFile {
  version: number;
  activeKey: string | null;
  records: Record<string, AccountVaultEnvelope>;
}

export function buildAccountKey(issuer: string, accountId: string): string {
  return `${issuer.replace(/\/+$/, "")}::${accountId}`;
}

/** `safeStorage`-backed multi-account token vault stored with owner-only `0600` permissions. */
export class AccountVault {
  constructor(
    private readonly vaultPath: string,
    private readonly cipher: CipherBackend,
  ) {}

  private readFile(): AccountVaultFile {
    try {
      const raw = fs.readFileSync(this.vaultPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<AccountVaultFile>;
      if (parsed && parsed.version === 1 && parsed.records && typeof parsed.records === "object") {
        return {
          version: 1,
          activeKey: typeof parsed.activeKey === "string" ? parsed.activeKey : null,
          records: parsed.records,
        };
      }
      return { version: 1, activeKey: null, records: {} };
    } catch {
      return { version: 1, activeKey: null, records: {} };
    }
  }

  private writeFile(doc: AccountVaultFile): void {
    fs.mkdirSync(path.dirname(this.vaultPath), { recursive: true, mode: 0o700 });
    const tmp = `${this.vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.vaultPath);
  }

  private encodeRecord(record: StoredAccountRecord): AccountVaultEnvelope {
    const json = JSON.stringify(record);
    if (this.cipher.isAvailable()) {
      return {
        encrypted: true,
        data: this.cipher.encrypt(json).toString("base64"),
      };
    }
    return {
      encrypted: false,
      data: Buffer.from(json, "utf8").toString("base64"),
    };
  }

  private decodeRecord(envelope: AccountVaultEnvelope | undefined): StoredAccountRecord | null {
    if (!envelope || typeof envelope.data !== "string") return null;
    try {
      const json = envelope.encrypted
        ? this.cipher.isAvailable()
          ? this.cipher.decrypt(Buffer.from(envelope.data, "base64"))
          : null
        : Buffer.from(envelope.data, "base64").toString("utf8");
      if (!json) return null;
      const parsed = JSON.parse(json) as Partial<StoredAccountRecord>;
      if (typeof parsed.key !== "string" || typeof parsed.accessToken !== "string" || typeof parsed.accountId !== "string") {
        return null;
      }
      return parsed as StoredAccountRecord;
    } catch {
      return null;
    }
  }

  loadAll(): { activeKey: string | null; accounts: StoredAccountRecord[] } {
    const doc = this.readFile();
    const accounts: StoredAccountRecord[] = [];
    for (const env of Object.values(doc.records)) {
      const decoded = this.decodeRecord(env);
      if (decoded) accounts.push(decoded);
    }
    const activeKey = doc.activeKey && accounts.some((a) => a.key === doc.activeKey) ? doc.activeKey : (accounts[0]?.key ?? null);
    return { activeKey, accounts };
  }

  saveAccount(record: StoredAccountRecord, makeActive = true): void {
    const doc = this.readFile();
    doc.records[record.key] = this.encodeRecord(record);
    if (makeActive || !doc.activeKey) {
      doc.activeKey = record.key;
    }
    this.writeFile(doc);
  }

  setActiveKey(key: string | null): void {
    const doc = this.readFile();
    doc.activeKey = key && doc.records[key] ? key : null;
    this.writeFile(doc);
  }

  removeAccount(key: string): { activeKey: string | null; accounts: StoredAccountRecord[] } {
    const doc = this.readFile();
    delete doc.records[key];
    if (doc.activeKey === key) {
      doc.activeKey = Object.keys(doc.records)[0] ?? null;
    }
    this.writeFile(doc);
    return this.loadAll();
  }

  clearAll(): void {
    this.writeFile({ version: 1, activeKey: null, records: {} });
  }
}

export interface AccountAuthManagerOptions {
  vault: AccountVault;
  fetchImpl?: FetchLike;
  openExternal: (url: string) => Promise<boolean>;
  defaultConfig?: AccountProviderConfig | null;
  now?: () => number;
  onChange?: (state: AccountAuthState) => void;
}

function toSummary(record: StoredAccountRecord): AccountSummary {
  return {
    key: record.key,
    accountId: record.accountId,
    email: record.email ?? null,
    name: record.name ?? null,
    issuer: record.config.issuer,
    clientId: record.config.clientId,
    directoryUrl: record.config.directoryUrl,
    relayDomain: record.config.relayDomain,
    expiresAt: record.expiresAt,
    unkeptReason: record.unkeptReason ?? null,
  };
}

function sanitizeProviderConfig(raw: AccountProviderConfig): AccountProviderConfig {
  const issuer = validateWebOrigin(raw.issuer);
  const directoryUrl = validateWebOrigin(raw.directoryUrl);
  const relayDomain = normalizeRelayDomain(raw.relayDomain);
  const clientId = raw.clientId.trim();
  if (!issuer || !directoryUrl || !relayDomain || !clientId) {
    throw new Error("Invalid cloud account provider settings.");
  }
  return {
    issuer,
    clientId,
    directoryUrl,
    relayDomain,
    ...(raw.associatedDomain?.trim() ? { associatedDomain: raw.associatedDomain.trim() } : {}),
  };
}

/** Coordinates OIDC discovery, PKCE & device-grant sign-in, token renewal, directory API calls, and account switching. */
export class AccountAuthManager {
  private readonly vault: AccountVault;
  private readonly fetchImpl: FetchLike;
  private readonly openExternal: (url: string) => Promise<boolean>;
  private readonly defaultConfig: AccountProviderConfig | null;
  private readonly now: () => number;
  private readonly onChange?: (state: AccountAuthState) => void;

  private accounts = new Map<string, StoredAccountRecord>();
  private activeKey: string | null = null;
  private discoveryCache = new Map<string, OidcDiscovery>();
  private renewPromises = new Map<string, Promise<StoredAccountRecord>>();
  private machines: AccountLinkedMachine[] | null = null;
  private fetchingMachines = false;
  private signIn: AccountSignInFlow | null = null;
  private error: string | null = null;
  private attempt = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private activePkce: { attempt: number; config: AccountProviderConfig; flow: PkceFlow; server: http.Server | null } | null = null;

  constructor(options: AccountAuthManagerOptions) {
    this.vault = options.vault;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.openExternal = options.openExternal;
    this.defaultConfig = options.defaultConfig ?? null;
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange;

    const loaded = this.vault.loadAll();
    this.activeKey = loaded.activeKey;
    for (const rec of loaded.accounts) {
      this.accounts.set(rec.key, rec);
    }
  }

  private emit(): AccountAuthState {
    const state = this.getState();
    this.onChange?.(state);
    return state;
  }

  private stopActiveSignInArtifacts(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activePkce?.server) {
      try {
        this.activePkce.server.close();
      } catch {
        // Ignore close errors
      }
    }
    this.activePkce = null;
  }

  getState(): AccountAuthState {
    const active = this.activeKey ? (this.accounts.get(this.activeKey) ?? null) : null;
    const phase: AccountAuthState["phase"] = this.signIn ? "signing_in" : active ? "signed_in" : "signed_out";
    return {
      configured: Boolean(this.defaultConfig || this.accounts.size > 0),
      defaultConfig: this.defaultConfig,
      phase,
      activeAccount: active ? toSummary(active) : null,
      accounts: Array.from(this.accounts.values()).map(toSummary),
      signIn: this.signIn,
      machines: this.machines,
      fetchingMachines: this.fetchingMachines,
      error: this.error,
    };
  }

  private resolveConfig(override?: AccountProviderConfig): AccountProviderConfig {
    if (override) return sanitizeProviderConfig(override);
    const active = this.activeKey ? this.accounts.get(this.activeKey) : undefined;
    if (active) return active.config;
    if (this.defaultConfig) return this.defaultConfig;
    throw new Error("Cloud account provider settings are not configured.");
  }

  private async getDiscovery(issuer: string): Promise<OidcDiscovery> {
    const cached = this.discoveryCache.get(issuer);
    if (cached) return cached;
    const url = `${issuer}/.well-known/openid-configuration`;
    const res = await this.fetchImpl(url, { method: "GET" });
    if (!res.ok) {
      throw new Error(`Discovery failed (status ${res.status}).`);
    }
    const json: unknown = await res.json();
    const found = readOidcDiscovery(json, issuer);
    this.discoveryCache.set(issuer, found);
    return found;
  }

  private async resolveSubject(config: AccountProviderConfig, discovery: OidcDiscovery, answer: OAuthTokenAnswer): Promise<IdTokenSubject> {
    if (answer.id_token) {
      const fromId = parseIdTokenSubject(answer.id_token, config.issuer, config.clientId, Math.floor(this.now() / 1000));
      if (fromId) return fromId;
    }
    if (discovery.userinfoEndpoint) {
      const res = await this.fetchImpl(discovery.userinfoEndpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${answer.access_token}` },
      });
      if (res.ok) {
        const info = (await res.json()) as Record<string, unknown>;
        if (typeof info.sub === "string" && info.sub.trim()) {
          return {
            sub: info.sub.trim(),
            ...(typeof info.email === "string" && info.email.trim() ? { email: info.email.trim() } : {}),
            ...(typeof info.name === "string" && info.name.trim() ? { name: info.name.trim() } : {}),
          };
        }
      }
    }
    throw new Error("The account's provider did not identify the signed-in account.");
  }

  private async commitGrantedTokens(
    attempt: number,
    config: AccountProviderConfig,
    discovery: OidcDiscovery,
    answer: OAuthTokenAnswer,
  ): Promise<AccountAuthState> {
    const subject = await this.resolveSubject(config, discovery, answer);
    if (attempt !== this.attempt) {
      return this.getState();
    }
    const nowSec = Math.floor(this.now() / 1000);
    const expiresAt = nowSec + (typeof answer.expires_in === "number" && answer.expires_in > 0 ? answer.expires_in : ASSUMED_LIFETIME_SEC);
    const key = buildAccountKey(config.issuer, subject.sub);
    const record: StoredAccountRecord = {
      version: 1,
      key,
      config,
      accountId: subject.sub,
      email: subject.email ?? null,
      name: subject.name ?? null,
      accessToken: answer.access_token,
      refreshToken: answer.refresh_token ?? null,
      expiresAt,
    };
    this.accounts.set(key, record);
    this.activeKey = key;
    this.vault.saveAccount(record, true);
    this.signIn = null;
    this.error = null;
    this.machines = null;
    this.stopActiveSignInArtifacts();
    this.emit();
    try {
      await this.listMachines();
    } catch {
      // Directory error is reflected in state.error
    }
    return this.getState();
  }

  async startDeviceGrant(overrideConfig?: AccountProviderConfig): Promise<AccountAuthState> {
    const config = this.resolveConfig(overrideConfig);
    this.attempt += 1;
    const attempt = this.attempt;
    this.stopActiveSignInArtifacts();
    this.error = null;
    this.signIn = { kind: "starting" };
    this.emit();

    try {
      const discovery = await this.getDiscovery(config.issuer);
      if (attempt !== this.attempt) return this.getState();
      if (!discovery.deviceAuthorizationEndpoint) {
        throw new Error("The account's provider doesn't offer sign-in with a code.");
      }

      const body = new URLSearchParams({
        client_id: config.clientId,
        scope: OIDC_SCOPES,
      });
      const res = await this.fetchImpl(discovery.deviceAuthorizationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (!res.ok) {
        throw new Error(`Device authorization failed (status ${res.status}).`);
      }
      const auth = (await res.json()) as {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        verification_uri_complete?: string;
        expires_in?: number;
        interval?: number;
      };
      if (!auth.device_code || !auth.user_code || !auth.verification_uri) {
        throw new Error("The account's provider sent an unreadable device authorization.");
      }
      const deviceCode = auth.device_code;
      const verifiedPage = validateWebOrigin(auth.verification_uri_complete ?? auth.verification_uri);
      if (!verifiedPage) {
        throw new Error("The account's provider gave a sign-in page that isn't HTTPS.");
      }

      const lifetimeMs = Math.min(
        MAX_DEVICE_LIFETIME_MS,
        Math.max(10_000, (typeof auth.expires_in === "number" ? auth.expires_in : 600) * 1000),
      );
      const deadlineMs = this.now() + lifetimeMs;
      let intervalMs =
        typeof auth.interval === "number" && auth.interval > 0
          ? Math.min(MAX_POLL_INTERVAL_MS, auth.interval * 1000)
          : DEFAULT_POLL_INTERVAL_MS;

      if (attempt !== this.attempt) return this.getState();

      this.signIn = {
        kind: "device_code",
        userCode: auth.user_code,
        pageUrl: verifiedPage,
        expiresAt: deadlineMs,
      };
      this.emit();

      const pollOnce = async () => {
        if (attempt !== this.attempt) return;
        if (this.now() >= deadlineMs) {
          this.signIn = null;
          this.error = "That sign-in code ran out before it was approved. Try again.";
          this.emit();
          return;
        }
        try {
          const pollBody = new URLSearchParams({
            grant_type: DEVICE_GRANT_TYPE,
            device_code: deviceCode,
            client_id: config.clientId,
          });
          const pollRes = await this.fetchImpl(discovery.tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: pollBody.toString(),
          });
          let parsedBody: unknown = null;
          try {
            parsedBody = await pollRes.json();
          } catch {
            parsedBody = null;
          }
          const outcome = parseDeviceGrantPoll(pollRes.status, parsedBody, pollRes.headers.get("retry-after"));
          if (attempt !== this.attempt) return;

          switch (outcome.kind) {
            case "granted":
              await this.commitGrantedTokens(attempt, config, discovery, outcome.answer);
              return;
            case "pending":
            case "unavailable":
              break;
            case "slow_down":
              intervalMs = Math.min(
                MAX_POLL_INTERVAL_MS,
                outcome.retryAfterSec ? outcome.retryAfterSec * 1000 : intervalMs + POLL_SLOW_DOWN_STEP_MS,
              );
              break;
            case "denied":
              this.signIn = null;
              this.error = "Sign-in was declined.";
              this.emit();
              return;
            case "expired":
              this.signIn = null;
              this.error = "That sign-in code ran out before it was approved. Try again.";
              this.emit();
              return;
            case "failed":
              this.signIn = null;
              this.error = `Sign-in failed (${outcome.error}).`;
              this.emit();
              return;
          }
        } catch {
          // Network hiccup: keep polling until expiry
        }
        if (attempt === this.attempt && this.now() + intervalMs < deadlineMs) {
          this.pollTimer = setTimeout(() => {
            pollOnce().catch(() => undefined);
          }, intervalMs);
          if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();
        } else if (attempt === this.attempt) {
          this.signIn = null;
          this.error = "That sign-in code ran out before it was approved. Try again.";
          this.emit();
        }
      };

      this.pollTimer = setTimeout(() => {
        pollOnce().catch(() => undefined);
      }, intervalMs);
      if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();
      return this.getState();
    } catch (err) {
      if (attempt === this.attempt) {
        this.signIn = null;
        this.error = err instanceof Error ? err.message : "Could not start device sign-in.";
        this.emit();
      }
      return this.getState();
    }
  }

  async startPkceSignIn(overrideConfig?: AccountProviderConfig, provider?: AccountSignInProvider): Promise<AccountAuthState> {
    const config = this.resolveConfig(overrideConfig);
    this.attempt += 1;
    const attempt = this.attempt;
    this.stopActiveSignInArtifacts();
    this.error = null;
    this.signIn = { kind: "starting", ...(provider ? { provider } : {}) };
    this.emit();

    try {
      const discovery = await this.getDiscovery(config.issuer);
      if (attempt !== this.attempt) return this.getState();

      let server: http.Server | null = null;
      let callbackUrl = config.associatedDomain ? UNIVERSAL_CALLBACK_URL : "http://127.0.0.1:0/oauth/callback";

      if (!config.associatedDomain) {
        const started = await new Promise<{ server: http.Server; port: number }>((resolve, reject) => {
          const srv = http.createServer((req, res) => {
            const addr = srv.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            const fullUrl = `http://127.0.0.1:${port}${req.url ?? "/"}`;
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              "<!doctype html><html><body style='font-family:system-ui;padding:32px'><h2>Sign-in received</h2><p>You can close this tab and return to OpenSecond.</p></body></html>",
            );
            this.handleOAuthCallback(fullUrl).catch(() => undefined);
          });
          srv.once("error", reject);
          srv.listen(0, "127.0.0.1", () => {
            const addr = srv.address();
            if (!addr || typeof addr === "string") {
              reject(new Error("Could not bind local OAuth callback port."));
              return;
            }
            resolve({ server: srv, port: addr.port });
          });
        });
        server = started.server;
        callbackUrl = `http://127.0.0.1:${started.port}/oauth/callback`;
      }

      const flow = generatePkceFlow(callbackUrl);
      const authorizeUrl = buildAuthorizeUrl(discovery.authorizationEndpoint, config.clientId, flow, provider);

      if (attempt !== this.attempt) {
        server?.close();
        return this.getState();
      }

      this.activePkce = { attempt, config, flow, server };
      this.signIn = { kind: "pkce_window", ...(provider ? { provider } : {}), pageUrl: authorizeUrl };
      this.emit();

      const opened = await this.openExternal(authorizeUrl);
      if (!opened && attempt === this.attempt) {
        this.error = "Open the sign-in link in your browser to continue.";
        this.emit();
      }

      this.pollTimer = setTimeout(() => {
        if (this.activePkce?.attempt === attempt) {
          this.stopActiveSignInArtifacts();
          this.signIn = null;
          this.error = "Browser sign-in timed out. Try again.";
          this.emit();
        }
      }, PKCE_CALLBACK_TIMEOUT_MS);
      if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();

      return this.getState();
    } catch (err) {
      if (attempt === this.attempt) {
        this.stopActiveSignInArtifacts();
        this.signIn = null;
        this.error = err instanceof Error ? err.message : "Could not start browser sign-in.";
        this.emit();
      }
      return this.getState();
    }
  }

  /** Completes an active PKCE sign-in from a loopback HTTP request or `opensecond://oauth/callback` deep link. */
  async handleOAuthCallback(rawCallbackUrl: string): Promise<boolean> {
    const pending = this.activePkce;
    if (!pending) return false;
    const parsed = parsePkceCallback(pending.flow, rawCallbackUrl);
    if (!parsed.ok) {
      if (parsed.kind === "not_ours") return false;
      if (pending.attempt === this.attempt) {
        this.stopActiveSignInArtifacts();
        this.signIn = null;
        this.error = parsed.message;
        this.emit();
      }
      return true;
    }

    const attempt = pending.attempt;
    const { config, flow } = pending;
    this.stopActiveSignInArtifacts();

    try {
      const discovery = await this.getDiscovery(config.issuer);
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        client_id: config.clientId,
        code: parsed.code,
        redirect_uri: flow.callbackUrl,
        code_verifier: flow.verifier,
      });
      const res = await this.fetchImpl(discovery.tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      const json = (await res.json()) as Partial<OAuthTokenAnswer> & { error?: string };
      if (!res.ok || typeof json.access_token !== "string") {
        throw new Error(json.error ? `Sign-in failed (${json.error}).` : `Token exchange failed (status ${res.status}).`);
      }
      await this.commitGrantedTokens(attempt, config, discovery, json as OAuthTokenAnswer);
    } catch (err) {
      if (attempt === this.attempt) {
        this.signIn = null;
        this.error = err instanceof Error ? err.message : "Could not complete sign-in.";
        this.emit();
      }
    }
    return true;
  }

  cancelSignIn(): AccountAuthState {
    this.attempt += 1;
    this.stopActiveSignInArtifacts();
    this.signIn = null;
    this.error = null;
    return this.emit();
  }

  async switchAccount(key: string): Promise<AccountAuthState> {
    if (!this.accounts.has(key)) {
      throw new Error("Selected account is not signed in.");
    }
    this.activeKey = key;
    this.vault.setActiveKey(key);
    this.machines = null;
    this.error = null;
    this.emit();
    try {
      await this.listMachines();
    } catch {
      // Reflected in state.error
    }
    return this.getState();
  }

  signOut(key?: string): AccountAuthState {
    if (key) {
      const removed = this.vault.removeAccount(key);
      this.accounts.delete(key);
      this.activeKey = removed.activeKey;
    } else {
      this.attempt += 1;
      this.stopActiveSignInArtifacts();
      this.accounts.clear();
      this.activeKey = null;
      this.signIn = null;
      this.vault.clearAll();
    }
    this.machines = null;
    this.error = null;
    return this.emit();
  }

  async deleteAccount(key?: string): Promise<AccountDeleteResult> {
    const targetKey = key ?? this.activeKey ?? undefined;
    const record = targetKey ? this.accounts.get(targetKey) : undefined;
    if (!record) {
      return { state: this.getState(), deletedRemotely: false, openedManagementUrl: null };
    }

    let deletedRemotely = false;
    try {
      const endpoint = `${record.config.issuer.replace(/\/+$/, "")}/v1/me`;
      const res = await this.fetchImpl(endpoint, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${record.accessToken}` },
      });
      deletedRemotely = res.ok;
    } catch {
      deletedRemotely = false;
    }

    const state = this.signOut(record.key);
    let openedManagementUrl: string | null = null;
    if (!deletedRemotely) {
      const managementUrl = buildAccountDeletionUrl(record.config.issuer);
      if (managementUrl) {
        const opened = await this.openExternal(managementUrl);
        openedManagementUrl = opened ? managementUrl : null;
      }
    }

    return { state, deletedRemotely, openedManagementUrl };
  }

  private async getFreshRecord(record: StoredAccountRecord): Promise<StoredAccountRecord> {
    const nowSec = Math.floor(this.now() / 1000);
    if (nowSec + RENEW_BEFORE_SEC < record.expiresAt) {
      return record;
    }
    return this.renewRecord(record);
  }

  private async renewRecord(record: StoredAccountRecord): Promise<StoredAccountRecord> {
    const existing = this.renewPromises.get(record.key);
    if (existing) return existing;

    const promise = (async () => {
      if (!record.refreshToken) {
        this.signOut(record.key);
        throw new Error("You're signed out of your account. Sign in again.");
      }
      const discovery = await this.getDiscovery(record.config.issuer);
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: record.config.clientId,
        refresh_token: record.refreshToken,
      });
      const res = await this.fetchImpl(discovery.tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (res.status === 429 || res.status >= 500) {
        const ref = mapDirectoryRefusal(res.status, json, res.headers.get("retry-after"));
        throw new Error(ref.message);
      }
      if (!res.ok) {
        const errCode = json && typeof json === "object" ? (json as { error?: unknown }).error : undefined;
        if (errCode === "invalid_grant") {
          this.signOut(record.key);
          throw new Error("You're signed out of your account. Sign in again.");
        }
        throw new Error(typeof errCode === "string" ? `Token renewal failed (${errCode}).` : `Token renewal failed (${res.status}).`);
      }
      const answer = json as Partial<OAuthTokenAnswer>;
      if (typeof answer.access_token !== "string" || !answer.access_token) {
        throw new Error("Token renewal returned no access token.");
      }
      const nowSec = Math.floor(this.now() / 1000);
      const updated: StoredAccountRecord = {
        ...record,
        accessToken: answer.access_token,
        refreshToken: answer.refresh_token ?? record.refreshToken,
        expiresAt: nowSec + (typeof answer.expires_in === "number" && answer.expires_in > 0 ? answer.expires_in : ASSUMED_LIFETIME_SEC),
      };
      this.accounts.set(updated.key, updated);
      this.vault.saveAccount(updated, this.activeKey === updated.key);
      return updated;
    })().finally(() => {
      this.renewPromises.delete(record.key);
    });

    this.renewPromises.set(record.key, promise);
    return promise;
  }

  /** Returns a fresh OIDC/Clerk Bearer JWT for the active signed-in account, or null when signed out. */
  async getActiveAccessToken(): Promise<string | null> {
    const initial = this.activeKey ? this.accounts.get(this.activeKey) : undefined;
    if (!initial) return null;
    try {
      const fresh = await this.getFreshRecord(initial);
      return fresh.accessToken || null;
    } catch {
      return null;
    }
  }

  private async authorizedDirectory<T>(makeReq: () => { path: string; method: string; body?: string }, expectedStatus: number): Promise<T> {
    const initial = this.activeKey ? this.accounts.get(this.activeKey) : undefined;
    if (!initial) {
      throw new Error("You're signed out of your account. Sign in again.");
    }
    let current = await this.getFreshRecord(initial);
    const reqInit = makeReq();
    const send = (token: string) =>
      this.fetchImpl(`${current.config.directoryUrl}${reqInit.path}`, {
        method: reqInit.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(reqInit.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(reqInit.body ? { body: reqInit.body } : {}),
      });

    let res = await send(current.accessToken);
    if (res.status === 401) {
      current = await this.renewRecord(current);
      res = await send(current.accessToken);
      if (res.status === 401) {
        this.signOut(current.key);
        throw new Error("You're signed out of your account. Sign in again.");
      }
    }

    let parsedBody: unknown = null;
    if (res.status !== 204) {
      try {
        parsedBody = await res.json();
      } catch {
        parsedBody = null;
      }
    }

    if (res.status !== expectedStatus) {
      const refusal = mapDirectoryRefusal(res.status, parsedBody, res.headers.get("retry-after"));
      if (refusal.kind === "sign_in") {
        this.signOut(current.key);
      }
      throw new Error(refusal.message);
    }

    return parsedBody as T;
  }

  async listMachines(): Promise<AccountLinkedMachine[]> {
    this.fetchingMachines = true;
    this.emit();
    try {
      const res = await this.authorizedDirectory<{ machines?: AccountLinkedMachine[] }>(
        () => ({ path: "/v1/machines", method: "GET" }),
        200,
      );
      const list = Array.isArray(res?.machines) ? res.machines : [];
      this.machines = list;
      this.error = null;
      return list;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Could not load account huts.";
      throw err;
    } finally {
      this.fetchingMachines = false;
      this.emit();
    }
  }

  async linkMachine(signedLink: AccountSignedLink): Promise<AccountLinkedMachine> {
    try {
      const machine = await this.authorizedDirectory<AccountLinkedMachine>(
        () => ({ path: "/v1/machines", method: "POST", body: JSON.stringify(signedLink) }),
        200,
      );
      const existing = this.machines ?? [];
      this.machines = [...existing.filter((m) => m.id !== machine.id), machine];
      this.error = null;
      this.emit();
      return machine;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Could not link this hut to your account.";
      this.emit();
      throw err;
    }
  }

  async unlinkMachine(machineId: string): Promise<void> {
    try {
      await this.authorizedDirectory<null>(() => ({ path: `/v1/machines/${encodeURIComponent(machineId)}`, method: "DELETE" }), 204);
      if (this.machines) {
        this.machines = this.machines.filter((m) => m.id !== machineId);
      }
      this.error = null;
      this.emit();
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Could not unlink hut.";
      this.emit();
      throw err;
    }
  }

  dispose(): void {
    this.attempt += 1;
    this.stopActiveSignInArtifacts();
  }
}
