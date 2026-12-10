import { useEffect, useState } from "react";
import type { ChatMsg, LabReceipt } from "@/api/types.ts";
import { Icon } from "@/design-system/index.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";
import { LabReceiptCard } from "./LabReceiptCard.tsx";
import { previewTrace } from "./labPreview.ts";
import "./lab.css";

/** The message a reply answered: the last one from the person (or an event) before it. */
export function promptOf(chat: readonly ChatMsg[] | undefined, answerId: number): number | null {
  if (!chat) return null;
  let prompt: number | null = null;
  for (const msg of chat) {
    if (msg.id >= answerId) break;
    if (msg.mine || msg.event) prompt = msg.id;
  }
  return prompt;
}

/** Developer Mode: a quiet disclosure under a message's trace with the gates' math for the turn. */
export function MathReceipt({ messageId }: { messageId: number }) {
  const client = useWorkspace((s) => s.getClient());
  const preview = useWorkspace((s) => s.connectionMode === "preview");
  const prompt = useWorkspace((s) => promptOf(s.state?.chat, messageId));
  const [open, setOpen] = useState(false);
  const [receipts, setReceipts] = useState<LabReceipt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const target = prompt ?? messageId;

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    Promise.resolve()
      .then(() =>
        preview || !client
          ? previewTrace({ message: 412 })
          : client.getLabTrace({ message: target, days: 90, limit: 20 }, controller.signal),
      )
      .then((trace) => setReceipts(trace.receipts))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Not read.");
      });
    return () => controller.abort();
  }, [open, client, preview, target]);

  return (
    <section className="lab-math" data-testid="math-receipt">
      <button type="button" className="lab-math-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name="activity" className="lab-math-icon" aria-hidden="true" />
        Math receipt
        <span className="lab-muted">message {target}</span>
        <Icon name={open ? "chevron-up" : "chevron-down"} className="lab-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="lab-math-body">
          {error && <p className="lab-error">{error}</p>}
          {!error && receipts === null && <p className="lab-muted">Reading…</p>}
          {receipts?.length === 0 && <p className="lab-muted">No gate kept a receipt for this turn.</p>}
          {receipts?.map((r) => (
            <LabReceiptCard key={r.id} receipt={r} defaultOpen />
          ))}
        </div>
      )}
    </section>
  );
}
