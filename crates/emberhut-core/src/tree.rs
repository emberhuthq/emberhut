//! One conversation tree across Main, top-level rooms, and task threads (ADR 0038).
//!
//! Every room and task thread is a node in a single rooted tree at [`RoomId::MAIN`]:
//! - [`RoomId::MAIN`] has no parent and is never a task thread.
//! - Top-level rooms (`task` is `None`) sit under Main (or another non-thread room).
//! - Task threads (`task` is `Some`) branch from a room or a parent thread in the same tree,
//!   never from a thread of another room's tree and never forming a cycle.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use jiff::Timestamp;

use crate::ids::{MessageId, RoomId};
use crate::room::Room;
use crate::task::TaskId;

/// Maximum nesting depth below [`RoomId::MAIN`] before rejecting deeper branching.
pub const MAX_TREE_DEPTH: usize = 16;

/// Maximum length of a node card summary in Unicode scalar values.
pub const CARD_MAX_CHARS: usize = 1500;

/// Maximum length of a sideways link's note in Unicode scalar values.
pub const LINK_NOTE_MAX_CHARS: usize = 500;

/// Default total character budget for assembled session-start / post-compaction context.
pub const DEFAULT_BUDGET_CHARS: usize = 8000;

/// Maximum number of linked nodes whose full cards are expanded in context assembly.
pub const MAX_LINKED_CARDS: usize = 8;

/// Maximum number of messages kept when walking a thread anchor's reply chain.
pub const MAX_ANCHOR_REPLY_CHAIN: usize = 8;

/// Maximum number of recent messages from the room itself included in context assembly.
pub const MAX_RECENT_MESSAGES: usize = 20;

/// Typed sideways link between two nodes in the conversation tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum LinkKind {
    /// `from` waits on `to`'s outcome; `to`'s roll-ups wake `from` with a `link` event.
    DependsOn,
    /// `from`'s outcomes matter to `to`; `from`'s roll-ups wake `to` with a `link` event.
    Informs,
    /// `from` and `to` share context via their cards without waking one another.
    RelatesTo,
}

impl LinkKind {
    /// Wire representation of this link kind.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DependsOn => "depends_on",
            Self::Informs => "informs",
            Self::RelatesTo => "relates_to",
        }
    }

    /// Parses a wire link kind string.
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "depends_on" => Some(Self::DependsOn),
            "informs" => Some(Self::Informs),
            "relates_to" => Some(Self::RelatesTo),
            _ => None,
        }
    }

    /// Whether direction is symmetric so endpoints canonicalize to `(min, max)`.
    #[must_use]
    pub const fn is_symmetric(self) -> bool {
        matches!(self, Self::RelatesTo)
    }

    const fn priority(self) -> u8 {
        match self {
            Self::DependsOn => 0,
            Self::Informs => 1,
            Self::RelatesTo => 2,
        }
    }
}

impl fmt::Display for LinkKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A persisted sideways link edge used for permission, cycle, roll-up, and budget checks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NodeLink {
    /// Source node id.
    pub from: RoomId,
    /// Target node id.
    pub to: RoomId,
    /// Link semantics.
    pub kind: LinkKind,
    /// Optional short context note explaining the link.
    pub note: Option<String>,
    /// Last modification timestamp.
    pub updated_at: Timestamp,
}

/// A validated link ready to persist, with canonicalized endpoints for symmetric links.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedLink {
    /// Source node id (canonicalized for [`LinkKind::RelatesTo`]).
    pub from: RoomId,
    /// Target node id (canonicalized for [`LinkKind::RelatesTo`]).
    pub to: RoomId,
    /// Link semantics.
    pub kind: LinkKind,
    /// Trimmed non-empty note, if any.
    pub note: Option<String>,
}

/// Why a proposed node card summary was refused.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum CardRefusal {
    /// Card summary is blank after trimming.
    #[error("card summary cannot be empty")]
    Empty,
    /// Card summary exceeds [`CARD_MAX_CHARS`].
    #[error("card summary has {len} characters, maximum is {max}")]
    TooLong {
        /// Actual character count.
        len: usize,
        /// Maximum allowed character count.
        max: usize,
    },
}

/// Validates and trims a node card summary against [`CARD_MAX_CHARS`].
///
/// # Errors
///
/// Returns [`CardRefusal`] when empty or too long.
pub fn validate_card(summary: &str) -> Result<String, CardRefusal> {
    let trimmed = summary.trim();
    if trimmed.is_empty() {
        return Err(CardRefusal::Empty);
    }
    let len = trimmed.chars().count();
    if len > CARD_MAX_CHARS {
        return Err(CardRefusal::TooLong {
            len,
            max: CARD_MAX_CHARS,
        });
    }
    Ok(trimmed.to_owned())
}

/// Why a proposed sideways link was refused.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum LinkRefusal {
    /// A node cannot link to itself.
    #[error("room {0} cannot link to itself")]
    SelfLink(RoomId),
    /// One of the link endpoints does not exist in the tree.
    #[error("room {0} does not exist")]
    MissingRoom(RoomId),
    /// Note exceeds [`LINK_NOTE_MAX_CHARS`].
    #[error("link note has {len} characters, maximum is {max}")]
    NoteTooLong {
        /// Actual character count.
        len: usize,
        /// Maximum allowed character count.
        max: usize,
    },
    /// Adding `from depends_on to` would create a dependency cycle.
    #[error("link {from} depends_on {to} would create a dependency cycle")]
    DependencyCycle {
        /// Dependent node.
        from: RoomId,
        /// Dependency target.
        to: RoomId,
    },
}

/// Why reading another node via `node_read` was refused.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum ReadRefusal {
    /// Target or reader node does not exist.
    #[error("room {0} does not exist")]
    UnknownNode(RoomId),
    /// Reader has neither tree-line nor sideways-link permission to read target.
    #[error(
        "room {reader} may not read room {target} (not an ancestor, descendant, or linked node)"
    )]
    NotAllowed {
        /// Requesting node.
        reader: RoomId,
        /// Target node.
        target: RoomId,
    },
}

/// Recipients that should receive a notification when `source` emits a roll-up.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RollupTargets {
    /// Direct parent node receiving a visible roll-up chat message and `"rollup"` wake event.
    pub parent: Option<RoomId>,
    /// Linked nodes connected via `source --informs--> other` (excluding `source` and `parent`),
    /// which receive the visible roll-up event message + `thread` chip as well as a `"link"` wake.
    pub informs_recipients: Vec<RoomId>,
    /// Linked nodes receiving `"link"` wake events (excluding `source` and `parent`, deduplicated).
    pub link_recipients: Vec<RoomId>,
}

