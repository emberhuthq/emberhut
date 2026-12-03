// Download: picks the right installer for this visitor from the site's static release feed, for every download button
// ([data-dl-button], with its [data-dl-meta] line) and the download card ([data-download]). Without JavaScript, or if
// the feed doesn't answer, the plain links in the page stay: the buttons go to the releases page. Reads
// /releases/v1/index.json from this site (built from GitHub Releases; no third-party request, no cookies) and keeps
// the answer in this tab's session storage for ten minutes, so moving between pages doesn't ask again.
const REPO = "emberhuthq/emberhut";
const FEED = "/releases/v1/index.json";
const RELEASES = `https://github.com/${REPO}/releases`;
const GUIDE = "/docs/install/";
const FROM_SOURCE = "/docs/contributing/";
const PHONE_WAITLIST = "mailto:hello@emberhut.com?subject=Emberhut%20phone%20apps&body=Please%20let%20me%20know%20when%20the%20phone%20apps%20are%20out.";
// The Windows installer has no Authenticode signature yet, so SmartScreen warns. Flip this when it does.
const WINDOWS_SIGNED = false;
const CACHE = "emberhut-releases";
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;

const DESKTOP = {
  mac: {
    label: "macOS",
    suffix: "-macos-arm64.dmg",
    fallbackSuffixes: ["-macos-universal.dmg", "-macos-x64.dmg"],
    note: "Apple silicon · macOS 13+",
  },
  macIntel: {
    label: "macOS (Intel)",
    suffix: "-macos-x64.dmg",
    fallbackSuffixes: ["-macos-universal.dmg"],
    note: "Intel Mac · macOS 13+",
  },
  windows: {
    label: "Windows",
    suffix: "-windows-x64.exe",
    fallbackSuffixes: ["-windows-x64.msi"],
    note: "Windows 10 and 11 · 64-bit",
  },
};

function findDesktopAsset(r, os) {
  const d = DESKTOP[os];
  if (!d) return null;
  for (const s of [d.suffix, ...(d.fallbackSuffixes || [])]) {
    const a = asset(r, s);
    if (a && safe(a.browser_download_url)) return a;
  }
  return null;
}
const SERVERS = [
  ["Linux x64", "-linux-x64.tar.gz"], ["Linux arm64", "-linux-arm64.tar.gz"],
  ["macOS", "-macos-universal.tar.gz"], ["Windows x64", "-windows-x64.zip"],
];

/** The visitor's system: mac, windows, ios, android, linux or other. */
export function detectOs(nav = navigator) {
  const platform = nav.userAgentData?.platform || "";
  const ua = nav.userAgent || "";
  if (platform) {
    if (/android/i.test(platform)) return "android";
    if (/ios/i.test(platform)) return "ios";
    if (/mac/i.test(platform)) return "mac";
    if (/win/i.test(platform)) return "windows";
    if (/linux|chrome ?os|cros/i.test(platform)) return "linux";
  }
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/macintosh|mac os x/i.test(ua)) return nav.maxTouchPoints > 1 ? "ios" : "mac"; // iPadOS asks for the desktop site
  if (/windows/i.test(ua)) return "windows";
  if (/linux|x11|cros/i.test(ua)) return "linux";
  return "other";
}

const TAG = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/;
const STAGE_BASE = { alpha: 0, beta: 32, rc: 64 };

/** The CPU of a Linux visitor, when the browser tells: arm64 or x64 (the default). */
export async function detectArch(nav = navigator) {
  if (/aarch64|arm64|armv8/i.test(nav.userAgent || "")) return "arm64";
  try {
    const v = await nav.userAgentData?.getHighEntropyValues?.(["architecture", "bitness"]);
    if (v?.architecture === "arm") return "arm64";
  } catch { /* not offered: assume x64 */ }
  return "x64";
}

/** A tag's build number, the order the release pipeline uses: alpha.N, then beta.N, then rc.N, then the final. */
export function buildOf(tag) {
  const m = TAG.exec(tag || "");
  if (!m) return -1;
  const stage = m[4] ? STAGE_BASE[m[4]] + Number(m[5]) : 99;
  return Number(m[1]) * 1e6 + Number(m[2]) * 1e4 + Number(m[3]) * 100 + stage;
}

