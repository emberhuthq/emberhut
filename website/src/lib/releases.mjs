// Generates static release feeds for opensecond.ai (/releases/v1/...) during the website build.
//
// Reads published GitHub Releases once at build time (using GITHUB_TOKEN in CI to avoid
// unauthenticated API rate limits), fetches each desktop platform's signed release feed asset,
// validates its schema and download URLs without altering the signed Release entries, and emits:
//   - releases/v1/index.json                       (for the website's download buttons)
//   - releases/v1/<platform>/<channel>.json        (for desktop update discovery: 1 GET per check)
import fs from "node:fs";
import path from "node:path";

export const REPO = "opensecond/opensecond";
export const PRODUCT = "opensecond-desktop";
// Releases published before the rename carry emberhut-desktop feed assets: they are still read, and their
// signed entries are passed on as they are, inside feeds that carry the product the app checks (PRODUCT).
export const LEGACY_PRODUCTS = ["emberhut-desktop"];
export const ACCEPTED_PRODUCTS = [PRODUCT, ...LEGACY_PRODUCTS];
export const FORMAT = 1;
export const PLATFORMS = ["macos", "windows"];
export const CHANNELS = ["alpha", "beta", "stable"];
export const MAX_RELEASES_PER_CHANNEL = 10;
export const MAX_INDEX_RELEASES = 20;
export const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
export const RELEASE_PAGE_PREFIX = `https://github.com/${REPO}/releases/`;
// Signed entries of releases published before the repository moved name the old address (GitHub redirects it).
export const ACCEPTED_DOWNLOAD_PREFIXES = [
  DOWNLOAD_PREFIX,
  "https://github.com/emberhuthq/emberhut/releases/download/",
];
export const ACCEPTED_RELEASE_PAGE_PREFIXES = [
  RELEASE_PAGE_PREFIX,
  "https://github.com/emberhuthq/emberhut/releases/",
];

const isAcceptedDownloadUrl = (url) =>
  typeof url === "string" && ACCEPTED_DOWNLOAD_PREFIXES.some((prefix) => url.startsWith(prefix));
const isAcceptedReleasePageUrl = (url) =>
  typeof url === "string" && ACCEPTED_RELEASE_PAGE_PREFIXES.some((prefix) => url.startsWith(prefix));

const TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/;
const STAGE_OFFSET = { alpha: 0, beta: 32, rc: 64, stable: 99 };
const STAGE_RANK = { alpha: 0, beta: 1, rc: 1, stable: 2 };
const RETRY_DELAYS_MS = [1000, 2000];
const USER_AGENT = "opensecond-website-build";

/**
 * Parses a release tag into `{ tag, version, stage, build }` matching `xtask/src/release/tag.rs`,
 * or returns `null` if the tag is not a valid release tag.
 */
export function parseTag(tag) {
  if (typeof tag !== "string") return null;
  const match = TAG_RE.exec(tag);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (minor >= 100 || patch >= 100) return null;
  const stage = match[4] ?? "stable";
  const n = match[4] ? Number(match[5]) : 0;
  if (match[4] && (n < 1 || n > 32)) return null;
  const build = major * 1_000_000 + minor * 10_000 + patch * 100 + STAGE_OFFSET[stage] + n;
  if (!Number.isSafeInteger(build)) return null;
  return { tag, version: tag.slice(1), stage, build };
}

/**
 * Effective release stage: a final tag marked `prerelease: true` counts as `rc`, keeping it off Stable.
 */
export function effectiveStage(parsedTag, prerelease) {
  if (parsedTag.stage === "stable" && prerelease) return "rc";
  return parsedTag.stage;
}

/** Whether `channel` (`alpha`, `beta`, `stable`) accepts a release of `stage`. */
export function channelTakes(channel, stage) {
  return STAGE_RANK[stage] >= STAGE_RANK[channel];
}