/// Minimal projection of a room needed for conversation-tree reasoning.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TreeNode {
    /// The room or task thread id.
    pub id: RoomId,
    /// Its parent node (`None` for Main, defaulting to Main for non-Main rooms).
    pub parent: Option<RoomId>,
    /// The task this thread belongs to (`None` for top-level rooms).
    pub task: Option<TaskId>,
    /// The message in `parent` this thread branched from.
    pub anchor: Option<MessageId>,
}

impl TreeNode {
    /// Whether this node is Main ([`RoomId::MAIN`]).
    #[must_use]
    pub const fn is_main(&self) -> bool {
        self.id.get() == RoomId::MAIN.get()
    }

    /// Whether this node is a task thread.
    #[must_use]
    pub const fn is_thread(&self) -> bool {
        self.task.is_some()
    }
}

impl From<&Room> for TreeNode {
    fn from(room: &Room) -> Self {
        Self {
            id: room.id,
            parent: room.parent,
            task: room.task,
            anchor: room.anchor,
        }
    }
}

/// Why a proposed tree change or new task thread is invalid.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum TreeRefusal {
    /// A room cannot be its own parent.
    #[error("room {0} cannot be its own parent")]
    SelfParent(RoomId),
    /// Setting this parent would create a cycle in the conversation tree.
    #[error("room {room} cannot have {ancestor} as parent because {room} is already its ancestor")]
    Cycle {
        /// The room being updated.
        room: RoomId,
        /// The proposed parent that descends from `room`.
        ancestor: RoomId,
    },
    /// The named parent room does not exist.
    #[error("parent room {0} does not exist")]
    MissingParent(RoomId),
    /// Main is the root and cannot have a parent.
    #[error("Main cannot have a parent room")]
    MainCannotHaveParent,
    /// Main cannot become a task thread.
    #[error("Main cannot be a task thread")]
    MainCannotBeThread,
    /// A thread's parent cannot belong to a different room's tree.
    #[error(
        "parent {parent} belongs to room {actual_root}'s tree, expected room {expected_root}'s tree"
    )]
    CrossTreeParent {
        /// The proposed parent node.
        parent: RoomId,
        /// The top-level room tree expected.
        expected_root: RoomId,
        /// The top-level room tree `parent` actually belongs to.
        actual_root: RoomId,
    },
    /// A task already has its own thread room.
    #[error("{} already has thread room {room}", task.key())]
    TaskAlreadyHasThread {
        /// The task that already owns a thread.
        task: TaskId,
        /// Its existing thread room.
        room: RoomId,
    },
    /// A subtask's thread must have its parent task's thread as its parent.
    #[error("subtask thread parent must be {expected} (parent task's thread), got {actual}")]
    ParentTaskMismatch {
        /// The parent task's thread room.
        expected: RoomId,
        /// The proposed parent room.
        actual: RoomId,
    },
    /// The anchor message does not exist.
    #[error("anchor message {0} does not exist")]
    MissingAnchor(MessageId),
    /// An anchor message must live in the thread's parent room.
    #[error("anchor message {anchor} belongs to room {actual}, not parent room {expected}")]
    AnchorRoomMismatch {
        /// The anchor message id.
        anchor: MessageId,
        /// The expected parent room.
        expected: RoomId,
        /// The room the message actually lives in.
        actual: RoomId,
    },
    /// A family member's room cannot host a task thread.
    #[error("room {0} is a family room and cannot hold task threads")]
    FamilyRoom(RoomId),
    /// Nesting exceeds [`MAX_TREE_DEPTH`].
    #[error("conversation tree depth exceeds the limit of {0}")]
    TooDeep(usize),
}

/// In-memory view of the conversation tree for invariant checks, ancestor walks, and
/// inheritance chains.
#[derive(Clone, Debug, Default)]
pub struct RoomTree {
    nodes: BTreeMap<RoomId, TreeNode>,
    children: BTreeMap<RoomId, Vec<RoomId>>,
    by_task: BTreeMap<TaskId, RoomId>,
}

impl RoomTree {
    /// Builds a tree from `nodes`.
    #[must_use]
    pub fn new(nodes: impl IntoIterator<Item = TreeNode>) -> Self {
        let mut tree = Self::default();
        for node in nodes {
            if let Some(task) = node.task {
                tree.by_task.entry(task).or_insert(node.id);
            }
            if node.id != RoomId::MAIN {
                let parent = node.parent.unwrap_or(RoomId::MAIN);
                if parent != node.id {
                    tree.children.entry(parent).or_default().push(node.id);
                }
            }
            tree.nodes.insert(node.id, node);
        }
        for kids in tree.children.values_mut() {
            kids.sort_unstable();
        }
        tree
    }

    /// Builds a tree from existing [`Room`] records.
    #[must_use]
    pub fn from_rooms(rooms: &[Room]) -> Self {
        Self::new(rooms.iter().map(TreeNode::from))
    }

    /// Looks up a node in the tree.
    #[must_use]
    pub fn get(&self, id: RoomId) -> Option<&TreeNode> {
        self.nodes.get(&id)
    }

    /// Direct parent of `id`: `None` for Main or if `id` is unknown/self-parented.
    #[must_use]
    pub fn parent_of(&self, id: RoomId) -> Option<RoomId> {
        if id == RoomId::MAIN {
            return None;
        }
        let node = self.nodes.get(&id)?;
        let parent = node.parent.unwrap_or(RoomId::MAIN);
        (parent != id).then_some(parent)
    }

