//! One conversation tree across Main, top-level rooms, and task threads (ADR 0038).
//!
//! Every room and task thread is a node in a single rooted tree at [`RoomId::MAIN`]:
//! - [`RoomId::MAIN`] has no parent and is never a task thread.
//! - Top-level rooms (`task` is `None`) sit under Main (or another non-thread room).
//! - Task threads (`task` is `Some`) branch from a room or a parent thread in the same tree,
//!   never from a thread of another room's tree and never forming a cycle.

use std::collections::{BTreeMap, BTreeSet};

use crate::ids::{MessageId, RoomId};
use crate::room::Room;
use crate::task::TaskId;

/// Maximum nesting depth below [`RoomId::MAIN`] before rejecting deeper branching.
pub const MAX_TREE_DEPTH: usize = 16;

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
}
