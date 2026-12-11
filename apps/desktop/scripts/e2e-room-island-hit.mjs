// The room's live-work island must never take clicks meant for the Focus toggle beside it.
// Serves the built renderer in Preview Mode (`?demo=focus`: live threads in the room and the Focus plugin on) and, at a wide
// and a narrow window, checks the toggle is the element under its own center, a real click toggles the Focus rail both ways,
// the pill keeps clear of the toggle, and a click beside the open card folds it.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const RENDERER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "renderer");
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 900, height: 700 },
];
const MIME = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

function chromiumPath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const cache = path.join(os.homedir(), ".cache", "ms-playwright");
  const builds = fs.existsSync(cache)
    ? fs
        .readdirSync(cache)
        .filter((n) => n.startsWith("chromium-"))
        .sort()
        .reverse()
    : [];
  for (const build of builds) {
    const candidate = path.join(cache, build, "chrome-linux64", "chrome");
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

if (!fs.existsSync(path.join(RENDERER_DIR, "index.html"))) {
  throw new Error("dist/renderer/index.html is missing. Run pnpm --filter @opensecond/desktop run build:renderer first.");
}

const server = http.createServer((req, res) => {
  let file = path.join(RENDERER_DIR, path.normalize(new URL(req.url ?? "/", "http://local").pathname));
  if (!file.startsWith(RENDERER_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    file = path.join(RENDERER_DIR, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/?room=3&demo=focus`;

const browser = await chromium.launch({ executablePath: chromiumPath() });
try {
  for (const viewport of VIEWPORTS) {
    const label = `${viewport.width}x${viewport.height}`;
    const page = await browser.newPage({ viewport });
    await page.goto(url);
    const toggle = page.getByTestId("chat-inspector-toggle");
    const pill = page.getByTestId("room-island-pill");
    await toggle.waitFor();
    await pill.waitFor();

    const layout = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="chat-inspector-toggle"]').getBoundingClientRect();
      const p = document.querySelector('[data-testid="room-island"]').getBoundingClientRect();
      const hit = document.elementFromPoint(t.x + t.width / 2, t.y + t.height / 2);
      return { onToggle: Boolean(hit?.closest('[data-testid="chat-inspector-toggle"]')), gap: t.left - p.right };
    });
    check(layout.onToggle, `${label}: the Focus toggle's center is covered`);
    check(layout.gap > 0, `${label}: the island overlaps the Focus toggle (gap ${layout.gap}px)`);

    await toggle.click({ timeout: 3_000 });
    check((await toggle.getAttribute("aria-expanded")) === "true", `${label}: Focus rail did not open`);
    await toggle.click({ timeout: 3_000 });
    check((await toggle.getAttribute("aria-expanded")) === "false", `${label}: Focus rail did not close`);

    await pill.click();
    const island = page.getByTestId("room-island");
    check((await island.getAttribute("data-open")) === "true", `${label}: island did not open`);
    const card = await island.boundingBox();
    await page.mouse.click(Math.max(4, card.x - 24), card.y + 12);
    check((await island.getAttribute("data-open")) === "false", `${label}: a click beside the open card did not fold it`);

    console.log(`[room-island-hit] OK ${label}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
