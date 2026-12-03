import { useEffect, useRef, useState } from "react";
import { Button, DropdownMenu, Icon, useToast, type MenuEntry } from "@/design-system/index.ts";
import { getDesktopBridge } from "@/platform/bridge.ts";
import type { ExportFormat } from "./htmlExport.ts";

export interface HtmlExportMenuProps {
  html: string | null;
  title: string;
  disabled?: boolean;
  variant?: "ghost" | "secondary";
}

const FORMAT_LABELS: Record<ExportFormat, string> = {
  pdf: "PDF",
  html: "HTML",
  md: "Markdown",
};

/** Shared Export dropdown menu (`PDF`, `HTML`, `Markdown`) for HTML report and viewer headers. */
export function HtmlExportMenu({ html, title, disabled = false, variant = "ghost" }: HtmlExportMenuProps) {
  const { pushToast } = useToast();
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isExporting = exportingFormat !== null;
  const isDisabled = disabled || !html || isExporting;

  const handleExport = async (format: ExportFormat) => {
    if (!html || isExporting) return;
    setExportingFormat(format);

    try {
      const { deriveExportFilename, htmlToMarkdown } = await import("./htmlExport.ts");
      const defaultName = deriveExportFilename(title, format);
      const bridge = getDesktopBridge();
      if (format === "pdf") {
        const res = await bridge.files.exportHtmlToPdf({ html, defaultName });
        if (res.canceled) return;
        if (res.saved) {
          const savedPath = res.path;
          pushToast({
            title: `Exported ${defaultName}`,
            description: savedPath ?? undefined,
            tone: "success",
            action: savedPath
              ? {
                  label: "Show in folder",
                  onClick: () => {
                    getDesktopBridge()
                      .files.revealPath(savedPath)
                      .catch(() => undefined);
                  },
                }
              : undefined,
          });
        } else {
          pushToast({
            title: "PDF export failed",
            description: res.error ?? "Could not export report as PDF.",
            tone: "danger",
          });
        }
        return;
      }

      if (format === "html") {
        const res = await bridge.files.saveFile({
          name: defaultName,
          text: html,
          mimeType: "text/html",
          mode: "dialog",
          filters: [{ name: "HTML Document", extensions: ["html", "htm"] }],
        });
        if (res.saved) {
          pushToast({
            title: `Exported ${defaultName}`,
            description: res.path ?? undefined,
            tone: "success",
          });
        }
        return;
      }

      const mdTitle = title.replace(/\.html?$/i, "").trim() || undefined;
      const markdown = htmlToMarkdown(html, mdTitle);
      const res = await bridge.files.saveFile({
        name: defaultName,
        text: markdown,
        mimeType: "text/markdown",
        mode: "dialog",
        filters: [{ name: "Markdown Document", extensions: ["md"] }],
      });
      if (res.saved) {
        pushToast({
          title: `Exported ${defaultName}`,
          description: res.path ?? undefined,
          tone: "success",
        });
      }
    } catch (err) {
      pushToast({
        title: `Could not export ${FORMAT_LABELS[format]}`,
        description: err instanceof Error ? err.message : "Unexpected export error.",
        tone: "danger",
      });
    } finally {
      if (mountedRef.current) {
        setExportingFormat(null);
      }
    }
  };

  const items: MenuEntry[] = [
    {
      id: "export-pdf",
      label: "Export as PDF (.pdf)",
      icon: <Icon name="file-text" className="h-3.5 w-3.5" />,
      disabled: isDisabled,
      onSelect: () => {
        handleExport("pdf").catch(() => undefined);
      },
    },
    {
      id: "export-html",
      label: "Export as HTML (.html)",
      icon: <Icon name="file-code" className="h-3.5 w-3.5" />,
      disabled: isDisabled,
      onSelect: () => {
        handleExport("html").catch(() => undefined);
      },
    },
    {
      id: "export-md",
      label: "Export as Markdown (.md)",
      icon: <Icon name="notebook-pen" className="h-3.5 w-3.5" />,
      disabled: isDisabled,
      onSelect: () => {
        handleExport("md").catch(() => undefined);
      },
    },
  ];

  return (
    <DropdownMenu
      align="end"
      aria-label="Export options"
      items={items}
      trigger={({ open, toggle, "aria-expanded": ariaExpanded, "aria-haspopup": ariaHasPopup }) => (
        <Button
          data-testid="html-export-trigger"
          size="sm"
          variant={variant}
          loading={isExporting}
          disabled={isDisabled}
          aria-expanded={open && !isDisabled ? ariaExpanded : false}
          aria-haspopup={ariaHasPopup}
          iconLeft={<Icon name="download" className="h-3.5 w-3.5" />}
          iconRight={<Icon name="chevron-down" className="h-3 w-3 opacity-75" />}
          onClick={() => {
            if (!isDisabled) toggle();
          }}
        >
          {isExporting ? "Exporting…" : "Export"}
        </Button>
      )}
    />
  );
}
