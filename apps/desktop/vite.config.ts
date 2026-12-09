import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const VIRTUAL_PHOSPHOR_HELPER = "virtual:phosphor-path";
const RESOLVED_PHOSPHOR_HELPER = "\0virtual:phosphor-path";
const PHOSPHOR_DEF_RE = /@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/][^\\/]+\.es\.js$/;
const PHOSPHOR_CSR_RE = /@phosphor-icons[\\/]react[\\/]dist[\\/]csr[\\/](?!index\.es\.js$)[^\\/]+\.es\.js$/;
const KEPT_WEIGHTS = ["regular", "duotone", "fill", "bold"] as const;

interface ParsedPath {
  d: string;
  opacity?: string;
}

function parseWeightPaths(body: string): ParsedPath[] | null {
  const elements = [...body.matchAll(/createElement\(\s*"([^"]+)"\s*,\s*\{([^}]*)\}\s*\)/g)];
  if (elements.length === 0) return null;

  const paths: ParsedPath[] = [];
  for (const el of elements) {
    const tag = el[1];
    const props = el[2];
    if (tag !== "path" || props === undefined) return null;

    const dMatch = /\bd:\s*"([^"]+)"/.exec(props);
    if (!dMatch?.[1]) return null;

    const opacityMatch = /\bopacity:\s*"([^"]+)"/.exec(props);
    const leftover = props.replace(/\b(?:d|opacity):\s*"[^"]*"\s*,?\s*/g, "").trim();
    if (leftover !== "") return null;

    paths.push(opacityMatch?.[1] ? { d: dMatch[1], opacity: opacityMatch[1] } : { d: dMatch[1] });
  }
  return paths;
}

function pathCall(p: ParsedPath): string {
  return p.opacity ? `/* @__PURE__ */ P(${JSON.stringify(p.d)},${JSON.stringify(p.opacity)})` : `/* @__PURE__ */ P(${JSON.stringify(p.d)})`;
}

function formatWeightExpr(paths: ParsedPath[], sharedRegD?: string): string {
  const calls = paths.map((p) => (sharedRegD && !p.opacity && p.d === sharedRegD ? "r" : pathCall(p)));
  const first = calls[0];
  if (calls.length === 1 && first !== undefined) return first;
  return `/* @__PURE__ */ M(${calls.join(",")})`;
}

