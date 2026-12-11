import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DOWNLOAD_PREFIX,
  buildFeeds,
  channelTakes,
  effectiveStage,
  fetchReleases,
  generateReleaseFeeds,
  parseNextLink,
  parseTag,
  validateReleaseFeed,
} from "../src/lib/releases.mjs";

const SAMPLE_SIG =
  "untrusted comment: signature from the Emberhut update key FF00313EAD564744\n" +
  "RURER1atPjEA//JI3GHVnEsb/Inv9XIQ7hxyNDIVkuihs5dou6SW9V5etrnxz+odl/RFmAQ/OpyL3WZocFDb1vhMJG2vOt1huAQ=\n" +
  "trusted comment: emberhut-desktop macos arm64 0.1.0-alpha.6 build 10006 sha256:00\n" +
  "rJSMqKK+ji9yVREjH4MytmgTMCd6jRis7Yaat5Jd1mOiXZYraxfJsRlPYItEjWkZu87IBmLfhsQ3vhEp54OuBw==\n";
const SAMPLE_SHA = "a".repeat(64);

function rawRelease(tag, { draft = false, prerelease = false, platforms = ["macos", "windows"] } = {}) {
  const version = tag.replace(/^v/, "");
  const assets = platforms.map((p) => ({
    name: `emberhut-desktop-${p}.json`,
    browser_download_url: `${DOWNLOAD_PREFIX}${tag}/emberhut-desktop-${p}.json`,
    size: 1234,
  }));
  assets.push(
    {
      name: `Emberhut-${version}-macos-arm64.dmg`,
      browser_download_url: `${DOWNLOAD_PREFIX}${tag}/Emberhut-${version}-macos-arm64.dmg`,
      size: 88_000_000,
    },
    {
      name: `Emberhut-${version}-macos-x64.dmg`,
      browser_download_url: `${DOWNLOAD_PREFIX}${tag}/Emberhut-${version}-macos-x64.dmg`,
      size: 92_000_000,
    },
    {
      name: `Emberhut-${version}-windows-x64.exe`,
      browser_download_url: `${DOWNLOAD_PREFIX}${tag}/Emberhut-${version}-windows-x64.exe`,
      size: 76_000_000,
    },
  );
  return {
    tag_name: tag,
    name: `OpenSecond ${version}`,
    draft,
    prerelease,
    html_url: `https://github.com/opensecond/opensecond/releases/tag/${tag}`,
    published_at: "2026-12-01T00:00:00Z",
    assets,
  };
}

function assetFeedJson(platform, tag, build, notes = "- Faster.\n", downloadBase = DOWNLOAD_PREFIX) {
  const version = tag.replace(/^v/, "");
  return {
    format: 1,
    product: "emberhut-desktop",
    platform,
    published: "2026-12-01T00:00:00.000Z",
    releases: [
      {
        version,
        build,
        date: "2026-12-01",
        notes,
        minimumOs: platform === "macos" ? "13.0" : "10.0.19041",
        assets: [
          {
            arch: platform === "macos" ? "arm64" : "x86_64",
            url: `${downloadBase}${tag}/Emberhut-${version}-${platform === "macos" ? "macos-arm64.dmg" : "windows-x64.exe"}`,
            size: 123456,
            sha256: SAMPLE_SHA,
            signature: SAMPLE_SIG,
          },
        ],
      },
    ],
  };
}

test("parseTag matches Rust tag rules and build ordering", () => {
  assert.deepEqual(parseTag("v0.1.0-alpha.1"), {
    tag: "v0.1.0-alpha.1",
    version: "0.1.0-alpha.1",
    stage: "alpha",
    build: 10001,
  });
  assert.equal(parseTag("v0.1.0-alpha.32").build, 10032);
  assert.equal(parseTag("v0.1.0-beta.1").build, 10033);
  assert.equal(parseTag("v0.1.0-rc.1").build, 10065);
  assert.equal(parseTag("v0.1.0").build, 10099);
  assert.equal(parseTag("v1.2.3").build, 1_020_399);

  for (const invalid of [
    "",
    "0.1.0",
    "v0.1",
    "v0.100.0",
    "v0.1.100",
    "v0.1.0-alpha.0",
    "v0.1.0-alpha.33",
    "v0.1.0-rc.01",
    "v01.0.0",
    "nightly",
  ]) {
    assert.equal(parseTag(invalid), null, invalid);
  }
});

