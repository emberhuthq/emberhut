//! Stalled tasks wake their assistant, once per stall. A task is stalled when it is marked
//! working with nothing run on it for the server's stall time (its last turn ended saying it
//! works on, or nothing at all is going on): `opensecond-core`'s [`live::stall_began`] says when
//! the stall began. The tasks' tick tells whoever the task is for (the owner's assistant in
//! Main, an agent in its own room) with the task, how long nothing has run, its last turn's
//! session and status line, and what can be done ([`live::stall_news`]).
//!
//! Only the assistant's own work wakes it ([`live::wakes_on_stall`]): not the person's to do,
//! a finding, or work a unit or a watch does; tracked work only once a runner session's turn
//! ended on it (the safety net for a session's end whose wake was missed, a restart between
//! them: the task is not left open for good).
//!
//! Once per stall: the event's key is the task and its last ended run, so it is told again only
//! after something has run on the task and stalled once more. The stall clock starts at the
//! later of that run's end and the assistant's last change to the task (its own or its
//! sessions', not the server's bookkeeping): a change runs the clock again, but the key stays,
//! so it doesn't wake the assistant twice. At this process's first look (its first tick, at
//! start-up), the stalls there are are recorded as already told (`stalled-told`, an event kept
//! but read), so a restart, or the server's first start with plans, doesn't wake the assistant
//! for every task that stalled while the server was down or had been told already; any stall
//! after that first look wakes it, however long ago its clock started (a parked task back, an
//! ask answered with nothing run).

use opensecond_core::task::live::{self, RunKind};
use opensecond_core::task::{Status, Task, TaskId};

use super::{TaskError, TaskService};

/// The kind of the event that wakes the assistant for a stalled task.
pub(super) const STALLED: &str = "stalled";

/// The kind of a stall recorded as told at the first look, waking no one.
const STALLED_TOLD: &str = "stalled-told";

/// The key of the stall of `task` whose last ended run is `last`: one per stall.
pub(super) fn stall_key(task: TaskId, last: Option<&live::Run>) -> String {
    format!(
        "{STALLED}:{}:{}",
        task.get(),
        last.map_or(0, |run| run.id.get())
    )
}

impl TaskService {
    /// Wakes the assistant for each task whose stall began, once per stall, on a server that
    /// keeps plans (the tasks' tick); at this process's first look, records the stalls there
    /// are as told, without waking anyone. How many were told now.
    ///
    /// # Errors
    ///
    /// [`TaskError::Db`].
    pub async fn wake_stalled(&self) -> Result<usize, TaskError> {
        let Some(after) = self.stall_after else {
            return Ok(0);
        };
        let now = self.now();
        let first = !self
            .looked_at_stalls
            .load(std::sync::atomic::Ordering::Acquire);
        let working: Vec<Task> = self
            .tasks
            .open()
            .await?
            .into_iter()
            // Whether it wakes is known only with its last run: pass every task that may.
            .filter(|task| {
                task.status == Status::Working && (live::wakes_on_stall(task, None) || task.tracked)
            })
            .collect();
        let family = self.tasks.family().await?;
        let lives = self.lives(&working, &family).await?;
        let mut told = 0;
        for task in &working {
            let Some((live, last)) = lives.get(&task.id) else {
                continue;
            };
            if !live::wakes_on_stall(task, last.as_ref()) {
                continue;
            }
            let Some(began) = live::stall_began(live, after) else {
                continue;
            };
            if began > now {
                continue;
            }
            let key = stall_key(task.id, last.as_ref());
            if self.events.exists(&key).await? {
                continue;
            }
            let session_title = match last {
                Some(run) if run.kind == RunKind::Thread => self
                    .threads
                    .get(&run.machine, &run.thread)
                    .await?
                    .map(|record| record.title),
                _ => None,
            };
            let idle = now.duration_since(live.since.unwrap_or(now));
            let text = live::stall_news(task, last.as_ref(), session_title.as_deref(), idle);
            let minutes = idle.as_mins();
            let now_told = self
                .tell_about_as(
                    task,
                    if first { STALLED_TOLD } else { STALLED },
                    text,
                    &format!(
                        "is stalled: nothing has run on it for {minutes} minutes (carry it on, \
                         or close it)"
                    ),
                    Some(key),
                    first,
                )
                .await?;
            if now_told && !first {
                tracing::info!(task = %task.key(), minutes, "a stalled task woke its assistant");
                told += 1;
            }
        }
        self.looked_at_stalls
            .store(true, std::sync::atomic::Ordering::Release);
        Ok(told)
    }
}
