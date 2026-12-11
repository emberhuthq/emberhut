//! Atomic creation of tasks alongside their task thread rooms (`BEGIN IMMEDIATE`).

use jiff::Timestamp;
use opensecond_core::message::Author;
use opensecond_core::room::Room;
use opensecond_core::task::{Owner, ProjectId, Status, Task, TaskId, TaskRefusal, Who};
use opensecond_core::tree::TreeRefusal;
use opensecond_core::{MessageId, RoomId};
use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveModelTrait, ActiveValue::Set, EntityTrait, IntoActiveModel};

use super::{NewTask, TaskStore, TaskStoreError, create, find, note};
use crate::begin_write;
use crate::entity::{family_room, link, message, room};
use crate::rooms::{NewThreadRoom, insert_thread, thread_of_task};
use crate::time::millis;

/// Specification for creating a task's thread room in the same `BEGIN IMMEDIATE` transaction as
/// the task.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewTaskThread {
    /// The parent room or parent task thread this thread branches from.
    pub parent: RoomId,
    /// The anchor message inside `parent`, if anchored to a message.
    pub anchor: Option<MessageId>,
    /// Thread room name; falls back to the task's title when `None`.
    pub name: Option<String>,
}

/// Parameters for promoting an existing direct runner session into a tracked task and thread.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrackedSessionTask {
    /// The room the user picked to anchor the thread inside.
    pub room: RoomId,
    /// Title for the task (and its thread room).
    pub title: String,
    /// Event text written to `room` as the anchor message (`"Started from a session on <hut>"`).
    pub anchor_text: String,
    /// Runner machine hosting the session.
    pub machine: String,
    /// Existing runner session id (`r-...`).
    pub session: String,
    /// An already-linked unthreaded task to promote instead of creating a duplicate task.
    pub existing_task: Option<TaskId>,
}

/// Result of [`TaskStore::create_tracked_session_task`].
#[derive(Clone, Debug, PartialEq)]
pub struct TrackedSessionCreated {
    /// The task linked to the session.
    pub task: Task,
    /// The newly created task thread room.
    pub room: Room,
    /// The anchor event message inserted in the chosen room.
    pub anchor: MessageId,
    /// Whether an existing auto-created session task was reused.
    pub reused_task: bool,
}

impl TaskStore {
    /// Creates a task and, when `new.thread` is set (or the task is a non-finding subtask of a
    /// parent task that already has a thread room), creates its task thread room in the same
    /// `BEGIN IMMEDIATE` transaction.
    ///
    /// # Errors
    ///
    /// Returns [`TaskStoreError::Refused`] for task-rule violations, [`TaskStoreError::Tree`] for
    /// room-tree invariant violations (rolling back the entire transaction), or
    /// [`TaskStoreError::Db`] for SQLite errors.
    pub async fn create_with_thread(
        &self,
        mut new: NewTask,
        by: Who,
        now: Timestamp,
    ) -> Result<(Task, Option<Room>), TaskStoreError> {
        let requested_thread = new.thread.take();
        let txn = begin_write(&self.conn).await?;
        let task = create(&txn, new, by, now).await?;

        let parent_task_thread = match task.parent {
            Some(parent_id) => thread_of_task(&txn, parent_id).await?,
            None => None,
        };

        let thread_spec = if let Some(spec) = requested_thread {
            Some(spec)
        } else if !task.finding
            && let Some(parent_thread) = parent_task_thread
        {
            Some(NewTaskThread {
                parent: parent_thread,
                anchor: None,
                name: Some(task.title.clone()),
            })
        } else {
            None
        };

        let thread_room = match thread_spec {
            Some(spec) => Some(
                insert_thread(
                    &txn,
                    &NewThreadRoom {
                        parent: spec.parent,
                        task: task.id,
                        anchor: spec.anchor,
                        name: spec.name.unwrap_or_else(|| task.title.clone()),
                        project: task.pid,
                    },
                    parent_task_thread,
                    now,
                )
                .await?,
            ),
            None => None,
        };

        txn.commit().await?;
        Ok((task, thread_room))
    }

