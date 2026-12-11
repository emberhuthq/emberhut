import { groupLabel, pairResults, quietTools, type CallPair } from "@opensecond/tool-lines";
import type { SessionStep } from "@/api/types.ts";

// A session's steps as a person reads them: what was said and the agent's own words as the main content, each tool call
// one line with its result folded into it, a run of calls between words kept together. The rules for the words and the
// details are @opensecond/tool-lines', shared with the phone.

export type ToolCallItem = CallPair<SessionStep>;

export type TranscriptItem =
  | { kind: "said"; step: SessionStep }
  | { kind: "words"; step: SessionStep }
  | { kind: "calls"; seq: number; calls: ToolCallItem[] }
  | { kind: "note"; step: SessionStep; text: string };

/** A turn that ended other than done, a runner's note, a question: one quiet line. */
function noteText(step: SessionStep): string | null {
  switch (step.kind) {
    case "end":
      return step.outcome && step.outcome !== "completed" ? `Turn ${step.outcome}` : null;
    case "system":
    case "question":
      return (step.text ?? step.summary ?? "").trim() || null;
    default:
      return (step.summary ?? step.doing ?? step.text ?? "").trim() || null;
  }
}

/**
 * The steps in reading order. `result` steps never show on their own: each joins its call (by id, or in order for an
 * imported transcript without ids), and one whose call is gone shows as a folded "Tool output" line. Calls a reader never
 * needs (loading a tool, task bookkeeping) are left out; a to-do list stays, as a line that opens into its items.
 */
export function transcriptItems(steps: readonly SessionStep[]): TranscriptItem[] {
  const { results, orphans } = pairResults(steps);
  const out: TranscriptItem[] = [];
  let run: ToolCallItem[] = [];
  const flush = () => {
    if (run.length > 0) out.push({ kind: "calls", seq: run[0]!.call.seq, calls: run });
    run = [];
  };
  for (const step of steps) {
    switch (step.kind) {
      case "tool":
        if (quietTools.has(step.name ?? "") && !step.todos?.length) break;
        run.push({ call: step, result: results.get(step.seq) ?? null });
        break;
      case "result":
        if (orphans.has(step.seq)) run.push({ call: step, result: step });
        break;
      case "thinking":
        // Its live text shows while it thinks; once done it's the agent's working, not the reader's.
        break;
      case "todos":
        if (step.todos?.length) run.push({ call: step, result: null });
        break;
      case "user":
        flush();
        out.push({ kind: "said", step });
        break;
      case "text":
      case "assistant":
        flush();
        if ((step.text ?? "").trim() !== "") out.push({ kind: "words", step });
        break;
      default: {
        flush();
        const text = noteText(step);
        if (text) out.push({ kind: "note", step, text });
      }
    }
  }
  flush();
  return out;
}

/** A run of calls in words, for its folded line: "Read 2 files, ran a command". */
export function callsLabel(calls: readonly ToolCallItem[]): string {
  const real = calls.filter((c) => c.call.kind === "tool");
  return real.length > 0 ? groupLabel(real) : "Used a tool";
}
