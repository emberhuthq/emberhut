//! `taskStop`: the person stops a task's worker (`{ taskStop: <task id> }`), from the task's
//! page: its session stops, its run closes, and a task still marked working goes back to the
//! assistant's to do.

use opensecond_core::task::TaskId;
use serde_json::Value;

use super::{Action, ActionContext, ActionError, Body};

fn task_id(body: &Body, key: &str) -> Option<TaskId> {
    let Value::Number(id) = body.get(key)? else {
        return None;
    };
    id.as_i64()
        .or_else(|| {
            id.as_f64().filter(|n| n.fract() == 0.0).map(|n| {
                #[expect(clippy::cast_possible_truncation, reason = "a whole task id")]
                let id = n as i64;
                id
            })
        })
        .map(TaskId::new)
}

/// `{ taskStart: <id> }`: starts the task's worker now. A value that is not a number asks for
/// nothing.
#[derive(Clone, Copy, Debug)]
pub(super) struct TaskStart;

impl Action for TaskStart {
    fn key(&self) -> &'static str {
        "taskStart"
    }

    fn needs_device(&self) -> bool {
        true
    }

    async fn apply(&self, ctx: &ActionContext, body: &Body) -> Result<(), ActionError> {
        let Some(id) = task_id(body, "taskStart") else {
            return Ok(());
        };
        match ctx.app.tasks().start_worker(id).await {
            Ok(()) => Ok(()),
            Err(crate::services::tasks::TaskError::Refused(why)) => Err(ActionError::Refused(why)),
            Err(other) => Err(ActionError::failed(other)),
        }
    }
}

/// `{ taskStop: <id> }`: the task's worker stops. A value that is not a number asks for
/// nothing.
#[derive(Clone, Copy, Debug)]
pub(super) struct TaskStop;

impl Action for TaskStop {
    fn key(&self) -> &'static str {
        "taskStop"
    }

    async fn apply(&self, ctx: &ActionContext, body: &Body) -> Result<(), ActionError> {
        let Some(id) = task_id(body, "taskStop") else {
            return Ok(());
        };
        match ctx.app.tasks().stop_worker(id).await {
            Ok(()) => Ok(()),
            Err(crate::services::tasks::TaskError::Refused(why)) => Err(ActionError::Refused(why)),
            Err(other) => Err(ActionError::failed(other)),
        }
    }
}
