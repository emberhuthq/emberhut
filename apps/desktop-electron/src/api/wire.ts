/** Wire constants matching `crates/emberhut-api` and `apps/mobile/src/api/wire.ts`. */
export const OWNER = "owner";
export const ASSISTANT = "assistant";
export const LOOKING_HEADER = "X-Emberhut-Looking";
export const LINK_SCHEME = "emberhut://";
export const LIVE_STREAM_V3 = 3;

export const SSE_EVENTS = {
  SNAPSHOT: "snapshot",
  DELTA: "delta",
  THINK: "think",
  STEP: "step",
  PLAN: "plan",
  SUBAGENT: "subagent",
  CHAT_MESSAGE: "chat_message",
  TURN_END: "turn_end",
  APPROVALS: "approvals",
} as const;