    /// Ancestors of `id`, closest parent first, stopping safely if data contains a cycle.
    #[must_use]
    pub fn ancestors(&self, id: RoomId) -> Vec<RoomId> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::from([id]);
        let mut cur = id;
        while let Some(parent) = self.parent_of(cur) {
            if !seen.insert(parent) {
                break;
            }
            out.push(parent);
            if parent == RoomId::MAIN {
                break;
            }
            cur = parent;
        }
        out
    }

    /// Whether `candidate` is an ancestor of `of` (strictly above it, not `of` itself).
    #[must_use]
    pub fn is_ancestor(&self, candidate: RoomId, of: RoomId) -> bool {
        candidate != of && self.ancestors(of).contains(&candidate)
    }

    /// The top-level non-thread room owning `id`'s subtree: `id` itself if `id` is Main or a
    /// top-level room, or the nearest non-thread ancestor for a task thread (falling back to
    /// [`RoomId::MAIN`] if an ancestor is missing).
    #[must_use]
    pub fn root_room(&self, id: RoomId) -> RoomId {
        if id == RoomId::MAIN {
            return RoomId::MAIN;
        }
        if let Some(node) = self.nodes.get(&id)
            && !node.is_thread()
        {
            return id;
        }
        for ancestor in self.ancestors(id) {
            if ancestor == RoomId::MAIN {
                return RoomId::MAIN;
            }
            if let Some(node) = self.nodes.get(&ancestor)
                && !node.is_thread()
            {
                return ancestor;
            }
        }
        RoomId::MAIN
    }

    /// Direct child rooms/threads of `id`, sorted by id.
    #[must_use]
    pub fn children(&self, id: RoomId) -> &[RoomId] {
        self.children.get(&id).map_or(&[], Vec::as_slice)
    }

    /// All descendant rooms/threads under `id` in breadth-first order.
    #[must_use]
    pub fn descendants(&self, id: RoomId) -> Vec<RoomId> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::from([id]);
        let mut idx = 0;
        out.extend(
            self.children(id)
                .iter()
                .copied()
                .filter(|c| seen.insert(*c)),
        );
        while idx < out.len() {
            let cur = out[idx];
            idx += 1;
            for &kid in self.children(cur) {
                if seen.insert(kid) {
                    out.push(kid);
                }
            }
        }
        out
    }

    /// The thread room belonging to `task`, if any.
    #[must_use]
    pub fn thread_of_task(&self, task: TaskId) -> Option<RoomId> {
        self.by_task.get(&task).copied()
    }

    /// Inheritance chain starting at `room` followed by its ancestors.
    ///
    /// When `include_main` is `false`, [`RoomId::MAIN`] is omitted unless `room` itself is Main
    /// (useful for model and execution-target inheritance so Main's pin restriction or room-only
    /// settings don't masquerade as a child thread's own setting).
    #[must_use]
    pub fn inheritance_chain(&self, room: RoomId, include_main: bool) -> Vec<RoomId> {
        let mut chain = Vec::new();
        if room != RoomId::MAIN || include_main {
            chain.push(room);
        }
        for ancestor in self.ancestors(room) {
            if ancestor == RoomId::MAIN && !include_main {
                continue;
            }
            chain.push(ancestor);
        }
        chain
    }

    /// Validates changing `room`'s parent to `new_parent`.
    ///
    /// If `expected_root` is provided for a thread, verifies `new_parent` sits within that root
    /// room's tree rather than another room's thread tree.
    ///
    /// # Errors
    ///
    /// Returns [`TreeRefusal`] if setting `new_parent` violates any tree invariant.
    pub fn validate_parent(
        &self,
        room: RoomId,
        new_parent: Option<RoomId>,
        is_thread: bool,
        expected_root: Option<RoomId>,
    ) -> Result<(), TreeRefusal> {
        if room == RoomId::MAIN {
            if is_thread {
                return Err(TreeRefusal::MainCannotBeThread);
            }
            if new_parent.is_some() {
                return Err(TreeRefusal::MainCannotHaveParent);
            }
            return Ok(());
        }
        let parent = new_parent.unwrap_or(RoomId::MAIN);
        if parent == room {
            return Err(TreeRefusal::SelfParent(room));
        }
        if parent != RoomId::MAIN && !self.nodes.contains_key(&parent) {
            return Err(TreeRefusal::MissingParent(parent));
        }
        if self.is_ancestor(room, parent) {
            return Err(TreeRefusal::Cycle {
                room,
                ancestor: parent,
            });
        }
        if is_thread && let Some(expected) = expected_root {
            let actual = self.root_room(parent);
            if actual != expected {
                return Err(TreeRefusal::CrossTreeParent {
                    parent,
                    expected_root: expected,
                    actual_root: actual,
                });
            }
        }
        let depth = self.ancestors(parent).len() + 1 + self.max_descendant_depth(room);
        if depth > MAX_TREE_DEPTH {
            return Err(TreeRefusal::TooDeep(MAX_TREE_DEPTH));
        }
        Ok(())
    }

    /// Validates creating a new task thread under `parent` for `task`.
    ///
    /// When the task has a parent task whose thread room is `parent_task_thread`, `parent` must
    /// equal that thread so the task tree and room tree stay aligned.
    ///
    /// # Errors
    ///
    /// Returns [`TreeRefusal`] if the thread violates uniqueness, parent existence, parent-task
    /// alignment, or depth invariants.
    pub fn validate_new_thread(
        &self,
        parent: RoomId,
        task: TaskId,
        parent_task_thread: Option<RoomId>,
    ) -> Result<(), TreeRefusal> {
        if let Some(room) = self.thread_of_task(task) {
            return Err(TreeRefusal::TaskAlreadyHasThread { task, room });
        }
        if parent != RoomId::MAIN && !self.nodes.contains_key(&parent) {
            return Err(TreeRefusal::MissingParent(parent));
        }
        if let Some(expected) = parent_task_thread
            && parent != expected
        {
            return Err(TreeRefusal::ParentTaskMismatch {
                expected,
                actual: parent,
            });
        }
        let depth = self.ancestors(parent).len() + 1;
        if depth > MAX_TREE_DEPTH {
            return Err(TreeRefusal::TooDeep(MAX_TREE_DEPTH));
        }
        Ok(())
    }

    fn max_descendant_depth(&self, room: RoomId) -> usize {
        let mut seen = BTreeSet::from([room]);
        let mut stack = vec![(room, 0usize)];
        let mut max_depth = 0usize;
        while let Some((cur, depth)) = stack.pop() {
            max_depth = max_depth.max(depth);
            for &kid in self.children(cur) {
                if seen.insert(kid) {
                    stack.push((kid, depth + 1));
                }
            }
        }
        max_depth
    }

    /// Whether `node` exists in the tree (`RoomId::MAIN` is always treated as present).
    #[must_use]
    pub fn has_node(&self, node: RoomId) -> bool {
        node == RoomId::MAIN || self.nodes.contains_key(&node)
    }

    /// Validates a sideways link between `from` and `to`, checking existence, non-self-link,
    /// note length, `depends_on` acyclicity, and canonical endpoints for `relates_to`.
    ///
    /// # Errors
    ///
    /// Returns [`LinkRefusal`] if any link invariant fails.
    pub fn validate_link(
        &self,
        from: RoomId,
        to: RoomId,
        kind: LinkKind,
        note: Option<&str>,
        existing: &[NodeLink],
    ) -> Result<NormalizedLink, LinkRefusal> {
        if from == to {
            return Err(LinkRefusal::SelfLink(from));
        }
        if !self.has_node(from) {
            return Err(LinkRefusal::MissingRoom(from));
        }
        if !self.has_node(to) {
            return Err(LinkRefusal::MissingRoom(to));
        }
        let note = match note.map(str::trim).filter(|s| !s.is_empty()) {
            Some(trimmed) => {
                let len = trimmed.chars().count();
                if len > LINK_NOTE_MAX_CHARS {
                    return Err(LinkRefusal::NoteTooLong {
                        len,
                        max: LINK_NOTE_MAX_CHARS,
                    });
                }
                Some(trimmed.to_owned())
            }
            None => None,
        };
        if kind == LinkKind::DependsOn && depends_on_reaches(existing, to, from) {
            return Err(LinkRefusal::DependencyCycle { from, to });
        }
        let (norm_from, norm_to) = if kind.is_symmetric() && from > to {
            (to, from)
        } else {
            (from, to)
        };
        Ok(NormalizedLink {
            from: norm_from,
            to: norm_to,
            kind,
            note,
        })
    }

    /// Whether `reader` is allowed to read `target`: self, any ancestor, any descendant, or any
    /// directly linked node (in either direction).
    #[must_use]
    pub fn may_read(&self, reader: RoomId, target: RoomId, links: &[NodeLink]) -> bool {
        if reader == target {
            return true;
        }
        if self.is_ancestor(target, reader) || self.is_ancestor(reader, target) {
            return true;
        }
        links.iter().any(|link| {
            (link.from == reader && link.to == target) || (link.from == target && link.to == reader)
        })
    }

    /// Checks whether `reader` exists and may read `target`, returning a descriptive refusal if not.
    ///
    /// # Errors
    ///
    /// Returns [`ReadRefusal`] if either node is unknown or `reader` lacks tree/link permission.
    pub fn check_read(
        &self,
        reader: RoomId,
        target: RoomId,
        links: &[NodeLink],
    ) -> Result<(), ReadRefusal> {
        if !self.has_node(reader) {
            return Err(ReadRefusal::UnknownNode(reader));
        }
        if !self.has_node(target) {
            return Err(ReadRefusal::UnknownNode(target));
        }
        if !self.may_read(reader, target, links) {
            return Err(ReadRefusal::NotAllowed { reader, target });
        }
        Ok(())
    }

    /// Every node id in the tree readable from `reader`.
    #[must_use]
    pub fn readable_nodes(&self, reader: RoomId, links: &[NodeLink]) -> BTreeSet<RoomId> {
        let mut allowed = BTreeSet::new();
        if !self.has_node(reader) {
            return allowed;
        }
        allowed.insert(reader);
        for ancestor in self.ancestors(reader) {
            if self.has_node(ancestor) {
                allowed.insert(ancestor);
            }
        }
        for desc in self.descendants(reader) {
            allowed.insert(desc);
        }
        for link in links {
            if link.from == reader && self.has_node(link.to) {
                allowed.insert(link.to);
            } else if link.to == reader && self.has_node(link.from) {
                allowed.insert(link.from);
            }
        }
        allowed
    }

    /// Computes roll-up destinations when `source` completes, blocks, asks, or advances a plan step.
    ///
    /// - `parent`: direct parent in the tree (receives a visible roll-up message + `"rollup"` event).
    /// - `informs_recipients`: linked nodes where `source informs other`, excluding `source` and
    ///   `parent`, deduplicated (receive a visible roll-up event + `thread` chip as well as `"link"`).
    /// - `link_recipients`: linked nodes where `other depends_on source` or `source informs other`,
    ///   excluding `source` and `parent` so a parent isn't notified twice. `relates_to` is silent.
    #[must_use]
    pub fn rollup_targets(&self, source: RoomId, links: &[NodeLink]) -> RollupTargets {
        let parent = self.parent_of(source);
        let mut informs = BTreeSet::new();
        let mut recipients = BTreeSet::new();
        for link in links {
            let (candidate, is_informs) = match link.kind {
                LinkKind::DependsOn if link.to == source => (Some(link.from), false),
                LinkKind::Informs if link.from == source => (Some(link.to), true),
                LinkKind::DependsOn | LinkKind::Informs | LinkKind::RelatesTo => (None, false),
            };
            if let Some(target) = candidate
                && target != source
                && Some(target) != parent
            {
                if is_informs {
                    informs.insert(target);
                }
                recipients.insert(target);
            }
        }
        RollupTargets {
            parent,
            informs_recipients: informs.into_iter().collect(),
            link_recipients: recipients.into_iter().collect(),
        }
    }
}