    /// Atomically creates (or reuses) a tracked task for an existing direct runner session,
    /// writes the anchor event message into `new.room`, links the session, and creates the task
    /// thread room in one `BEGIN IMMEDIATE` transaction.
    ///
    /// # Errors
    ///
    /// Returns [`TaskStoreError::Tree`] when `new.room` is missing, is a family room, or the task
    /// already has a thread room; [`TaskStoreError::Refused`] for invalid task state; or
    /// [`TaskStoreError::Db`] on SQLite failures.
    pub async fn create_tracked_session_task(
        &self,
        new: TrackedSessionTask,
        now: Timestamp,
    ) -> Result<TrackedSessionCreated, TaskStoreError> {
        let txn = begin_write(&self.conn).await?;
        let Some(target_room) = room::Entity::find_by_id(new.room.get()).one(&txn).await? else {
            return Err(TreeRefusal::MissingParent(new.room).into());
        };
        if family_room::Entity::find_by_id(new.room.get())
            .one(&txn)
            .await?
            .is_some()
        {
            return Err(TreeRefusal::FamilyRoom(new.room).into());
        }
        if let Some(existing) = new.existing_task
            && let Some(existing_room) = thread_of_task(&txn, existing).await?
        {
            return Err(TreeRefusal::TaskAlreadyHasThread {
                task: existing,
                room: existing_room,
            }
            .into());
        }

        let anchor_row = message::ActiveModel {
            room_id: Set(new.room.get()),
            author: Set(Author::Event.into()),
            text: Set(new.anchor_text.clone()),
            created_at: Set(millis(now)),
            reply_to_id: Set(None),
            ..Default::default()
        }
        .insert(&txn)
        .await?;
        let anchor = MessageId::new(anchor_row.id);

        let parent_task = target_room.task.map(TaskId::new);
        let parent_task_thread = parent_task.map(|_| new.room);
        let (task, reused_task) = ensure_tracked_session_task(
            &txn,
            &new,
            target_room.project_id.map(ProjectId::new),
            parent_task,
            now,
        )
        .await?;

        link::Entity::insert(link::ActiveModel {
            issue: Set(task.id.get()),
            kind: Set("thread".to_owned()),
            reference: Set(new.session.clone()),
            machine: Set(Some(new.machine.clone())),
        })
        .on_conflict(
            OnConflict::columns([
                link::Column::Issue,
                link::Column::Kind,
                link::Column::Reference,
            ])
            .update_column(link::Column::Machine)
            .to_owned(),
        )
        .exec(&txn)
        .await?;

        let thread_room = insert_thread(
            &txn,
            &NewThreadRoom {
                parent: new.room,
                task: task.id,
                anchor: Some(anchor),
                name: task.title.clone(),
                project: task.pid,
            },
            parent_task_thread,
            now,
        )
        .await?;

        txn.commit().await?;
        Ok(TrackedSessionCreated {
            task,
            room: thread_room,
            anchor,
            reused_task,
        })
    }
}

async fn ensure_tracked_session_task(
    txn: &sea_orm::DatabaseTransaction,
    new: &TrackedSessionTask,
    room_project: Option<ProjectId>,
    parent_task: Option<TaskId>,
    now: Timestamp,
) -> Result<(Task, bool), TaskStoreError> {
    if let Some(existing_id) = new.existing_task {
        let existing_row = crate::entity::issue::Entity::find_by_id(existing_id.get())
            .one(txn)
            .await?
            .ok_or(TaskRefusal::NoTask(existing_id))?;
        let mut active = existing_row.clone().into_active_model();
        let mut changed = false;
        if existing_row.pid.is_none()
            && let Some(pid) = room_project
        {
            active.pid = Set(Some(pid.get()));
            changed = true;
        }
        let title = new.title.trim();
        if !title.is_empty() && existing_row.title != title {
            active.title = Set(title.to_owned());
            changed = true;
        }
        if existing_row.made_for_session.is_none() {
            active.made_for_session = Set(Some(new.session.clone()));
            changed = true;
        }
        if changed {
            active.updated = Set(millis(now));
            active.update(txn).await?;
        }
        note(txn, existing_id, Who::Person, &new.anchor_text, now).await?;
        let updated = find(txn, existing_id)
            .await?
            .ok_or(TaskRefusal::NoTask(existing_id))?;
        return Ok((updated, true));
    }

    let created = create(
        txn,
        NewTask {
            title: new.title.clone(),
            owner: Some(Owner::Person),
            pid: room_project,
            parent: parent_task,
            ..NewTask::default()
        },
        Who::Person,
        now,
    )
    .await?;
    let row = crate::entity::issue::Entity::find_by_id(created.id.get())
        .one(txn)
        .await?
        .ok_or(TaskRefusal::NoTask(created.id))?;
    let mut active = row.into_active_model();
    active.status = Set(Status::Working.as_str().to_owned());
    active.made_for_session = Set(Some(new.session.clone()));
    active.updated = Set(millis(now));
    active.update(txn).await?;
    note(txn, created.id, Who::Person, &new.anchor_text, now).await?;
    let updated = find(txn, created.id)
        .await?
        .ok_or(TaskRefusal::NoTask(created.id))?;
    Ok((updated, false))
}
