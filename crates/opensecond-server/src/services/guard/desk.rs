//! The browser's and the Mac tools' seams on the server's own tasks and guard rails:
//! [`GuardDesk`] is their [`TaskDesk`] (a note, a "Needs you" line, a card and the owner's
//! choice on it, a file, an event for the assistant, all on the real task by its id, whatever
//! its project or parent), and [`GuardGate`] their [`StepGate`], the Go ahead model of
//! [`super::go_ahead`] (kept in the settings, answered by a tap or the owner's go in the chat).
//! [`GuardHeard`] hands every message of the owner's to [`Guard::answer_heard`].

use futures_util::future::BoxFuture;
use jiff::Timestamp;
use opensecond_core::RoomId;
use opensecond_core::event::NewEvent;
use opensecond_core::guard::go_ahead::is_choice;
use opensecond_core::task::ask::OptionIn;
use opensecond_core::task::{Owner, Status, TaskChange, TaskId, Who};

use super::Guard;
use super::go_ahead::{GateCard, GateResult};
use crate::services::browser::desk::{Card, Gated, NoteBy, Step, StepGate, TaskDesk};
use crate::services::tasks::AskInput;

/// The tasks, as the browser and the Mac tools reach them: the server's own.
#[derive(Clone, Debug)]
pub struct GuardDesk(pub Guard);

impl GuardDesk {
    /// Whether a Go ahead card is open on the task now.
    async fn gate_shown(&self, task: TaskId) -> bool {
        match self.0.gate_wait(task).await {
            Ok(Some(wait)) => self
                .0
                .card_open(task, Some(&wait.question))
                .await
                .unwrap_or(false),
            Ok(None) => false,
            Err(error) => {
                tracing::warn!(%error, "a task's pending Go ahead wasn't read");
                false
            }
        }
    }
}

fn warn_on<E: std::fmt::Display>(what: &'static str, result: Result<impl Sized, E>) {
    if let Err(error) = result {
        tracing::warn!(%error, "{what}");
    }
}

impl TaskDesk for GuardDesk {
    fn exists(&self, task: i64) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            match self.0.task(TaskId::new(task)).await {
                Ok(found) => found.is_some(),
                Err(error) => {
                    tracing::warn!(%error, "a task wasn't read");
                    false
                }
            }
        })
    }

    fn note(&self, task: i64, by: NoteBy, line: String) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let who = match by {
                NoteBy::Assistant => Who::Assistant,
                NoteBy::Worker => Who::Worker,
            };
            warn_on(
                "a browser line wasn't noted on its task",
                self.0
                    .inner
                    .tasks
                    .note(TaskId::new(task), who, &line, false)
                    .await,
            );
        })
    }

    fn set_action(&self, task: i64, action: Option<String>) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let id = TaskId::new(task);
            let tasks = &self.0.inner.tasks;
            match action {
                // A Go ahead card stays on top: the other line goes under it, in the history.
                Some(line) if self.gate_shown(id).await => warn_on(
                    "a Needs you line wasn't noted",
                    tasks
                        .note(
                            id,
                            Who::Assistant,
                            &format!("Also for the owner: {line}"),
                            false,
                        )
                        .await,
                ),
                Some(line) => {
                    let change = TaskChange {
                        action: Some(Some(line)),
                        status: Some(Status::Waiting),
                        ..TaskChange::default()
                    };
                    warn_on(
                        "a task's Needs you line wasn't set",
                        tasks.update(id, change, Who::Assistant, None).await,
                    );
                }
                None => {
                    if !self.gate_shown(id).await {
                        warn_on(
                            "a task's Needs you line wasn't cleared",
                            tasks
                                .update(
                                    id,
                                    TaskChange {
                                        action: Some(None),
                                        ..TaskChange::default()
                                    },
                                    Who::Assistant,
                                    None,
                                )
                                .await,
                        );
                    }
                }
            }
        })
    }

    fn clear_action(&self, task: i64, prefix: String) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let id = TaskId::new(task);
            let Ok(Some(t)) = self.0.task(id).await else {
                return;
            };
            // A card's ask is taken down only by its answer: this clears a hand-off's line.
            if t.decision.is_some() || !t.action.as_deref().is_some_and(|a| a.starts_with(&prefix))
            {
                return;
            }
            let status = if t.status != Status::Waiting {
                None
            } else if t.owner == Owner::Assistant {
                Some(Status::Working)
            } else {
                Some(Status::Todo)
            };
            let change = TaskChange {
                action: Some(None),
                status,
                ..TaskChange::default()
            };
            warn_on(
                "a task's Needs you line wasn't cleared",
                self.0
                    .inner
                    .tasks
                    .update(id, change, Who::Assistant, None)
                    .await,
            );
        })
    }

    fn ask(&self, task: i64, card: Card) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let input = AskInput {
                question: card.question,
                options: card.options.into_iter().map(OptionIn::Plain).collect(),
                action: Some(card.action).filter(|a| !a.is_empty()),
                kind: Some(card.kind.to_owned()),
                brief: Some(card.brief).filter(|b| !b.is_empty()),
                ..AskInput::default()
            };
            warn_on(
                "the owner wasn't asked on the task",
                self.0
                    .inner
                    .tasks
                    .ask(TaskId::new(task), input, Who::Assistant)
                    .await,
            );
        })
    }

    fn chose_since(&self, task: i64, at: Timestamp) -> BoxFuture<'_, Option<String>> {
        Box::pin(async move {
            let history = match self.0.inner.tasks.history_of(TaskId::new(task)).await {
                Ok(history) => history,
                Err(error) => {
                    tracing::warn!(%error, "a task's history wasn't read");
                    return None;
                }
            };
            history
                .into_iter()
                .find(|h| h.who == Who::Person && h.at > at && is_choice(&h.text))
                .and_then(|h| h.text.strip_prefix("Chose: ").map(str::to_owned))
        })
    }

    fn attach(&self, task: i64, path: String, _title: String) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            warn_on(
                "a browser file wasn't attached to its task",
                self.0.inner.tasks.attach(TaskId::new(task), &[path]).await,
            );
        })
    }

    fn wake(&self, kind: &'static str, text: String, task: Option<i64>) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let room = match task {
                Some(id) => self.0.room_of(TaskId::new(id)).await,
                None => RoomId::MAIN,
            };
            let now = self.0.now();
            warn_on(
                "the assistant wasn't told",
                self.0
                    .inner
                    .events
                    .add(NewEvent::new(room, kind, text), now)
                    .await,
            );
        })
    }

    fn wake_task(&self, task: i64, text: String) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            match self
                .0
                .inner
                .tasks
                .wake_worker(TaskId::new(task), &text)
                .await
            {
                Ok(woke) => woke,
                Err(error) => {
                    tracing::warn!(%error, task, "a task's worker was not woken");
                    false
                }
            }
        })
    }
}

