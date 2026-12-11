import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HeicDecodeResult } from "../src/shared/ipc.ts";

export const MAX_HEIC_BYTES = 30 * 1024 * 1024;
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

export type HeicCommandRunner = (command: string, args: readonly string[]) => Promise<{ exitCode: number; stderr?: string }>;

const defaultCommandRunner: HeicCommandRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(command, [...args], { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (!err) {
        resolve({ exitCode: 0, stderr: typeof stderr === "string" ? stderr : undefined });
        return;
      }
      const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
      resolve({
        exitCode: typeof code === "number" ? code : 1,
        stderr: typeof stderr === "string" && stderr ? stderr : err.message,
      });
    });
  });

/** Returns true if a filename or URL carries a `.heic` or `.heif` extension. */
export function isHeicFilename(name: string): boolean {
  const clean = name.split("?")[0]?.split("#")[0] ?? name;
  const ext = path.extname(clean).toLowerCase();
  return ext === ".heic" || ext === ".heif";
}

/** Sniffs ISO BMFF `ftyp` header bytes for Apple HEIC/HEIF container brands. */
export function isHeicBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const box = String.fromCharCode(bytes[4]!, bytes[5]!, bytes[6]!, bytes[7]!);
  if (box !== "ftyp") return false;
  const majorBrand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!).toLowerCase();
  if (HEIC_BRANDS.has(majorBrand)) return true;
  // Also inspect compatible brands starting at offset 16 (32-bit chunks)
  const limit = Math.min(bytes.byteLength, 64);
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    const brand = String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!).toLowerCase();
    if (HEIC_BRANDS.has(brand)) return true;
  }
  return false;
}

export interface DecodeHeicOptions {
  platform?: NodeJS.Platform;
  runner?: HeicCommandRunner;
  tempRoot?: string;
}

function commandsForPlatform(
  platform: NodeJS.Platform,
  inputPath: string,
  outputPath: string,
): Array<{ command: string; args: readonly string[] }> {
  if (platform === "darwin") {
    return [{ command: "/usr/bin/sips", args: ["-s", "format", "png", inputPath, "--out", outputPath] }];
  }
  if (platform === "linux") {
    return [
      { command: "heif-convert", args: [inputPath, outputPath] },
      { command: "magick", args: [inputPath, outputPath] },
    ];
  }
  if (platform === "win32") {
    return [{ command: "magick", args: [inputPath, outputPath] }];
  }
  return [];
}

/** Decodes `.heic`/`.heif` bytes into PNG via macOS native `sips` or cross-platform CLI decoders. */
export async function decodeHeicToPng(bytes: Uint8Array, options: DecodeHeicOptions = {}): Promise<HeicDecodeResult> {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: "Empty HEIC image payload." };
  }
  if (bytes.byteLength > MAX_HEIC_BYTES) {
    return { ok: false, reason: "HEIC image exceeds the 30 MB decode limit." };
  }

  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? defaultCommandRunner;
  const tempRoot = options.tempRoot ?? os.tmpdir();
  const tempDir = fs.mkdtempSync(path.join(tempRoot, "opensecond-heic-"));

  try {
    try {
      fs.chmodSync(tempDir, 0o700);
    } catch {
      // Ignore chmod error on platforms without POSIX modes
    }

    const inputPath = path.join(tempDir, "input.heic");
    const outputPath = path.join(tempDir, "output.png");
    fs.writeFileSync(inputPath, bytes, { mode: 0o600 });

    const candidates = commandsForPlatform(platform, inputPath, outputPath);
    if (candidates.length === 0) {
      return { ok: false, reason: "HEIC decoding is not supported on this platform." };
    }

    let lastReason = "HEIC decoder is unavailable on this system.";
    for (const candidate of candidates) {
      try {
        const res = await runner(candidate.command, candidate.args);
        if (res.exitCode === 0 && fs.existsSync(outputPath)) {
          const pngBuf = fs.readFileSync(outputPath);
          if (pngBuf.byteLength > 0) {
            return {
              ok: true,
              mimeType: "image/png",
              bytes: new Uint8Array(pngBuf.buffer, pngBuf.byteOffset, pngBuf.byteLength),
            };
          }
        }
        if (res.stderr) {
          lastReason = res.stderr.trim();
        }
      } catch (err) {
        lastReason = err instanceof Error ? err.message : "HEIC conversion command failed.";
      }
    }

    return { ok: false, reason: lastReason };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}
