import type { Instant } from "./common";

/** Relationship semantics for a sideways node link. */
export type LinkKind = "depends_on" | "informs" | "relates_to";

/** Link direction from the queried node's point of view. */
export type LinkDirection = "outgoing" | "incoming" | "mutual";

/** Lifecycle transition that triggered a child thread roll-up. */
export type RollupTrigger = "done" | "blocked" | "ask" | "plan_step";

/** Structured metadata on a child thread roll-up message. */
export interface RollupMeta {
  room: number;
  task: number;
  key: string;
  title: string;
  trigger: RollupTrigger;
}

/** Distilled summary card for a room or task thread node. */
export interface NodeCard {
  room: number;
  summary: string;
  updatedAt: Instant;
}

/** GET /api/rooms/{id}/card reply. */
export interface NodeCardResponse {
  room: number;
  card?: NodeCard | null;
}

/** PUT /api/rooms/{id}/card request body. */
export interface SetNodeCardRequest {
  summary: string;
}

/** One sideways link from a queried node's perspective. */
export interface NodeLink {
  id: number;
  from: number;
  to: number;
  peer: number;
  peerName: string;
  peerTask?: number | null;
  kind: LinkKind;
  direction: LinkDirection;
  note?: string | null;
  createdAt: Instant;
  updatedAt: Instant;
}

/** GET /api/rooms/{id}/links reply. */
export interface NodeLinksResponse {
  room: number;
  links: NodeLink[];
}

/** POST /api/rooms/{id}/links request body. */
export interface SetNodeLinkRequest {
  to: number;
  kind: LinkKind;
  note?: string | null;
}

/** POST /api/rooms/{id}/links reply. */
export interface SetNodeLinkReply {
  ok: boolean;
  link: NodeLink;
}

/** DELETE /api/rooms/{id}/links/{linkId} reply. */
export interface DropNodeLinkReply {
  ok: boolean;
}
