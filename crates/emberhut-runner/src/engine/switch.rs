//! The engines one runner runs sessions on, and which one a session's model takes: an ACP
//! agent's model (one its driver's families hold, or one an ACP instance lists) runs on that
//! ACP instance, any other on Claude Code ([`emberhut_core::providers::driver_for_model`] and
//! [`emberhut_core::providers::acp_instance_for_model`] over the runner's provider instances).
//! Both kinds run side by side in one runner; a session on an ACP agent takes no Claude account.
//!
//! Each start takes its instance's runtime configuration: an ACP instance's own program and
//! arguments (the imported `acp` instance, which names none, runs the configured agent), an
//! account's program and arguments, and the instance's environment, its secrets read from the
//! secret store at that moment. That environment is set after the runner's own scrubbing, and
//! a name the rules refuse is never set, whatever the file says.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError, RwLock};

use emberhut_api::providers::{EngineInfo, ProviderDriver};
use emberhut_core::providers::{
    DriverKind, InstanceId, ProviderRecord, acp_instance_for_model, driver_for_model,
};
use tokio::sync::mpsc;

use super::acp::AcpAgent;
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
/// agent runs (`configured`, which count with the `acp` instance's own).
#[must_use]
pub fn route(model: &str, instances: &[ProviderRecord], configured: &[String]) -> Route {
    if acp_instance_for_model(model, instances, ACP_ID).is_some() {
        return Route::Acp;
    }
    // Its models route to a turned-off instance too, so the session is refused, not moved.
    let all_on: Vec<ProviderRecord> = instances
        .iter()
        .cloned()
        .map(|mut r| {
            r.enabled = true;
            r
        })
        .collect();
    if let Some(off) = acp_instance_for_model(model, &all_on, ACP_ID)
        && let Some(r) = instances.iter().find(|r| r.id == off.id)
        && !r.enabled
    {
        return Route::AcpOff(r.label.clone());
    }
    // The configured agent: its families' models and the settings' when no instance takes them.
    let configured_agent = InstanceId::new(ACP_ID).ok().map(|id| {
        let mut r = ProviderRecord::new(id, DriverKind::Acp, "ACP agent");
        r.acp_models = configured.to_vec();
        r
    });
    match driver_for_model(model, configured_agent.iter()) {
        DriverKind::Acp => Route::Acp,
        _ => Route::Claude,
    }
}

/// An instance's environment as a start sets it: plain values, and secrets read from `secrets`
/// now. A name the rules refuse (a hand-edited file may hold one) and a secret that can't be
/// read are left out, and logged.
#[must_use]
pub fn instance_env(
    record: &ProviderRecord,
    secrets: &impl emberhut_core::providers::SecretStore,
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for e in &record.env {
        if let Some(why) = emberhut_core::providers::secrets::env_refusal(&e.name) {
            tracing::warn!(instance = %record.id, "providers: not setting a variable: {why}");
            continue;
        }
        let value = match (&e.value, &e.secret) {
            (_, Some(key)) => match secrets.get(key) {
                Ok(Some(v)) => v,
                Ok(None) => {
                    tracing::warn!(instance = %record.id, variable = %e.name, "providers: its secret is not stored");
                    continue;
                }
                Err(err) => {
                    tracing::warn!(instance = %record.id, variable = %e.name, "providers: {err}");
                    continue;
                }
            },
            (Some(v), None) => v.clone(),
            (None, None) => String::new(),
        };
        out.push((e.name.clone(), value));
    }
    out
}

/// Sets `env` on `launch`, after its own: what it would have removed and these name is set.
fn set_env(launch: &mut Launch, env: Vec<(String, String)>) {
    launch
        .remove_env
        .retain(|k| !env.iter().any(|(name, _)| name == k));
    launch.set_env.extend(env);
}

/// Makes the engine of an ACP instance with its own program and arguments.
#[derive(Clone)]
pub struct AcpFactory(Arc<dyn Fn(PathBuf, Vec<String>) -> Arc<dyn Engine> + Send + Sync>);

impl AcpFactory {
    /// A factory of `make`.
    #[must_use]
    pub fn new(
        make: impl Fn(PathBuf, Vec<String>) -> Arc<dyn Engine> + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(make))
    }
}

impl Default for AcpFactory {
    /// The agent at the program, over ACP on its stdio.
    fn default() -> Self {
        Self::new(|command, args| Arc::new(AcpAgent::new(command, args)))
    }
}