/** Extracts the `rel="next"` URL from a GitHub `Link` header, or `null`. */
export function parseNextLink(linkHeader) {
  if (typeof linkHeader !== "string" || !linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part);
    if (m) return m[1];
  }
  return null;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(fetchImpl, url, init, sleepImpl = defaultSleep) {
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const res = await fetchImpl(url, init);
      if (res.ok) return res;
      const transient = res.status === 429 || res.status >= 500;
      const err = new Error(`HTTP ${res.status} fetching ${url}`);
      err.status = res.status;
      if (!transient || attempt === RETRY_DELAYS_MS.length) throw err;
      lastError = err;
    } catch (error) {
      if (error.status && error.status !== 429 && error.status < 500) throw error;
      if (attempt === RETRY_DELAYS_MS.length) throw error;
      lastError = error;
    }
    await sleepImpl(RETRY_DELAYS_MS[attempt]);
  }
  throw lastError;
}

function desktopFeedAssetNames(platform) {
  return ACCEPTED_PRODUCTS.map((p) => `${p}-${platform}.json`);
}

function allChannelsFilled(rawReleases) {
  const counts = Object.fromEntries(
    PLATFORMS.map((p) => [p, Object.fromEntries(CHANNELS.map((c) => [c, 0]))]),
  );
  const seenBuilds = new Set();
  for (const r of rawReleases) {
    if (!r || r.draft) continue;
    const parsed = parseTag(r.tag_name);
    if (!parsed || seenBuilds.has(parsed.build)) continue;
    seenBuilds.add(parsed.build);
    const stage = effectiveStage(parsed, Boolean(r.prerelease));
    const assets = Array.isArray(r.assets) ? r.assets : [];
    for (const platform of PLATFORMS) {
      const names = desktopFeedAssetNames(platform);
      const hasFeed = assets.some(
        (a) =>
          a &&
          names.includes(a.name) &&
          isAcceptedDownloadUrl(a.browser_download_url),
      );
      if (!hasFeed) continue;
      for (const channel of CHANNELS) {
        if (channelTakes(channel, stage)) counts[platform][channel] += 1;
      }
    }
  }
  return PLATFORMS.every((p) => CHANNELS.every((c) => counts[p][c] >= MAX_RELEASES_PER_CHANNEL));
}

/** Fetches published releases from GitHub's REST API, following pagination up to `maxPages`. */
export async function fetchReleases({
  fetchImpl = fetch,
  token = "",
  apiBase = "https://api.github.com",
  maxPages = 5,
  sleepImpl = defaultSleep,
} = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": USER_AGENT,
  };
  const trimmedToken = typeof token === "string" ? token.trim() : "";
  if (trimmedToken) headers.Authorization = `Bearer ${trimmedToken}`;

  const base = apiBase.replace(/\/+$/, "");
  let nextUrl = `${base}/repos/${REPO}/releases?per_page=100`;
  const all = [];

  for (let page = 0; page < maxPages && nextUrl; page += 1) {
    const res = await fetchWithRetry(fetchImpl, nextUrl, { headers }, sleepImpl);
    const items = await res.json();
    if (!Array.isArray(items)) {
      throw new Error(`Expected an array from ${nextUrl}`);
    }
    all.push(...items);
    if (items.length < 100 || allChannelsFilled(all)) break;
    nextUrl = parseNextLink(res.headers?.get?.("link") ?? "");
  }

  return all;
}

/** Downloads a single release feed asset JSON (no authorization header is ever sent). */
export async function fetchAssetJson(url, { fetchImpl = fetch, sleepImpl = defaultSleep } = {}) {
  const res = await fetchWithRetry(
    fetchImpl,
    url,
    {
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": USER_AGENT,
      },
    },
    sleepImpl,
  );
  return res.json();
}

