import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { UPDATE_REPO, verifyMinisignFile } from "./updater.ts";
import { RUNNER_BINARY_BASE } from "./joinHome.ts";

/** The checksums file of a release, and its signature by the update key. */
const SUMS = "SHA256SUMS";
const SUMS_SIGNATURE = "SHA256SUMS.minisig";

/** The release's worker archive for this computer, or null where none is built. */
export function runnerAssetName(version: string, platform: NodeJS.Platform, arch: string): string | null {
  const cpu = arch === "arm64" ? "arm64" : arch === "x64" ? "x64" : null;
  if (!cpu) return null;
  switch (platform) {
    case "darwin":
      return `${RUNNER_BINARY_BASE}-${version}-macos-${cpu}.tar.gz`;
    case "linux":
      return `${RUNNER_BINARY_BASE}-${version}-linux-${cpu}.tar.gz`;
    case "win32":
      return cpu === "x64" ? `${RUNNER_BINARY_BASE}-${version}-windows-x64.zip` : null;
    default:
      return null;
  }
}

/** The SHA-256 a `SHA256SUMS` file gives `name`, lowercase hex. */
export function sumFor(sums: string, name: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim());
    const [, sum, file] = match ?? [];
    if (sum && file === name) return sum.toLowerCase();
  }
  return null;
}

/** The trusted comment the release signs its checksums with. */
export function sumsComment(version: string): string {
  return `opensecond ${version} ${SUMS}`;
}

export interface RunnerInstallOptions {
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  /** Where versions are kept: `<dir>/<version>/`. */
  dir: string;
  fetchImpl?: typeof fetch;
  /** Unpacks `archive` into `into` (the system's `tar`, which reads zip on Windows too). */
  unpack?: (archive: string, into: string) => boolean;
}

function systemUnpack(archive: string, into: string): boolean {
  const flags = archive.endsWith(".zip") ? ["-xf"] : ["-xzf"];
  const ran = spawnSync("tar", [...flags, archive, "-C", into], { windowsHide: true });
  return ran.status === 0;
}

async function download(fetchImpl: typeof fetch, url: string): Promise<Buffer> {
  const res = await fetchImpl(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`The download of ${path.basename(url)} failed (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * This app's own release of the worker program, downloaded once and kept: its archive is checked
 * against the release's `SHA256SUMS`, whose signature by the update key is checked first.
 */
export async function installRunner(options: RunnerInstallOptions): Promise<string> {
  const asset = runnerAssetName(options.version, options.platform, options.arch);
  if (!asset) throw new Error("OpenSecond's worker isn't built for this computer.");
  const folder = asset.replace(/\.(tar\.gz|zip)$/, "");
  const binary = path.join(options.dir, options.version, folder, `${RUNNER_BINARY_BASE}${options.platform === "win32" ? ".exe" : ""}`);
  if (fs.existsSync(binary)) return binary;

  const fetchImpl = options.fetchImpl ?? fetch;
  const base = `https://github.com/${UPDATE_REPO}/releases/download/v${options.version}`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "opensecond-worker-"));
  try {
    const sumsPath = path.join(work, SUMS);
    fs.writeFileSync(sumsPath, await download(fetchImpl, `${base}/${SUMS}`));
    const signature = (await download(fetchImpl, `${base}/${SUMS_SIGNATURE}`)).toString("utf8");
    const verified = await verifyMinisignFile(sumsPath, signature, sumsComment(options.version));
    if (!verified.ok) throw new Error("The worker download couldn't be verified.");
    const expected = sumFor(fs.readFileSync(sumsPath, "utf8"), asset);
    if (!expected) throw new Error("This release lists no worker for this computer.");
    const archive = await download(fetchImpl, `${base}/${asset}`);
    const actual = crypto.createHash("sha256").update(archive).digest("hex");
    if (actual !== expected) throw new Error("The worker download doesn't match its release.");
    const archivePath = path.join(work, asset);
    fs.writeFileSync(archivePath, archive);
    const into = path.join(options.dir, options.version);
    fs.mkdirSync(into, { recursive: true, mode: 0o700 });
    if (!(options.unpack ?? systemUnpack)(archivePath, into) || !fs.existsSync(binary)) {
      throw new Error("The worker couldn't be unpacked.");
    }
    if (options.platform !== "win32") fs.chmodSync(binary, 0o755);
    return binary;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
