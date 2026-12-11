import { app, BrowserWindow, dialog, session, type SaveDialogOptions } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ExportHtmlToPdfRequest, ExportHtmlToPdfResult, SaveFileFilter } from "../src/shared/ipc.ts";

/** Upper bound for raw HTML accepted for offscreen PDF rendering (20 MiB). */
export const MAX_EXPORT_HTML_BYTES = 20 * 1024 * 1024;

/** Strict CSP injected into exported HTML so offline rendering cannot trigger external network requests. */
export const PDF_EXPORT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const FONT_READY_WAIT_MS = 3000;

export interface PdfExportSession {
  onBeforeRequest: (listener: ((details: { url: string }, callback: (res: { cancel: boolean }) => void) => void) | null) => void;
  setDenyPermissions: (deny: boolean) => void;
  createHiddenWindow: () => PdfExportWindow;
}

export interface PdfExportWindow {
  loadURL: (url: string) => Promise<void>;
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
  printToPDF: (options: { printBackground: boolean; preferCSSPageSize: boolean; pageSize: "A4" }) => Promise<Uint8Array>;
  onWillNavigate: (listener: (event: { preventDefault: () => void }, url: string) => void) => void;
  setWindowOpenHandler: (handler: () => { action: "deny" }) => void;
  isDestroyed: () => boolean;
  destroy: () => void;
}

export interface PdfExportRuntime {
  getDownloadsDir: () => string;
  showSaveDialog: (options: SaveDialogOptions) => Promise<{ canceled: boolean; filePath?: string }>;
  createExportSession: (partition: string) => PdfExportSession;
}

/** Sanitizes a document title or filename into a safe `.pdf` default filename. */
export function sanitizePdfFilename(raw: string): string {
  const trimmed = raw.trim();
  const isPathOrExt = /^(?:\/|[a-zA-Z]:[\\/])/.test(trimmed) || /\.(?:html?|pdf)$/i.test(trimmed);
  const leaf = isPathOrExt ? (trimmed.split(/[\\/]/).pop() ?? trimmed) : trimmed;
  const withoutExt = (leaf || "report").replace(/\.(?:html?|pdf)$/i, "");
  const sanitized = Array.from(withoutExt, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || '<>:"/\\|?*'.includes(ch) ? "-" : ch;
  })
    .join("")
    .replace(/-{2,}/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 120)
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  const stem = sanitized || "report";
  return `${stem}.pdf`;
}

/** Injects the offline CSP meta tag into raw HTML without interpolating `$` replacement sequences. */
export function prepareOfflinePdfHtml(rawHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PDF_EXPORT_CSP}" />`;
  if (/<head\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head\b[^>]*>/i, (match) => `${match}\n  ${cspMeta}`);
  }
  if (/<html\b[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>\n  <meta charset="utf-8" />\n  ${cspMeta}\n</head>`);
  }
  return `<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8" />\n  ${cspMeta}\n</head>\n<body>\n${rawHtml}\n</body>\n</html>`;
}

/** Permits only the canonical exported temp document URL (with optional hash) and inline `data:`/`blob:` URIs. */
export function isPdfExportRequestAllowed(requestUrl: string, allowedDocumentUrl: string): boolean {
  const withoutHash = requestUrl.split("#")[0] ?? "";
  if (withoutHash === allowedDocumentUrl) return true;
  const lower = requestUrl.toLowerCase();
  return lower.startsWith("data:") || lower.startsWith("blob:");
}

function createElectronPdfRuntime(parentWindow?: BrowserWindow | null): PdfExportRuntime {
  return {
    getDownloadsDir: () => app.getPath("downloads"),
    showSaveDialog: (options) =>
      parentWindow && !parentWindow.isDestroyed() ? dialog.showSaveDialog(parentWindow, options) : dialog.showSaveDialog(options),
    createExportSession: (partition) => {
      const exportSession = session.fromPartition(partition, { cache: false });
      return {
        onBeforeRequest: (listener) => {
          if (!listener) {
            exportSession.webRequest.onBeforeRequest(null);
            return;
          }
          exportSession.webRequest.onBeforeRequest((details, callback) => listener({ url: details.url }, callback));
        },
        setDenyPermissions: (deny) => {
          if (!deny) {
            exportSession.setPermissionRequestHandler(null);
            return;
          }
          exportSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
        },
        createHiddenWindow: () => {
          const win = new BrowserWindow({
            show: false,
            width: 1024,
            height: 1400,
            enableLargerThanScreen: true,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              javascript: true,
              webSecurity: true,
              session: exportSession,
            },
          });
          return {
            loadURL: (url) => win.loadURL(url),
            executeJavaScript: (code, userGesture) => win.webContents.executeJavaScript(code, userGesture),
            printToPDF: (options) => win.webContents.printToPDF(options),
            onWillNavigate: (listener) => {
              win.webContents.on("will-navigate", (event, url) => listener(event, url));
            },
            setWindowOpenHandler: (handler) => {
              win.webContents.setWindowOpenHandler(handler);
            },
            isDestroyed: () => win.isDestroyed(),
            destroy: () => win.destroy(),
          };
        },
      };
    },
  };
}

