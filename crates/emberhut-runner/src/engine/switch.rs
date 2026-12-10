//! The engines one runner runs sessions on, and which one a session's model takes: an ACP
//! agent's model (one its driver's families hold, or one its instance lists) runs on the ACP
//! agent, any other on Claude Code ([`emberhut_core::providers::driver_for_model`] over the
//! runner's provider instances). Both kinds run side by side in one runner; a session on the
//! ACP agent takes no Claude account.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use emberhut_api::providers::{EngineInfo, ProviderDriver};
use emberhut_core::providers::{DriverKind, InstanceId, ProviderRecord, driver_for_model};
use tokio::sync::mpsc;

use super::{Agent, AgentOutput, Engine, EngineError, Launch};
use crate::providers::Health;
use crate::providers::store::{ACP_ID, ProviderStore};

/// Where a model runs, by the runner's provider instances.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// On Claude Code, with an account.
    Claude,
    /// On the ACP agent.
    Acp,
    /// On the ACP agent, whose instance (by this label) is turned off.
    AcpOff(String),
}

/// Where `model` runs, given the runner's `instances` and the models the settings say the ACP
/// agent runs (`configured`, which count with its instance's own).
#[must_use]
pub fn route(model: &str, instances: &[ProviderRecord], configured: &[String]) -> Route {
    let acp = instances.iter().find(|r| r.driver == DriverKind::Acp);
    // Its models route to it even when it is off, so the session is refused, not moved.
    let on = acp
        .cloned()
        .or_else(|| {
            let id = InstanceId::new(ACP_ID).ok()?;
            Some(ProviderRecord::new(id, DriverKind::Acp, "ACP agent"))
        })
        .map(|mut r| {
            r.enabled = true;
            r.acp_models.extend_from_slice(configured);
            r
        });
    match (driver_for_model(model, on.iter()), acp) {
        (DriverKind::Acp, Some(r)) if !r.enabled => Route::AcpOff(r.label.clone()),
        (DriverKind::Acp, _) => Route::Acp,
        _ => Route::Claude,
    }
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
    /// Models the settings say the ACP agent runs besides its families' (its instance may list
    /// more).
    extra: Vec<String>,
    /// Claude Code's command and the user's home, to say whether it is installed.
    claude_command: Option<(PathBuf, PathBuf)>,
    /// The models the ACP agent said it has, at its last session's start.
    seen: Arc<Mutex<Vec<String>>>,
    /// The provider instances, read for each pick (none: only the configured models).
    providers: Option<ProviderStore>,
    /// The programs' versions.
    health: Arc<Health>,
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
            providers: None,
            health: Arc::new(Health::new(false)),
        }
    }

    /// Routes models by the instances in `providers` (each pick reads it again).
    #[must_use]
    pub fn with_providers(mut self, providers: ProviderStore) -> Self {
        self.providers = Some(providers);
        self
    }

    /// Keeps the programs' versions in `health`.
    #[must_use]
    pub fn with_health(mut self, health: Arc<Health>) -> Self {
        self.health = health;
        self
    }

    /// The programs' versions as last asked.
    #[must_use]
    pub fn health(&self) -> &Arc<Health> {
        &self.health
    }

    /// Asks Claude Code and the ACP agent for their versions now (when asking is on).
    pub async fn check_versions(&self) {
        let acp = self.acp_command().map(PathBuf::from);
        let claude = self
            .claude_command
            .as_ref()
            .map_or_else(|| PathBuf::from("claude"), |(c, _)| c.clone());
        self.health.check(&claude, acp.as_deref()).await;
    }

    /// Starts [`Engines::check_versions`] on its own when the last answers are over 5 minutes
    /// old, without waiting for it.
    pub fn refresh_versions(&self) {
        if self.health.stale() {
            let me = self.clone();
            tokio::spawn(async move { me.check_versions().await });
        }
    }

    /// The ACP agent's command, as set up.
    #[must_use]
    pub fn acp_command(&self) -> Option<String> {
        self.acp
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .command
            .clone()
    }

    fn instances(&self) -> Vec<ProviderRecord> {
        self.providers.as_ref().map_or_else(Vec::new, |p| {
            p.read().unwrap_or_else(|e| {
                tracing::warn!("providers: {e}");
                Vec::new()
            })
        })
    }

    /// The ACP instance's models, then the settings' it doesn't list.
    fn configured_models(&self, instances: &[ProviderRecord]) -> Vec<String> {
        let mut models = instances
            .iter()
            .find(|r| r.driver == DriverKind::Acp)
            .map_or_else(Vec::new, |r| r.acp_models.clone());
        for m in &self.extra {
            if !models.contains(m) {
                models.push(m.clone());
            }
        }
        models
    }

    /// Where `model` runs.
    #[must_use]
    pub fn route(&self, model: &str) -> Route {
        route(model, &self.instances(), &self.extra)
    }

    /// The ACP instance's label when `model` is an ACP agent's and that instance is turned off.
    #[must_use]
    pub fn acp_off(&self, model: Option<&str>) -> Option<String> {
        match self.route(model?) {
            Route::AcpOff(label) => Some(label),
            _ => None,
        }
    }

    /// Says whether Claude Code is installed by looking for `command` (with `user`'s folders).
    #[must_use]
    pub fn with_claude_command(mut self, command: PathBuf, user: PathBuf) -> Self {
        self.claude_command = Some((command, user));
        self
    }

    /// Switches the ACP agent on (guided setup installed it), started as `command`, and gives it
    /// an instance in the providers file when it has none.
    pub fn enable_acp(&self, engine: Arc<dyn Engine>, command: String) {
        if let Some(store) = &self.providers
            && let Err(e) = store.change(|list| {
                if list
                    .iter()
                    .any(|r| r.driver == DriverKind::Acp || r.id.as_str() == ACP_ID)
                {
                    return Ok((false, false));
                }
                let record = crate::providers::store::acp_record(&crate::config::AcpSetup {
                    command: PathBuf::from(&command),
                    args: Vec::new(),
                    models: self.extra.clone(),
                });
                let added = record.is_some();
                list.extend(record);
                Ok::<_, crate::providers::ProvidersError>((added, added))
            })
        {
            tracing::warn!("providers: the ACP agent's instance: {e}");
        }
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

    /// Whether `model` is an ACP agent's (whether or not one is set up or turned on here).
    #[must_use]
    pub fn wants_acp(&self, model: Option<&str>) -> bool {
        model.is_some_and(|m| self.route(m) != Route::Claude)
    }

    /// The ACP agent's models as it last listed them.
    pub fn saw_models(&self, models: Vec<String>) {
        if models.is_empty() {
            return;
        }
        *self.seen.lock().unwrap_or_else(PoisonError::into_inner) = models;
    }

    /// The engines as the runner's info and accounts say them: each kind, whether it is set up,
    /// its program's version, and the ACP agent's command and models (what it said it has and
    /// what it is configured to run).
    #[must_use]
    pub fn summary(&self) -> Vec<EngineInfo> {
        let mut models = self
            .seen
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        for m in self.configured_models(&self.instances()) {
            if !models.contains(&m) {
                models.push(m);
            }
        }
        let (available, command) = {
            let slot = self.acp.read().unwrap_or_else(PoisonError::into_inner);
            (slot.engine.is_some(), slot.command.clone())
        };
        let claude_installed = self.claude_command.as_ref().map(|(command, user)| {
            let env = |key: &str| std::env::var(key).ok();
            crate::config::resolve_existing_command(command, user, &env).is_some()
        });
        let acp = self.health.acp();
        vec![
            EngineInfo {
                kind: ProviderDriver::Claude,
                available: true,
                installed: claude_installed,
                version: self.health.claude().and_then(|h| h.version),
                command: None,
                models: Vec::new(),
            },
            EngineInfo {
                kind: ProviderDriver::Acp,
                available,
                installed: acp.as_ref().map(|h| h.installed),
                version: acp.and_then(|h| h.version),
                command,
                models,
            },
        ]
    }
}