test("channel selection filters stages, drafts, duplicates, and missing platforms", async () => {
  const raw = [
    rawRelease("v0.2.0-alpha.1", { prerelease: true }),
    rawRelease("v0.1.0", { prerelease: false }),
    rawRelease("v0.3.0", { draft: true }),
    rawRelease("v0.1.0-rc.1", { prerelease: true, platforms: ["macos"] }),
    rawRelease("v0.1.0-beta.1", { prerelease: true }),
    rawRelease("v0.1.0-alpha.1", { prerelease: true }), // duplicate build
    rawRelease("v0.1.1-beta.1", { prerelease: false }),
    rawRelease("v0.1.2", { prerelease: true }), // final tag marked prerelease stays off stable
    rawRelease("nightly", { prerelease: true }),
  ];

  const fetchedUrls = [];
  const feedsByUrl = new Map();
  for (const r of raw) {
    const parsed = parseTag(r.tag_name);
    if (!parsed || r.draft) continue;
    for (const a of r.assets) {
      if (a.name.startsWith("emberhut-desktop-")) {
        const platform = a.name.replace("emberhut-desktop-", "").replace(".json", "");
        feedsByUrl.set(
          a.browser_download_url,
          assetFeedJson(platform, r.tag_name, parsed.build, `Notes for ${r.tag_name}\n`),
        );
      }
    }
  }

  const { index, channels } = await buildFeeds(
    raw,
    async (url) => {
      fetchedUrls.push(url);
      return feedsByUrl.get(url);
    },
    "2026-12-01T12:00:00.000Z",
  );

  // Each needed asset URL is downloaded only once per platform even when present in multiple channels.
  assert.equal(new Set(fetchedUrls).size, fetchedUrls.length);

  assert.deepEqual(
    channels.macos.stable.releases.map((r) => r.build),
    [10099],
  );
  assert.deepEqual(
    channels.macos.beta.releases.map((r) => r.build),
    [10299, 10133, 10099, 10065, 10033],
  );
  assert.deepEqual(
    channels.macos.alpha.releases.map((r) => r.build),
    [20001, 10299, 10133, 10099, 10065, 10033, 10001],
  );
  assert.deepEqual(
    channels.windows.alpha.releases.map((r) => r.build),
    [20001, 10299, 10133, 10099, 10033, 10001],
  );

  // Notes (including trailing newline) and minisign signatures stay verbatim.
  assert.equal(channels.macos.stable.releases[0].notes, "Notes for v0.1.0\n");
  assert.equal(channels.macos.stable.releases[0].assets[0].signature, SAMPLE_SIG);

  // Effective stage helper behavior.
  assert.equal(effectiveStage(parseTag("v0.1.2"), true), "rc");
  assert.equal(channelTakes("stable", "rc"), false);
  assert.equal(channelTakes("beta", "rc"), true);
  assert.equal(index.format, 1);
  assert.equal(index.releases[0].tag_name, "v0.2.0-alpha.1");
});

test("buildFeeds caps channels at 10 and keeps newest stable in index past 20 pre-releases", async () => {
  const raw = [];
  for (let i = 25; i >= 1; i -= 1) {
    raw.push(rawRelease(`v0.2.0-alpha.${i}`, { prerelease: true }));
  }
  raw.push(rawRelease("v0.1.0", { prerelease: false }));

  const { index, channels } = await buildFeeds(raw, async (url) => {
    const tag = url.split("/")[7];
    const platform = url.endsWith("macos.json") ? "macos" : "windows";
    return assetFeedJson(platform, tag, parseTag(tag).build);
  });

  assert.equal(channels.macos.alpha.releases.length, 10);
  assert.equal(channels.macos.beta.releases.length, 1);
  assert.equal(channels.macos.stable.releases.length, 1);
  assert.equal(index.releases.length, 21);
  assert.equal(index.releases.at(-1).tag_name, "v0.1.0");
});