fn depends_on_reaches(existing: &[NodeLink], start: RoomId, goal: RoomId) -> bool {
    if start == goal {
        return true;
    }
    let mut visited = BTreeSet::from([start]);
    let mut stack = vec![start];
    while let Some(cur) = stack.pop() {
        for link in existing {
            if link.kind != LinkKind::DependsOn || link.from != cur {
                continue;
            }
            if link.to == goal {
                return true;
            }
            if visited.insert(link.to) {
                stack.push(link.to);
            }
        }
    }
    false
}

/// Budget constraints for assembling start-of-session and post-compaction context.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    /// Maximum total character length of the assembled text.
    pub max_chars: usize,
    /// Maximum number of linked node cards expanded in full; extras appear as names only.
    pub max_linked_cards: usize,
    /// Maximum number of messages kept in an anchor reply chain.
    pub max_anchor_chain: usize,
    /// Maximum number of recent messages included from the current room.
    pub max_recents: usize,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            max_chars: DEFAULT_BUDGET_CHARS,
            max_linked_cards: MAX_LINKED_CARDS,
            max_anchor_chain: MAX_ANCHOR_REPLY_CHAIN,
            max_recents: MAX_RECENT_MESSAGES,
        }
    }
}

/// One node's card snapshot passed into [`assemble_context`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CardEntry {
    /// Node room id.
    pub room: RoomId,
    /// Display name of the room or task thread.
    pub name: String,
    /// Card summary text.
    pub summary: String,
    /// When the card (or link) was last updated.
    pub updated_at: Timestamp,
}

/// A linked node's card with its relationship kind and optional note.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkedCardEntry {
    /// Linked node's card snapshot.
    pub card: CardEntry,
    /// Link kind connecting the current node to this peer.
    pub kind: LinkKind,
    /// Optional short context note on the link.
    pub note: Option<String>,
}

/// A single compact chat line included in anchor chains or bounded recents.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextMessage {
    /// Speaker label (`Owner`, `Assistant`, `Event`, etc.).
    pub author: String,
    /// Message text.
    pub text: String,
}

