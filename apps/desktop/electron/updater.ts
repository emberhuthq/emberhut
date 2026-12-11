import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createBlake2b512 } from "./blake2b.ts";

export type UpdateChannel = "alpha" | "beta" | "stable";
export type UpdatePlatform = "macos" | "windows";
export type UpdateArch = "arm64" | "x86_64";
export type ReleaseStage = "alpha" | "beta" | "rc" | "final";

export interface TrustedUpdateKey {
  readonly id: string;
  readonly publicKey: string;
}

/** Public Minisign keys trusted to sign official OpenSecond desktop releases (ADR 0039). */
export const TRUSTED_UPDATE_KEYS: readonly TrustedUpdateKey[] = [
  {
    id: "FF00313EAD564744",
    publicKey: "RWRER1atPjEA/9GrQdW+h0cy57Fiy526c7fbp1tkAabdvdSNURP3nnyD",
  },
];

export const UPDATE_PRODUCT = "opensecond-desktop";
export const UPDATE_REPO = "opensecond/opensecond";
export const STATIC_FEEDS_BASE = "https://opensecond.ai/releases";
export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_WEB_BASE = "https://github.com";

const SUPPORTED_FEED_FORMAT = 1;
const MAX_LIST_BYTES = 4 * 1024 * 1024;
const MAX_FEED_BYTES = 256 * 1024;
const MAX_PAYLOAD_BYTES = 512 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_RATE_LIMIT_MS = 60_000;
const MAX_PRE_RELEASE_N = 32;
const FINAL_STAGE_OFFSET = 99;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface ReleaseAssetEntry {
  arch: string;
  url: string;
  size: number;
  sha256: string;
  signature: string;
}

export interface ReleaseEntry {
  version: string;
  build: number;
  date: string;
  notes?: string;
  minimumOs?: string | null;
  assets?: ReleaseAssetEntry[];
}

export interface ReleaseFeedDocument {
  format: number;
  product: string;
  platform: string;
  published: string;
  releases: ReleaseEntry[];
}

export interface GitHubListedRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name: string;
    browser_download_url: string;
  }>;
}

export interface ParsedReleaseTag {
  version: string;
  build: number;
  stage: ReleaseStage;
}

export interface StagedUpdateRecord {
  version: string;
  build: number;
  notes: string;
  filePath: string;
  sha256: string;
  signature: string;
  platform: UpdatePlatform;
  arch: UpdateArch;
  downloadedAt: string;
}

export interface PersistedUpdateState {
  channel?: UpdateChannel;
  lastChecked?: string | null;
  rateLimitUntil?: string | null;
  refusedBuild?: number | null;
  staged?: StagedUpdateRecord | null;
}

export interface UpdaterStatusSnapshot {
  channel: UpdateChannel;
  currentVersion: string;
  currentBuild: number;
  availableVersion: string | null;
  availableBuild: number | null;
  notes: string | null;
  downloadedPath: string | null;
  downloading: boolean;
  downloadProgress: number | null;
  staged: boolean;
  checking: boolean;
  supported: boolean;
  unsupportedReason: string | null;
  lastChecked: string | null;
  error: string | null;
}

export interface OfferSelection {
  kind: "newer";
  release: ReleaseEntry;
  asset: ReleaseAssetEntry;
}

export interface UpToDateSelection {
  kind: "latest" | "by_hand" | "not_ours";
  reason: string | null;
}

export type FeedChoice = OfferSelection | UpToDateSelection;

export interface SignatureVerifyResult {
  ok: true;
  keyId: string;
}

export interface SignatureVerifyFailure {
  ok: false;
  code: "NO_TRUSTED_KEY" | "MALFORMED" | "UNKNOWN_KEY" | "INVALID" | "WRONG_RELEASE" | "IO_ERROR";
  reason: string;
}

export interface UpdateInstaller {
  installPayload(staged: StagedUpdateRecord, ctx: { pid: number; execPath: string }): Promise<void>;
}

