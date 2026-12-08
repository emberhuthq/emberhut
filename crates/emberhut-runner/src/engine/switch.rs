//! The engines one runner runs sessions on, and which one a session's model takes: an ACP
//! agent's model (Gemini's, or one configured as the ACP agent's) runs on the ACP agent, any
//! other on Claude Code. Both kinds run side by side in one runner; a session on the ACP agent
//! takes no Claude account.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use serde_json::{Value, json};
use tokio::sync::mpsc;

use super::{Agent, AgentOutput, Engine, EngineError, Launch};

/// Whether `model` is an ACP agent's: a Gemini model, or one of `extra`.
#[must_use]
pub fn is_acp_model(model: &str, extra: &[String]) -> bool {
    let id = model.split('[').next().unwrap_or(model);
    id.starts_with("gemini-") || extra.iter().any(|m| m == model || m == id)
}

/// The ACP agent and its command, switched on at start or by guided setup.
#[derive(Debug, Default)]
struct AcpSlot {
    engine: Option<Arc<dyn Engine>>,
    command: Option<String>,
}

/// The runner's engines: Claude Code, and the ACP agent when one is set up (guided setup may
/// switch one on while the runner runs; clones share it).
#[derive(Debug, Clone)]
pub struct Engines {
    claude: Arc<dyn Engine>,
    acp: Arc<RwLock<AcpSlot>>,
    /// Models the ACP agent runs besides Gemini's (configured).
    extra: Vec<String>,
    /// Claude Code's command and the user's home, to say whether it is installed.
    claude_command: Option<(PathBuf, PathBuf)>,
    /// The models the ACP agent said it has, at its last session's start.
    seen: Arc<Mutex<Vec<String>>>,
}

impl Engines {
    /// Claude Code as `claude`, and `acp` (started as `command`) for the models it runs.
    #[must_use]
    pub fn new(
        claude: Arc<dyn Engine>,
        acp: Option<Arc<dyn Engine>>,
        extra: Vec<String>,
        command: Option<String>,
    ) -> Self {
        Self {
            claude,
            acp: Arc::new(RwLock::new(AcpSlot {
                engine: acp,
                command,
            })),
            extra,
            claude_command: None,
            seen: Arc::default(),
        }
    }

    /// Says whether Claude Code is installed by looking for `command` (with `user`'s folders).
    #[must_use]
    pub fn with_claude_command(mut self, command: PathBuf, user: PathBuf) -> Self {
        self.claude_command = Some((command, user));
        self
    }

    /// Switches the ACP agent on (guided setup installed it), started as `command`.
    pub fn enable_acp(&self, engine: Arc<dyn Engine>, command: String) {
        let mut slot = self.acp.write().unwrap_or_else(PoisonError::into_inner);
        slot.engine = Some(engine);
        slot.command = Some(command);
    }

    fn acp_engine(&self) -> Option<Arc<dyn Engine>> {
        self.acp
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .engine
            .clone()
    }

    /// Only Claude Code.
    #[must_use]
    pub fn claude_only(claude: Arc<dyn Engine>) -> Self {
        Self::new(claude, None, Vec::new(), None)
    }

    /// Claude Code's engine.
    #[must_use]
    pub fn claude(&self) -> Arc<dyn Engine> {
        Arc::clone(&self.claude)
    }

    /// Whether an ACP agent is set up here.
    #[must_use]
    pub fn has_acp(&self) -> bool {
        self.acp
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .engine
            .is_some()
    }

    /// Whether `model` is an ACP agent's (whether or not one is set up here).
    #[must_use]
    pub fn wants_acp(&self, model: Option<&str>) -> bool {
        model.is_some_and(|m| is_acp_model(m, &self.extra))
    }

    /// The ACP agent's models as it last listed them.
    pub fn saw_models(&self, models: Vec<String>) {
        if models.is_empty() {
            return;
        }
        *self.seen.lock().unwrap_or_else(PoisonError::into_inner) = models;
    }

    /// The engines as the runner's info and accounts say them: each kind, whether it is set up,
    /// and the ACP agent's command and models.
    #[must_use]
    pub fn summary(&self) -> Value {
        let seen = self
            .seen
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        let (available, command) = {
            let slot = self.acp.read().unwrap_or_else(PoisonError::into_inner);
            (slot.engine.is_some(), slot.command.clone())
        };
        let mut claude = json!({ "kind": "claude", "available": true });
        if let Some((command, user)) = &self.claude_command {
            let env = |key: &str| std::env::var(key).ok();
            claude["installed"] =
                Value::Bool(crate::config::resolve_existing_command(command, user, &env).is_some());
        }
        json!([
            claude,
            { "kind": "acp", "available": available, "command": command,
              "models": seen, "extra": self.extra },
        ])
    }
}

impl Engine for Engines {
    /// Starts the launch's model's engine: the ACP agent's model on it, refused when none is
    /// set up; any other on Claude Code.
    fn start(
        &self,
        launch: &Launch,
    ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        if self.wants_acp(launch.model.as_deref()) {
            let Some(acp) = self.acp_engine() else {
                return Err(EngineError::Start {
                    command: "an ACP agent".to_owned(),
                    source: std::io::Error::other("no ACP agent is set up on this runner"),
                });
            };
            return acp.start(launch);
        }
        self.claude.start(launch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gemini_and_configured_models_are_the_acp_agents() {
        assert!(is_acp_model("gemini-4-neon", &[]));
        assert!(is_acp_model("gemini-pro-orchestrator-neon", &[]));
        assert!(!is_acp_model("claude-opus-5-5[1m]", &[]));
        assert!(is_acp_model("qwen-coder", &["qwen-coder".to_owned()]));
    }
}
