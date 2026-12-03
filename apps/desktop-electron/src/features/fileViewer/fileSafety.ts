export type ViewerFileKind = "image" | "pdf" | "html" | "markdown" | "code" | "video" | "document";

const PROGRAM_EXTENSIONS = new Set([
  "app",
  "action",
  "apk",
  "applescript",
  "appimage",
  "awk",
  "bat",
  "bin",
  "cgi",
  "cmd",
  "com",
  "command",
  "cpl",
  "csh",
  "deb",
  "desktop",
  "dmg",
  "dll",
  "dylib",
  "exe",
  "fish",
  "gadget",
  "hta",
  "inf",
  "ins",
  "ipa",
  "iso",
  "isp",
  "jar",
  "jnlp",
  "js",
  "jse",
  "ksh",
  "lnk",
  "mjs",
  "msc",
  "msh",
  "msi",
  "msp",
  "mst",
  "ops",
  "out",
  "pcd",
  "pif",
  "pkg",
  "pl",
  "ps1",
  "ps2",
  "psc1",
  "psc2",
  "py",
  "pyc",
  "pyo",
  "pyw",
  "rb",
  "reg",
  "rpm",
  "run",
  "scpt",
  "scptd",
  "scr",
  "sct",
  "sh",
  "shb",
  "shs",
  "so",
  "tcsh",
  "url",
  "vb",
  "vbe",
  "vbs",
  "workflow",
  "ws",
  "wsc",
  "wsf",
  "wsh",
  "zsh",
]);

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "ico", "svg"]);
const VIDEO_EXTS = new Set(["mov", "mp4", "m4v", "avi", "mkv", "webm"]);
const HTML_EXTS = new Set(["html", "htm"]);
const MARKDOWN_EXTS = new Set(["md", "markdown"]);
const CODE_TEXT_EXTS = new Set([
  "txt",
  "text",
  "log",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "cfg",
  "sh",
  "py",
  "rs",
  "swift",
  "js",
  "mjs",
  "ts",
  "tsx",
  "jsx",
  "css",
  "c",
  "cpp",
  "h",
  "sql",
  "go",
  "java",
]);

function extractExtension(raw: string | undefined | null): string {
  if (!raw) return "";
  const clean = raw.split("?")[0]?.split("#")[0] ?? raw;
  const lastDot = clean.lastIndexOf(".");
  if (lastDot < 0) return "";
  return clean.slice(lastDot + 1).toLowerCase();
}

/** Executable/program guard matching GPUI `store/files/kind.rs` (`runs_as_program`). */
export function runsAsProgram(name: string, filePath?: string | null): boolean {
  const ext1 = extractExtension(name);
  const ext2 = extractExtension(filePath);
  return PROGRAM_EXTENSIONS.has(ext1) || PROGRAM_EXTENSIONS.has(ext2);
}

/** Classifies viewer presentation kind from filename, URL, or explicit attachment kind. */
export function classifyFileKind(name: string, url?: string | null, explicitKind?: string | null): ViewerFileKind {
  const ext = extractExtension(name) || extractExtension(url);
  if (IMAGE_EXTS.has(ext) || explicitKind === "image" || (url?.startsWith("data:image/") ?? false)) return "image";
  if (ext === "pdf" || (url?.startsWith("data:application/pdf") ?? false)) return "pdf";
  if (HTML_EXTS.has(ext)) return "html";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (CODE_TEXT_EXTS.has(ext)) return "code";
  if (VIDEO_EXTS.has(ext) || explicitKind === "video") return "video";
  return "document";
}
