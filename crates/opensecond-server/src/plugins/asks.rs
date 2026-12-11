//! The kernel's [`AskResolver`] for plugins holding `Capability::ResolveAsks`: the asks waiting
//! on the person, read from the task store, and withdrawal of a settled one through
//! [`TaskService::withdraw_ask`], the same command a program runs.

use futures_util::future::BoxFuture;
use opensecond_api as api;
use opensecond_core::task::{Status, TaskId};
use opensecond_db::TaskStore;
use opensecond_plugin_sdk::{AskResolver, PluginError, TaskClosed, WaitingAsk};

use crate::services::tasks::TaskService;

/// [`AskResolver`] over the task store and service.
#[derive(Clone, Debug)]
pub struct KernelAskResolver {
    store: TaskStore,
    tasks: TaskService,
}

impl KernelAskResolver {
    /// Reads asks from `store` and withdraws them through `tasks`.
    #[must_use]
    pub const fn new(store: TaskStore, tasks: TaskService) -> Self {
        Self { store, tasks }
    }
}

fn storage(err: impl std::fmt::Display) -> PluginError {
    PluginError::Storage(err.to_string())
}

impl AskResolver for KernelAskResolver {
    fn waiting_asks(&self) -> BoxFuture<'_, Result<Vec<WaitingAsk>, PluginError>> {
        Box::pin(async move {
            let asking = self.store.asking().await.map_err(storage)?;
            Ok(asking
                .into_iter()
                .map(|task| {
                    let decision: Option<api::tasks::Decision> = task
                        .decision
                        .as_deref()
                        .and_then(|d| serde_json::from_str(d).ok());
                    let asked_at = decision
                        .as_ref()
                        .and_then(|d| d.asked.as_ref())
                        .and_then(|at| at.as_str().parse::<jiff::Timestamp>().ok())
                        .unwrap_or(task.updated);
                    let (question, brief) = decision.map_or_else(
                        || (String::new(), Vec::new()),
                        |d| (d.question, d.brief.unwrap_or_default()),
                    );
                    WaitingAsk {
                        task_id: task.id,
                        title: task.title,
                        question,
                        action: task.action,
                        brief,
                        asked_at,
                    }
                })
                .collect())
        })
    }

    fn closed(&self, id: TaskId) -> BoxFuture<'_, Result<Option<TaskClosed>, PluginError>> {
        Box::pin(async move {
            let task = self.store.get(id).await.map_err(storage)?;
            Ok(task.and_then(|t| {
                matches!(t.status, Status::Done | Status::Canceled).then(|| TaskClosed {
                    status: t.status,
                    at: t.done_at.unwrap_or(t.updated),
                })
            }))
        })
    }

    fn withdraw_ask(&self, id: TaskId, note: String) -> BoxFuture<'_, Result<bool, PluginError>> {
        Box::pin(async move {
            self.tasks
                .withdraw_ask(id, Some(&note))
                .await
                .map_err(|err| PluginError::HookFailed(err.to_string()))
        })
    }
}
