// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exportHtmlToPdf,
  isPdfExportRequestAllowed,
  MAX_EXPORT_HTML_BYTES,
  PDF_EXPORT_CSP,
  prepareOfflinePdfHtml,
  sanitizePdfFilename,
  type PdfExportRuntime,
} from "./pdfExport.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "eh-pdf-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("PDF export helpers", () => {
  it("sanitizes filenames, strips .html/.htm, and ensures single .pdf extension", () => {
    expect(sanitizePdfFilename("retrieval-benchmark-study.html")).toBe("retrieval-benchmark-study.pdf");
    expect(sanitizePdfFilename("Quarterly.HTM")).toBe("Quarterly.pdf");
    expect(sanitizePdfFilename("/reports/2026/runtime-profile.html")).toBe("runtime-profile.pdf");
    expect(sanitizePdfFilename("spec-v1.pdf")).toBe("spec-v1.pdf");
    expect(sanitizePdfFilename("Q4: Latency / Memory?")).toBe("Q4- Latency - Memory.pdf");
    expect(sanitizePdfFilename("   ...   ")).toBe("report.pdf");
  });

  it("injects strict CSP meta into full docs and HTML fragments without $ replacement corruption", () => {
    const fullDoc = "<!doctype html><html><head><title>Test</title></head><body>Price: $& $$ $1</body></html>";
    const prepared = prepareOfflinePdfHtml(fullDoc);
    expect(prepared).toContain(`<meta http-equiv="Content-Security-Policy" content="${PDF_EXPORT_CSP}" />`);
    expect(prepared).toContain("Price: $& $$ $1");

    const noHeadDoc = "<html><body><h1>Summary $&</h1></body></html>";
    const preparedNoHead = prepareOfflinePdfHtml(noHeadDoc);
    expect(preparedNoHead).toContain("<head>");
    expect(preparedNoHead).toContain(PDF_EXPORT_CSP);
    expect(preparedNoHead).toContain("<h1>Summary $&</h1>");

    const fragment = "<p>Standalone $& fragment</p>";
    const preparedFragment = prepareOfflinePdfHtml(fragment);
    expect(preparedFragment).toContain("<!doctype html>");
    expect(preparedFragment).toContain(PDF_EXPORT_CSP);
    expect(preparedFragment).toContain("<p>Standalone $& fragment</p>");
  });

  it("allows only the temp document URL, fragment navigation, data URIs, and blob URIs", () => {
    const docUrl = "file:///tmp/opensecond-pdf-123/document.html";
    expect(isPdfExportRequestAllowed(docUrl, docUrl)).toBe(true);
    expect(isPdfExportRequestAllowed(`${docUrl}#section-2`, docUrl)).toBe(true);
    expect(isPdfExportRequestAllowed("data:image/png;base64,AAAA", docUrl)).toBe(true);
    expect(isPdfExportRequestAllowed("blob:null/uuid-1", docUrl)).toBe(true);

    expect(isPdfExportRequestAllowed("https://tracker.example.com/pixel.png", docUrl)).toBe(false);
    expect(isPdfExportRequestAllowed("http://127.0.0.1:9000/collect", docUrl)).toBe(false);
    expect(isPdfExportRequestAllowed("ws://example.com/socket", docUrl)).toBe(false);
    expect(isPdfExportRequestAllowed("file:///etc/passwd", docUrl)).toBe(false);
  });
});

