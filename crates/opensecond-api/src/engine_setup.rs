//! Guided engine setup: a device that can't run a model yet (Gemini's CLI or Claude Code
//! missing, or Claude not signed in) gets it installed, configured and checked from the apps,
//! with no terminal. `POST /api/runners/{machine}/setup-engine` starts a job,
//! `GET /api/runners/{machine}/setup-engine/{jobId}` follows its steps.
//!
//! The apps also forward their sign-in for Ember Lite, which guided setup and Focus ask:
//! `PUT /api/account/lite-token` (held in memory on the server, never saved).

use serde::{Deserialize, Serialize};

use crate::ids::MachineId;
use crate::time::Timestamp;

/// The engine a model needs on a device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum SetupEngine {
    /// Gemini's command line (`agy`), which runs Gemini's models.
    Acp,
    /// Claude Code (`claude`).
    Claude,
}

impl SetupEngine {
    /// The engine as people know it (`Gemini`, `Claude`).
    #[must_use]
    pub const fn product(self) -> &'static str {
        match self {
            Self::Acp => "Gemini",
            Self::Claude => "Claude",
        }
    }

    /// What gets installed (`Gemini CLI`, `Claude Code`).
    #[must_use]
    pub const fn tool(self) -> &'static str {
        match self {
            Self::Acp => "Gemini CLI",
            Self::Claude => "Claude Code",
        }
    }

    /// The wire name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Acp => "acp",
            Self::Claude => "claude",
        }
    }
}

/// `POST /api/runners/{machine}/setup-engine`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct EngineSetupRequest {
    /// What to set up.
    pub engine: SetupEngine,
}

/// Where a setup job is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum EngineSetupState {
    /// Still going.
    Running,
    /// Installed, checked, and the device's models are unlocked.
    Ready,
    /// Installed; the owner signs in with [`EngineSetupJob::sign_in_url`] to finish.
    SignIn,
    /// Stopped; [`EngineSetupJob::message`] says why.
    Failed,
}

/// Where one step is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum EngineSetupStepState {
    /// Not started.
    Todo,
    /// Going now.
    Doing,
    /// Finished.
    Done,
    /// It failed.
    Failed,
    /// Not needed.
    Skipped,
}

/// One step of a setup job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct EngineSetupStep {
    /// `check`, `install`, `configure`, `verify` or `finish`.
    pub id: String,
    /// The step in plain words (`Installing Gemini CLI`).
    pub title: String,
    /// Where it is.
    pub state: EngineSetupStepState,
    /// One line more, when there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// A guided setup job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct EngineSetupJob {
    /// Its id.
    pub job_id: String,
    /// The device.
    pub machine: MachineId,
    /// The device's name for people.
    pub device_label: String,
    /// What is set up.
    pub engine: SetupEngine,
    /// Where it is.
    pub state: EngineSetupState,
    /// Its steps, in order.
    pub steps: Vec<EngineSetupStep>,
    /// Where the owner signs in, when [`EngineSetupState::SignIn`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sign_in_url: Option<String>,
    /// What happened, in one plain sentence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// When it started.
    pub started_at: Timestamp,
    /// When it ended.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<Timestamp>,
}

/// `PUT /api/account/lite-token`: the app's fresh sign-in, or none on sign-out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct LiteTokenRequest {
    /// The token; none or blank forgets the one held.
    #[serde(default)]
    pub token: Option<String>,
}

/// `PUT /api/account/lite-token`'s answer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct LiteTokenReply {
    /// Whether the server holds a fresh sign-in now.
    pub signed_in: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_names() {
        assert_eq!(
            serde_json::to_string(&SetupEngine::Acp).unwrap(),
            r#""acp""#
        );
        assert_eq!(
            serde_json::to_string(&EngineSetupState::SignIn).unwrap(),
            r#""sign_in""#
        );
        let job = EngineSetupJob {
            job_id: "j1".to_owned(),
            machine: serde_json::from_str(r#""workstation""#).unwrap(),
            device_label: "Workstation".to_owned(),
            engine: SetupEngine::Acp,
            state: EngineSetupState::Running,
            steps: vec![EngineSetupStep {
                id: "check".to_owned(),
                title: "Checking Workstation".to_owned(),
                state: EngineSetupStepState::Doing,
                detail: None,
            }],
            sign_in_url: None,
            message: None,
            started_at: Timestamp::new("2026-12-09T10:00:00Z"),
            finished_at: None,
        };
        let value = serde_json::to_value(&job).unwrap();
        assert_eq!(value["jobId"], "j1");
        assert_eq!(value["deviceLabel"], "Workstation");
        assert!(value.get("signInUrl").is_none());
        let back: EngineSetupJob = serde_json::from_value(value).unwrap();
        assert_eq!(back, job);
    }
}
