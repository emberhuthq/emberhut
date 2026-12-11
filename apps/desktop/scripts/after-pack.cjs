const fs = require("node:fs");
const path = require("node:path");

const KEEP_MAC_LPROJ = new Set(["en.lproj", "en_US.lproj", "Base.lproj"]);

function pruneChromiumLocalesDir(localesDir) {
  if (!fs.existsSync(localesDir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(localesDir)) {
    if (entry.endsWith(".pak") && entry !== "en-US.pak") {
      fs.rmSync(path.join(localesDir, entry), { force: true });
      removed += 1;
    }
  }
  return removed;
}

function pruneMacLproj(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".lproj")) {
        if (!KEEP_MAC_LPROJ.has(entry.name)) {
          fs.rmSync(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } else {
        removed += pruneMacLproj(fullPath);
      }
    }
  }
  return removed;
}

/** Copies an optional staged binary from `from` to `dest`, executable when asked. */
function stageBinary(from, dest, executable) {
  if (!from) return;
  fs.copyFileSync(from, dest);
  if (executable) fs.chmodSync(dest, 0o755);
}

/**
 * Strips non-English Chromium locale packs and copies an optional staged opensecond-server
 * sidecar (and, when given, the worker program) into the packaged application before code
 * signing runs.
 */
exports.default = async function afterPack(context) {
  const { appOutDir, electronPlatformName } = context;
  let removed = 0;
  const sidecarBin = process.env.OPENSECOND_SERVER_BIN;
  if (sidecarBin && !fs.existsSync(sidecarBin)) {
    throw new Error(`OPENSECOND_SERVER_BIN not found: ${sidecarBin}`);
  }
  const runnerBin = process.env.OPENSECOND_RUNNER_BIN;
  if (runnerBin && !fs.existsSync(runnerBin)) {
    throw new Error(`OPENSECOND_RUNNER_BIN not found: ${runnerBin}`);
  }

  if (electronPlatformName === "darwin") {
    const appBundle = fs.readdirSync(appOutDir).find((entry) => entry.endsWith(".app"));
    if (appBundle) {
      const appPath = path.join(appOutDir, appBundle);
      removed += pruneMacLproj(path.join(appPath, "Contents"));
      if (sidecarBin) {
        const dest = path.join(appPath, "Contents", "MacOS", "opensecond-server");
        fs.copyFileSync(sidecarBin, dest);
        fs.chmodSync(dest, 0o755);
      }
      stageBinary(runnerBin, path.join(appPath, "Contents", "MacOS", "opensecond-runner"), true);
    }
  } else {
    removed += pruneChromiumLocalesDir(path.join(appOutDir, "locales"));
    if (sidecarBin) {
      const targetName = electronPlatformName === "win32" ? "opensecond-server.exe" : "opensecond-server";
      const dest = path.join(appOutDir, targetName);
      fs.copyFileSync(sidecarBin, dest);
      if (electronPlatformName !== "win32") {
        fs.chmodSync(dest, 0o755);
      }
    }
    const runnerName = electronPlatformName === "win32" ? "opensecond-runner.exe" : "opensecond-runner";
    stageBinary(runnerBin, path.join(appOutDir, runnerName), electronPlatformName !== "win32");
  }

  console.log(`[afterPack] Pruned ${removed} unused Chromium locale entries for ${electronPlatformName}.`);
};
