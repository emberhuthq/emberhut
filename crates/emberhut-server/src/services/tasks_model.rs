//! The tasks' model (`/api/tasks-model`): what the runners' coding sessions run on when neither
//! the session nor its task names a model, kept as a setting apart from the ember's
//! ([`crate::services::ember_model`]), and read each time a session is opened, so a change
//! applies to the next session with no restart.
//!
//! The models that can be chosen are the ember's (Claude's, and Gemini's when the server has an
//! ACP agent) and Gemini Neon, which a runner runs on its own ACP agent (`agy acp`) with no
//! Claude account. A Gemini default on a runner with no ACP agent opens the session on the
//! runner's own default instead ([`crate::services::runners::RunnerService::start_work`]).

use emberhut_api::ember_model::{ModelChoice, ModelOption, Provider};
use emberhut_api::tasks_model::{TasksModel, TasksModelChange};
use emberhut_db::{DbError, SettingKey, SettingStore};

use crate::services::ember_model::{EmberModels, ModelError, label_of};

/// The default, shared with the server's own workers: a task with no model of its own runs on it.
pub const KEY: SettingKey<ModelChoice> = SettingKey::new("tasksModel");

/// The Gemini model offered for tasks when the server lists none of its own.
const GEMINI_NEON: &str = "gemini-pro-orchestrator-neon";

/// What the default reads as when there is none.
pub const RUNNER_DEFAULT: &str = "Each runner's default";

/// The default itself, read where sessions are opened.
#[derive(Clone, Debug)]
pub struct TasksDefault {
    settings: SettingStore,
}

impl TasksDefault {
    /// The default kept in `settings`.
    #[must_use]
    pub const fn new(settings: SettingStore) -> Self {
        Self { settings }
    }

    /// The default, when one was chosen.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings could not be read.
    pub async fn get(&self) -> Result<Option<ModelChoice>, DbError> {
        self.settings.get(&KEY).await
    }

    /// The model a session opens on: `asked` (the session's or its task's), else the default's.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings could not be read.
    pub async fn model_for(&self, asked: Option<&str>) -> Result<Option<String>, DbError> {
        if let Some(asked) = asked.filter(|asked| !asked.is_empty()) {
            return Ok(Some(asked.to_owned()));
        }
        Ok(self.get().await?.map(|choice| choice.model))
    }
}

/// The tasks' model as the apps read and change it.
#[derive(Clone, Debug)]
pub struct TasksModels {
    default: TasksDefault,
    ember: EmberModels,
}

impl TasksModels {
    /// The setting in `default`, offering `ember`'s models (and Gemini Neon).
    #[must_use]
    pub const fn new(default: TasksDefault, ember: EmberModels) -> Self {
        Self { default, ember }
    }

    /// The models that can be chosen: the ember's, then Gemini Neon when they have no Gemini
    /// model. Each runs on the runners' own accounts or agent, so each can be chosen whatever
    /// the server's own accounts' state.
    #[must_use]
    pub fn options(&self) -> Vec<ModelOption> {
        let mut options: Vec<ModelOption> = self
            .ember
            .options()
            .into_iter()
            .map(|option| ModelOption {
                accounts: Vec::new(),
                available: true,
                why: None,
                ..option
            })
            .collect();
        if !options.iter().any(|o| o.provider == Provider::Gemini) {
            options.push(ModelOption {
                provider: Provider::Gemini,
                model: GEMINI_NEON.to_owned(),
                label: label_of(GEMINI_NEON),
                accounts: Vec::new(),
                available: true,
                why: None,
            });
        }
        options
    }

    fn label(&self, choice: &ModelChoice) -> String {
        self.options()
            .into_iter()
            .find(|o| o.provider == choice.provider && o.model == choice.model)
            .map_or_else(|| label_of(&choice.model), |o| o.label)
    }

    /// The default and the options.
    ///
    /// # Errors
    ///
    /// [`ModelError::Database`] when the settings could not be read.
    pub async fn view(&self) -> Result<TasksModel, ModelError> {
        let default = self.default.get().await?;
        Ok(TasksModel {
            label: default
                .as_ref()
                .map_or_else(|| RUNNER_DEFAULT.to_owned(), |choice| self.label(choice)),
            default,
            options: self.options(),
        })
    }

    /// Makes `change`: a new default, or none (each runner's own).
    ///
    /// # Errors
    ///
    /// [`ModelError::Unknown`] for a model that isn't an option; [`ModelError::Database`].
    pub async fn set(&self, change: &TasksModelChange) -> Result<TasksModel, ModelError> {
        match &change.choice {
            Some(choice) => {
                let known = self
                    .options()
                    .iter()
                    .any(|o| o.provider == choice.provider && o.model == choice.model);
                if !known {
                    return Err(ModelError::Unknown(choice.model.clone()));
                }
                let kept = ModelChoice {
                    account: None,
                    ..choice.clone()
                };
                self.default.settings.set(&KEY, &kept).await?;
            }
            None => {
                self.default.settings.remove(&KEY).await?;
            }
        }
        self.view().await
    }
}