/// The final-step gate of the browser and the Mac tools: [`Guard::step_gate`],
/// [`Guard::plan_job`] and the job's grant.
#[derive(Clone, Debug)]
pub struct GuardGate(pub Guard);

impl StepGate for GuardGate {
    fn step(&self, step: Step) -> BoxFuture<'_, Gated> {
        Box::pin(async move {
            let card = GateCard {
                question: step.question,
                action: step.action,
                brief: step.brief,
            };
            let composed = step.composed.unwrap_or_default();
            match self
                .0
                .step_gate(
                    TaskId::new(step.task),
                    &step.what,
                    &step.page,
                    &card,
                    &composed,
                )
                .await
            {
                Ok(GateResult::By(by)) => Gated::Through(by),
                Ok(GateResult::Text(text)) => Gated::Wait(text),
                Err(error) => Gated::Wait(format!(
                    "The owner's OK couldn't be checked ({error}): \"{}\" was not done. Try it \
                     again in a moment.",
                    step.what
                )),
            }
        })
    }

    fn plan(&self, task: i64, job: String, steps: Vec<String>) -> BoxFuture<'_, String> {
        Box::pin(async move {
            self.0
                .plan_job(TaskId::new(task), &job, &steps)
                .await
                .unwrap_or_else(|error| format!("Not planned: {error}"))
        })
    }

    fn job_grant(&self, task: i64) -> BoxFuture<'_, Option<String>> {
        Box::pin(async move {
            self.0
                .job_grant(TaskId::new(task))
                .await
                .unwrap_or_else(|error| {
                    tracing::warn!(%error, "a job's grant wasn't read");
                    None
                })
        })
    }
}

/// Hears each of the owner's messages for the guard rails: their clear go answers the Go ahead
/// card it's about ([`Guard::answer_heard`]).
#[derive(Clone, Debug)]
pub struct GuardHeard(pub Guard);

impl crate::services::talk::OwnerHeard for GuardHeard {
    fn heard(&self, room: RoomId) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            match self.0.answer_heard(room).await {
                Ok(tasks) if !tasks.is_empty() => {
                    tracing::info!(%room, count = tasks.len(), "the owner's go answered Go ahead cards");
                }
                Ok(_) => {}
                Err(error) => tracing::warn!(%error, "the owner's go wasn't heard"),
            }
        })
    }
}