/// All candidate inputs gathered by the server for [`assemble_context`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ContextInput {
    /// The current node's own card.
    pub own_card: Option<CardEntry>,
    /// Direct parent node's card (skipped if same room as `own_card`).
    pub parent_card: Option<CardEntry>,
    /// Main room's card (skipped if same room as `own_card` or `parent_card`).
    pub main_card: Option<CardEntry>,
    /// Anchor message and the parent messages it replies to, oldest first.
    pub anchor_chain: Vec<ContextMessage>,
    /// Directly linked nodes' cards.
    pub linked_cards: Vec<LinkedCardEntry>,
    /// Recent messages from the current node, oldest first.
    pub recent_messages: Vec<ContextMessage>,
}

/// Deterministic context block assembled within [`Budget`], together with selection metadata.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AssembledContext {
    /// Prompt block ready to append (empty when no sections fit or inputs are empty).
    pub text: String,
    /// Linked node ids whose full cards fit in [`Self::text`].
    pub included_linked: Vec<RoomId>,
    /// Linked node ids omitted or demoted to the name-only overflow line.
    pub overflow_linked: Vec<RoomId>,
    /// Number of recent messages included from the current room.
    pub included_recents: usize,
}

/// Assembles deterministic session context strictly bounded by [`Budget`].
///
/// Order: own card -> parent card -> Main card (deduplicated) -> anchor reply chain -> linked
/// cards (`depends_on` first, then `informs`, then `relates_to`, newest updated first; up to
/// `max_linked_cards`, overflow listed by name) -> bounded recent messages (newest selected,
/// rendered oldest-first).
#[must_use]
pub fn assemble_context(input: &ContextInput, budget: &Budget) -> AssembledContext {
    let mut out = AssembledContext::default();
    if budget.max_chars == 0 {
        return out;
    }
    let mut writer = BudgetWriter::new(budget.max_chars);

    let own_room = input.own_card.as_ref().map(|c| c.room);
    let parent_room = input
        .parent_card
        .as_ref()
        .filter(|c| Some(c.room) != own_room)
        .map(|c| c.room);

    if let Some(own) = &input.own_card {
        writer.push_clipped(&format!(
            "This node's card ({}):\n{}",
            own.name,
            own.summary.trim()
        ));
    }
    if let Some(parent) = input
        .parent_card
        .as_ref()
        .filter(|c| Some(c.room) != own_room)
    {
        writer.push_clipped(&format!(
            "Parent node's card ({}):\n{}",
            parent.name,
            parent.summary.trim()
        ));
    }
    if let Some(main) = input
        .main_card
        .as_ref()
        .filter(|c| Some(c.room) != own_room && Some(c.room) != parent_room)
    {
        writer.push_clipped(&format!("Main card:\n{}", main.summary.trim()));
    }

    append_anchor_chain(&mut writer, &input.anchor_chain, budget.max_anchor_chain);
    append_linked_cards(&mut writer, &input.linked_cards, budget, &mut out);
    out.included_recents = append_recents(&mut writer, &input.recent_messages, budget.max_recents);

    out.text = writer.finish();
    out
}

fn append_anchor_chain(
    writer: &mut BudgetWriter,
    anchor_chain: &[ContextMessage],
    max_chain: usize,
) {
    if anchor_chain.is_empty() || max_chain == 0 {
        return;
    }
    let header = "Anchor message chain:";
    let sep = if writer.is_empty() { 0 } else { 2 };
    let header_cost = sep + header.chars().count();
    if writer.remaining() <= header_cost {
        return;
    }
    let avail_for_lines = writer.remaining() - header_cost;
    let start = anchor_chain.len().saturating_sub(max_chain);
    let lines: Vec<String> = anchor_chain[start..]
        .iter()
        .map(|m| format!("- {}: {}", m.author, m.text.trim()))
        .collect();
    let fitted = fit_tail_lines(&lines, avail_for_lines);
    if !fitted.is_empty() {
        let section = format!("{header}\n{}", fitted.join("\n"));
        let _ = writer.push_exact(&section);
    }
}

fn append_linked_cards(
    writer: &mut BudgetWriter,
    linked_cards: &[LinkedCardEntry],
    budget: &Budget,
    out: &mut AssembledContext,
) {
    if linked_cards.is_empty() {
        return;
    }
    let sorted = sort_and_dedupe_links(linked_cards);
    let header_cost = usize::from(!writer.is_empty()) * 2 + "Linked nodes:".chars().count();
    let mut section_chars = 0usize;
    let mut rendered_cards = Vec::new();
    let mut overflow_names = Vec::new();

    for entry in sorted {
        if out.included_linked.len() < budget.max_linked_cards {
            let block = format_linked_card(entry);
            let added = if rendered_cards.is_empty() {
                header_cost + 1 + block.chars().count()
            } else {
                1 + block.chars().count()
            };
            if section_chars + added <= writer.remaining() {
                out.included_linked.push(entry.card.room);
                section_chars += added;
                rendered_cards.push(block);
                continue;
            }
        }
        out.overflow_linked.push(entry.card.room);
        overflow_names.push(format!("{} [{}]", entry.card.name, entry.kind));
    }

    if !rendered_cards.is_empty() {
        let section = format!("Linked nodes:\n{}", rendered_cards.join("\n"));
        let _ = writer.push_exact(&section);
    }

    if !overflow_names.is_empty() {
        let mut names = overflow_names;
        while !names.is_empty() {
            let line = format!("Other linked nodes: {}", names.join(", "));
            if writer.push_exact(&line) {
                break;
            }
            names.pop();
        }
    }
}

fn sort_and_dedupe_links(entries: &[LinkedCardEntry]) -> Vec<&LinkedCardEntry> {
    let mut sorted: Vec<&LinkedCardEntry> = entries.iter().collect();
    sorted.sort_by(|a, b| {
        a.kind
            .priority()
            .cmp(&b.kind.priority())
            .then_with(|| b.card.updated_at.cmp(&a.card.updated_at))
            .then_with(|| a.card.room.cmp(&b.card.room))
    });
    let mut seen = BTreeSet::new();
    sorted.retain(|entry| seen.insert(entry.card.room));
    sorted
}

fn format_linked_card(entry: &LinkedCardEntry) -> String {
    let note = entry
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_default(|s| format!(" — {s}"));
    format!(
        "- {} [{}]{note}: {}",
        entry.card.name,
        entry.kind,
        entry.card.summary.trim()
    )
}