export interface UpdaterOptions {
  userDataDir: string;
  currentVersion: string;
  currentBuild?: number;
  platform?: NodeJS.Platform;
  arch?: NodeJS.Architecture;
  osVersion?: string;
  execPath?: string;
  isPackaged?: boolean;
  allowDevModeForTests?: boolean;
  hasDeveloperIdSignature?: boolean;
  staticFeedsBase?: string;
  githubApiBase?: string;
  githubWebBase?: string;
  trustedKeys?: readonly TrustedUpdateKey[];
  fetchImpl?: typeof fetch;
  installer?: UpdateInstaller;
  onStatusChanged?: (snapshot: UpdaterStatusSnapshot) => void;
  onRequestQuit?: () => void;
}

export function mapNodePlatform(platform: NodeJS.Platform): UpdatePlatform | null {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  return null;
}

export function mapNodeArch(arch: NodeJS.Architecture): UpdateArch | null {
  if (arch === "arm64") return "arm64";
  if (arch === "x64") return "x86_64";
  return null;
}

export function stageOfVersion(version: string): ReleaseStage {
  const dash = version.indexOf("-");
  if (dash === -1) return "final";
  const suffix = version.slice(dash + 1);
  if (suffix.startsWith("alpha.")) return "alpha";
  if (suffix.startsWith("beta.")) return "beta";
  if (suffix.startsWith("rc.")) return "rc";
  return "final";
}

export function defaultChannelForBuild(version: string, currentBuild: number): UpdateChannel {
  if (currentBuild <= 0) return "alpha";
  const stage = stageOfVersion(version);
  if (stage === "alpha") return "alpha";
  if (stage === "beta" || stage === "rc") return "beta";
  return "stable";
}

export function channelTakesStage(channel: UpdateChannel, stage: ReleaseStage): boolean {
  if (channel === "alpha") return true;
  if (channel === "beta") return stage === "beta" || stage === "rc" || stage === "final";
  return stage === "final";
}

function parseStrictUInt(raw: string, max: number, min = 0): number | null {
  if (!/^\d+$/.test(raw)) return null;
  if (raw.length > 1 && raw.startsWith("0")) return null;
  const val = Number(raw);
  if (!Number.isSafeInteger(val) || val < min || val > max) return null;
  return val;
}

/** Parses tags in `vX.Y.Z[-(alpha|beta|rc).N]` format using ADR 0039 build numbering. */
export function parseReleaseTag(tag: string): ParsedReleaseTag | null {
  if (!tag.startsWith("v")) return null;
  const version = tag.slice(1);
  const dash = version.indexOf("-");
  const base = dash === -1 ? version : version.slice(0, dash);
  const parts = base.split(".");
  if (parts.length !== 3) return null;
  const major = parseStrictUInt(parts[0] ?? "", 999);
  const minor = parseStrictUInt(parts[1] ?? "", 99);
  const patch = parseStrictUInt(parts[2] ?? "", 99);
  if (major === null || minor === null || patch === null) return null;

  let stage: ReleaseStage = "final";
  let stageValue = FINAL_STAGE_OFFSET;

  if (dash !== -1) {
    const suffix = version.slice(dash + 1);
    const dot = suffix.indexOf(".");
    if (dot === -1) return null;
    const label = suffix.slice(0, dot);
    const num = parseStrictUInt(suffix.slice(dot + 1), MAX_PRE_RELEASE_N, 1);
    if (num === null) return null;
    if (label === "alpha") {
      stage = "alpha";
      stageValue = num;
    } else if (label === "beta") {
      stage = "beta";
      stageValue = MAX_PRE_RELEASE_N + num;
    } else if (label === "rc") {
      stage = "rc";
      stageValue = 2 * MAX_PRE_RELEASE_N + num;
    } else {
      return null;
    }
  }

  const build = major * 1_000_000 + minor * 10_000 + patch * 100 + stageValue;
  return { version, build, stage };
}

export function expectedTrustedComment(params: {
  platform: UpdatePlatform;
  arch: UpdateArch;
  version: string;
  build: number;
  sha256Hex: string;
  notes: string;
}): string {
  const notesHash = crypto.createHash("sha256").update(Buffer.from(params.notes, "utf8")).digest("hex");
  return `${UPDATE_PRODUCT} ${params.platform} ${params.arch} ${params.version} build ${params.build} sha256:${params.sha256Hex.toLowerCase()} notes:${notesHash}`;
}

