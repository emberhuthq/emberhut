import type { ChatMsg } from "@/api/types.ts";
import { REPLY_QUOTE_MAX } from "@/api/wire.ts";

export { REPLY_QUOTE_MAX };

export interface DomMessageSelection {
  messageId: number;
  excerpt: string;
  rect: { top: number; left: number; width: number; height: number };
}

/** Trims outer whitespace, collapses blank-only selections to null, and caps at 1000 Unicode code points. */
export function normalizeQuoteExcerpt(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const chars = [...trimmed];
  return chars.length <= REPLY_QUOTE_MAX ? trimmed : chars.slice(0, REPLY_QUOTE_MAX).join("");
}

export function canQuoteMessage(msg: ChatMsg): boolean {
  return !msg.event && msg.text.trim().length > 0;
}

function closestMessageElement(node: Node | null, stopRoot: HTMLElement | null): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== stopRoot) {
    if (cur instanceof HTMLElement && cur.dataset.messageId) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return null;
}

/** Reads the active DOM selection inside a single message bubble beneath `rootEl` (or `document.body`). */
export function readDomMessageSelection(rootEl: HTMLElement | null = null): DomMessageSelection | null {
  if (typeof window === "undefined") return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

  const excerpt = normalizeQuoteExcerpt(sel.toString());
  if (!excerpt) return null;

  const range = sel.getRangeAt(0);
  const startMsgEl = closestMessageElement(range.startContainer, rootEl);
  const endMsgEl = closestMessageElement(range.endContainer, rootEl);
  if (!startMsgEl || !endMsgEl || startMsgEl !== endMsgEl) {
    return null;
  }

  const messageId = Number.parseInt(startMsgEl.dataset.messageId ?? "", 10);
  if (!Number.isFinite(messageId) || messageId <= 0) return null;

  const rawRect = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : startMsgEl.getBoundingClientRect();
  return {
    messageId,
    excerpt,
    rect: {
      top: rawRect.top,
      left: rawRect.left,
      width: rawRect.width,
      height: rawRect.height,
    },
  };
}