/** A release's stage from its tag's suffix: alpha, beta, rc or stable. */
export function stageOf(tag) {
  return TAG.exec(tag || "")?.[4] || "stable";
}

/** The newest release, and the newest stable one when the newest is a pre-release. */
export function choose(list) {
  const ok = (Array.isArray(list) ? list : []).filter((r) => r && !r.draft && buildOf(r.tag_name) >= 0)
    .sort((a, b) => buildOf(b.tag_name) - buildOf(a.tag_name));
  const newest = ok[0] || null;
  const isStable = (r) => !r.prerelease && stageOf(r.tag_name) === "stable";
  const stable = ok.find(isStable) || null;
  return { newest, stable: newest && !isStable(newest) ? stable : null };
}

const asset = (r, suffix, prefix = "Emberhut-") => r?.assets?.find((a) => a.name?.startsWith(prefix) && a.name.endsWith(suffix)) || null;
const version = (r) => r.tag_name.replace(/^v/, "");

async function releases() {
  try {
    const hit = JSON.parse(sessionStorage.getItem(CACHE) || "null");
    if (hit && Date.now() - hit.at < CACHE_MS && Array.isArray(hit.list)) return hit.list;
  } catch { /* storage blocked or bad JSON: ask again */ }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(FEED, { signal: ctl.signal, headers: { Accept: "application/json" }, credentials: "omit" });
    if (!res.ok) throw new Error(`Feed answered ${res.status}`);
    const raw = await res.json();
    const items = Array.isArray(raw) ? raw : raw?.releases;
    if (!Array.isArray(items)) throw new Error("not a list");
    // keep only what the page uses
    const list = items.map((r) => ({
      tag_name: String(r.tag_name || ""), name: r.name, draft: !!r.draft, prerelease: !!r.prerelease, html_url: r.html_url, published_at: r.published_at,
      assets: (r.assets || []).map((a) => ({ name: String(a.name || ""), browser_download_url: a.browser_download_url, size: a.size })),
    }));
    try { sessionStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), list })); } catch { /* not kept */ }
    return list;
  } finally { clearTimeout(timer); }
}

// a small element builder: text children only, never HTML from the API
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v === true ? "" : v);
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k);
  return el;
}
const safe = (url) => (typeof url === "string" && url.startsWith("https://github.com/") ? url : null);
const arrow = () => h("span", { class: "arrow", "aria-hidden": "true" }, "→");
const mb = (bytes) => (bytes > 0 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : null);
const date = (iso) => { const d = new Date(iso); return isNaN(d) ? null : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };

const STAGES = {
  alpha: { name: "Alpha", line: "Early and changing fast. Expect rough edges; your data stays on your own hut.", wait: "the beta" },
  beta: { name: "Beta", line: "Nearly there: some rough edges remain.", wait: "the finished version" },
  rc: { name: "Release candidate", line: "Nearly final: may still have rough edges.", wait: "the finished version" },
  stable: { name: "Stable", line: null, wait: "the finished version" },
};

function label(r) {
  const st = STAGES[stageOf(r.tag_name)];
  return h("div", { class: "dl-label" },
    h("p", { class: "dl-ver" }, h("span", { class: `badge ${st.line ? "soon" : "ok"}` }, `${st.name} · ${version(r)}`),
      date(r.published_at) && h("span", {}, `Published ${date(r.published_at)}`)),
    st.line && h("p", { class: "dl-honest" }, st.line));
}

function unsigned() {
  return WINDOWS_SIGNED ? null : h("p", { class: "dl-warn" }, "Not code-signed yet: Windows SmartScreen may warn. Choose More info → Run anyway. ",
    h("a", { href: `${GUIDE}#windows` }, "How to install on Windows"));
}

function primary(r, os) {
  const d = DESKTOP[os];
  const a = findDesktopAsset(r, os);
  if (!a || !d) return null;
  return h("div", { class: "dl-main" },
    h("div", { class: "ctas" }, h("a", { class: "cta-main", href: a.browser_download_url, "data-dl-primary": os }, `Download for ${d.label} `, arrow())),
    h("p", { class: "dl-note" }, [d.note, mb(a.size)].filter(Boolean).join(" · ")),
    os === "windows" ? unsigned() : null);
}