function decodeMinisignPublicKey(base64Key: string): { keyId: Buffer; publicKey: crypto.KeyObject } | null {
  let raw: Buffer;
  try {
    raw = Buffer.from(base64Key.trim(), "base64");
  } catch {
    return null;
  }
  if (raw.length !== 42) return null;
  if (raw.subarray(0, 2).toString("ascii") !== "Ed") return null;
  const keyId = raw.subarray(2, 10);
  const rawEd25519 = raw.subarray(10, 42);
  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawEd25519]);
  const publicKey = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
  return { keyId, publicKey };
}

function parseMinisignSignature(signatureText: string): {
  keyId: Buffer;
  sigBytes: Buffer;
  trustedComment: string;
  globalSigBytes: Buffer;
} | null {
  const lines = signatureText.replace(/\r\n/g, "\n").split("\n");
  if (lines.length < 4) return null;
  const line1 = lines[0] ?? "";
  const line2 = (lines[1] ?? "").trim();
  const line3 = lines[2] ?? "";
  const line4 = (lines[3] ?? "").trim();

  if (!line1.startsWith("untrusted comment:")) return null;
  if (!line3.startsWith("trusted comment: ")) return null;
  const trustedComment = line3.slice("trusted comment: ".length);

  let sigPacket: Buffer;
  let globalSigBytes: Buffer;
  try {
    sigPacket = Buffer.from(line2, "base64");
    globalSigBytes = Buffer.from(line4, "base64");
  } catch {
    return null;
  }

  // Only prehashed Ed25519 ("ED") minisign signatures over BLAKE2b-512 are accepted.
  if (sigPacket.length !== 74) return null;
  if (sigPacket.subarray(0, 2).toString("ascii") !== "ED") return null;
  if (globalSigBytes.length !== 64) return null;

  return {
    keyId: sigPacket.subarray(2, 10),
    sigBytes: sigPacket.subarray(10, 74),
    trustedComment,
    globalSigBytes,
  };
}

async function computeBlake2b512File(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const hasher = createBlake2b512();
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on("data", (chunk) => hasher.update(chunk));
    stream.on("end", () => resolve(hasher.digest()));
    stream.on("error", reject);
  });
}

