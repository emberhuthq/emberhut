import assert from "node:assert/strict";
import test from "node:test";
import { buildOf, choose, fallback, pick, plain, stageOf } from "../../site/shared/download.js";

function release(tag, { prerelease = false, legacy = false, prefix = "OpenSecond-", serverPrefix = "opensecond-server-" } = {}) {
  const version = tag.replace(/^v/, "");
  const assets = legacy
    ? [
        {
          name: `${prefix}${version}-macos-universal.dmg`,
          browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${prefix}${version}-macos-universal.dmg`,
          size: 56_000_000,
        },
        {
          name: `${prefix}${version}-windows-x64.msi`,
          browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${prefix}${version}-windows-x64.msi`,
          size: 18_000_000,
        },
      ]
    : [
        {
          name: `${prefix}${version}-macos-arm64.dmg`,
          browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${prefix}${version}-macos-arm64.dmg`,
          size: 88_000_000,
        },
        {
          name: `${prefix}${version}-macos-x64.dmg`,
          browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${prefix}${version}-macos-x64.dmg`,
          size: 92_000_000,
        },
        {
          name: `${prefix}${version}-windows-x64.exe`,
          browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${prefix}${version}-windows-x64.exe`,
          size: 76_000_000,
        },
      ];
  assets.push({
    name: `${serverPrefix}${version}-linux-x64.tar.gz`,
    browser_download_url: `https://github.com/opensecond/opensecond/releases/download/${tag}/${serverPrefix}${version}-linux-x64.tar.gz`,
    size: 8_000_000,
  });
  return {
    tag_name: tag,
    name: `OpenSecond ${version}`,
    prerelease,
    html_url: `https://github.com/opensecond/opensecond/releases/tag/${tag}`,
    published_at: "2026-12-01T00:00:00Z",
    assets,
  };
}

test("download.js picks newest and stable from static index releases", () => {
  const list = [
    release("v0.2.0-alpha.1", { prerelease: true }),
    release("v0.1.0", { prerelease: false }),
  ];

  assert.equal(buildOf("v0.1.0"), 10099);
  assert.equal(stageOf("v0.2.0-alpha.1"), "alpha");
  assert.equal(stageOf("v0.1.0"), "stable");

  const picked = choose(list);
  assert.equal(picked.newest.tag_name, "v0.2.0-alpha.1");
  assert.equal(picked.stable.tag_name, "v0.1.0");

  assert.equal(
    pick(list, "mac").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.2.0-alpha.1/OpenSecond-0.2.0-alpha.1-macos-arm64.dmg",
  );
  assert.equal(
    pick(list, "windows").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.2.0-alpha.1/OpenSecond-0.2.0-alpha.1-windows-x64.exe",
  );
  assert.equal(
    pick(list, "linux", "x64").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.2.0-alpha.1/opensecond-server-0.2.0-alpha.1-linux-x64.tar.gz",
  );
  assert.equal(fallback("mac").href, "https://github.com/opensecond/opensecond/releases");

  const legacy = [release("v0.0.9", { legacy: true, prefix: "Emberhut-", serverPrefix: "emberhut-server-" })];
  assert.equal(
    pick(legacy, "mac").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.0.9/Emberhut-0.0.9-macos-universal.dmg",
  );
  assert.equal(
    pick(legacy, "windows").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.0.9/Emberhut-0.0.9-windows-x64.msi",
  );
  assert.equal(
    pick(legacy, "linux", "x64").href,
    "https://github.com/opensecond/opensecond/releases/download/v0.0.9/emberhut-server-0.0.9-linux-x64.tar.gz",
  );
});

test("plain home-page buttons name the system in everyday words and only link straight to an installer", () => {
  const list = [release("v0.2.0-alpha.1", { prerelease: true })];
  const asset = (name) => `https://github.com/opensecond/opensecond/releases/download/v0.2.0-alpha.1/${name}`;

  assert.deepEqual(plain(pick(list, "mac")), { text: "Download for Mac", href: asset("OpenSecond-0.2.0-alpha.1-macos-arm64.dmg") });
  assert.deepEqual(plain(pick(list, "mac", "x64")), { text: "Download for Mac", href: asset("OpenSecond-0.2.0-alpha.1-macos-x64.dmg") });
  assert.deepEqual(plain(pick(list, "windows")), { text: "Download for Windows", href: asset("OpenSecond-0.2.0-alpha.1-windows-x64.exe") });
  // Linux has only the server archive: the button names Linux and keeps its /download/ link, where that's explained.
  assert.deepEqual(plain(pick(list, "linux", "x64")), { text: "Download for Linux", href: null });
  // The feed didn't answer: the system's name, and the page's own /download/ link rather than GitHub's release page.
  assert.deepEqual(plain(fallback("windows")), { text: "Download for Windows", href: null });
  assert.deepEqual(plain(pick(list, "ios")), { text: "Get OpenSecond", href: "/download/#mobile" });
  assert.equal(plain(pick(list, "other")), null);
  assert.equal(plain(null), null);
});
