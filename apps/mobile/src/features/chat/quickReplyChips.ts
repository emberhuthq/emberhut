import type { ChatMsg, SuggestedReply } from "@/api";

/**
 * The message whose one-tap answers show, if any: only the room's newest message, an answer that offered some, and
 * only while nothing of yours is on its way (a tap, or anything you send, hides them at once).
 */
export function quickRepliesOf(chat: readonly ChatMsg[] | undefined, sending: boolean): ChatMsg | null {
  const last = chat?.[chat.length - 1];
  return last && !last.mine && !last.event && !sending && last.suggestedReplies?.length ? last : null;
}

/** What a tap on a chip sends: its message, else its label. */
export function quickReplyText(reply: SuggestedReply): string {
  return reply.message?.trim() || reply.label;
}
