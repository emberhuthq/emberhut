//! A runner session's own task tools on the runner endpoint (`POST /mcp/runner`): `task_note`,
//! `task_ask` and `task_done`. The task is found as the plan tools find it
//! ([`super::task_plan::task_of`]): a session linked to tasks writes only theirs (the task may be
//! left out when it is one), and a call naming no linked session writes the task it names. Each
//! does what the worker endpoint's tool of the same name does, written as the assistant: a
//! runner session works for the assistant.

use opensecond_core::task::Who;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::task_plan::{TaskArg, task_of};
use super::workers::{self, WorkerAskArgs};
use super::{Tool, ToolContext, ToolError, ToolOutput};

/// `task_note`'s arguments on the runner endpoint.
#[derive(Clone, Debug, Deserialize, utoipa::ToSchema, garde::Validate)]
pub(crate) struct RunnerNoteArgs {
    /// The task: its number or key (T-12). Left out: the task you work on.
    #[garde(skip)]
    task: Option<TaskArg>,
    /// One plain line: what you did or found.
    #[garde(length(min = 1, max = 20_000))]
    text: String,
    /// What it produced: files on this machine or https links.
    #[garde(skip)]
    files: Option<Vec<String>>,
}

/// A line in the session's task's history.
#[derive(Clone, Copy, Debug)]
pub(crate) struct RunnerNote;

impl Tool for RunnerNote {
    type Args = RunnerNoteArgs;

    fn name(&self) -> &'static str {
        "task_note"
    }

    fn description(&self) -> &'static str {
        "Add one plain line to a task's history: what you did or found. files: what it produced \
         (files on this machine or https links). task: its number or key (T-12), left out for \
         the task you work on."
    }

    async fn call(&self, ctx: &ToolContext, a: RunnerNoteArgs) -> Result<ToolOutput, ToolError> {
        let task = task_of(ctx, a.task.as_ref(), true).await?;
        let tasks = ctx.app.tasks();
        tasks.note(task, Who::Assistant, &a.text, true).await?;
        let off = tasks
            .attach(task, a.files.as_deref().unwrap_or_default())
            .await?;
        Ok(ToolOutput::text(format!("Noted on {}.{off}", task.key())))
    }
}

/// `task_ask`'s arguments on the runner endpoint: the worker's, and the task.
#[derive(Clone, Debug, Serialize, Deserialize, utoipa::ToSchema, garde::Validate)]
pub(crate) struct RunnerAskArgs {
    /// The task: its number or key (T-12). Left out: the task you work on.
    #[garde(skip)]
    task: Option<TaskArg>,
    /// What the owner should do, short: the card's headline.
    #[garde(length(min = 1, max = 300))]
    action: String,
    /// Your advice and what the cards don't say.
    #[garde(length(min = 1))]
    question: String,
    /// The answers: 2-3 plain strings, or cards (label, title, summary, fields, badge, pick +
    /// why, then, files) to compare.
    #[garde(length(min = 1, max = 6))]
    #[schema(value_type = Vec<Object>)]
    options: Vec<Value>,
    /// Why now, a line.
    #[garde(length(max = 400))]
    context: Option<String>,
    /// approve, choose or do.
    #[garde(skip)]
    kind: Option<String>,
    /// 2-4 short bullets: only what they need to decide.
    #[garde(length(max = 4), inner(length(max = 160)))]
    brief: Option<Vec<String>>,
    /// Plain answers: one line per option, what happens if they pick it.
    #[garde(inner(length(max = 140)))]
    notes: Option<Vec<String>>,
    /// The index of the option you advise.
    #[garde(skip)]
    recommend: Option<usize>,
    /// What backs the decision.
    #[garde(skip)]
    files: Option<Vec<String>>,
    /// The ask the owner already has, re-checked.
    #[garde(skip)]
    same: Option<bool>,
    /// The day the owner really has to decide by.
    #[garde(skip)]
    decide_by: Option<String>,
    /// The exact message the owner would send, plain text.
    #[garde(skip)]
    draft: Option<String>,
    /// Where the draft goes (a chat's id).
    #[garde(skip)]
    chat: Option<String>,
    /// Only after this ask came back "covered, do it" and the owner's quoted words really
    /// don't cover it: why. Then it reaches them, and your reason is noted on the task.
    #[garde(length(max = 300))]
    not_covered: Option<String>,
}

/// The one decision the session's task needs.
#[derive(Clone, Copy, Debug)]
pub(crate) struct RunnerAsk;

impl Tool for RunnerAsk {
    type Args = RunnerAskArgs;

    fn name(&self) -> &'static str {
        "task_ask"
    }

    fn description(&self) -> &'static str {
        "Ask the owner the one decision your task needs; then end your turn and wait. Only when \
         they really have to act or decide: it puts the task under Needs you. action: what they \
         should do, short. context: why now. A real choice between things to compare: each \
         option a card; a yes/no: 2-3 plain strings. A message for them to send goes in draft, \
         with chat. The server checks the ask against the owner's words first: one they already \
         cover comes back \"Not asked: covered, do it\"; not_covered: why it truly isn't. task: \
         its number or key (T-12), left out for the task you work on."
    }

    async fn call(&self, ctx: &ToolContext, a: RunnerAskArgs) -> Result<ToolOutput, ToolError> {
        let task = task_of(ctx, a.task.as_ref(), true).await?;
        // The same fields as the worker's, the task left out.
        let mut fields = serde_json::to_value(&a).map_err(ToolError::failed)?;
        if let Value::Object(map) = &mut fields {
            map.remove("task");
        }
        let ask: WorkerAskArgs = serde_json::from_value(fields).map_err(ToolError::failed)?;
        workers::ask(ctx, task, Who::Assistant, &ask).await
    }
}

/// `task_done`'s arguments on the runner endpoint.
#[derive(Clone, Debug, Deserialize, utoipa::ToSchema, garde::Validate)]
pub(crate) struct RunnerDoneArgs {
    /// The task: its number or key (T-12). Left out: the task you work on.
    #[garde(skip)]
    task: Option<TaskArg>,
    /// A short plain summary of the result.
    #[garde(length(min = 1, max = 20_000))]
    summary: String,
}

/// The session's task is finished.
#[derive(Clone, Copy, Debug)]
pub(crate) struct RunnerDone;

impl Tool for RunnerDone {
    type Args = RunnerDoneArgs;

    fn name(&self) -> &'static str {
        "task_done"
    }

    fn description(&self) -> &'static str {
        "Your task is finished and needs nothing from the owner: a short plain summary of the \
         result goes to its history and it is done. task: its number or key (T-12), left out \
         for the task you work on."
    }

    async fn call(&self, ctx: &ToolContext, a: RunnerDoneArgs) -> Result<ToolOutput, ToolError> {
        let task = task_of(ctx, a.task.as_ref(), true).await?;
        ctx.app
            .tasks()
            .done(task, &a.summary, Who::Assistant)
            .await?;
        ctx.app
            .guard()
            .outward_ended(task)
            .await
            .map_err(ToolError::failed)?;
        Ok(ToolOutput::text(format!("{} is done.", task.key())))
    }
}
