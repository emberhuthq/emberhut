/**
 * Pure formatting and diff helpers for collapsible inline tool traces and live step detail sublines.
 */

import type { StepDetail, TraceSummary } from "@/api";

export type DiffLineKind = "add" | "remove" | "meta" | "context";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Matches Rust `TraceSummary::line`: `9 steps · 3 files changed +42 −9 · 2 commands`, omitting zero parts. */
export function traceSummaryLine(summary: TraceSummary): string {
  const parts = [plural(summary.steps, "step", "steps")];
  if (summary.files > 0) {
    parts.push(`${plural(summary.files, "file", "files")} changed +${summary.added} \u2212${summary.removed}`);
  }
  if (summary.commands > 0) {
    parts.push(plural(summary.commands, "command", "commands"));
  }
  return parts.join(" \u00b7 ");
}

/** Short subline describing what a step ran or touched, or null when empty. */
export function stepDetailSubline(detail: StepDetail | null | undefined): string | null {
  if (!detail) return null;
  const cmd = detail.command?.trim();
  if (cmd) {
    return detail.exit !== null && detail.exit !== undefined ? `${cmd} (exit ${detail.exit})` : cmd;
  }
  const files = detail.files ?? [];
  if (files.length > 0) {
    const shown = files.slice(0, 2).map((f) => {
      const added = f.added ?? 0;
      const removed = f.removed ?? 0;
      return f.edited && (added > 0 || removed > 0) ? `${f.path} +${added} \u2212${removed}` : f.path;
    });
    if (files.length > 2) shown.push(`+${files.length - 2} more`);
    return shown.join(", ");
  }
  const firstOut = detail.output
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
  if (!firstOut) return null;
  return firstOut.length > 80 ? `${firstOut.slice(0, 80)}…` : firstOut;
}

export function classifyDiffLine(line: string): DiffLineKind {
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) return "meta";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "remove";
  return "context";
}

/** Layout constraints keeping trace cards, commands, paths, diffs, and output inside the bubble width. */
export const traceLayout = {
  root: { minWidth: 0, maxWidth: "100%" },
  toggle: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", maxWidth: "100%", minWidth: 0 },
  card: { minWidth: 0, maxWidth: "100%", overflow: "hidden" },
  body: { minWidth: 0, maxWidth: "100%" },
  step: { minWidth: 0, maxWidth: "100%" },
  stepHeader: { flexDirection: "row", alignItems: "flex-start", minWidth: 0, maxWidth: "100%" },
  detail: { paddingLeft: 18, minWidth: 0, maxWidth: "100%" },
  commandRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", minWidth: 0, maxWidth: "100%" },
  commandBox: { flexShrink: 1, minWidth: 0, maxWidth: "100%", overflow: "hidden" },
  exitBadge: { flexShrink: 0, overflow: "hidden" },
  fileRow: { flexDirection: "row", alignItems: "center", minWidth: 0, maxWidth: "100%", overflow: "hidden" },
  filePath: { flexShrink: 1, minWidth: 0 },
  fileStats: { flexShrink: 0 },
  codeBlock: { minWidth: 0, maxWidth: "100%", overflow: "hidden" },
  wrapText: { flexShrink: 1, minWidth: 0 },
} as const;