fn append_recents(
    writer: &mut BudgetWriter,
    recents: &[ContextMessage],
    max_recents: usize,
) -> usize {
    if recents.is_empty() || max_recents == 0 {
        return 0;
    }
    let header = "Recent conversation:";
    let sep = if writer.is_empty() { 0 } else { 2 };
    let header_cost = sep + header.chars().count();
    if writer.remaining() <= header_cost {
        return 0;
    }
    let avail_for_lines = writer.remaining() - header_cost;
    let start = recents.len().saturating_sub(max_recents);
    let lines: Vec<String> = recents[start..]
        .iter()
        .map(|m| format!("- {}: {}", m.author, m.text.trim()))
        .collect();
    let fitted = fit_tail_lines(&lines, avail_for_lines);
    let count = fitted.len();
    if !fitted.is_empty() {
        let section = format!("{header}\n{}", fitted.join("\n"));
        let _ = writer.push_exact(&section);
    }
    count
}

/// Takes as many complete lines from the tail of `lines` (newest first) as fit within `budget`
/// chars including leading `\n` separators, returning them in their original oldest-first order.
fn fit_tail_lines(lines: &[String], budget: usize) -> Vec<String> {
    let mut used = 0usize;
    let mut kept = Vec::new();
    for line in lines.iter().rev() {
        let line_chars = line.chars().count();
        let cost = 1 + line_chars;
        if used + cost > budget {
            break;
        }
        used += cost;
        kept.push(line.clone());
    }
    kept.reverse();
    kept
}

fn clip_chars(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_owned();
    }
    if max_chars <= 3 {
        return text.chars().take(max_chars).collect();
    }
    let mut clipped: String = text.chars().take(max_chars - 3).collect();
    clipped.push_str("...");
    clipped
}

struct BudgetWriter {
    max_chars: usize,
    buf: String,
    used_chars: usize,
}

impl BudgetWriter {
    const fn new(max_chars: usize) -> Self {
        Self {
            max_chars,
            buf: String::new(),
            used_chars: 0,
        }
    }

    fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    const fn remaining(&self) -> usize {
        self.max_chars.saturating_sub(self.used_chars)
    }

    fn push_exact(&mut self, section: &str) -> bool {
        let sep = if self.buf.is_empty() { 0 } else { 2 };
        let section_chars = section.chars().count();
        if sep + section_chars > self.remaining() {
            return false;
        }
        if sep > 0 {
            self.buf.push_str("\n\n");
        }
        self.buf.push_str(section);
        self.used_chars += sep + section_chars;
        true
    }

    fn push_clipped(&mut self, section: &str) {
        let sep = if self.buf.is_empty() { 0 } else { 2 };
        if self.remaining() <= sep {
            return;
        }
        let avail = self.remaining() - sep;
        let clipped = clip_chars(section, avail);
        let clipped_chars = clipped.chars().count();
        if clipped_chars == 0 {
            return;
        }
        if sep > 0 {
            self.buf.push_str("\n\n");
        }
        self.buf.push_str(&clipped);
        self.used_chars += sep + clipped_chars;
    }

    fn finish(self) -> String {
        self.buf
    }
}

/// Whether `room` belongs in the top-level room switcher (`task` is empty).
#[must_use]
pub const fn in_switcher(room: &Room) -> bool {
    room.task.is_none()
}

/// Filters `rooms` down to the top-level rooms shown in the switcher (`task` is empty), keeping
/// their input order.
#[must_use]
pub fn switcher_rooms(rooms: &[Room]) -> Vec<&Room> {
    rooms.iter().filter(|room| in_switcher(room)).collect()
}

#[cfg(test)]
mod tests {
    use jiff::Timestamp;

    use super::*;

    fn room(id: i64, parent: Option<i64>, task: Option<i64>, anchor: Option<i64>) -> Room {
        Room {
            id: RoomId::new(id),
            name: format!("Room {id}"),
            created_at: Timestamp::UNIX_EPOCH,
            seen_at: None,
            seen_through: None,
            project: None,
            parent: parent.map(RoomId::new),
            task: task.map(TaskId::new),
            anchor: anchor.map(MessageId::new),
            archived_at: None,
        }
    }

    #[test]
    fn ancestors_and_root_room_follow_the_tree() {
        let rooms = vec![
            room(1, None, None, None),
            room(2, Some(1), None, None),
            room(3, Some(1), None, None),
            room(10, Some(2), Some(42), Some(5)),
            room(11, Some(10), Some(43), Some(9)),
            room(12, Some(1), Some(44), Some(1)),
        ];
        let tree = RoomTree::from_rooms(&rooms);

        assert_eq!(tree.ancestors(RoomId::MAIN), Vec::<RoomId>::new());
        assert_eq!(tree.ancestors(RoomId::new(2)), vec![RoomId::MAIN]);
        assert_eq!(
            tree.ancestors(RoomId::new(11)),
            vec![RoomId::new(10), RoomId::new(2), RoomId::MAIN]
        );
        assert!(tree.is_ancestor(RoomId::new(2), RoomId::new(11)));
        assert!(!tree.is_ancestor(RoomId::new(11), RoomId::new(11)));
        assert!(!tree.is_ancestor(RoomId::new(3), RoomId::new(11)));

        assert_eq!(tree.root_room(RoomId::MAIN), RoomId::MAIN);
        assert_eq!(tree.root_room(RoomId::new(2)), RoomId::new(2));
        assert_eq!(tree.root_room(RoomId::new(10)), RoomId::new(2));
        assert_eq!(tree.root_room(RoomId::new(11)), RoomId::new(2));
        assert_eq!(tree.root_room(RoomId::new(12)), RoomId::MAIN);

        assert_eq!(
            tree.inheritance_chain(RoomId::new(11), false),
            vec![RoomId::new(11), RoomId::new(10), RoomId::new(2)]
        );
        assert_eq!(
            tree.inheritance_chain(RoomId::new(11), true),
            vec![
                RoomId::new(11),
                RoomId::new(10),
                RoomId::new(2),
                RoomId::MAIN
            ]
        );
        assert_eq!(
            tree.descendants(RoomId::new(2)),
            vec![RoomId::new(10), RoomId::new(11)]
        );
        assert_eq!(tree.thread_of_task(TaskId::new(42)), Some(RoomId::new(10)));
    }

