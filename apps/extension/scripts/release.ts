// The release's rules, pure so the tests can hold them: the version the extension ships with, what may go in its zips,
// and the Chrome Web Store's copy of the manifest.

/** The `version` in the `[workspace.package]` table of the workspace's Cargo.toml, or null. */
export function workspaceVersion(cargoToml: string): string | null {
  const table = /^\[workspace\.package\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(cargoToml)?.[1] ?? "";
  return /^version\s*=\s*"([^"]+)"/m.exec(table)?.[1] ?? null;
}

/** Why the manifest's, package.json's and the workspace's versions don't agree, or null when they do. */
export function versionProblem(manifestJson: string, packageJson: string, cargoToml: string): string | null {
  const manifest = (JSON.parse(manifestJson) as { version?: unknown }).version;
  const pkg = (JSON.parse(packageJson) as { version?: unknown }).version;
  const workspace = workspaceVersion(cargoToml);
  if (workspace === null) return "Cargo.toml has no [workspace.package] version";
  if (manifest !== workspace || pkg !== workspace) {
    return `the extension's version must be the apps' ${workspace}: manifest.json says ${String(manifest)}, package.json ${String(pkg)}`;
  }
  return null;
}

/**
 * The manifest of a release build: its `version` gets the tag's stage as a fourth part (`X.Y.Z.S`, S the build's last
 * two digits: an alpha's N, a beta's 32 + N, a release candidate's 64 + N, 99 for the final), so every release is newer
 * than the one before it in Chrome's eyes and on the Chrome Web Store, and `version_name` shows the tag's version
 * (`0.1.0-alpha.1`). `opensecondVersion` and `build` are the release's OPENSECOND_VERSION and OPENSECOND_BUILD; their X.Y.Z
 * must be the manifest's.
 */
export function releaseManifest(manifestJson: string, opensecondVersion: string, build: string): string {
  const manifest = JSON.parse(manifestJson) as Record<string, unknown>;
  const plain = String(manifest.version);
  const number = Number(build);
  if (!/^\d+$/.test(build) || !Number.isSafeInteger(number)) throw new Error(`OPENSECOND_BUILD isn't a number: ${build}`);
  const fromBuild = [Math.floor(number / 1_000_000), Math.floor(number / 10_000) % 100, Math.floor(number / 100) % 100].join(".");
  if (fromBuild !== plain || !(opensecondVersion === plain || opensecondVersion.startsWith(`${plain}-`))) {
    throw new Error(`release ${opensecondVersion} (build ${build}) isn't the extension's version ${plain}`);
  }
  manifest.version = `${plain}.${number % 100}`;
  manifest.version_name = opensecondVersion;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** The name the zips carry: the release's version when it has one, else the manifest's. */
export function zipVersion(manifest: { version?: unknown; version_name?: unknown }): string {
  return String(typeof manifest.version_name === "string" ? manifest.version_name : manifest.version);
}

/** Why a file can't go in a release zip (a source map, source, a dotfile, a zip), or null when it can. */
export function packProblem(path: string): string | null {
  const name = path.split("/").pop() ?? path;
  if (name.startsWith(".") || path.split("/").some((part) => part.startsWith("."))) return `${path} is a dotfile`;
  if (/\.(map|ts|tsx|zip|crx|pem)$/i.test(name)) return `${path} doesn't belong in a release`;
  if (!/\.(js|json|html|png)$/i.test(name)) return `${path} isn't a kind of file the extension ships`;
  return null;
}

/**
 * The manifest as the Chrome Web Store takes it: without `key`, which the store refuses (it keeps the item's key
 * itself), the rest as it is, in the same order.
 */
export function storeManifest(manifestJson: string): string {
  const manifest = JSON.parse(manifestJson) as Record<string, unknown>;
  delete manifest.key;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