/** Strips unused thin/light weights and deduplicates shared regular/duotone paths in Phosphor icon definitions. */
function phosphorCompactDefsPlugin(): Plugin {
  return {
    name: "emberhut-phosphor-compact-defs",
    resolveId(id) {
      if (id === VIRTUAL_PHOSPHOR_HELPER) return RESOLVED_PHOSPHOR_HELPER;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_PHOSPHOR_HELPER) return null;
      return [
        'import { createElement, forwardRef, Fragment } from "react";',
        'export const P = (d, opacity) => createElement("path", opacity ? { d, opacity } : { d });',
        "export const M = (...els) => createElement(Fragment, null, ...els);",
        'export const D = (r, d, f, b) => ({ get: (w) => (w === "duotone" ? d : w === "fill" ? f : w === "bold" ? b : w === "regular" ? r : undefined) });',
        "export const I = (B, weights) => forwardRef((props, ref) => createElement(B, { ref, ...props, weights }));",
      ].join("\n");
    },
    transform(code, id) {
      if (PHOSPHOR_CSR_RE.test(id)) {
        const defMatch = /import\s+\w+\s+from\s+"(\.\.\/defs\/[^"]+\.es\.js)"/.exec(code);
        const expMatch = /export\s*\{([\s\S]*?)\}\s*;/.exec(code);
        const aliases = expMatch?.[1] ? [...expMatch[1].matchAll(/\w+\s+as\s+(\w+)/g)].map((m) => m[1]) : [];
        if (defMatch?.[1] && aliases.length > 0 && code.includes("../lib/IconBase.es.js")) {
          return {
            code: [
              'import B from "../lib/IconBase.es.js";',
              `import w from ${JSON.stringify(defMatch[1])};`,
              `import { I } from "${VIRTUAL_PHOSPHOR_HELPER}";`,
              "const c = /* @__PURE__ */ I(B, w);",
              `export { ${aliases.map((a) => `c as ${a}`).join(", ")} };`,
            ].join("\n"),
            map: null,
          };
        }
        return null;
      }

      if (!PHOSPHOR_DEF_RE.test(id)) return null;

      const weightMap = new Map<string, ParsedPath[]>();
      const entryRe = /\[\s*"(bold|duotone|fill|light|regular|thin)"\s*,([\s\S]*?)\n\s*\]/g;
      for (const match of code.matchAll(entryRe)) {
        const weight = match[1];
        const body = match[2];
        if (!weight || body === undefined) continue;
        if (!KEPT_WEIGHTS.includes(weight as (typeof KEPT_WEIGHTS)[number])) continue;
        const parsed = parseWeightPaths(body);
        if (!parsed) return null;
        weightMap.set(weight, parsed);
      }

      if (weightMap.size !== KEPT_WEIGHTS.length) return null;

      const regPaths = weightMap.get("regular");
      const duoPaths = weightMap.get("duotone");
      if (!regPaths || !duoPaths) return null;

      const firstReg = regPaths[0];
      const canHoistReg =
        regPaths.length === 1 &&
        firstReg !== undefined &&
        firstReg.opacity === undefined &&
        duoPaths.some((p) => p.opacity === undefined && p.d === firstReg.d);

      const sharedRegD = canHoistReg ? firstReg.d : undefined;
      const args = KEPT_WEIGHTS.map((w) => {
        const paths = weightMap.get(w)!;
        return w === "regular" && canHoistReg ? "r" : formatWeightExpr(paths, w === "duotone" ? sharedRegD : undefined);
      }).join(",");

      const lines = [`import { D, P, M } from "${VIRTUAL_PHOSPHOR_HELPER}";`];
      if (canHoistReg && firstReg !== undefined) {
        lines.push(`const r = ${pathCall(firstReg)};`);
      }
      lines.push(`export default /* @__PURE__ */ D(${args});`);

      return { code: lines.join("\n"), map: null };
    },
  };
}

/** Strips legacy `.woff` and `.ttf` sources from KaTeX CSS so Electron bundles only compact `.woff2` fonts locally. */
function katexWoff2OnlyPlugin(): Plugin {
  const katexCssRe = /katex[\\/]dist[\\/]katex(?:\.min)?\.css$/;
  const legacyFontSrcRe = /,?\s*url\([^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g;
  return {
    name: "emberhut-katex-woff2-only",
    enforce: "pre",
    transform(code, id) {
      if (!katexCssRe.test(id)) return null;
      return { code: code.replace(legacyFontSrcRe, ""), map: null };
    },
  };
}

export default defineConfig({
  base: "./",
  esbuild: { target: "es2022", legalComments: "none" },
  plugins: [react(), tailwindcss(), phosphorCompactDefsPlugin(), katexWoff2OnlyPlugin()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    outDir: "dist/renderer",
    target: "es2022",
    emptyOutDir: true,
    sourcemap: false,
    // The app loads its chunks from disk: preloading a lazy chunk's imports ahead buys nothing, and the
    // preload lists and polyfill cost bundle size.
    modulePreload: false,
    assetsInlineLimit: (filePath) => (filePath.endsWith(".woff2") ? false : undefined),
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/@phosphor-icons/") || id.includes("virtual:phosphor-path")) return "vendor-icons";
          if (id.includes("node_modules/katex/")) return "vendor-katex";
          if (id.includes("node_modules/marked/")) return "vendor-markdown";
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/") ||
            id.includes("node_modules/zustand/")
          ) {
            return "vendor-react";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