    #[test]
    fn rejects_self_parent_cycles_and_cross_tree_parents() {
        let rooms = vec![
            room(1, None, None, None),
            room(2, Some(1), None, None),
            room(3, Some(1), None, None),
            room(10, Some(2), Some(42), Some(5)),
            room(11, Some(10), Some(43), Some(9)),
            room(20, Some(3), Some(44), Some(7)),
        ];
        let tree = RoomTree::from_rooms(&rooms);

        assert_eq!(
            tree.validate_parent(RoomId::MAIN, Some(RoomId::new(2)), false, None),
            Err(TreeRefusal::MainCannotHaveParent)
        );
        assert_eq!(
            tree.validate_parent(RoomId::MAIN, None, true, None),
            Err(TreeRefusal::MainCannotBeThread)
        );
        assert_eq!(
            tree.validate_parent(RoomId::new(10), Some(RoomId::new(10)), true, None),
            Err(TreeRefusal::SelfParent(RoomId::new(10)))
        );
        assert_eq!(
            tree.validate_parent(RoomId::new(10), Some(RoomId::new(11)), true, None),
            Err(TreeRefusal::Cycle {
                room: RoomId::new(10),
                ancestor: RoomId::new(11),
            })
        );
        assert_eq!(
            tree.validate_parent(RoomId::new(2), Some(RoomId::new(999)), false, None),
            Err(TreeRefusal::MissingParent(RoomId::new(999)))
        );
        assert_eq!(
            tree.validate_parent(
                RoomId::new(10),
                Some(RoomId::new(20)),
                true,
                Some(RoomId::new(2))
            ),
            Err(TreeRefusal::CrossTreeParent {
                parent: RoomId::new(20),
                expected_root: RoomId::new(2),
                actual_root: RoomId::new(3),
            })
        );
        assert_eq!(
            tree.validate_parent(
                RoomId::new(11),
                Some(RoomId::new(10)),
                true,
                Some(RoomId::new(2))
            ),
            Ok(())
        );
    }

    #[test]
    fn validates_new_threads_and_depth_limit() {
        let mut rooms = vec![room(1, None, None, None), room(2, Some(1), None, None)];
        let mut parent = 2;
        for step in 0..MAX_TREE_DEPTH {
            let id = 100 + i64::try_from(step).unwrap();
            let task = 1000 + i64::try_from(step).unwrap();
            rooms.push(room(id, Some(parent), Some(task), Some(1)));
            parent = id;
        }
        let tree = RoomTree::from_rooms(&rooms);

        assert_eq!(
            tree.validate_new_thread(RoomId::new(2), TaskId::new(1000), None),
            Err(TreeRefusal::TaskAlreadyHasThread {
                task: TaskId::new(1000),
                room: RoomId::new(100),
            })
        );
        assert_eq!(
            tree.validate_new_thread(RoomId::new(2), TaskId::new(9999), Some(RoomId::new(100))),
            Err(TreeRefusal::ParentTaskMismatch {
                expected: RoomId::new(100),
                actual: RoomId::new(2),
            })
        );
        assert_eq!(
            tree.validate_new_thread(RoomId::new(parent), TaskId::new(9999), None),
            Err(TreeRefusal::TooDeep(MAX_TREE_DEPTH))
        );
        assert_eq!(
            tree.validate_new_thread(RoomId::new(100), TaskId::new(9999), Some(RoomId::new(100))),
            Ok(())
        );
    }

    #[test]
    fn switcher_filters_out_task_threads() {
        let rooms = vec![
            room(1, None, None, None),
            room(2, Some(1), None, None),
            room(10, Some(2), Some(42), Some(5)),
        ];
        let ids: Vec<i64> = switcher_rooms(&rooms)
            .into_iter()
            .map(|r| r.id.get())
            .collect();
        assert_eq!(ids, vec![1, 2]);
        assert!(in_switcher(&rooms[0]));
        assert!(!in_switcher(&rooms[2]));
    }

    fn ts(secs: i64) -> Timestamp {
        Timestamp::from_second(1_700_000_000 + secs).unwrap()
    }

    fn card(id: i64, name: &str, summary: &str, secs: i64) -> CardEntry {
        CardEntry {
            room: RoomId::new(id),
            name: name.to_owned(),
            summary: summary.to_owned(),
            updated_at: ts(secs),
        }
    }

    #[test]
    fn card_validation_trims_and_enforces_limit() {
        assert_eq!(validate_card("   \n\t "), Err(CardRefusal::Empty));
        assert_eq!(validate_card("  ship v1  ").unwrap(), "ship v1");
        let max = "é".repeat(CARD_MAX_CHARS);
        assert_eq!(validate_card(&max).unwrap().chars().count(), CARD_MAX_CHARS);
        let too_long = "é".repeat(CARD_MAX_CHARS + 1);
        assert_eq!(
            validate_card(&too_long),
            Err(CardRefusal::TooLong {
                len: CARD_MAX_CHARS + 1,
                max: CARD_MAX_CHARS,
            })
        );
    }

    #[test]
    fn link_validation_enforces_symmetry_cycles_and_notes() {
        let rooms = vec![
            room(1, None, None, None),
            room(2, Some(1), None, None),
            room(3, Some(1), None, None),
            room(4, Some(1), None, None),
        ];
        let tree = RoomTree::from_rooms(&rooms);
        let r2 = RoomId::new(2);
        let r3 = RoomId::new(3);
        let r4 = RoomId::new(4);

        assert_eq!(
            tree.validate_link(r2, r2, LinkKind::RelatesTo, None, &[]),
            Err(LinkRefusal::SelfLink(r2))
        );
        assert_eq!(
            tree.validate_link(r2, RoomId::new(99), LinkKind::Informs, None, &[]),
            Err(LinkRefusal::MissingRoom(RoomId::new(99)))
        );
        let long_note = "n".repeat(LINK_NOTE_MAX_CHARS + 1);
        assert_eq!(
            tree.validate_link(r2, r3, LinkKind::Informs, Some(&long_note), &[]),
            Err(LinkRefusal::NoteTooLong {
                len: LINK_NOTE_MAX_CHARS + 1,
                max: LINK_NOTE_MAX_CHARS,
            })
        );

        // RelatesTo canonicalizes endpoints to (min, max) and drops blank notes.
        let rel = tree
            .validate_link(r4, r2, LinkKind::RelatesTo, Some("   "), &[])
            .unwrap();
        assert_eq!(rel.from, r2);
        assert_eq!(rel.to, r4);
        assert_eq!(rel.note, None);

        // Direct and transitive depends_on cycles are refused; informs cycles are allowed.
        let existing = vec![
            NodeLink {
                from: r2,
                to: r3,
                kind: LinkKind::DependsOn,
                note: None,
                updated_at: ts(1),
            },
            NodeLink {
                from: r3,
                to: r4,
                kind: LinkKind::DependsOn,
                note: None,
                updated_at: ts(2),
            },
        ];
        assert_eq!(
            tree.validate_link(r4, r2, LinkKind::DependsOn, None, &existing),
            Err(LinkRefusal::DependencyCycle { from: r4, to: r2 })
        );
        assert_eq!(
            tree.validate_link(r3, r2, LinkKind::DependsOn, None, &existing),
            Err(LinkRefusal::DependencyCycle { from: r3, to: r2 })
        );
        assert!(
            tree.validate_link(r4, r2, LinkKind::Informs, Some("ready"), &existing)
                .is_ok()
        );
    }

