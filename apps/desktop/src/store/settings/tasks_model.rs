//! The tasks' model (`/api/tasks-model`): what the runners' coding sessions run on when neither
//! the session nor its task names a model (none: each runner's own default). Fetched when
//! Your ember's page, a task's page or the new-session sheet opens; a choice shows at once and
//! one the server refuses goes back, with the server's reason.

use std::sync::Arc;

use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};
use emberhut_api::ember_model::{ModelChoice, ModelOption};
use emberhut_api::tasks_model::{TasksModel, TasksModelChange};

/// The page as last fetched, whether a fetch is on its way, and why the last one or the last
/// change failed.
#[derive(Debug, Default)]
pub(crate) struct TasksModels {
    page: Option<TasksModel>,
    loading: bool,
    problem: Option<String>,
}

/// An option's name, or the model's id when it isn't one of `options`.
#[must_use]
pub(crate) fn label_in(options: &[ModelOption], model: &str) -> String {
    options
        .iter()
        .find(|option| option.model == model)
        .map_or_else(|| model.to_owned(), |option| option.label.clone())
}

/// Whether `model` runs on a runner's ACP agent (Gemini's) rather than Claude Code.
#[must_use]
pub(crate) fn on_acp(model: &str) -> bool {
    model.starts_with("gemini-")
}

/// `page` with `choice` as its default, as the server would answer.
fn with_default(page: &TasksModel, choice: Option<ModelChoice>) -> TasksModel {
    let label = choice.as_ref().map_or_else(
        || "Each runner's default".to_owned(),
        |choice| label_in(&page.options, &choice.model),
    );
    TasksModel {
        default: choice,
        label,
        options: page.options.clone(),
    }
}

/// Why the page couldn't be read.
fn read_problem(error: &Error) -> String {
    match error {
        Error::Unreachable(_) => "Can't reach the server".to_owned(),
        Error::Refused {
            status: Some(404), ..
        } => "The server is on older code: choosing the tasks' model comes with its next update"
            .to_owned(),
        other => other
            .server_message()
            .map_or_else(|| "Couldn't read the models".to_owned(), str::to_owned),
    }
}

impl Store {
    /// The tasks' model, as last fetched (or just chosen).
    #[must_use]
    pub(crate) fn tasks_model(&self) -> Option<&TasksModel> {
        self.settings.tasks_models.page.as_ref()
    }

    /// Why the last fetch or change of the tasks' model failed.
    #[must_use]
    pub(crate) fn tasks_model_problem(&self) -> Option<&str> {
        self.settings.tasks_models.problem.as_deref()
    }

    /// Fetches the tasks' model, unless a fetch is on its way.
    pub(crate) fn load_tasks_model(&mut self, cx: &mut Context<'_, Self>) {
        let models = &mut self.settings.tasks_models;
        if models.loading {
            return;
        }
        models.loading = true;
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let page = cx
                .background_spawn(async move { backend.tasks_model() })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let models = &mut store.settings.tasks_models;
                models.loading = false;
                match page {
                    Ok(page) => {
                        models.page = Some(page);
                        models.problem = None;
                    }
                    Err(error) => models.problem = Some(read_problem(&error)),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Chooses the tasks' model (`None`: each runner's own default): shown at once, then saved;
    /// a change the server refuses goes back, with its reason.
    pub(crate) fn choose_tasks_model(
        &mut self,
        choice: Option<ModelChoice>,
        cx: &mut Context<'_, Self>,
    ) {
        let models = &mut self.settings.tasks_models;
        let before = models.page.clone();
        if let Some(page) = &before {
            models.page = Some(with_default(page, choice.clone()));
        }
        models.problem = None;
        let change = TasksModelChange { choice };
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let done = cx
                .background_spawn(async move { backend.set_tasks_model(&change) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let models = &mut store.settings.tasks_models;
                match done {
                    Ok(page) => models.page = Some(page),
                    Err(error) => {
                        models.page = before;
                        let why = error
                            .server_message()
                            .map_or_else(|| error.to_string(), str::to_owned);
                        models.problem = Some(format!("Not changed: {why}"));
                    }
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use emberhut_api::ember_model::Provider;

    use super::*;

    fn page() -> TasksModel {
        TasksModel {
            default: None,
            label: "Each runner's default".to_owned(),
            options: vec![ModelOption {
                provider: Provider::Gemini,
                model: "gemini-pro-orchestrator-neon".to_owned(),
                label: "Gemini Neon".to_owned(),
                accounts: Vec::new(),
                available: true,
                why: None,
            }],
        }
    }

    #[test]
    fn a_choice_is_named_from_the_options() {
        let neon = ModelChoice {
            provider: Provider::Gemini,
            model: "gemini-pro-orchestrator-neon".to_owned(),
            account: None,
        };
        let chosen = with_default(&page(), Some(neon));
        assert_eq!(chosen.label, "Gemini Neon");
        assert_eq!(with_default(&chosen, None).label, "Each runner's default");
        assert_eq!(label_in(&page().options, "claude-next"), "claude-next");
        assert!(on_acp("gemini-4-neon") && !on_acp("claude-opus-5-5"));
    }

    #[test]
    fn an_older_server_says_so() {
        let older = Error::Refused {
            status: Some(404),
            message: None,
        };
        assert!(read_problem(&older).starts_with("The server is on older code"));
    }
}
