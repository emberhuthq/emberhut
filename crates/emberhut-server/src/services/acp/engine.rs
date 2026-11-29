//! Which agent answers a room: the agent CLI ([`Engine::Cli`], the default) or the ACP agent
//! ([`Engine::Acp`]). The choice is a setting for every room ([`GLOBAL`]) with one per room over
//! it ([`room_key`]), read at every turn, so a change needs no restart
//! (`emberhut-server engine`).
//!
//! [`EngineSwitch`] is the [`Assistant`] that reads it. A room of a configured agent (or a
//! disabled one) stays on the agent CLI, whose setup it is. A turn the ACP agent fails before
//! doing anything (it couldn't start, or refused the prompt) is answered by the agent CLI, with
//! a log line; one it fails after acting fails as any turn does.

use std::sync::Arc;

use emberhut_core::RoomId;
use emberhut_db::{DbError, SettingKey, SettingStore};
use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};

use super::AcpAssistant;
use crate::services::claude::ClaudeAssistant;
use crate::services::talk::{Assistant, AssistantError, LiveSink, Turn};

/// An agent a room's assistant runs on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, clap::ValueEnum)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    /// The agent CLI (`EMBERHUT_AGENT_COMMAND`).
    Cli,
    /// The ACP agent (`EMBERHUT_ACP_COMMAND`).
    Acp,
}

impl Engine {
    /// Its name, as the setting and the command line write it.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Cli => "cli",
            Self::Acp => "acp",
        }
    }
}

/// The engine of every room without one of its own.
pub const GLOBAL: SettingKey<Engine> = SettingKey::new("roomEngine");

/// `room`'s own engine, over the global one.
#[must_use]
pub fn room_key(room: RoomId) -> SettingKey<Engine> {
    SettingKey::named(format!("roomEngine:{room}"))
}

/// The engine `room` runs on: its own, else every room's, else the agent CLI.
///
/// # Errors
///
/// [`DbError`] when the settings could not be read.
pub async fn of(settings: &SettingStore, room: RoomId) -> Result<Engine, DbError> {
    if let Some(own) = settings.get(&room_key(room)).await? {
        return Ok(own);
    }
    Ok(settings.get(&GLOBAL).await?.unwrap_or(Engine::Cli))
}

/// The assistant that answers each room on its engine.
#[derive(Debug)]
pub struct EngineSwitch {
    cli: Arc<ClaudeAssistant>,
    acp: Arc<AcpAssistant>,
    settings: SettingStore,
}

impl EngineSwitch {
    /// Answers on `cli` or `acp`, as `settings` say for each room.
    #[must_use]
    pub const fn new(
        cli: Arc<ClaudeAssistant>,
        acp: Arc<AcpAssistant>,
        settings: SettingStore,
    ) -> Self {
        Self { cli, acp, settings }
    }

    /// The ACP agent's answer to `turn`; none when the agent CLI is to answer it.
    async fn on_acp(
        &self,
        turn: &Turn,
        live: &LiveSink,
    ) -> Result<Option<Option<String>>, AssistantError> {
        let engine = of(&self.settings, turn.room)
            .await
            .map_err(AssistantError::new)?;
        if engine != Engine::Acp {
            return Ok(None);
        }
        let Some(prompt) = self
            .cli
            .default_prompt(turn.room)
            .await
            .map_err(AssistantError::new)?
        else {
            return Ok(None);
        };
        match self.acp.respond(turn, live, &prompt).await {
            Ok(reply) => Ok(Some(reply)),
            Err(failed) if !failed.acted => {
                tracing::warn!(room = %turn.room, error = %failed.error, "the ACP agent didn't take the turn: the agent CLI answers it");
                Ok(None)
            }
            Err(failed) => Err(AssistantError::new(failed)),
        }
    }
}

impl Assistant for EngineSwitch {
    fn respond(
        &self,
        turn: Turn,
        live: LiveSink,
    ) -> BoxFuture<'_, Result<Option<String>, AssistantError>> {
        Box::pin(async move {
            if let Some(reply) = self.on_acp(&turn, &live).await? {
                return Ok(reply);
            }
            Assistant::respond(&*self.cli, turn, live).await
        })
    }

    fn test_limit(&self, room: RoomId) {
        self.cli.test_limit(room);
    }

    fn close_all(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            self.acp.close_all().await;
            Assistant::close_all(&*self.cli).await;
        })
    }

    fn close_idle(&self) {
        self.acp.close_idle();
        Assistant::close_idle(&*self.cli);
    }

    fn can_think(&self) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            let acp = matches!(self.settings.get(&GLOBAL).await, Ok(Some(Engine::Acp)));
            acp || Assistant::can_think(&*self.cli).await
        })
    }

    fn accounts(&self) -> Vec<(String, Option<emberhut_core::failover::Limit>)> {
        Assistant::accounts(&*self.cli)
    }
}