impl std::fmt::Debug for AcpFactory {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("AcpFactory")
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
    /// Makes an ACP instance's own engine.
    acp_factory: AcpFactory,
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
            acp_factory: AcpFactory::default(),
        }
    }

    /// Makes ACP instances' own engines with `factory`.
    #[must_use]
    pub fn with_acp_factory(mut self, factory: AcpFactory) -> Self {
        self.acp_factory = factory;
        self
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

    /// Whether an ACP agent can run `model` here: the configured one is set up, or the
    /// instance that takes the model names a program of its own.
    #[must_use]
    pub fn can_run_acp(&self, model: Option<&str>) -> bool {
        self.has_acp()
            || model.is_some_and(|m| {
                acp_instance_for_model(m, &self.instances(), ACP_ID)
                    .is_some_and(|r| r.command.is_some())
            })
    }

    /// The program an instance names, found as the runner finds its own (`~`, bare names on
    /// the `PATH`).
    fn program(&self, raw: &str) -> PathBuf {
        match &self.claude_command {
            Some((_, user)) => {
                let env = |key: &str| std::env::var(key).ok();
                crate::config::resolve_command(raw, user, &env)
            }
            None => PathBuf::from(raw),
        }
    }

    /// `launch` as `record` runs it: its program and arguments (an account's, or an ACP
    /// instance's) and its environment.
    fn as_instance(&self, launch: &Launch, record: &ProviderRecord) -> Launch {
        let mut launch = launch.clone();
        if let Some(store) = &self.providers {
            set_env(&mut launch, instance_env(record, store.secrets()));
        }
        if record.driver.is_account() {
            launch.program = record.command.as_deref().map(|c| self.program(c));
            launch.program_args.clone_from(&record.args);
        }
        launch
    }

    /// Starts `launch` on the ACP instance that takes its model: its own program, or the
    /// configured agent.
    fn start_acp(
        &self,
        launch: &Launch,
    ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        let instances = self.instances();
        let record = launch
            .model
            .as_deref()
            .and_then(|m| acp_instance_for_model(m, &instances, ACP_ID));
        let launch = record.map_or_else(|| launch.clone(), |r| self.as_instance(launch, r));
        if let Some(r) = record.filter(|r| r.command.is_some() || !r.args.is_empty()) {
            let command = r
                .command
                .as_deref()
                .map(|c| self.program(c))
                .or_else(|| self.acp_command().map(PathBuf::from));
            if let Some(command) = command {
                return (self.acp_factory.0)(command, r.args.clone()).start(&launch);
            }
        }
        let Some(acp) = self.acp_engine() else {
            return Err(EngineError::Start {
                command: "an ACP agent".to_owned(),
                source: std::io::Error::other("no ACP agent is set up on this runner"),
            });
        };
        acp.start(&launch)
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
            return self.start_acp(launch);
        }
        let record = launch.instance.as_deref().and_then(|id| {
            self.instances()
                .into_iter()
                .find(|r| r.id.as_str() == id && r.driver.is_account())
        });
        match record {
            Some(r) => self.claude.start(&self.as_instance(launch, &r)),
            None => self.claude.start(launch),
        }
    }
}

#[cfg(test)]
mod tests {
    use emberhut_core::providers::{EnvEntry, SecretStore as _};

    use super::*;

    /// The programs and arguments an ACP factory was asked for.
    type Made = Mutex<Vec<(PathBuf, Vec<String>)>>;

    /// An engine that notes each launch and starts nothing.
    #[derive(Debug, Default)]
    struct Noted(Mutex<Vec<Launch>>);

    impl Engine for Noted {
        fn start(
            &self,
            launch: &Launch,
        ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
            self.0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(launch.clone());
            Err(EngineError::Ended)
        }
    }

    impl Noted {
        fn last(&self) -> Launch {
            self.0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .last()
                .cloned()
                .unwrap()
        }
    }

    fn env(name: &str, value: Option<&str>, secret: Option<&str>) -> EnvEntry {
        EnvEntry {
            name: name.to_owned(),
            value: value.map(str::to_owned),
            secret: secret.map(str::to_owned),
        }
    }

    /// A runner home with these instances, the imported `acp` one first.
    fn store(dir: &std::path::Path, instances: Vec<ProviderRecord>) -> ProviderStore {
        let store = ProviderStore::at(dir.join("providers.json"), dir.join("accounts.json"), None);
        let mut acp = ProviderRecord::new(InstanceId::new(ACP_ID).unwrap(), DriverKind::Acp, "agy");
        acp.env = vec![env("GEMINI_MODE", Some("plain"), None)];
        let mut all = vec![acp];
        all.extend(instances);
        store.write(&all).unwrap();
        store
    }

