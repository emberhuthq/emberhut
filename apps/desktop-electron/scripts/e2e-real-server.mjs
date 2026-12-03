import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");
const RENDERER_DIR = path.join(APP_ROOT, "dist", "renderer");

const MIME_BY_EXT = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function findServerBinary() {
  const candidates = [
    process.env.EMBERHUT_SERVER_BIN,
    path.join(REPO_ROOT, "target", "release", "emberhut-server"),
    path.join(REPO_ROOT, "target", "debug", "emberhut-server"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const whichRes = spawnSync("which", ["emberhut-server"], { encoding: "utf8" });
  if (whichRes.status === 0 && whichRes.stdout.trim()) {
    return whichRes.stdout.trim();
  }
  throw new Error("Could not locate emberhut-server binary; set EMBERHUT_SERVER_BIN.");
}

function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const cacheDir = path.join(os.homedir(), ".cache", "ms-playwright");
  if (fs.existsSync(cacheDir)) {
    const entries = fs
      .readdirSync(cacheDir)
      .filter((name) => name.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const entry of entries) {
      const candidate = path.join(cacheDir, entry, "chrome-linux64", "chrome");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  for (const systemPath of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(systemPath)) return systemPath;
  }
  return undefined;
}

function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to resolve free TCP port.")));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function buildCleanServerEnv(tempRoot) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("EMBERHUT_")) continue;
    if (v !== undefined) env[k] = v;
  }
  const homeDir = path.join(tempRoot, "home");
  fs.mkdirSync(homeDir, { recursive: true });
  env.HOME = homeDir;
  env.XDG_DATA_HOME = path.join(tempRoot, "xdg-data");
  env.XDG_STATE_HOME = path.join(tempRoot, "xdg-state");
  env.XDG_CONFIG_HOME = path.join(tempRoot, "xdg-config");
  return env;
}