impl Engine for Engines {
    /// Starts the launch's model's engine: the ACP agent's model on it, refused when none is
    /// set up; any other on Claude Code.
    fn start(
        &self,
        launch: &Launch,
    ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        let route = launch
            .model
            .as_deref()
            .map_or(Route::Claude, |m| self.route(m));
        if let Route::AcpOff(label) = route {
            return Err(EngineError::Start {
                command: label.clone(),
                source: std::io::Error::other(format!(
                    "the ACP agent {label} is turned off on this runner"
                )),
            });
        }
        if route == Route::Acp {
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
        assert_eq!(route("gemini-4-neon", &[], &[]), Route::Acp);
        assert_eq!(route("gemini-pro-orchestrator-neon", &[], &[]), Route::Acp);
        assert_eq!(route("claude-opus-5-5[1m]", &[], &[]), Route::Claude);
        assert_eq!(
            route("qwen-coder", &[], &["qwen-coder".to_owned()]),
            Route::Acp
        );
    }

    #[test]
    fn the_acp_instance_lists_its_models_and_refuses_them_when_off() {
        let mut acp = ProviderRecord::new(InstanceId::new("acp").unwrap(), DriverKind::Acp, "agy");
        acp.acp_models = vec!["qwen-coder".to_owned()];
        let claude = ProviderRecord::new(
            InstanceId::new("personal").unwrap(),
            DriverKind::Claude,
            "Personal",
        );
        let mut list = vec![claude, acp];
        // The instance's list counts, and the settings' with it.
        assert_eq!(route("qwen-coder", &list, &[]), Route::Acp);
        assert_eq!(route("other", &list, &["other".to_owned()]), Route::Acp);
        assert_eq!(route("other", &list, &[]), Route::Claude);
        list[1].enabled = false;
        assert_eq!(
            route("gemini-4-neon", &list, &[]),
            Route::AcpOff("agy".to_owned())
        );
        assert_eq!(
            route("qwen-coder", &list, &[]),
            Route::AcpOff("agy".to_owned())
        );
        assert_eq!(route("opus", &list, &[]), Route::Claude);
    }

    #[test]
    fn the_engines_say_their_kind_and_models_in_the_old_keys() {
        #[derive(Debug)]
        struct Nothing;
        impl Engine for Nothing {
            fn start(
                &self,
                _: &Launch,
            ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
                Err(EngineError::Ended)
            }
        }
        let e = Engines::new(
            Arc::new(Nothing),
            Some(Arc::new(Nothing)),
            vec!["qwen-coder".to_owned()],
            Some("agy".to_owned()),
        );
        e.saw_models(vec!["gemini-4-neon-high".to_owned()]);
        let json = serde_json::to_value(e.summary()).unwrap();
        assert_eq!(json[0]["kind"], "claude");
        assert_eq!(json[0]["available"], true);
        assert_eq!(json[1]["kind"], "acp");
        assert_eq!(json[1]["command"], "agy");
        assert_eq!(
            json[1]["models"],
            serde_json::json!(["gemini-4-neon-high", "qwen-coder"])
        );
        assert!(json[1].get("extra").is_none());
    }
}