    #[test]
    fn an_account_starts_with_its_program_arguments_and_environment() {
        let d = tempfile::tempdir().unwrap();
        let mut dev =
            ProviderRecord::new(InstanceId::new("dev").unwrap(), DriverKind::Claude, "Dev");
        dev.command = Some("/opt/claude-next/bin/claude".to_owned());
        dev.args = vec!["--chrome".to_owned()];
        dev.env = vec![
            env("PLAIN", Some("1"), None),
            env(
                "OPENAI_API_KEY",
                None,
                Some("provider.dev.env.OPENAI_API_KEY"),
            ),
            env("MISSING", None, Some("provider.dev.env.MISSING")),
            // A hand-edited file: never set, whatever it says.
            env("LD_PRELOAD", Some("/tmp/evil.so"), None),
            env("ANTHROPIC_API_KEY", Some("its-own"), None),
        ];
        let store = store(d.path(), vec![dev]);
        store
            .secrets()
            .put("provider.dev.env.OPENAI_API_KEY", "sk-secret-value")
            .unwrap();
        let claude = Arc::new(Noted::default());
        let engines = Engines::claude_only(claude.clone()).with_providers(store);
        let launch = Launch {
            instance: Some("dev".to_owned()),
            set_env: vec![("CLAUDE_CONFIG_DIR".to_owned(), "/x".to_owned())],
            remove_env: vec!["ANTHROPIC_API_KEY".to_owned(), "CLAUDECODE".to_owned()],
            ..Launch::default()
        };
        assert!(engines.start(&launch).is_err());
        let got = claude.last();
        assert_eq!(
            got.program.as_deref(),
            Some(std::path::Path::new("/opt/claude-next/bin/claude"))
        );
        assert_eq!(got.program_args, ["--chrome"]);
        let set: Vec<(&str, &str)> = got
            .set_env
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        assert_eq!(
            set,
            [
                ("CLAUDE_CONFIG_DIR", "/x"),
                ("PLAIN", "1"),
                ("OPENAI_API_KEY", "sk-secret-value"),
                ("ANTHROPIC_API_KEY", "its-own"),
            ],
            "after the runner's own, without a refused name or a missing secret"
        );
        assert_eq!(
            got.remove_env,
            ["CLAUDECODE"],
            "what the instance sets is no longer removed"
        );
        let args = crate::engine::claude::ClaudeCode::args(&got);
        assert_eq!(
            args[..2],
            ["--chrome", "-p"],
            "its arguments before the runner's own"
        );

        // A start with no instance, or one of another, is as it was.
        let plain = Launch::default();
        drop(engines.start(&plain));
        assert!(claude.last().set_env.is_empty() && claude.last().program.is_none());
    }

    #[test]
    fn each_acp_instance_starts_its_own_program_and_the_imported_one_the_configured_agent() {
        let d = tempfile::tempdir().unwrap();
        let mut dsh = ProviderRecord::new(
            InstanceId::new("dsh").unwrap(),
            DriverKind::Acp,
            "Dev shell",
        );
        dsh.command = Some("/usr/local/bin/dsh".to_owned());
        dsh.args = vec!["acp".to_owned(), "--fast".to_owned()];
        dsh.acp_models = vec!["qwen-coder".to_owned()];
        dsh.env = vec![env("DSH_KEY", None, Some("provider.dsh.env.DSH_KEY"))];
        let store = store(d.path(), vec![dsh]);
        store
            .secrets()
            .put("provider.dsh.env.DSH_KEY", "dsh-secret")
            .unwrap();
        let configured = Arc::new(Noted::default());
        let own = Arc::new(Noted::default());
        let made: Arc<Made> = Arc::default();
        let factory = {
            let (own, made) = (Arc::clone(&own), Arc::clone(&made));
            AcpFactory::new(move |command, args| {
                made.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push((command, args));
                let engine: Arc<dyn Engine> = own.clone();
                engine
            })
        };
        let engines = Engines::new(
            Arc::new(Noted::default()),
            Some(configured.clone() as Arc<dyn Engine>),
            Vec::new(),
            Some("agy".to_owned()),
        )
        .with_providers(store)
        .with_acp_factory(factory);

        let on = |model: &str| Launch {
            model: Some(model.to_owned()),
            ..Launch::default()
        };
        drop(engines.start(&on("qwen-coder")));
        assert_eq!(
            made.lock().unwrap_or_else(PoisonError::into_inner).clone(),
            [(
                PathBuf::from("/usr/local/bin/dsh"),
                vec!["acp".to_owned(), "--fast".to_owned()]
            )]
        );
        assert_eq!(
            own.last().set_env,
            [("DSH_KEY".to_owned(), "dsh-secret".to_owned())]
        );
        assert!(engines.can_run_acp(Some("qwen-coder")));

        // A family model goes to the imported instance, which runs the configured agent.
        drop(engines.start(&on("gemini-4-neon")));
        assert_eq!(
            configured.last().set_env,
            [("GEMINI_MODE".to_owned(), "plain".to_owned())]
        );
        assert_eq!(made.lock().unwrap_or_else(PoisonError::into_inner).len(), 1);
    }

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
