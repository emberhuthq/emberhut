import { IconButton, Skeleton, SplitPane, useTheme, type ColorScheme, Icon } from "@/design-system/index.ts";
import { SandboxedHtmlFrame } from "@/features/fileViewer/SandboxedHtmlFrame.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import type { ReactNode } from "react";
import { HtmlExportMenu } from "./HtmlExportMenu.tsx";

function applySchemeToHtmlDoc(rawHtml: string, scheme: ColorScheme): string {
  const withAttr = /<html\b([^>]*)>/i.test(rawHtml)
    ? rawHtml.replace(/<html\b([^>]*)>/i, (_match, attrs: string) => `<html${attrs} data-eh-scheme="${scheme}">`)
    : `<!doctype html><html data-eh-scheme="${scheme}"><head><meta name="color-scheme" content="${scheme}"></head><body>${rawHtml}</body></html>`;
  const schemeStyle = `<style>:root{color-scheme:${scheme};}</style>`;
  if (/<head\b[^>]*>/i.test(withAttr)) {
    return withAttr.replace(/<head\b([^>]*)>/i, (m) => `${m}${schemeStyle}`);
  }
  return `${schemeStyle}${withAttr}`;
}

export interface ReportSplitPaneProps {
  onOpenExternal: (url: string) => void;
  children: ReactNode;
}

/** Side-by-side HTML report split panel (`minPanel=380`, `minChat=360`). */
export function ReportSplitPane({ onOpenExternal, children }: ReportSplitPaneProps) {
  const store = useWorkspaceStoreApi();
  const report = useWorkspace((s) => s.reportPane);
  const { scheme } = useTheme();

  if (!report) {
    return <div className="flex min-w-0 flex-1 flex-col overflow-hidden">{children}</div>;
  }

  const externalHttpUrl = /^https?:\/\//i.test(report.url) ? report.url : null;
  const themedSrcDoc = report.html ? applySchemeToHtmlDoc(report.html, scheme) : "";

  const panelHeader = (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-semibold text-[var(--eh-text)]">{report.title}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <HtmlExportMenu html={report.html} title={report.title} disabled={report.loading || Boolean(report.error) || !report.html} />
        {externalHttpUrl && (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Open report in browser"
            tooltip="Open in browser"
            icon={<Icon name="external-link" className="h-3.5 w-3.5" />}
            onClick={() => onOpenExternal(externalHttpUrl)}
          />
        )}
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={report.expanded ? "Restore split report" : "Expand report"}
          tooltip={report.expanded ? "Restore split" : "Expand report (⌘⇧↵)"}
          icon={report.expanded ? <Icon name="minimize" className="h-3.5 w-3.5" /> : <Icon name="maximize" className="h-3.5 w-3.5" />}
          onClick={() => store.getState().toggleReportExpanded()}
        />
        <IconButton
          size="sm"
          variant="ghost"
          aria-label="Close report"
          tooltip="Close report (Esc)"
          icon={<Icon name="x" className="h-3.5 w-3.5" />}
          onClick={() => store.getState().closeReport()}
        />
      </div>
    </div>
  );

  const panelBody = (
    <div data-testid="report-panel" className="flex h-full flex-col bg-[var(--eh-surface)]">
      {panelHeader}
      <div className="min-h-0 flex-1 overflow-hidden bg-[var(--eh-surface)]">
        {report.loading ? (
          <div className="flex flex-col gap-3 p-6">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : report.error ? (
          <div className="p-6 text-[13px] text-[var(--eh-danger)]">{report.error}</div>
        ) : (
          <SandboxedHtmlFrame title={report.title} html={themedSrcDoc} className="h-full w-full border-0 bg-[var(--eh-surface)]" />
        )}
      </div>
    </div>
  );

  if (report.expanded) {
    return <div className="flex min-w-0 flex-1 flex-col overflow-hidden">{panelBody}</div>;
  }

  return (
    <SplitPane
      side="right"
      widthPx={report.widthPx}
      onWidthChange={(w) => store.getState().setReportWidth(w)}
      minPx={380}
      maxPx={820}
      defaultPx={520}
      minOtherPx={360}
      paneLabel="Resize HTML report panel"
      pane={panelBody}
      className="min-w-0 flex-1"
    >
      {children}
    </SplitPane>
  );
}
