import type { AnchorThread } from "@/api";

/** Formats an anchored task thread summary (`↳ <Title> · <state> · <done>/<total> · <N replies>`). */
export function formatAnchorSummary(thread: AnchorThread): string {
  const state = thread.live ?? thread.status;
  const parts: string[] = [thread.title, state];
  if (thread.planDone != null && thread.planTotal != null && thread.planTotal > 0) {
    parts.push(`${thread.planDone}/${thread.planTotal}`);
  }
  const replies = thread.replies === 1 ? "1 reply" : `${thread.replies} replies`;
  parts.push(replies);
  return `↳ ${parts.join(" · ")}`;
}

/** Proposes a concise default title from a parent message's text. */
export function branchTitleFromText(text: string): string {
  const first =
    text
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "Follow-up task";
  const cleaned = first.replace(/^[#*\->\s]+/, "");
  const title = cleaned.length > 0 ? cleaned : first;
  return title.length > 80 ? `${title.slice(0, 80)}…` : title;
}