/** Verifies a streamed file against a prehashed Minisign Ed25519 signature and exact trusted comment. */
export async function verifyMinisignFile(
  filePath: string,
  signatureText: string,
  expectedComment: string,
  trustedKeys: readonly TrustedUpdateKey[] = TRUSTED_UPDATE_KEYS,
): Promise<SignatureVerifyResult | SignatureVerifyFailure> {
  if (trustedKeys.length === 0) {
    return { ok: false, code: "NO_TRUSTED_KEY", reason: "No trusted update signing keys are configured." };
  }

  const parsedSig = parseMinisignSignature(signatureText);
  if (!parsedSig) {
    return {
      ok: false,
      code: "MALFORMED",
      reason: "The update signature is malformed or uses an unsupported legacy format.",
    };
  }

  let matchedKey: { id: string; publicKey: crypto.KeyObject } | null = null;
  for (const key of trustedKeys) {
    const decoded = decodeMinisignPublicKey(key.publicKey);
    if (!decoded) continue;
    if (decoded.keyId.equals(parsedSig.keyId)) {
      matchedKey = { id: key.id, publicKey: decoded.publicKey };
      break;
    }
  }

  if (!matchedKey) {
    return {
      ok: false,
      code: "UNKNOWN_KEY",
      reason: "The update payload was signed by a key this application does not trust.",
    };
  }

  let digest: Buffer;
  try {
    digest = await computeBlake2b512File(filePath);
  } catch (err) {
    return {
      ok: false,
      code: "IO_ERROR",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  const payloadValid = crypto.verify(null, digest, matchedKey.publicKey, parsedSig.sigBytes);
  const commentMessage = Buffer.concat([parsedSig.sigBytes, Buffer.from(parsedSig.trustedComment, "utf8")]);
  const commentValid = crypto.verify(null, commentMessage, matchedKey.publicKey, parsedSig.globalSigBytes);

  if (!payloadValid || !commentValid) {
    return {
      ok: false,
      code: "INVALID",
      reason: "The cryptographic update signature does not match the downloaded payload.",
    };
  }

  if (parsedSig.trustedComment !== expectedComment) {
    return {
      ok: false,
      code: "WRONG_RELEASE",
      reason: `Signed trusted comment mismatch (${parsedSig.trustedComment}).`,
    };
  }

  return { ok: true, keyId: matchedKey.id };
}

export function isAllowedDownloadUrl(url: string, githubWebBase = GITHUB_WEB_BASE): boolean {
  const normalizedBase = githubWebBase.replace(/\/+$/, "");
  const requiredPrefix = `${normalizedBase}/${UPDATE_REPO}/releases/download/`;
  if (!url.startsWith(requiredPrefix)) return false;
  if (normalizedBase.startsWith("https://") && !url.startsWith("https://")) return false;
  const suffix = url.slice(requiredPrefix.length);
  if (!suffix || suffix.includes("..") || /[?#\\]/.test(suffix)) return false;
  const segments = suffix.split("/");
  return segments.length === 2 && Boolean(segments[0]) && Boolean(segments[1]);
}

function parseVersionTuple(version: string): number[] | null {
  const parts = version.trim().split(".");
  if (parts.length === 0 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    nums.push(Number(part));
  }
  return nums;
}

function compareOsVersion(minOs: string, currentOs: string): number {
  const a = parseVersionTuple(minOs);
  const b = parseVersionTuple(currentOs);
  if (!a || !b) return 1;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

export function chooseOffer(params: {
  feed: ReleaseFeedDocument;
  currentBuild: number;
  platform: UpdatePlatform;
  arch: UpdateArch;
  osVersion?: string;
  refusedBuild?: number | null;
}): FeedChoice {
  const { feed, currentBuild, platform, arch, osVersion, refusedBuild } = params;
  if (feed.format > SUPPORTED_FEED_FORMAT) {
    return {
      kind: "by_hand",
      reason: "This release feed requires a newer version of OpenSecond; please update manually.",
    };
  }
  if (feed.product !== UPDATE_PRODUCT || feed.platform !== platform) {
    return {
      kind: "not_ours",
      reason: "Release feed product or platform did not match this installation.",
    };
  }

  const newer = [...(feed.releases ?? [])].filter((release) => release.build > currentBuild).sort((a, b) => b.build - a.build);

  for (const release of newer) {
    if (refusedBuild && refusedBuild === release.build) {
      continue;
    }
    if (release.minimumOs && osVersion && compareOsVersion(release.minimumOs, osVersion) > 0) {
      continue;
    }
    const asset = release.assets?.find((candidate) => candidate.arch === arch);
    if (asset) {
      return { kind: "newer", release, asset };
    }
  }

  return { kind: "latest", reason: null };
}

function computeRateLimitWaitMs(status: number, headers: Headers, nowMs: number): number | null {
  if (status !== 403 && status !== 429) return null;
  const retryAfter = headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
    const secs = Math.max(1, Number(retryAfter.trim()));
    return secs * 1000;
  }
  const remaining = headers.get("x-ratelimit-remaining");
  if (remaining?.trim() === "0") {
    const reset = headers.get("x-ratelimit-reset");
    if (reset && /^\d+$/.test(reset.trim())) {
      const targetMs = Number(reset.trim()) * 1000;
      if (targetMs > nowMs) return targetMs - nowMs;
    }
    return DEFAULT_RATE_LIMIT_MS;
  }
  return status === 429 ? DEFAULT_RATE_LIMIT_MS : null;
}

class DefaultUpdateInstaller implements UpdateInstaller {
  async installPayload(staged: StagedUpdateRecord, ctx: { pid: number; execPath: string }): Promise<void> {
    if (staged.platform === "windows") {
      const child = spawn(staged.filePath, ["/S"], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return;
    }

    // macOS atomic `.app` bundle replacement via detached shell helper waiting on PID exit.
    const appIdx = ctx.execPath.indexOf(".app/");
    if (appIdx === -1) {
      throw new Error("Cannot replace a non-bundled macOS executable in place.");
    }
    const targetAppPath = ctx.execPath.slice(0, appIdx + 4);
    const parentDir = path.dirname(targetAppPath);
    const appBaseName = path.basename(targetAppPath);
    const mountDir = await fsp.mkdtemp(path.join(os.tmpdir(), "opensecond-mount-"));
    const backupAppPath = path.join(parentDir, `.${appBaseName}.backup-${process.pid}`);
    const scriptPath = path.join(os.tmpdir(), `opensecond-install-${process.pid}.sh`);

    const script = `#!/bin/sh
set -e
PID=${ctx.pid}
DMG=${JSON.stringify(staged.filePath)}
MOUNT=${JSON.stringify(mountDir)}
TARGET=${JSON.stringify(targetAppPath)}
BACKUP=${JSON.stringify(backupAppPath)}

while kill -0 "$PID" 2>/dev/null; do sleep 0.2; done

cleanup() {
  hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true
  rmdir "$MOUNT" >/dev/null 2>&1 || true
  rm -f ${JSON.stringify(scriptPath)}
}
trap cleanup EXIT

hdiutil attach "$DMG" -mountpoint "$MOUNT" -nobrowse -readonly -quiet
NEW_APP=$(find "$MOUNT" -maxdepth 2 -name "*.app" | head -n 1)
if [ -z "$NEW_APP" ]; then
  exit 1
fi
codesign --verify --deep --strict "$NEW_APP" >/dev/null 2>&1 || exit 1

rm -rf "$BACKUP"
mv "$TARGET" "$BACKUP"
if cp -R "$NEW_APP" "$TARGET"; then
  rm -rf "$BACKUP"
  open -n "$TARGET"
else
  mv "$BACKUP" "$TARGET" || true
  exit 1
fi
`;
    await fsp.writeFile(scriptPath, script, { mode: 0o700 });
    const child = spawn("/bin/sh", [scriptPath], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  }
}

export class UpdaterManager {
  private readonly options: UpdaterOptions;
  private readonly platform: UpdatePlatform | null;
  private readonly arch: UpdateArch | null;
  private readonly osVersion: string;
  private readonly currentBuild: number;
  private readonly statePath: string;
  private readonly updatesDir: string;
  private readonly staticFeedsBase: string;
  private readonly githubApiBase: string;
  private readonly githubWebBase: string;
  private readonly trustedKeys: readonly TrustedUpdateKey[];
  private readonly fetchFn: typeof fetch;
  private readonly installer: UpdateInstaller;

  private channel: UpdateChannel;
  private checking = false;
  private downloading = false;
  private downloadProgress: number | null = null;
  private lastChecked: string | null = null;
  private rateLimitUntilMs = 0;
  private refusedBuild: number | null = null;
  private error: string | null = null;
  private availableOffer: { release: ReleaseEntry; asset: ReleaseAssetEntry } | null = null;
  private staged: StagedUpdateRecord | null = null;

  constructor(options: UpdaterOptions) {
    this.options = options;
    const nodePlatform = options.platform ?? process.platform;
    const nodeArch = options.arch ?? process.arch;
    this.platform = mapNodePlatform(nodePlatform);
    this.arch = mapNodeArch(nodeArch);
    this.osVersion = options.osVersion ?? os.release();
    this.currentBuild = options.currentBuild ?? parseReleaseTag(`v${options.currentVersion}`)?.build ?? 0;
    this.statePath = path.join(options.userDataDir, "update-check.json");
    this.updatesDir = path.join(options.userDataDir, "updates");
    this.staticFeedsBase = (options.staticFeedsBase ?? STATIC_FEEDS_BASE).replace(/\/+$/, "");
    this.githubApiBase = (options.githubApiBase ?? GITHUB_API_BASE).replace(/\/+$/, "");
    this.githubWebBase = (options.githubWebBase ?? GITHUB_WEB_BASE).replace(/\/+$/, "");
    this.trustedKeys = options.trustedKeys ?? TRUSTED_UPDATE_KEYS;
    this.fetchFn = options.fetchImpl ?? globalThis.fetch;
    this.installer = options.installer ?? new DefaultUpdateInstaller();

    this.channel = defaultChannelForBuild(options.currentVersion, this.currentBuild);
    this.loadPersistedStateSync();
  }

  private getSupportInfo(): { supported: boolean; reason: string | null } {
    if (!this.platform || !this.arch) {
      return {
        supported: false,
        reason: "OpenSecond updates itself on macOS and Windows; on this platform, install new releases manually.",
      };
    }
    if (!this.options.allowDevModeForTests) {
      if (!this.options.isPackaged || this.currentBuild <= 0) {
        return {
          supported: false,
          reason: "Development builds do not update automatically.",
        };
      }
      if (this.platform === "macos" && this.options.hasDeveloperIdSignature === false) {
        return {
          supported: false,
          reason: "This copy is not signed with a Developer ID certificate.",
        };
      }
    }
    return { supported: true, reason: null };
  }

  private loadPersistedStateSync(): void {
    try {
      if (!fs.existsSync(this.statePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as PersistedUpdateState;
      if (parsed.channel === "alpha" || parsed.channel === "beta" || parsed.channel === "stable") {
        this.channel = parsed.channel;
      }
      this.lastChecked = parsed.lastChecked ?? null;
      this.refusedBuild = parsed.refusedBuild ?? null;
      if (parsed.rateLimitUntil) {
        const ts = Date.parse(parsed.rateLimitUntil);
        if (!Number.isNaN(ts)) this.rateLimitUntilMs = ts;
      }
      if (parsed.staged && parsed.staged.build > this.currentBuild && fs.existsSync(parsed.staged.filePath)) {
        this.staged = parsed.staged;
      } else if (parsed.staged) {
        // Stale staged payload from an older or equal build is cleared.
        this.staged = null;
      }
    } catch {
      // Ignore corrupt persisted update metadata cleanly.
    }
  }

  private async savePersistedState(): Promise<void> {
    await fsp.mkdir(path.dirname(this.statePath), { recursive: true });
    const state: PersistedUpdateState = {
      channel: this.channel,
      lastChecked: this.lastChecked,
      rateLimitUntil: this.rateLimitUntilMs > 0 ? new Date(this.rateLimitUntilMs).toISOString() : null,
      refusedBuild: this.refusedBuild,
      staged: this.staged,
    };
    await fsp.writeFile(this.statePath, JSON.stringify(state, null, 2), "utf8");
  }

  getStatus(): UpdaterStatusSnapshot {
    const support = this.getSupportInfo();
    const availableVersion = this.staged?.version ?? this.availableOffer?.release.version ?? null;
    const availableBuild = this.staged?.build ?? this.availableOffer?.release.build ?? null;
    const notes = this.staged?.notes ?? this.availableOffer?.release.notes ?? null;

    return {
      channel: this.channel,
      currentVersion: this.options.currentVersion,
      currentBuild: this.currentBuild,
      availableVersion,
      availableBuild,
      notes,
      downloadedPath: this.staged?.filePath ?? null,
      downloading: this.downloading,
      downloadProgress: this.downloadProgress,
      staged: Boolean(this.staged),
      checking: this.checking,
      supported: support.supported,
      unsupportedReason: support.reason,
      lastChecked: this.lastChecked,
      error: this.error,
    };
  }

  private emitStatus(): void {
    this.options.onStatusChanged?.(this.getStatus());
  }

  async setChannel(channel: UpdateChannel): Promise<UpdaterStatusSnapshot> {
    this.channel = channel;
    this.availableOffer = null;
    this.error = null;
    await this.savePersistedState();
    this.emitStatus();
    return this.getStatus();
  }

  private async fetchJsonWithCap<T>(url: string, accept: string, maxBytes: number): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchFn(url, {
        method: "GET",
        headers: {
          Accept: accept,
          "User-Agent": `OpenSecond/${this.options.currentVersion}`,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        const waitMs = computeRateLimitWaitMs(response.status, response.headers, Date.now());
        if (waitMs !== null) {
          this.rateLimitUntilMs = Date.now() + waitMs;
          await this.savePersistedState();
          throw new Error("Update check rate-limited; try again shortly.");
        }
        throw new Error(`Update server responded with HTTP ${response.status}.`);
      }

      const contentLength = response.headers.get("content-length");
      if (contentLength && Number(contentLength) > maxBytes) {
        throw new Error("Update feed exceeded maximum allowed size.");
      }

      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new Error("Update feed exceeded maximum allowed size.");
      }
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchFeed(): Promise<ReleaseFeedDocument> {
    if (!this.platform) {
      throw new Error("Automatic updates are only supported on macOS and Windows.");
    }

    const staticUrl = `${this.staticFeedsBase}/v1/${this.platform}/${this.channel}.json`;
    try {
      return await this.fetchJsonWithCap<ReleaseFeedDocument>(staticUrl, "application/json", MAX_FEED_BYTES);
    } catch (staticError) {
      if (Date.now() < this.rateLimitUntilMs) {
        throw staticError;
      }
      const releasesUrl = `${this.githubApiBase}/repos/${UPDATE_REPO}/releases?per_page=30`;
      const listed = await this.fetchJsonWithCap<GitHubListedRelease[]>(releasesUrl, "application/vnd.github+json", MAX_LIST_BYTES);
      const feedFileName = `${UPDATE_PRODUCT}-${this.platform}.json`;

      const candidates = listed
        .filter((item) => !item.draft)
        .map((item) => {
          const parsed = parseReleaseTag(item.tag_name);
          if (!parsed) return null;
          const stage: ReleaseStage = parsed.stage === "final" && item.prerelease ? "rc" : parsed.stage;
          if (!channelTakesStage(this.channel, stage)) return null;
          const feedAsset = item.assets?.find((asset) => asset.name === feedFileName);
          if (!feedAsset || !isAllowedDownloadUrl(feedAsset.browser_download_url, this.githubWebBase)) {
            return null;
          }
          return { parsed, url: feedAsset.browser_download_url };
        })
        .filter((entry): entry is { parsed: ParsedReleaseTag; url: string } => entry !== null)
        .sort((a, b) => b.parsed.build - a.parsed.build);

      const newest = candidates[0];
      if (!newest) {
        return {
          format: SUPPORTED_FEED_FORMAT,
          product: UPDATE_PRODUCT,
          platform: this.platform,
          published: new Date().toISOString(),
          releases: [],
        };
      }
      return this.fetchJsonWithCap<ReleaseFeedDocument>(newest.url, "application/json", MAX_FEED_BYTES);
    }
  }

  async checkNow(): Promise<UpdaterStatusSnapshot> {
    const support = this.getSupportInfo();
    if (!support.supported || !this.platform || !this.arch) {
      this.error = null;
      this.emitStatus();
      return this.getStatus();
    }

    if (this.checking) return this.getStatus();
    this.checking = true;
    this.error = null;
    this.emitStatus();

    try {
      const feed = await this.fetchFeed();
      const choice = chooseOffer({
        feed,
        currentBuild: this.currentBuild,
        platform: this.platform,
        arch: this.arch,
        osVersion: this.osVersion,
        refusedBuild: this.refusedBuild,
      });

      this.lastChecked = new Date().toISOString();

      if (choice.kind === "newer") {
        this.availableOffer = { release: choice.release, asset: choice.asset };
        if (this.staged && this.staged.build !== choice.release.build) {
          this.staged = null;
        }
      } else {
        this.availableOffer = null;
        if (choice.reason) {
          this.error = choice.reason;
        }
      }
      await this.savePersistedState();
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.checking = false;
      this.emitStatus();
    }
    return this.getStatus();
  }

  async download(): Promise<UpdaterStatusSnapshot> {
    const support = this.getSupportInfo();
    if (!support.supported || !this.platform || !this.arch) {
      throw new Error(support.reason ?? "Automatic updates are not supported on this platform.");
    }
    if (!this.availableOffer) {
      throw new Error("No update is currently available to download.");
    }
    if (this.downloading) return this.getStatus();

    const { release, asset } = this.availableOffer;
    if (!isAllowedDownloadUrl(asset.url, this.githubWebBase)) {
      this.error = `Rejected untrusted download URL: ${asset.url}`;
      this.emitStatus();
      throw new Error(this.error);
    }
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_PAYLOAD_BYTES) {
      this.error = "Update asset size is outside safe bounds.";
      this.emitStatus();
      throw new Error(this.error);
    }

    this.downloading = true;
    this.downloadProgress = 0;
    this.error = null;
    this.emitStatus();

    await fsp.mkdir(this.updatesDir, { recursive: true });
    const fileName = path.posix.basename(new URL(asset.url).pathname);
    const partPath = path.join(this.updatesDir, `${fileName}.part`);
    const finalPath = path.join(this.updatesDir, fileName);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);

    try {
      const response = await this.fetchFn(asset.url, {
        method: "GET",
        headers: { "User-Agent": `OpenSecond/${this.options.currentVersion}` },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`Download failed with HTTP ${response.status}.`);
      }

      const fileHandle = await fsp.open(partPath, "w", 0o600);
      const sha256 = crypto.createHash("sha256");
      let received = 0;

      try {
        const stream = response.body as unknown as ReadableStream<Uint8Array>;
        const reader = stream.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          received += value.byteLength;
          if (received > asset.size || received > MAX_PAYLOAD_BYTES) {
            throw new Error("Downloaded payload exceeded its declared size.");
          }
          await fileHandle.write(value);
          sha256.update(value);
          this.downloadProgress = Math.min(1, received / asset.size);
          this.emitStatus();
        }
      } finally {
        await fileHandle.close();
      }

      if (received !== asset.size) {
        throw new Error(`Incomplete update download (${received} of ${asset.size} bytes).`);
      }

      const actualSha256 = sha256.digest("hex");
      if (actualSha256 !== asset.sha256.toLowerCase()) {
        throw new Error("Downloaded payload SHA-256 digest mismatch.");
      }

      const comment = expectedTrustedComment({
        platform: this.platform,
        arch: this.arch,
        version: release.version,
        build: release.build,
        sha256Hex: actualSha256,
        notes: release.notes ?? "",
      });

      const sigResult = await verifyMinisignFile(partPath, asset.signature, comment, this.trustedKeys);
      if (!sigResult.ok) {
        throw new Error(sigResult.reason);
      }

      await fsp.rename(partPath, finalPath);
      this.staged = {
        version: release.version,
        build: release.build,
        notes: release.notes ?? "",
        filePath: finalPath,
        sha256: actualSha256,
        signature: asset.signature,
        platform: this.platform,
        arch: this.arch,
        downloadedAt: new Date().toISOString(),
      };
      this.downloadProgress = 1;
      await this.savePersistedState();
      return this.getStatus();
    } catch (err) {
      await fsp.rm(partPath, { force: true }).catch(() => undefined);
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      clearTimeout(timer);
      this.downloading = false;
      this.emitStatus();
    }
  }

  async install(): Promise<UpdaterStatusSnapshot> {
    if (!this.staged) {
      throw new Error("No verified update payload is staged for installation.");
    }
    const support = this.getSupportInfo();
    if (!support.supported) {
      throw new Error(support.reason ?? "Automatic installation is not supported here.");
    }

    const expectedComment = expectedTrustedComment({
      platform: this.staged.platform,
      arch: this.staged.arch,
      version: this.staged.version,
      build: this.staged.build,
      sha256Hex: this.staged.sha256,
      notes: this.staged.notes,
    });

    // Fail closed if the staged file on disk changed since verification.
    const verified = await verifyMinisignFile(this.staged.filePath, this.staged.signature, expectedComment, this.trustedKeys);
    if (!verified.ok) {
      this.staged = null;
      await this.savePersistedState();
      this.error = `Staged installer failed verification: ${verified.reason}`;
      this.emitStatus();
      throw new Error(this.error);
    }

    await this.installer.installPayload(this.staged, {
      pid: process.pid,
      execPath: this.options.execPath ?? process.execPath,
    });
    this.options.onRequestQuit?.();
    return this.getStatus();
  }
}