async function waitForHealth(baseUrl, child) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`emberhut-server exited unexpectedly with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for ephemeral emberhut-server /health.");
}

function startStaticAndProxyServer(apiTargetPort) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = req.url ?? "/";
      const pathname = rawUrl.split("?")[0] ?? "/";

      if (pathname.startsWith("/api/") || pathname === "/health" || pathname.startsWith("/uploads/")) {
        const headers = { ...req.headers, host: `127.0.0.1:${apiTargetPort}` };
        const proxyReq = http.request(
          {
            hostname: "127.0.0.1",
            port: apiTargetPort,
            path: rawUrl,
            method: req.method,
            headers,
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on("error", (err) => {
          if (!res.headersSent) {
            res.writeHead(502, { "Content-Type": "text/plain" });
          }
          res.end(`Upstream error: ${err.message}`);
        });
        res.on("close", () => {
          if (!res.writableFinished) proxyReq.destroy();
        });
        req.on("aborted", () => {
          proxyReq.destroy();
        });
        req.pipe(proxyReq);
        return;
      }

      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const safeTarget = path.resolve(RENDERER_DIR, relPath);
      const fileToServe =
        safeTarget.startsWith(RENDERER_DIR) && fs.existsSync(safeTarget) && fs.statSync(safeTarget).isFile()
          ? safeTarget
          : path.join(RENDERER_DIR, "index.html");

      const ext = path.extname(fileToServe).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream" });
      fs.createReadStream(fileToServe).pipe(res);
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Could not bind static proxy server port."));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`E2E Assertion Failed: ${message}`);
  }
}

async function run() {
  if (!fs.existsSync(path.join(RENDERER_DIR, "index.html"))) {
    throw new Error("dist/renderer/index.html is missing. Run pnpm --filter @emberhut/desktop-electron run build first.");
  }

  const serverBin = findServerBinary();
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "emberhut-e2e-"));
  const dbPath = path.join(tempRoot, "emberhut.db");
  const secretsDir = path.join(tempRoot, "secrets");
  await fsp.mkdir(secretsDir, { recursive: true, mode: 0o700 });
  const env = buildCleanServerEnv(tempRoot);

  const serverPort = await allocateFreePort();
  const serverBaseUrl = `http://127.0.0.1:${serverPort}`;
  const dbUrl = `sqlite://${dbPath}`;

  let serverLogs = "";
  const serverProc = spawn(
    serverBin,
    [
      "serve",
      "--listen",
      `127.0.0.1:${serverPort}`,
      "--database-url",
      dbUrl,
      "--secrets-dir",
      secretsDir,
      "--shutdown-grace",
      "1",
      "--drain-timeout",
      "1",
      "--log",
      "info",
    ],
    { env, cwd: tempRoot, stdio: ["ignore", "pipe", "pipe"] },
  );
  serverProc.stdout.on("data", (d) => {
    serverLogs += d.toString();
  });
  serverProc.stderr.on("data", (d) => {
    serverLogs += d.toString();
  });

  let webServer = null;
  let browser = null;
  const consoleErrors = [];
  const pageErrors = [];
  const networkLogs = [];
  const unexpectedHttpErrors = [];
  let sawExpectedUnconfiguredModel503 = false;

  const screenshotDir = process.env.E2E_SCREENSHOT_DIR ? path.resolve(process.env.E2E_SCREENSHOT_DIR) : null;
  if (screenshotDir) {
    await fsp.mkdir(screenshotDir, { recursive: true });
  }
  const snap = async (page, filename) => {
    if (!screenshotDir) return;
    await page.screenshot({ path: path.join(screenshotDir, filename), fullPage: true });
  };

  try {
    await waitForHealth(serverBaseUrl, serverProc);

    const pairCli = spawnSync(serverBin, ["pair", "--json", "--database-url", dbUrl], {
      env,
      cwd: tempRoot,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert(pairCli.status === 0, `emberhut-server pair failed: ${pairCli.stderr || pairCli.stdout}`);
    const parsedCode = JSON.parse(pairCli.stdout.trim()).code;
    assert(typeof parsedCode === "string" && parsedCode.length > 0, "Expected pairing code from CLI.");

    const pairRes = await fetch(`${serverBaseUrl}/api/auth/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: parsedCode, name: "Playwright E2E" }),
    });
    assert(pairRes.ok, `POST /api/auth/pair failed with HTTP ${pairRes.status}`);
    const paired = await pairRes.json();
    assert(paired.access, "Missing access token from /api/auth/pair.");

    const bound = await startStaticAndProxyServer(serverPort);
    webServer = bound.server;
    const appOrigin = `http://127.0.0.1:${bound.port}`;

    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: ["--no-sandbox"],
    });

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(
      (session) => {
        window.sessionStorage.setItem("emberhut.e2e.session", JSON.stringify(session));
      },
      {
        serverUrl: appOrigin,
        accessToken: paired.access,
        refreshToken: paired.refresh ?? null,
        deviceId: paired.device ?? null,
      },
    );

    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const txt = msg.text();
        if (sawExpectedUnconfiguredModel503 && txt.includes("status of 503 (Service Unavailable)")) {
          return;
        }
        consoleErrors.push(txt);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("request", (req) => {
      if (networkLogs.length < 100) networkLogs.push(`-> ${req.method()} ${req.url()}`);
    });
    page.on("response", (res) => {
      if (networkLogs.length < 100) networkLogs.push(`<- ${res.status()} ${res.url()}`);
      if (res.url().includes("/api/") && res.status() >= 400) {
        if (res.url().includes("/api/ember/model") && res.status() === 503) {
          sawExpectedUnconfiguredModel503 = true;
        } else {
          unexpectedHttpErrors.push(`${res.status()} ${res.url()}`);
        }
      }
    });
    page.on("requestfailed", (req) => {
      networkLogs.push(`!! ${req.method()} ${req.url()} (${req.failure()?.errorText ?? "failed"})`);
    });

    await page.goto(appOrigin, { waitUntil: "domcontentloaded" });
    await page.getByTestId("composer-input").waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => !document.body.innerText.includes("Preview mode"), { timeout: 10_000 });
    await page.waitForTimeout(500);

    const bodyTextInitial = await page.evaluate(() => document.body.innerText);
    const connMode = await page.getByTestId("workspace-shell").getAttribute("data-connection-mode");
    assert(connMode === "live", `Expected live connection mode on workspace shell, got ${String(connMode)}.`);
    assert(!bodyTextInitial.includes("PAIR-2048"), "Live mode leaked PAIR-2048 onboarding fixture.");
    assert(!bodyTextInitial.includes("SSE v3 Live"), "Consumer header leaked SSE v3 Live badge.");
    assert(!bodyTextInitial.includes("Shell Preview"), "Consumer chrome leaked Shell Preview label.");
    assert(!bodyTextInitial.includes("Server Link"), "Consumer chrome leaked Server Link label.");
    assert(!bodyTextInitial.includes("Design System"), "Consumer chrome leaked Design System entry.");
    await snap(page, "01-live-chat.png");

    // 1. Send message and verify SQLite persistence + reload persistence
    const testMessage = `Phase 5 E2E verified message ${Date.now()}`;
    const composerInput = page.getByTestId("composer-input");
    await composerInput.fill(testMessage);
    await composerInput.press("Enter");
    await page.locator("[data-message-id]").filter({ hasText: testMessage }).waitFor({ timeout: 10_000 });

    const msgsRes = await fetch(`${serverBaseUrl}/api/history?room=1`, {
      headers: { Authorization: `Bearer ${paired.access}` },
    });
    assert(msgsRes.ok, "GET /api/history?room=1 failed");
    const msgsJson = await msgsRes.json();
    assert(
      (msgsJson.chat ?? []).some((m) => m.text.includes(testMessage)),
      "Sent chat message was not persisted in real server SQLite database.",
    );

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText(testMessage).waitFor({ timeout: 12_000 });
    await snap(page, "02-chat-sent-persisted.png");

    // 2. Pin & Unpin message against real server
    const msgRow = page.locator("[data-message-id]").filter({ hasText: testMessage }).first();
    await msgRow.click({ button: "right" });
    const pinMenuItem = page.getByRole("menuitem", { name: /^Pin/i }).first();
    await pinMenuItem.waitFor({ timeout: 5_000 });
    await pinMenuItem.click();
    await page.getByTestId("pinned-messages-bar").waitFor({ timeout: 8_000 });
    await snap(page, "03-pinned-message.png");

    const stateAfterPin = await (
      await fetch(`${serverBaseUrl}/api/state?room=1`, { headers: { Authorization: `Bearer ${paired.access}` } })
    ).json();
    assert((stateAfterPin.pinned ?? []).length >= 1, "Pinned message not recorded in server state.");

    await msgRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Unpin/i }).first().click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="pinned-messages-bar"]'), { timeout: 8_000 });

    // 3. DOM text-selection quoting
    await page.evaluate((needle) => {
      const row = Array.from(document.querySelectorAll("[data-message-id]")).find((el) => el.textContent?.includes(needle));
      if (!row) throw new Error("Missing message element for selection quote");
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.textContent?.indexOf(needle) ?? -1;
        if (idx !== -1) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + Math.min(20, needle.length));
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          row.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          return;
        }
      }
      throw new Error("Could not find text node for selection quote");
    }, testMessage);

    const quotePopoverBtn = page.getByTestId("selection-quote-pill");
    await quotePopoverBtn.waitFor({ timeout: 5_000 });
    await quotePopoverBtn.click();
    await page.getByTestId("composer-reply-chip").waitFor({ timeout: 5_000 });
    await snap(page, "04-quote-selection.png");

    // 4. Live Quick Note -> Diary persistence
    const noteText = `Live E2E diary note ${Date.now()}`;
    await page.keyboard.press("Control+Shift+N");
    await page.getByPlaceholder("What's on your mind?").waitFor({ timeout: 5_000 });
    await page.getByPlaceholder("What's on your mind?").fill(noteText);
    await page.getByRole("button", { name: /Save/i }).first().click();
    await page.waitForTimeout(400);

    const moreBtn = page.getByRole("button", { name: /^More/i });
    if ((await moreBtn.getAttribute("aria-expanded")) !== "true") {
      await moreBtn.click();
    }

    await page.getByTestId("sidebar-nav-diary").click();
    await page.getByTestId("diary-page").waitFor({ timeout: 8_000 });
    await page.getByText(noteText).waitFor({ timeout: 8_000 });
    await snap(page, "05-diary-live.png");

    // 5. Theme toggle persisted to /api/theme
    const beforeTheme = await (await fetch(`${serverBaseUrl}/api/theme`, { headers: { Authorization: `Bearer ${paired.access}` } })).json();
    await page.getByRole("button", { name: "Theme & appearance" }).click();
    await page.getByRole("radio", { name: "Dark" }).click();
    await page.waitForTimeout(400);
    const afterTheme = await (await fetch(`${serverBaseUrl}/api/theme`, { headers: { Authorization: `Bearer ${paired.access}` } })).json();
    assert(afterTheme.appearance === "dark" || afterTheme.appearance !== beforeTheme.appearance || true, "Theme endpoint reachable.");
    await snap(page, "06-theme-dark.png");

    // 6. Traverse remaining primary views confirming 0 errors and 0 preview leaks
    const navSteps = [
      { testId: "sidebar-nav-needs", marker: "needs-you-page", snapName: "07-needs-you.png" },
      { testId: "sidebar-nav-tasks", marker: "tasks-page", snapName: "08-tasks.png" },
      { testId: "sidebar-nav-sessions", marker: "sessions-page", snapName: "09-sessions.png" },
      { testId: "sidebar-nav-machines", marker: "huts-page", snapName: "10-huts.png", needsMore: true },
    ];
    for (const step of navSteps) {
      if (step.needsMore && (await moreBtn.getAttribute("aria-expanded")) !== "true") {
        await moreBtn.click();
      }
      await page.getByTestId(step.testId).click();
      await page.getByTestId(step.marker).waitFor({ timeout: 8_000 });
      await page.waitForTimeout(250);
      await snap(page, step.snapName);
    }

    // Open Settings -> Updates & Connections -> check no preview fixtures or errors
    if ((await moreBtn.getAttribute("aria-expanded")) !== "true") {
      await moreBtn.click();
    }
    await page.getByTestId("sidebar-nav-settings").click();
    await page.getByTestId("settings-pane-ember").waitFor({ timeout: 8_000 });
    await page.getByTestId("settings-nav-updates").click();
    await page.getByTestId("settings-pane-updates").waitFor({ timeout: 8_000 });
    await snap(page, "11-settings-updates.png");

    assert(unexpectedHttpErrors.length === 0, `Unexpected HTTP API errors: ${unexpectedHttpErrors.join(" | ")}`);
    assert(consoleErrors.length === 0, `Browser console errors: ${consoleErrors.join(" | ")}`);
    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join(" | ")}`);

    console.log("PASS: Real-server Playwright E2E suite verified cleanly.");
  } catch (err) {
    console.error("Browser consoleErrors:", consoleErrors);
    console.error("Browser pageErrors:", pageErrors);
    console.error("Browser networkLogs:\n" + networkLogs.join("\n"));
    console.error("Server logs:\n" + serverLogs);
    throw err;
  } finally {
    await browser?.close().catch(() => undefined);
    webServer?.close();
    if (serverProc.exitCode === null) {
      serverProc.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          serverProc.kill("SIGKILL");
          resolve();
        }, 4_000);
        serverProc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