function secondary(r, os, prefix) {
  const d = DESKTOP[os];
  const a = findDesktopAsset(r, os);
  if (!a || !d) return null;
  return h("li", {}, prefix || null, h("a", { href: a.browser_download_url, "data-dl-secondary": os }, `Download for ${d.label}`), h("small", {}, ` · ${d.note}`),
    os === "windows" ? unsigned() : null);
}

function clis(r) {
  const v = version(r);
  const items = [["Linux x64", "x64"], ["Linux arm64", "arm64"]].map(([name, arch]) => [name, r.assets?.find((a) => a.name === `emberhut-${v}-linux-${arch}.tar.gz`)])
    .filter(([, a]) => a && safe(a.browser_download_url));
  if (!items.length) return null;
  return h("li", {}, "The command line: ", ...items.flatMap(([name, a], i) => [i ? ", " : "", h("a", { href: a.browser_download_url }, name)]), ".");
}

function servers(r) {
  const items = SERVERS.map(([name, suffix]) => [name, asset(r, suffix, "emberhut-server-")]).filter(([, a]) => a && safe(a.browser_download_url));
  if (!items.length) return null;
  return h("li", {}, "The hut on its own, as a server: ", ...items.flatMap(([name, a], i) => [i ? ", " : "", h("a", { href: a.browser_download_url }, name)]), ".");
}

function foot(r) {
  const stage = stageOf(r.tag_name);
  const name = stage === "stable" ? "" : `${STAGES[stage].name} `;
  return h("p", { class: "dl-links" }, safe(r.html_url) ? h("a", { href: r.html_url }, `${name}release notes, all downloads and checksums`) : h("a", { href: RELEASES }, "All releases"),
    h("span", { "aria-hidden": "true" }, " · "), h("a", { href: GUIDE }, stage === "stable" ? "Install guide" : `Installing the ${STAGES[stage].name.toLowerCase()}`));
}


/** What the section shows for this OS and these releases, or null to keep the page's own links. */
export function render(list, os) {
  const { newest, stable } = choose(list);
  const phone = os === "ios" || os === "android";
  const phoneLine = h("p", { class: "dl-lede" }, "Emberhut runs on your Mac or PC; the phone app pairs with it. The iPhone and Android apps are in testing, not in the stores yet.");
  if (!newest) {
    return h("div", { class: "dl-body", "data-dl-state": "none" },
      h("p", { class: "dl-ver" }, h("span", { class: "badge soon" }, "Coming soon")),
      h("p", { class: "dl-title" }, "First alpha coming soon"),
      phone ? phoneLine : h("p", { class: "dl-lede" }, "The first alpha of the Mac and Windows app goes up here when it's ready."));
  }
  if (phone) {
    return h("div", { class: "dl-body", "data-dl-state": "phone" }, label(newest), phoneLine,
      h("p", { class: "dl-links" }, h("a", { href: PHONE_WAITLIST }, "Join the waitlist for the phone apps")), foot(newest));
  }
  if (os === "mac" || os === "windows") {
    const main = primary(newest, os);
    if (!main) return null;
    const other = os === "mac" ? "windows" : "mac";
    const more = h("ul", { class: "dl-more" },
      os === "mac" ? secondary(newest, "macIntel", "Using an Intel Mac? ") : null,
      secondary(newest, other, ""),
      os === "windows" ? secondary(newest, "macIntel", "") : null,
      stable ? (secondary(stable, os, `Prefer the stable ${version(stable)}? `)
        || (safe(stable.html_url) && h("li", {}, `Prefer the stable version? `, h("a", { href: stable.html_url }, `Emberhut ${version(stable)}`)))) : null,
      servers(newest));
    return h("div", { class: "dl-body", "data-dl-state": stageOf(newest.tag_name) }, label(newest), main,
      more.childElementCount ? more : null, foot(newest));
  }
  // Linux and everything else: the desktop app is Mac and Windows; the hut runs as a server
  return h("div", { class: "dl-body", "data-dl-state": "server" }, label(newest),
    h("p", { class: "dl-lede" }, "The desktop app is for Mac and Windows. On Linux, run the hut as a server and pair the apps with it."),
    h("ul", { class: "dl-more" }, servers(newest), clis(newest),
      h("li", {}, "Or build it from source: ", h("a", { href: FROM_SOURCE }, "how to build"), "."),
      secondary(newest, "mac", ""), secondary(newest, "macIntel", ""), secondary(newest, "windows", "")),
    foot(newest));
}

