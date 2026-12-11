// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  chooseOffer,
  expectedTrustedComment,
  isAllowedDownloadUrl,
  parseReleaseTag,
  TRUSTED_UPDATE_KEYS,
  UpdaterManager,
  verifyMinisignFile,
  type ReleaseFeedDocument,
  type TrustedUpdateKey,
} from "./updater.ts";

interface EphemeralSigningPair {
  keyId: Buffer;
  keyIdHex: string;
  privateKey: crypto.KeyObject;
  trustedKey: TrustedUpdateKey;
}

function createEphemeralMinisignKey(): EphemeralSigningPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  const rawPub = spki.subarray(spki.length - 32);
  const keyId = crypto.randomBytes(8);
  const keyPacket = Buffer.concat([Buffer.from("Ed", "ascii"), keyId, rawPub]);
  const keyIdHex = Buffer.from(keyId).reverse().toString("hex").toUpperCase();
  return {
    keyId,
    keyIdHex,
    privateKey,
    trustedKey: {
      id: keyIdHex,
      publicKey: keyPacket.toString("base64"),
    },
  };
}

function signPrehashed(pair: EphemeralSigningPair, payload: Buffer, trustedComment: string, prehash = true): string {
  const alg = Buffer.from(prehash ? "ED" : "Ed", "ascii");
  const digest = prehash ? crypto.createHash("blake2b512").update(payload).digest() : payload;
  const sig = crypto.sign(null, digest, pair.privateKey);
  const sigPacket = Buffer.concat([alg, pair.keyId, sig]);
  const globalSig = crypto.sign(null, Buffer.concat([sig, Buffer.from(trustedComment, "utf8")]), pair.privateKey);
  return [
    `untrusted comment: signature from key ${pair.keyIdHex}`,
    sigPacket.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig.toString("base64"),
    "",
  ].join("\n");
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "opensecond-updater-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
});