/** Validates a release feed asset and returns the matching `Release` entry verbatim. */
export function validateReleaseFeed(feed, platform, parsedTag) {
  if (!feed || typeof feed !== "object") {
    throw new Error(`Release feed for ${parsedTag.tag} (${platform}) is not an object`);
  }
  if (feed.format !== FORMAT || !ACCEPTED_PRODUCTS.includes(feed.product) || feed.platform !== platform) {
    throw new Error(
      `Release feed for ${parsedTag.tag} (${platform}) header mismatch: format=${feed.format} product=${feed.product} platform=${feed.platform}`,
    );
  }
  if (!Array.isArray(feed.releases)) {
    throw new Error(`Release feed for ${parsedTag.tag} (${platform}) has no releases array`);
  }
  const entry = feed.releases.find(
    (r) => r && r.version === parsedTag.version && r.build === parsedTag.build,
  );
  if (!entry) {
    throw new Error(
      `Release feed for ${parsedTag.tag} (${platform}) does not describe version=${parsedTag.version} build=${parsedTag.build}`,
    );
  }
  if (!Array.isArray(entry.assets)) {
    throw new Error(`Release feed entry for ${parsedTag.tag} (${platform}) has no assets array`);
  }
  for (const asset of entry.assets) {
    if (
      !asset ||
      !isAcceptedDownloadUrl(asset.url) ||
      typeof asset.signature !== "string" ||
      asset.signature.length === 0 ||
      typeof asset.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/i.test(asset.sha256) ||
      !Number.isInteger(asset.size) ||
      asset.size <= 0
    ) {
      throw new Error(`Release feed entry for ${parsedTag.tag} (${platform}) has an invalid asset`);
    }
  }
  return entry;
}

function toIndexRelease(raw) {
  const assets = (Array.isArray(raw.assets) ? raw.assets : [])
    .filter(
      (a) =>
        a &&
        typeof a.name === "string" &&
        isAcceptedDownloadUrl(a.browser_download_url),
    )
    .map((a) => ({
      name: a.name,
      browser_download_url: a.browser_download_url,
      size: a.size,
    }));

  return {
    tag_name: raw.tag_name,
    name: raw.name ?? raw.tag_name,
    prerelease: Boolean(raw.prerelease),
    html_url: isAcceptedReleasePageUrl(raw.html_url) ? raw.html_url : null,
    published_at: raw.published_at ?? null,
    assets,
  };
}

/** Builds `index.json` and all `<platform>/<channel>.json` payloads from raw GitHub releases. */
export async function buildFeeds(
  rawReleases,
  loadAssetJson = fetchAssetJson,
  nowIso = new Date().toISOString(),
) {
  const sorted = [];
  const seenBuilds = new Set();

  for (const raw of Array.isArray(rawReleases) ? rawReleases : []) {
    if (!raw || raw.draft) continue;
    const parsedTag = parseTag(raw.tag_name);
    if (!parsedTag) continue;
    sorted.push({ raw, parsedTag, stage: effectiveStage(parsedTag, Boolean(raw.prerelease)) });
  }
  sorted.sort((a, b) => b.parsedTag.build - a.parsedTag.build);

  const unique = [];
  for (const item of sorted) {
    if (seenBuilds.has(item.parsedTag.build)) continue;
    seenBuilds.add(item.parsedTag.build);
    unique.push(item);
  }

  const topIndex = unique.slice(0, MAX_INDEX_RELEASES);
  const newestStable = unique.find((item) => item.stage === "stable");
  if (newestStable && !topIndex.some((item) => item.parsedTag.build === newestStable.parsedTag.build)) {
    topIndex.push(newestStable);
  }
  const index = {
    format: FORMAT,
    published: nowIso,
    releases: topIndex.map((item) => toIndexRelease(item.raw)),
  };

  const channels = {};
  for (const platform of PLATFORMS) {
    channels[platform] = {};
    const assetNames = desktopFeedAssetNames(platform);
    const byChannel = {};
    const needed = new Map();

    for (const channel of CHANNELS) {
      const selected = [];
      for (const item of unique) {
        if (!channelTakes(channel, item.stage)) continue;
        const assets = Array.isArray(item.raw.assets) ? item.raw.assets : [];
        const asset = assets.find(
          (a) =>
            a &&
            assetNames.includes(a.name) &&
            isAcceptedDownloadUrl(a.browser_download_url),
        );
        if (!asset) continue;
        selected.push({ item, url: asset.browser_download_url });
        if (!needed.has(asset.browser_download_url)) {
          needed.set(asset.browser_download_url, item.parsedTag);
        }
        if (selected.length >= MAX_RELEASES_PER_CHANNEL) break;
      }
      byChannel[channel] = selected;
    }

    const entries = await Promise.all(
      [...needed.entries()].map(async ([url, parsedTag]) => {
        const feed = await loadAssetJson(url);
        const entry = validateReleaseFeed(feed, platform, parsedTag);
        return [url, entry];
      }),
    );
    const validatedByUrl = new Map(entries);

    for (const channel of CHANNELS) {
      channels[platform][channel] = {
        format: FORMAT,
        product: PRODUCT,
        platform,
        published: nowIso,
        releases: byChannel[channel].map(({ url }) => validatedByUrl.get(url)),
      };
    }
  }

  return { index, channels };
}