describe("exportHtmlToPdf offscreen lifecycle", () => {
  it("returns canceled immediately when user cancels the Save dialog", async () => {
    const downloadsDir = makeTempDir("eh-dl-");
    const createExportSession = vi.fn();
    const runtime: PdfExportRuntime = {
      getDownloadsDir: () => downloadsDir,
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: true }),
      createExportSession,
    };

    const result = await exportHtmlToPdf({ html: "<h1>Hello</h1>", defaultName: "study.html" }, { runtime });
    expect(result).toEqual({ saved: false, canceled: true });
    expect(createExportSession).not.toHaveBeenCalled();
  });

  it("renders in an isolated window, blocks external requests, prints A4 PDF, and destroys window + temp files", async () => {
    const outDir = makeTempDir("eh-out-");
    const targetPdf = path.join(outDir, "exported-report.pdf");
    const fakePdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\nmock\n%%EOF", "utf8"));

    let requestFilter: ((details: { url: string }, callback: (res: { cancel: boolean }) => void) => void) | null = null;
    let willNavigateHandler: ((event: { preventDefault: () => void }, url: string) => void) | null = null;
    let windowOpenHandler: (() => { action: "deny" }) | null = null;
    let capturedTempHtmlPath = "";
    let destroyed = false;

    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: false, filePath: targetPdf });
    const loadURL = vi.fn((url: string) => {
      capturedTempHtmlPath = new URL(url).pathname;
      if (process.platform === "win32" && capturedTempHtmlPath.startsWith("/")) {
        capturedTempHtmlPath = capturedTempHtmlPath.slice(1);
      }
      // Verify temp file exists and contains CSP + document content while loading
      const writtenHtml = fs.readFileSync(capturedTempHtmlPath, "utf8");
      expect(writtenHtml).toContain(PDF_EXPORT_CSP);
      expect(writtenHtml).toContain("<h1>Runtime Profile</h1>");

      // Verify network interceptor blocks remote phone-home while permitting doc + data URI
      const blocked = vi.fn();
      requestFilter?.({ url: "https://remote.example.com/beacon.js" }, blocked);
      expect(blocked).toHaveBeenCalledWith({ cancel: true });

      const allowedDoc = vi.fn();
      requestFilter?.({ url }, allowedDoc);
      expect(allowedDoc).toHaveBeenCalledWith({ cancel: false });

      const allowedData = vi.fn();
      requestFilter?.({ url: "data:image/svg+xml,<svg/>" }, allowedData);
      expect(allowedData).toHaveBeenCalledWith({ cancel: false });

      // Verify navigation and window.open guards
      const preventDefault = vi.fn();
      willNavigateHandler?.({ preventDefault }, "https://remote.example.com/redirect");
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(windowOpenHandler?.()).toEqual({ action: "deny" });

      return Promise.resolve();
    });
    const executeJavaScript = vi.fn().mockResolvedValue(undefined);
    const printToPDF = vi.fn().mockResolvedValue(fakePdfBytes);
    const destroy = vi.fn(() => {
      destroyed = true;
    });
    const onBeforeRequest = vi.fn((listener: typeof requestFilter) => {
      requestFilter = listener;
    });
    const setDenyPermissions = vi.fn();

    const runtime: PdfExportRuntime = {
      getDownloadsDir: () => outDir,
      showSaveDialog,
      createExportSession: () => ({
        onBeforeRequest,
        setDenyPermissions,
        createHiddenWindow: () => ({
          loadURL,
          executeJavaScript,
          printToPDF,
          onWillNavigate: (handler) => {
            willNavigateHandler = handler;
          },
          setWindowOpenHandler: (handler) => {
            windowOpenHandler = handler;
          },
          isDestroyed: () => destroyed,
          destroy,
        }),
      }),
    };

    const result = await exportHtmlToPdf(
      { html: "<head></head><body><h1>Runtime Profile</h1></body>", defaultName: "profile.html" },
      { runtime },
    );

    expect(result).toEqual({ saved: true, path: path.resolve(targetPdf) });
    expect(showSaveDialog).toHaveBeenCalledWith({
      title: "Export as PDF",
      defaultPath: path.join(outDir, "profile.pdf"),
      filters: [{ name: "PDF Document", extensions: ["pdf"] }],
    });
    expect(printToPDF).toHaveBeenCalledWith({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: "A4",
    });
    expect(fs.readFileSync(targetPdf)).toEqual(Buffer.from(fakePdfBytes));
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(onBeforeRequest).toHaveBeenLastCalledWith(null);
    expect(setDenyPermissions).toHaveBeenLastCalledWith(false);
    expect(fs.existsSync(path.dirname(capturedTempHtmlPath))).toBe(false);
  });

  it("always destroys the hidden window and cleans up temp files when printToPDF fails", async () => {
    const outDir = makeTempDir("eh-fail-");
    const targetPdf = path.join(outDir, "failed.pdf");
    let capturedTempHtmlPath = "";
    let destroyed = false;
    const destroy = vi.fn(() => {
      destroyed = true;
    });

    const runtime: PdfExportRuntime = {
      getDownloadsDir: () => outDir,
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: targetPdf }),
      createExportSession: () => ({
        onBeforeRequest: vi.fn(),
        setDenyPermissions: vi.fn(),
        createHiddenWindow: () => ({
          loadURL: (url: string) => {
            capturedTempHtmlPath = new URL(url).pathname;
            return Promise.resolve();
          },
          executeJavaScript: vi.fn().mockResolvedValue(undefined),
          printToPDF: vi.fn().mockRejectedValue(new Error("Renderer crashed")),
          onWillNavigate: vi.fn(),
          setWindowOpenHandler: vi.fn(),
          isDestroyed: () => destroyed,
          destroy,
        }),
      }),
    };

    await expect(exportHtmlToPdf({ html: "<h1>Broken</h1>", defaultName: "broken.html" }, { runtime })).rejects.toThrow("Renderer crashed");
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(targetPdf)).toBe(false);
    expect(capturedTempHtmlPath).not.toBe("");
    expect(fs.existsSync(path.dirname(capturedTempHtmlPath))).toBe(false);
  });

  it("rejects HTML exceeding the 20 MiB limit without spawning a dialog", async () => {
    const oversized = "a".repeat(MAX_EXPORT_HTML_BYTES + 1);
    const showSaveDialog = vi.fn();
    const runtime: PdfExportRuntime = {
      getDownloadsDir: () => os.tmpdir(),
      showSaveDialog,
      createExportSession: vi.fn(),
    };

    await expect(exportHtmlToPdf({ html: oversized, defaultName: "huge.html" }, { runtime })).rejects.toThrow("20 MiB");
    expect(showSaveDialog).not.toHaveBeenCalled();
  });
});
