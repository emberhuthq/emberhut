//! Sideways node links, node cards, and parent roll-ups in the conversation tree
//! (ADR 0038 Phase 3).

use serde::{Deserialize, Serialize};

use crate::ids::{RoomId, TaskId};
use crate::open_enum::open_enum;
use crate::time::Timestamp;

/// Maximum length of a node card summary in characters (`opensecond_core::tree::CARD_MAX_CHARS`).
pub const CARD_MAX_CHARS: usize = 1500;

/// Maximum length of a link note in characters (`opensecond_core::tree::LINK_NOTE_MAX_CHARS`).
pub const LINK_NOTE_MAX_CHARS: usize = 500;

open_enum! {
    /// Relationship semantics of a sideways link between two conversation nodes.
    pub enum LinkKind {
        /// The `from` node waits on `to`'s outcome (`to` roll-ups wake `from` with a `link` event).
        DependsOn = "depends_on",
        /// Outcomes in `from` matter to `to` (`from` roll-ups wake `to` with a `link` event).
        Informs = "informs",
        /// Both nodes share cards in start context; neither wakes the other on roll-ups.
        RelatesTo = "relates_to",
    }
}

open_enum! {
    /// Perspective of a [`NodeLink`] relative to the queried room.
    pub enum LinkDirection {
        /// Edge goes from the queried room to `peer`.
        Outgoing = "outgoing",
        /// Edge comes from `peer` into the queried room.
        Incoming = "incoming",
        /// Symmetric link (`relates_to`) shared between both nodes.
        Mutual = "mutual",
    }
}

open_enum! {
    /// What lifecycle transition produced a roll-up message into a parent node.
    pub enum RollupTrigger {
        /// Task finished (`done` status).
        Done = "done",
        /// Task plan hit a blocker.
        Blocked = "blocked",
        /// Task needs an owner decision (`ask`).
        Ask = "ask",
        /// Task plan advanced its current active step. No longer sent (a step moving along
        /// shows live on the task, not in its parent room); kept so older messages still read.
        PlanStep = "plan_step",
    }
}

/// Structured roll-up metadata carried on a parent room's roll-up event message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RollupMeta {
    /// The child thread room that rolled up this update.
    pub room: RoomId,
    /// The task id backing the child thread, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<TaskId>,
    /// The task key (`T-42`), when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// Short title of the rolled-up task thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Trigger that produced this roll-up.
    pub trigger: RollupTrigger,
}

/// A room or task thread's distilled summary card (`<= 1500` chars).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NodeCard {
    /// The node room id.
    pub room: RoomId,
    /// Distilled summary covering goal, state, decisions, and interfaces.
    pub summary: String,
    /// When the card was last updated.
    pub updated_at: Timestamp,
}

/// `GET /api/rooms/{id}/card`: the node's card, if set.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NodeCardResponse {
    /// The node room id.
    pub room: RoomId,
    /// The stored card, or `null` before one is written.
    #[serde(default)]
    pub card: Option<NodeCard>,
}

/// `PUT /api/rooms/{id}/card`: create or replace a node's card summary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct SetNodeCardRequest {
    /// Distilled summary (non-blank, at most 1 500 characters).
    #[cfg_attr(
        feature = "validate",
        garde(custom(crate::rules::not_blank), length(chars, max = 1500))
    )]
    pub summary: String,
}

/// One sideways link from a queried node's point of view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NodeLink {
    /// Row id of this link (used for `DELETE /api/rooms/{id}/links/{link_id}`).
    pub id: i64,
    /// Stored source room id (`min(a, b)` for symmetric links).
    pub from: RoomId,
    /// Stored target room id (`max(a, b)` for symmetric links).
    pub to: RoomId,
    /// The other endpoint relative to the queried room.
    pub peer: RoomId,
    /// Display name of `peer`.
    pub peer_name: String,
    /// Task id of `peer` when `peer` is a task thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peer_task: Option<TaskId>,
    /// Link kind (`depends_on`, `informs`, `relates_to`).
    pub kind: LinkKind,
    /// Direction relative to the queried room (`outgoing`, `incoming`, `mutual`).
    pub direction: LinkDirection,
    /// Optional short note describing why the nodes are linked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// When the link was first created.
    pub created_at: Timestamp,
    /// When the link or its note was last updated.
    pub updated_at: Timestamp,
}

/// `GET /api/rooms/{id}/links`: sideways links connected to this node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NodeLinksResponse {
    /// The queried node room id.
    pub room: RoomId,
    /// Sideways links involving `room`.
    pub links: Vec<NodeLink>,
}

/// `POST /api/rooms/{id}/links`: create or update a sideways link from `{id}` to `to`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct SetNodeLinkRequest {
    /// Target room or task thread id.
    #[cfg_attr(feature = "validate", garde(dive))]
    pub to: RoomId,
    /// Relationship semantics.
    #[cfg_attr(feature = "validate", garde(skip))]
    pub kind: LinkKind,
    /// Optional short note (at most 500 characters).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = 500)))]
    pub note: Option<String>,
}

/// `POST /api/rooms/{id}/links`'s reply with the created or updated link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SetNodeLinkReply {
    /// Always `true`.
    pub ok: bool,
    /// The persisted link from the source node's perspective.
    pub link: NodeLink,
}

/// `DELETE /api/rooms/{id}/links/{link_id}`'s reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct DropNodeLinkReply {
    /// Always `true`.
    pub ok: bool,
}