test("validateReleaseFeed accepts opensecond and legacy signed download URLs and rejects tampered entries", () => {
  const parsed = parseTag("v0.1.0");
  const valid = assetFeedJson("macos", "v0.1.0", 10099);
  assert.equal(validateReleaseFeed(valid, "macos", parsed).build, 10099);

  const legacySigned = assetFeedJson(
    "macos",
    "v0.1.0",
    10099,
    "- Legacy.\n",
    "https://github.com/emberhuthq/emberhut/releases/download/",
  );
  assert.equal(validateReleaseFeed(legacySigned, "macos", parsed).build, 10099);

  const badUrl = structuredClone(valid);
  badUrl.releases[0].assets[0].url = "https://evil.example/OpenSecond.dmg";
  assert.throws(() => validateReleaseFeed(badUrl, "macos", parsed), /invalid asset/);

  const badSig = structuredClone(valid);
  badSig.releases[0].assets[0].signature = "";
  assert.throws(() => validateReleaseFeed(badSig, "macos", parsed), /invalid asset/);

  const wrongBuild = structuredClone(valid);
  wrongBuild.releases[0].build = 99999;
  assert.throws(() => validateReleaseFeed(wrongBuild, "macos", parsed), /does not describe/);
});

test("fetchReleases paginates Link headers and omits Authorization when no token is given", async () => {
  const seenRequests = [];
  const page1 = Array.from({ length: 100 }, (_, i) =>
    rawRelease(`v0.2.${Math.floor(i / 32)}-alpha.${(i % 32) + 1}`, { prerelease: true }),
  );
  const page2 = [rawRelease("v0.1.0", { prerelease: false })];

  const fetchImpl = async (url, init) => {
    seenRequests.push({ url, headers: init.headers });
    if (!url.includes("page=2")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({
          link: '<https://api.github.com/repos/opensecond/opensecond/releases?per_page=100&page=2>; rel="next"',
        }),
        json: async () => page1,
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => page2,
    };
  };

  assert.equal(
    parseNextLink('<https://api.github.com/next>; rel="next", <https://api.github.com/last>; rel="last"'),
    "https://api.github.com/next",
  );

  const releases = await fetchReleases({ fetchImpl, sleepImpl: async () => {} });
  assert.equal(releases.length, 101);
  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0].headers.Authorization, undefined);
});

test("generateReleaseFeeds handles offline fallback vs required mode and empty feeds", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensecond-releases-test-"));
  try {
    await generateReleaseFeeds(tmp, {
      env: { EMBERHUT_RELEASES_SKIP: "1" },
      logger: { info() {}, warn() {} },
    });
    for (const rel of [
      "releases/v1/index.json",
      "releases/v1/macos/alpha.json",
      "releases/v1/macos/beta.json",
      "releases/v1/macos/stable.json",
      "releases/v1/windows/alpha.json",
      "releases/v1/windows/beta.json",
      "releases/v1/windows/stable.json",
    ]) {
      const data = JSON.parse(fs.readFileSync(path.join(tmp, rel), "utf8"));
      assert.equal(data.format, 1);
      assert.deepEqual(data.releases, []);
    }

    const failingFetch = async () => {
      throw new Error("network down");
    };
    await generateReleaseFeeds(tmp, {
      env: {},
      fetchImpl: failingFetch,
      sleepImpl: async () => {},
      logger: { info() {}, warn() {} },
    });
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(tmp, "releases/v1/macos/alpha.json"), "utf8")).releases,
      [],
    );

    await assert.rejects(
      generateReleaseFeeds(tmp, {
        env: { EMBERHUT_RELEASES_REQUIRED: "1" },
        fetchImpl: failingFetch,
        sleepImpl: async () => {},
        logger: { info() {}, warn() {} },
      }),
      /network down/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