async function waitForFontsAndPaint(win: PdfExportWindow): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, FONT_READY_WAIT_MS);
  });
  const readyPromise = win
    .executeJavaScript(
      "Promise.resolve(document.fonts && document.fonts.ready).catch(() => undefined).then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))",
      true,
    )
    .then(() => undefined)
    .catch(() => undefined);

  try {
    await Promise.race([readyPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Renders untrusted HTML inside an isolated offscreen BrowserWindow and writes a PDF to a user-chosen path. */
export async function exportHtmlToPdf(
  req: ExportHtmlToPdfRequest,
  deps: { parentWindow?: BrowserWindow | null; runtime?: PdfExportRuntime } = {},
): Promise<ExportHtmlToPdfResult> {
  if (typeof req.html !== "string") {
    throw new Error("HTML content must be a string.");
  }
  const htmlBytes = Buffer.byteLength(req.html, "utf8");
  if (htmlBytes > MAX_EXPORT_HTML_BYTES) {
    throw new Error("HTML content exceeds the 20 MiB PDF export limit.");
  }

  const runtime = deps.runtime ?? createElectronPdfRuntime(deps.parentWindow);
  const cleanName = sanitizePdfFilename(req.defaultName);
  const filters: SaveFileFilter[] = [{ name: "PDF Document", extensions: ["pdf"] }];
  const picked = await runtime.showSaveDialog({
    title: "Export as PDF",
    defaultPath: path.join(runtime.getDownloadsDir(), cleanName),
    filters,
  });
  if (picked.canceled || !picked.filePath) {
    return { saved: false, canceled: true };
  }

  const targetPath = path.resolve(picked.filePath);
  const tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "opensecond-pdf-")));
  const tempHtmlPath = path.join(tempDir, "document.html");
  fs.writeFileSync(tempHtmlPath, prepareOfflinePdfHtml(req.html), "utf8");

  const allowedDocumentUrl = pathToFileURL(tempHtmlPath).href;
  const exportSession = runtime.createExportSession(`pdf-export-${crypto.randomUUID()}`);
  exportSession.setDenyPermissions(true);
  exportSession.onBeforeRequest((details, callback) => {
    callback({ cancel: !isPdfExportRequestAllowed(details.url, allowedDocumentUrl) });
  });

  let pdfWin: PdfExportWindow | null = null;
  try {
    pdfWin = exportSession.createHiddenWindow();
    pdfWin.setWindowOpenHandler(() => ({ action: "deny" }));
    pdfWin.onWillNavigate((event, url) => {
      if ((url.split("#")[0] ?? "") !== allowedDocumentUrl) {
        event.preventDefault();
      }
    });

    await pdfWin.loadURL(allowedDocumentUrl);
    await waitForFontsAndPaint(pdfWin);

    const pdfBytes = await pdfWin.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: "A4",
    });
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, pdfBytes);
    return { saved: true, path: targetPath };
  } finally {
    if (pdfWin && !pdfWin.isDestroyed()) {
      pdfWin.destroy();
    }
    exportSession.onBeforeRequest(null);
    exportSession.setDenyPermissions(false);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