    #[test]
    fn read_permissions_and_rollup_targets_follow_tree_and_links() {
        let rooms = vec![
            room(1, None, None, None),
            room(2, Some(1), None, None),
            room(3, Some(1), None, None),
            room(10, Some(2), Some(50), Some(1)),
            room(11, Some(10), Some(51), Some(2)),
            room(20, Some(3), Some(60), Some(3)),
        ];
        let tree = RoomTree::from_rooms(&rooms);
        let main = RoomId::MAIN;
        let r2 = RoomId::new(2);
        let r3 = RoomId::new(3);
        let t10 = RoomId::new(10);
        let t11 = RoomId::new(11);
        let t20 = RoomId::new(20);

        let links = vec![
            NodeLink {
                from: t20,
                to: t10,
                kind: LinkKind::DependsOn,
                note: None,
                updated_at: ts(1),
            },
            NodeLink {
                from: t10,
                to: r3,
                kind: LinkKind::Informs,
                note: None,
                updated_at: ts(2),
            },
            NodeLink {
                from: t10,
                to: r2,
                kind: LinkKind::Informs,
                note: Some("parent also linked".to_owned()),
                updated_at: ts(3),
            },
            NodeLink {
                from: main,
                to: t20,
                kind: LinkKind::RelatesTo,
                note: None,
                updated_at: ts(4),
            },
        ];

        // Ancestors, descendants, self, and direct link peers in either direction may read.
        assert!(tree.may_read(t10, t10, &links));
        assert!(tree.may_read(t10, main, &links));
        assert!(tree.may_read(t10, r2, &links));
        assert!(tree.may_read(t10, t11, &links));
        assert!(tree.may_read(t10, t20, &links));
        assert!(tree.may_read(t20, t10, &links));
        assert!(tree.may_read(r3, t10, &links));

        // Unrelated sibling threads cannot read each other.
        assert_eq!(
            tree.check_read(t11, t20, &links),
            Err(ReadRefusal::NotAllowed {
                reader: t11,
                target: t20,
            })
        );
        assert_eq!(
            tree.readable_nodes(t10, &links),
            BTreeSet::from([main, r2, r3, t10, t11, t20])
        );

        // Rollup from t10: parent=r2 (excluded from link_recipients), informs_recipients=[r3], link_recipients=[r3, t20].
        assert_eq!(
            tree.rollup_targets(t10, &links),
            RollupTargets {
                parent: Some(r2),
                informs_recipients: vec![r3],
                link_recipients: vec![r3, t20],
            }
        );
        // Rollup from t20: parent=r3; relates_to Main does NOT produce a link recipient.
        assert_eq!(
            tree.rollup_targets(t20, &links),
            RollupTargets {
                parent: Some(r3),
                informs_recipients: Vec::new(),
                link_recipients: Vec::new(),
            }
        );
    }

    #[test]
    fn context_budget_prioritizes_orders_and_enforces_limits() {
        let mut linked = Vec::new();
        for i in 0..10 {
            let kind = match i {
                0..=2 => LinkKind::RelatesTo,
                3..=5 => LinkKind::Informs,
                _ => LinkKind::DependsOn,
            };
            linked.push(LinkedCardEntry {
                card: card(
                    100 + i,
                    &format!("Peer {i}"),
                    &format!("Summary {i}"),
                    10 + i,
                ),
                kind,
                note: (i == 9).then(|| "blocking".to_owned()),
            });
        }
        let recents: Vec<ContextMessage> = (1..=25)
            .map(|n| ContextMessage {
                author: "Owner".to_owned(),
                text: format!("Recent line {n}"),
            })
            .collect();

        let input = ContextInput {
            own_card: Some(card(10, "Thread", "Current task goal", 50)),
            parent_card: Some(card(1, "Main", "Top supervisor card", 40)),
            // Main matches parent here -> must not be duplicated!
            main_card: Some(card(1, "Main", "Top supervisor card", 40)),
            anchor_chain: vec![
                ContextMessage {
                    author: "Owner".to_owned(),
                    text: "Original thread question".to_owned(),
                },
                ContextMessage {
                    author: "Assistant".to_owned(),
                    text: "Anchor answer".to_owned(),
                },
            ],
            linked_cards: linked,
            recent_messages: recents,
        };

        let ctx = assemble_context(&input, &Budget::default());
        assert!(ctx.text.chars().count() <= DEFAULT_BUDGET_CHARS);
        assert_eq!(ctx.text.matches("Top supervisor card").count(), 1);
        // 8 linked cards fit: 4 DependsOn (rooms 109..=106) + 3 Informs (105..=103) + newest RelatesTo (102).
        assert_eq!(
            ctx.included_linked,
            vec![
                RoomId::new(109),
                RoomId::new(108),
                RoomId::new(107),
                RoomId::new(106),
                RoomId::new(105),
                RoomId::new(104),
                RoomId::new(103),
                RoomId::new(102),
            ]
        );
        assert_eq!(
            ctx.overflow_linked,
            vec![RoomId::new(101), RoomId::new(100)]
        );
        assert!(
            ctx.text
                .contains("Other linked nodes: Peer 1 [relates_to], Peer 0 [relates_to]")
        );
        assert_eq!(ctx.included_recents, MAX_RECENT_MESSAGES);
        // Oldest of the 20 recents is line 6, newest is line 25, rendered oldest-first.
        assert!(!ctx.text.contains("Recent line 5\n"));
        let pos6 = ctx.text.find("Recent line 6").unwrap();
        let pos25 = ctx.text.find("Recent line 25").unwrap();
        assert!(pos6 < pos25);

        // Tight budget with multi-byte UTF-8 still strictly fits without panicking.
        let utf8_input = ContextInput {
            own_card: Some(card(2, "Ü", &"🚀".repeat(500), 1)),
            parent_card: Some(card(1, "Main", &"é".repeat(500), 1)),
            ..ContextInput::default()
        };
        let tight = Budget {
            max_chars: 120,
            ..Budget::default()
        };
        let narrow = assemble_context(&utf8_input, &tight);
        assert!(narrow.text.chars().count() <= 120);
        assert_eq!(
            assemble_context(
                &input,
                &Budget {
                    max_chars: 0,
                    ..Budget::default()
                }
            )
            .text,
            ""
        );
    }
}
