import { build } from "esbuild";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outMain = `${root}dist/main`;
const outPreload = `${root}dist/preload`;

rmSync(outMain, { recursive: true, force: true });
rmSync(outPreload, { recursive: true, force: true });
mkdirSync(outMain, { recursive: true });
mkdirSync(outPreload, { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: { index: "electron/main.ts" },
  outdir: "dist/main",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  external: ["electron"],
  charset: "utf8",
  legalComments: "none",
  minify: true,
  keepNames: true,
  logLevel: "warning",
});

await build({
  absWorkingDir: root,
  entryPoints: { index: "electron/preload.ts" },
  outdir: "dist/preload",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  external: ["electron"],
  charset: "utf8",
  legalComments: "none",
  minify: true,
  keepNames: true,
  logLevel: "warning",
});

const expected = [`${outMain}/index.cjs`, `${outPreload}/index.cjs`];
for (const file of expected) {
  if (!existsSync(file)) {
    throw new Error(`Expected Electron bundle missing: ${file}`);
  }
}