/** The main button for this visitor: its words and where it goes, or null to keep the page's own link. */
export function pick(list, os, arch = "x64") {
  const { newest } = choose(list);
  if (os === "ios" || os === "android") return { kind: "phone", text: "Get it on your Mac or PC", short: "Get Emberhut", href: "#download", local: true };
  if (!newest) return null;
  if (os === "mac" || os === "windows") {
    const a = findDesktopAsset(newest, os);
    return a ? { kind: os, text: `Download for ${DESKTOP[os].label}`, short: "Download", href: a.browser_download_url } : null;
  }
  if (os === "linux") {
    const a = asset(newest, `-linux-${arch}.tar.gz`, "emberhut-server-") || asset(newest, "-linux-x64.tar.gz", "emberhut-server-");
    return a && safe(a.browser_download_url) ? { kind: "linux", text: "Get the hut for Linux", short: "Get the hut", href: a.browser_download_url } : null;
  }
  return null;
}

/** When GitHub doesn't answer or the file is missing: the same words, to the release (or releases) page. */
export function fallback(os, newest = null) {
  const href = (newest && safe(newest.html_url)) || RELEASES;
  if (os === "mac" || os === "windows") return { kind: os, text: `Download for ${DESKTOP[os].label}`, short: "Download", href };
  if (os === "linux") return { kind: "linux", text: "Get the hut for Linux", short: "Get the hut", href };
  if (os === "ios" || os === "android") return pick([], os);
  return null;
}

// "Other platforms" goes to the card on this page, or to the download page
const card = () => (typeof document !== "undefined" && document.getElementById("download") ? "#download" : "/download/");

function setButton(btn, p, os) {
  const compact = btn.hasAttribute("data-dl-compact");
  if (p) {
    btn.href = p.local ? card() : p.href;
    btn.dataset.dlKind = p.kind;
    if (compact) btn.replaceChildren(...[p.short, p.short === "Download" && DESKTOP[os] ? h("span", { class: "nav-long" }, `\u00a0for ${DESKTOP[os].label}`) : null].filter(Boolean));
    else btn.replaceChildren(`${p.text} `, arrow());
  }
}

// the phone apps' waitlist sits under the first button only
function setMeta(meta, newest, os, first) {
  const phone = (os === "ios" || os === "android") && first;
  const parts = [];
  if (newest) parts.push(h("span", { class: "dlb-ver" }, `${STAGES[stageOf(newest.tag_name)].name} · ${version(newest)}`));
  if (phone) parts.push(h("a", { href: PHONE_WAITLIST }, "Join the waitlist for the phone apps"));
  else parts.push(h("a", { href: card() }, "Other platforms"));
  meta.replaceChildren(...parts.flatMap((el, i) => (i ? [h("span", { "aria-hidden": "true" }, " · "), el] : [el])));
}

function mountCard(root, list, os) {
  const body = root.querySelector("[data-dl-body]");
  const view = body && render(list, os);
  if (!view) return;
  body.replaceChildren(view);
  root.dataset.dlReady = view.dataset.dlState;
}

export async function mountAll(doc = document) {
  const buttons = [...doc.querySelectorAll("[data-dl-button]")];
  const metas = [...doc.querySelectorAll("[data-dl-meta]")];
  const cards = [...doc.querySelectorAll("[data-download]")];
  if (!buttons.length && !cards.length) return;
  const os = detectOs();
  const arch = os === "linux" ? await detectArch() : "x64";
  let list;
  try { list = await releases(); } catch {
    // offline, rate-limited or slow: the buttons keep the releases page, but say what this visitor would get there
    for (const b of buttons) setButton(b, fallback(os), os);
    metas.forEach((m, i) => setMeta(m, null, os, i === 0));
    return;
  }
  const { newest } = choose(list);
  // no release yet: the button goes to the card, which says the first alpha is coming
  const p = pick(list, os, arch) || (newest ? fallback(os, newest) : { kind: "none", text: "Download Emberhut", short: "Download", href: "#download", local: true });
  for (const b of buttons) setButton(b, p, os);
  metas.forEach((m, i) => setMeta(m, newest, os, i === 0));
  for (const c of cards) mountCard(c, list, os);
  doc.documentElement.dataset.dlOs = os;
}

if (typeof document !== "undefined") mountAll();
