import type { SuggestedReply } from "@/api/types.ts";
import { Chip } from "@/design-system/index.ts";

/** One-tap answers under the room's latest reply: a tap sends the chip's message. */
export function QuickReplies({ replies, onPick }: { replies: readonly SuggestedReply[]; onPick: (text: string) => void }) {
  return (
    <div role="group" aria-label="Quick replies" data-testid="quick-replies" className="flex flex-wrap gap-1.5 pt-1">
      {replies.map((r) => (
        <Chip key={r.label} label={r.label} onClick={() => onPick(r.message ?? r.label)} />
      ))}
    </div>
  );
}
