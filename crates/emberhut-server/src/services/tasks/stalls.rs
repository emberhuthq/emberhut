//! Stalled tasks wake their assistant, once per stall. A task is stalled when it is marked
//! working with nothing run on it for the server's stall time (its last turn ended saying it
//! works on, or nothing at all is going on): `emberhut-core`'s [`live::stall_began`] says when
//! the stall began. The tasks' tick tells whoever the task is for (the owner's assistant in
//! Main, an agent in its own room) with the task, how long nothing has run, its last turn's
//! session and status line, and what can be done ([`live::stall_news`]).
//!
//! Only the assistant's own work wakes it ([`live::wakes_on_stall`]): not the person's to do,
//! tracked work, a finding, or work a unit or a watch does.
//!
//! Once per stall: the event's key is the task and its last ended run, so it is told again only
//! after something has run on the task and stalled once more. A stall that began before this
//! process first looked (a restart, or the server's first start with plans) is recorded as
//! already told, an event kept but read, so a restart doesn't wake the assistant for every task
//! that stalled while the server was down or had been told already.

use emberhut_core::task::live::{self, RunKind};
use emberhut_core::task::{Status, Task};

use super::{TaskError, TaskService};

/// The kind of a stalled task's event.
const STALLED: &str = "stalled";

impl TaskService {
    /// Wakes the assistant for each task whose stall began since the last look, once per stall,
    /// on a server that keeps plans (the tasks' tick); records the stalls that began before
    /// this process first looked as told, without waking anyone. How many were told now.
    ///
    /// # Errors
    ///
    /// [`TaskError::Db`].
    pub async fn wake_stalled(&self) -> Result<usize, TaskError> {
        let Some(after) = self.stall_after else {
            return Ok(0);
        };
        let now = self.now();
        let from = *self.stalls_from.get_or_init(|| now);
        let working: Vec<Task> = self
            .tasks
            .open()
            .await?
            .into_iter()
            .filter(|task| task.status == Status::Working && live::wakes_on_stall(task))
            .collect();
        let lives = self.lives(&working).await?;
        let mut told = 0;
        for task in &working {
            let Some((live, last)) = lives.get(&task.id) else {
                continue;
            };
            let Some(began) = live::stall_began(live, after) else {
                continue;
            };
            if began > now {
                continue;
            }
            let key = format!(
                "{STALLED}:{}:{}",
                task.id.get(),
                last.as_ref().map_or(0, |run| run.id.get())
            );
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
            let before = began < from;
            let minutes = idle.as_mins();
            let now_told = self
                .tell_about_as(
                    task,
                    STALLED,
                    text,
                    &format!(
                        "is stalled: nothing has run on it for {minutes} minutes (carry it on, \
                         or close it)"
                    ),
                    Some(key),
                    before,
                )
                .await?;
            if now_told && !before {
                tracing::info!(task = %task.key(), minutes, "a stalled task woke its assistant");
                told += 1;
            }
        }
        Ok(told)
    }
}
