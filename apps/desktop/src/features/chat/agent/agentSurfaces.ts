import type { AgentRow, Approval, ChatMsg, Live, LiveSubagent, RoomRow, WorkRow } from "@/api/types.ts";
import type { IconName } from "@/design-system/index.ts";

/** Assistant prose: the 14/22 chat voice, with no avatar (headings stay above it at 20 / 15.5 / 14 semibold). */
export const CHAT_PROSE = "text-chat [&_li]:leading-[22px] [&_p]:leading-[22px]";

/** "Worked for 1m 4s": seconds under a minute, minutes and seconds under an hour, then hours and minutes. */
export function formatWorkedFor(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

function instantMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * How long the assistant worked on the reply at `index`: from the user turn that preceded it to the
 * reply itself. Null when the reply has no trace (a plain answer) or either instant is missing.
 */
export function workedDurationMs(messages: readonly ChatMsg[], index: number): number | null {
  const reply = messages[index];
  if (!reply || reply.mine || reply.event || !reply.trace) return null;
  const end = instantMs(reply.at);
  if (end === null) return null;
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = messages[i]!;
    if (prev.event) continue;
    if (!prev.mine) return null;
    const start = instantMs(prev.at);
    if (start === null || end <= start) return null;
    return end - start;
  }
  return null;
}

/** The recap label: "Worked for 1m 4s", or the step count when the duration is unknown. */
export function recapLabel(durationMs: number | null, steps: number): string {
  if (durationMs !== null) return `Worked for ${formatWorkedFor(durationMs)}`;
  return `Worked through ${steps} ${steps === 1 ? "step" : "steps"}`;
}

const GENERIC_PHASES = new Set(["", "working", "working…", "working...", "thinking", "thinking…", "thinking..."]);

function stripEllipsis(value: string | null | undefined): string {
  return (value?.trim() ?? "").replace(/(?:…|\.\.\.)$/, "").trim();
}

function concrete(value: string | null | undefined): string | null {
  const word = stripEllipsis(value);
  return GENERIC_PHASES.has(word.toLowerCase()) ? null : word;
}

/** The newest concrete value in a list, scanning from the end. */
function latestConcrete(values: readonly (string | null | undefined)[]): string | null {
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const word = concrete(values[i]);
    if (word) return word;
  }
  return null;
}

/**
 * The one phase word shown while a turn runs: the reasoning heading when there is one, else what
 * the agent says it is doing. When both are generic, it holds the latest concrete step (or step
 * group) rather than snapping back to "Thinking" between fast tool calls; with none, "Thinking".
 * Trailing ellipses are dropped; the shimmer is the motion.
 */
export function phaseWord(live: Pick<Live, "doing" | "thinkingHeading" | "steps" | "groups">): string {
  return (
    concrete(live.thinkingHeading) ??
    concrete(live.doing) ??
    latestConcrete((live.steps ?? []).filter((s) => s.kind !== "thinking").map((s) => s.label)) ??
    latestConcrete((live.groups ?? []).map((g) => g.summary)) ??
    "Thinking"
  );
}

const HELPER_GLYPHS: readonly IconName[] = ["sparkles", "sun", "flame", "target", "compass", "zap"];

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

/** A helper's identity (hue 1–6 and glyph) is stable per helper id; status never changes it. */
export function helperIdentity(id: string): { hue: number; glyph: IconName } {
  const h = hashId(id);
  return { hue: (h % 6) + 1, glyph: HELPER_GLYPHS[Math.floor(h / 6) % HELPER_GLYPHS.length]! };
}

/** The plain status word beside a helper chip. */
export function helperStatusWord(agent: Pick<LiveSubagent, "status">): string {
  switch (agent.status) {
    case "done":
      return "finished";
    case "failed":
      return "stopped";
    default:
      return "working";
  }
}

const REVIEW_KINDS = new Set(["payment", "credential", "secret", "account_security"]);

/**
 * Money, credentials and account security never approve from a keystroke: the inline card sends
 * them to the full review page instead of offering Enter to approve.
 */
export function approvalNeedsFullReview(approval: Pick<Approval, "kind" | "amountCents" | "files">): boolean {
  if (REVIEW_KINDS.has(approval.kind)) return true;
  if (typeof approval.amountCents === "number" && approval.amountCents > 0) return true;
  return Boolean(approval.files && approval.files.length > 0);
}

/** Pending approvals whose agent lives in this room (agents without a room ask in the main room). */
export function roomApprovals(
  approvals: readonly Approval[] | null | undefined,
  agents: readonly Pick<AgentRow, "id" | "room">[] | null | undefined,
  roomId: number,
  mainRoomId: number,
): Approval[] {
  return (approvals ?? [])
    .filter((a) => a.state === "pending")
    .filter((a) => {
      const room = agents?.find((ag) => ag.id === a.agent)?.room ?? null;
      return (room ?? mainRoomId) === roomId;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface RoomQuestion {
  id: string;
  taskId: number;
  question: string;
  options: string[];
  title: string;
}

/** Task asks with choices whose project belongs to this room (projects without a room ask in the main room). */
export function roomQuestions(
  working: readonly WorkRow[] | null | undefined,
  rooms: readonly Pick<RoomRow, "id" | "project">[] | null | undefined,
  roomId: number,
  mainRoomId: number,
): RoomQuestion[] {
  const out: RoomQuestion[] = [];
  for (const row of working ?? []) {
    if (row.kind !== "task" || typeof row.task !== "number") continue;
    const options = (row.options ?? []).map((o) => o.trim()).filter(Boolean);
    const question = row.ask?.trim();
    if (!question || options.length === 0) continue;
    const room = rooms?.find((r) => row.pid != null && r.project === row.pid)?.id ?? mainRoomId;
    if (room !== roomId) continue;
    out.push({ id: row.id, taskId: row.task, question, options, title: row.title });
  }
  return out;
}

/** True when a key event belongs to a field the user is typing in (outside the card that owns the shortcut). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color"].includes(type);
  }
  return false;
}