/** Creates empty, schema-valid feeds for offline/skipped builds. */
export function emptyFeeds(nowIso = new Date().toISOString()) {
  const channels = {};
  for (const platform of PLATFORMS) {
    channels[platform] = {};
    for (const channel of CHANNELS) {
      channels[platform][channel] = {
        format: FORMAT,
        product: PRODUCT,
        platform,
        published: nowIso,
        releases: [],
      };
    }
  }
  return {
    index: { format: FORMAT, published: nowIso, releases: [] },
    channels,
  };
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function writeFeeds(outDir, feeds) {
  const root = path.join(outDir, "releases", `v${FORMAT}`);
  writeJson(path.join(root, "index.json"), feeds.index);
  for (const platform of PLATFORMS) {
    for (const channel of CHANNELS) {
      writeJson(path.join(root, platform, `${channel}.json`), feeds.channels[platform][channel]);
    }
  }
}

/**
 * Generates `releases/v1/index.json` and `releases/v1/<platform>/<channel>.json` under `outDir`.
 */
export async function generateReleaseFeeds(
  outDir,
  {
    env = process.env,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
    logger = console,
    nowIso = new Date().toISOString(),
  } = {},
) {
  const skip = env.OPENSECOND_RELEASES_SKIP === "1" || env.OPENSECOND_RELEASES_SKIP === "true";
  const required =
    env.OPENSECOND_RELEASES_REQUIRED === "1" || env.OPENSECOND_RELEASES_REQUIRED === "true";
  const token = env.GITHUB_TOKEN || "";

  if (skip) {
    logger.info("releases: OPENSECOND_RELEASES_SKIP set; writing empty static release feeds");
    writeFeeds(outDir, emptyFeeds(nowIso));
    return;
  }

  try {
    const raw = await fetchReleases({ fetchImpl, token, sleepImpl });
    const feeds = await buildFeeds(
      raw,
      (url) => fetchAssetJson(url, { fetchImpl, sleepImpl }),
      nowIso,
    );
    writeFeeds(outDir, feeds);
    const counts = PLATFORMS.map(
      (p) => `${p}:${CHANNELS.map((c) => `${c}=${feeds.channels[p][c].releases.length}`).join(",")}`,
    ).join(" ");
    logger.info(`releases: wrote index (${feeds.index.releases.length}) and feeds (${counts})`);
  } catch (error) {
    if (required) throw error;
    logger.warn(
      `releases: could not fetch GitHub releases (${error.message}); writing empty static feeds`,
    );
    writeFeeds(outDir, emptyFeeds(nowIso));
  }
}
