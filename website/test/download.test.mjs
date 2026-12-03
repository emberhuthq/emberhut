import assert from "node:assert/strict";
import test from "node:test";
import { buildOf, choose, fallback, pick, stageOf } from "../../site/shared/download.js";

function release(tag, { prerelease = false, legacy = false } = {}) {
  const version = tag.replace(/^v/, "");
  const assets = legacy
    ? [
        {
          name: `Emberhut-${version}-macos-universal.dmg`,
          browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/Emberhut-${version}-macos-universal.dmg`,
          size: 56_000_000,
        },
        {
          name: `Emberhut-${version}-windows-x64.msi`,
          browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/Emberhut-${version}-windows-x64.msi`,
          size: 18_000_000,
        },
      ]
    : [
        {
          name: `Emberhut-${version}-macos-arm64.dmg`,
          browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/Emberhut-${version}-macos-arm64.dmg`,
          size: 88_000_000,
        },
        {
          name: `Emberhut-${version}-macos-x64.dmg`,
          browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/Emberhut-${version}-macos-x64.dmg`,
          size: 92_000_000,
        },
        {
          name: `Emberhut-${version}-windows-x64.exe`,
          browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/Emberhut-${version}-windows-x64.exe`,
          size: 76_000_000,
        },
      ];
  assets.push({
    name: `emberhut-server-${version}-linux-x64.tar.gz`,
    browser_download_url: `https://github.com/emberhuthq/emberhut/releases/download/${tag}/emberhut-server-${version}-linux-x64.tar.gz`,
    size: 8_000_000,
  });
  return {
    tag_name: tag,
    name: `Emberhut ${version}`,
    prerelease,
    html_url: `https://github.com/emberhuthq/emberhut/releases/tag/${tag}`,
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
    "https://github.com/emberhuthq/emberhut/releases/download/v0.2.0-alpha.1/Emberhut-0.2.0-alpha.1-macos-arm64.dmg",
  );
  assert.equal(
    pick(list, "windows").href,
    "https://github.com/emberhuthq/emberhut/releases/download/v0.2.0-alpha.1/Emberhut-0.2.0-alpha.1-windows-x64.exe",
  );
  assert.equal(
    pick(list, "linux", "x64").href,
    "https://github.com/emberhuthq/emberhut/releases/download/v0.2.0-alpha.1/emberhut-server-0.2.0-alpha.1-linux-x64.tar.gz",
  );
  assert.equal(fallback("mac").href, "https://github.com/emberhuthq/emberhut/releases");

  const legacy = [release("v0.0.9", { legacy: true })];
  assert.equal(
    pick(legacy, "mac").href,
    "https://github.com/emberhuthq/emberhut/releases/download/v0.0.9/Emberhut-0.0.9-macos-universal.dmg",
  );
  assert.equal(
    pick(legacy, "windows").href,
    "https://github.com/emberhuthq/emberhut/releases/download/v0.0.9/Emberhut-0.0.9-windows-x64.msi",
  );
});