describe("Updater tag parsing, comment binding, and Minisign verification", () => {
  it("computes ADR 0039 build numbers from release tags", () => {
    expect(parseReleaseTag("v0.1.0-alpha.1")).toEqual({ version: "0.1.0-alpha.1", build: 10_001, stage: "alpha" });
    expect(parseReleaseTag("v0.1.0-beta.1")).toEqual({ version: "0.1.0-beta.1", build: 10_033, stage: "beta" });
    expect(parseReleaseTag("v0.1.0-rc.1")).toEqual({ version: "0.1.0-rc.1", build: 10_065, stage: "rc" });
    expect(parseReleaseTag("v0.1.0")).toEqual({ version: "0.1.0", build: 10_099, stage: "final" });
    expect(parseReleaseTag("0.1.0")).toBeNull();
    expect(parseReleaseTag("v0.1.0-alpha.0")).toBeNull();
  });

  it("enforces exact repository release download URLs", () => {
    expect(isAllowedDownloadUrl("https://github.com/opensecond/opensecond/releases/download/v0.2.0/OpenSecond.dmg")).toBe(true);
    expect(isAllowedDownloadUrl("https://github.com/opensecond/opensecond/releases/download/v0.2.0/../evil.dmg")).toBe(false);
    expect(isAllowedDownloadUrl("https://example.com/OpenSecond.dmg")).toBe(false);
    expect(isAllowedDownloadUrl("https://github.com/opensecond/opensecond/releases/download/v0.2.0/a/b.dmg")).toBe(false);
  });

  it("verifies prehashed Minisign signatures and rejects legacy, tampered, or mismatched comments", async () => {
    const dir = await makeTempDir();
    const payload = Buffer.from("verified installer bytes");
    const filePath = path.join(dir, "OpenSecond.dmg");
    await fsp.writeFile(filePath, payload);

    const pair = createEphemeralMinisignKey();
    const sha256Hex = crypto.createHash("sha256").update(payload).digest("hex");
    const comment = expectedTrustedComment({
      platform: "macos",
      arch: "arm64",
      version: "0.2.0",
      build: 20_099,
      sha256Hex,
      notes: "- Faster startup.\n",
    });
    const sig = signPrehashed(pair, payload, comment, true);

    const ok = await verifyMinisignFile(filePath, sig, comment, [pair.trustedKey]);
    expect(ok).toEqual({ ok: true, keyId: pair.keyIdHex });

    // Rejects unknown key (e.g. production keys don't accept ephemeral test key)
    const unknown = await verifyMinisignFile(filePath, sig, comment, TRUSTED_UPDATE_KEYS);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe("UNKNOWN_KEY");

    // Rejects legacy unhashed "Ed" signatures
    const legacy = signPrehashed(pair, payload, comment, false);
    const malformed = await verifyMinisignFile(filePath, legacy, comment, [pair.trustedKey]);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.code).toBe("MALFORMED");

    // Rejects mismatched trusted comment (different notes newline)
    const wrongComment = expectedTrustedComment({
      platform: "macos",
      arch: "arm64",
      version: "0.2.0",
      build: 20_099,
      sha256Hex,
      notes: "- Faster startup.",
    });
    const wrong = await verifyMinisignFile(filePath, sig, wrongComment, [pair.trustedKey]);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.code).toBe("WRONG_RELEASE");
  });

  it("checks static feed, falls back to GitHub on static failure, downloads, verifies, and installs", async () => {
    const dir = await makeTempDir();
    const pair = createEphemeralMinisignKey();
    const payload = Buffer.from("opensecond-desktop-payload-0.2.0");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const notes = "Release notes\n";
    const comment = expectedTrustedComment({
      platform: "macos",
      arch: "arm64",
      version: "0.2.0",
      build: 20_099,
      sha256Hex: sha256,
      notes,
    });
    const sig = signPrehashed(pair, payload, comment, true);

    const feed: ReleaseFeedDocument = {
      format: 1,
      product: "opensecond-desktop",
      platform: "macos",
      published: "2026-12-03T10:00:00Z",
      releases: [
        {
          version: "0.2.0",
          build: 20_099,
          date: "2026-12-03",
          notes,
          minimumOs: "13.0",
          assets: [
            {
              arch: "arm64",
              url: "https://github.com/opensecond/opensecond/releases/download/v0.2.0/OpenSecond-0.2.0-macos-arm64.dmg",
              size: payload.byteLength,
              sha256,
              signature: sig,
            },
          ],
        },
      ],
    };

    const requests: string[] = [];
    const fetchMock: typeof fetch = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requests.push(url);
      if (url.startsWith("https://opensecond.ai/releases/v1/macos/")) {
        return Promise.resolve(new Response("down", { status: 503 }));
      }
      if (url.startsWith("https://api.github.com/repos/opensecond/opensecond/releases")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                tag_name: "v0.2.0",
                draft: false,
                prerelease: false,
                assets: [
                  {
                    name: "opensecond-desktop-macos.json",
                    browser_download_url: "https://github.com/opensecond/opensecond/releases/download/v0.2.0/opensecond-desktop-macos.json",
                  },
                ],
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.endsWith("/opensecond-desktop-macos.json")) {
        return Promise.resolve(new Response(JSON.stringify(feed), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.endsWith("/OpenSecond-0.2.0-macos-arm64.dmg")) {
        return Promise.resolve(new Response(new Blob([payload]), { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    };

    const installed: string[] = [];
    let quitRequested = false;

    const manager = new UpdaterManager({
      userDataDir: dir,
      currentVersion: "0.1.0-alpha.1",
      currentBuild: 10_001,
      platform: "darwin",
      arch: "arm64",
      osVersion: "15.0.0",
      isPackaged: true,
      trustedKeys: [pair.trustedKey],
      fetchImpl: fetchMock,
      installer: {
        installPayload(staged) {
          installed.push(staged.filePath);
          return Promise.resolve();
        },
      },
      onRequestQuit: () => {
        quitRequested = true;
      },
    });

    await manager.setChannel("stable");
    const checked = await manager.checkNow();
    expect(checked.supported).toBe(true);
    expect(checked.availableVersion).toBe("0.2.0");
    expect(checked.availableBuild).toBe(20_099);
    expect(requests.some((u) => u.includes("/releases/v1/macos/stable.json"))).toBe(true);
    expect(requests.some((u) => u.includes("api.github.com"))).toBe(true);

    const downloaded = await manager.download();
    expect(downloaded.staged).toBe(true);
    expect(downloaded.downloadedPath).toBeTruthy();
    expect(fs.existsSync(downloaded.downloadedPath!)).toBe(true);

    await manager.install();
    expect(installed).toEqual([downloaded.downloadedPath]);
    expect(quitRequested).toBe(true);
  });

  it("refuses installs if staged file on disk is tampered before install and skips newer format", async () => {
    const dir = await makeTempDir();
    const pair = createEphemeralMinisignKey();
    const payload = Buffer.from("clean installer payload");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const notes = "Clean release\n";
    const comment = expectedTrustedComment({
      platform: "macos",
      arch: "arm64",
      version: "0.2.0",
      build: 20_099,
      sha256Hex: sha256,
      notes,
    });
    const sig = signPrehashed(pair, payload, comment, true);

    const feed: ReleaseFeedDocument = {
      format: 2,
      product: "opensecond-desktop",
      platform: "macos",
      published: "2026-12-03T10:00:00Z",
      releases: [],
    };
    expect(chooseOffer({ feed, currentBuild: 10_001, platform: "macos", arch: "arm64" })).toMatchObject({ kind: "by_hand" });

    const stagedFile = path.join(dir, "OpenSecond-0.2.0-macos-arm64.dmg");
    await fsp.writeFile(stagedFile, Buffer.from("tampered payload bytes"));
    await fsp.writeFile(
      path.join(dir, "update-check.json"),
      JSON.stringify({
        channel: "stable",
        staged: {
          version: "0.2.0",
          build: 20_099,
          notes,
          filePath: stagedFile,
          sha256,
          signature: sig,
          platform: "macos",
          arch: "arm64",
          downloadedAt: "2026-12-03T10:00:00Z",
        },
      }),
    );

    const manager = new UpdaterManager({
      userDataDir: dir,
      currentVersion: "0.1.0",
      currentBuild: 10_001,
      platform: "darwin",
      arch: "arm64",
      isPackaged: true,
      trustedKeys: [pair.trustedKey],
      installer: {
        installPayload() {
          return Promise.reject(new Error("should never install tampered file"));
        },
      },
    });
    await expect(manager.install()).rejects.toThrow(/verification|signature/i);
  });
});
