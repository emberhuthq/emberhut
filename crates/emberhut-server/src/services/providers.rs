//! Provider instances across devices: the server's own agent accounts and each runner's
//! instances, with their health (`GET /api/providers`), and an owner's new instance on a runner
//! (`POST /api/providers`), change to one (`PATCH` and `PUT /api/providers/{device}/{id}`) or
//! removal of one (`DELETE`).
//!
//! A runner keeps its instances and answers for them itself (`GET /providers`, `POST
//! /providers`, `PUT` and `DELETE /providers/{id}`); the server asks every runner at once, each
//! within [`RUNNER_WAIT`], and names the ones that didn't answer. A secret in a write passes
//! through to the runner, which stores it; the server keeps none and never answers with one. The server's own agent accounts (`--agent-accounts`) are
//! Claude Code instances on the device [`SERVER_DEVICE`]; their health is what the server's
//! Claude probe last found, looked at again when it is older than [`HEALTH_FRESH`]. They
//! can't be changed here yet: they are the server's configuration.
//!
//! This is also where a model id is matched to the ACP agent on the server's side
//! ([`runs_on_acp`]): through [`emberhut_core::providers::driver_for_model`], never by a
//! prefix of its own.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use emberhut_api::agent_provider::{ClaudeCliState, ClaudeCliStatus};
use emberhut_api::providers::{
    AccessMode, Choice, FieldControl, NewProvider, ProviderAuth, ProviderCreate,
    ProviderDescriptor, ProviderDriver, ProviderField, ProviderHealth, ProviderInstance,
    ProviderPatch, ProviderSource, ProviderWrite, ProvidersPage, RunnerProviders, VisibleWhen,
};
use emberhut_core::Clock;
use emberhut_core::providers::{
    Control, DRIVERS, DriverKind, FieldSpec, InstanceId, ProviderRecord, RuntimeMode,
    driver_for_model, initials,
};
use emberhut_db::{PrefKey, PrefStore};
use futures_util::future::join_all;
use jiff::{SignedDuration, Timestamp};
use serde_json::Value;

use crate::convert::timestamp_to_api;
use crate::services::accounts::SERVER_MACHINE;
use crate::services::agent_provider::{ClaudeCliProbe, ClaudeProbeRequest};
use crate::services::claude::AgentAccount;
use crate::services::runner_api::{RunnerError, Verb};
use crate::services::runners::RunnerService;

/// The device the server's own instances are on.
pub const SERVER_DEVICE: &str = SERVER_MACHINE;

/// How long a runner has to list its instances before it is named as not answering.
pub const RUNNER_WAIT: Duration = Duration::from_secs(5);

/// How long the list waits for a Claude probe that is under way; one that takes longer
/// finishes on its own and shows the next time.
pub const PROBE_WAIT: Duration = Duration::from_secs(3);

/// How long what the Claude probe found stands before it is looked at again.
pub const HEALTH_FRESH: SignedDuration = SignedDuration::from_mins(10);

/// The id the server's own ACP agent goes by, as an instance.
const SERVER_ACP: &str = "acp";

/// The server's ACP agent as an instance record listing `models`, for
/// [`driver_for_model`].
fn acp_record(models: &[String]) -> Option<ProviderRecord> {
    let id = InstanceId::new(SERVER_ACP).ok()?;
    let mut record = ProviderRecord::new(id, DriverKind::Acp, "ACP agent");
    record.acp_models = models.to_vec();
    Some(record)
}

/// Whether `model` runs on an ACP agent that lists `acp_models`: one of them, or a model of
/// the ACP driver's families (`gemini-`). Claude Code takes every other.
#[must_use]
pub fn runs_on_acp(model: &str, acp_models: &[String]) -> bool {
    driver_for_model(model, acp_record(acp_models).as_ref()) == DriverKind::Acp
}

/// Why an instance wasn't changed.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ProviderChangeError {
    /// The instance is one of the server's own, which are its configuration.
    #[error(
        "The server's own accounts are set in its configuration (--agent-accounts) and can't \
         be changed here yet."
    )]
    ServerDevice,
    /// No runner has that name.
    #[error("No device {0}.")]
    UnknownDevice(String),
    /// The runner has no instance of that id.
    #[error("No provider {id} on {device}.")]
    UnknownInstance {
        /// The runner.
        device: String,
        /// The id asked for.
        id: String,
    },
    /// The runner already has an instance of that id.
    #[error("There is already a provider {id} on {device}.")]
    Taken {
        /// The runner.
        device: String,
        /// The id asked for.
        id: String,
    },
    /// The change breaks a rule, in words (the server's, or the runner's).
    #[error("{0}")]
    Invalid(String),
    /// The runner didn't answer, or answered with something that isn't an instance.
    #[error("{0}")]
    Runner(String),
}

/// What the Claude probe found for one of the server's accounts, and when.
#[derive(Clone, Debug)]
struct Probed {
    status: ClaudeCliStatus,
    at: Timestamp,
}

/// What [`ProviderService`] is built from.
#[derive(Clone, Debug)]
pub struct ProviderParts {
    /// The runners.
    pub runners: RunnerService,
    /// Where the accounts the person removed from the apps are kept.
    pub prefs: PrefStore,
    /// What looks at the server's Claude Code and its login.
    pub probe: Arc<dyn ClaudeCliProbe>,
    /// What time it is.
    pub clock: Arc<dyn Clock>,
    /// The server's own agent accounts, in the order they are tried.
    pub accounts: Vec<AgentAccount>,
}

/// Provider instances on every device, and changes to a runner's.
#[derive(Clone, Debug)]
pub struct ProviderService {
    parts: Arc<ProviderParts>,
    health: Arc<Mutex<BTreeMap<String, Probed>>>,
    probing: Arc<Mutex<BTreeSet<String>>>,
}

impl ProviderService {
    /// The service over `parts`.
    #[must_use]
    pub fn new(parts: ProviderParts) -> Self {
        Self {
            parts: Arc::new(parts),
            health: Arc::default(),
            probing: Arc::default(),
        }
    }

    /// The drivers this server knows and every instance: the server's own first, then each
    /// runner's, runners by name, each runner's in its own order. A runner that doesn't answer
    /// within [`RUNNER_WAIT`] is named in `unreachable`.
    pub async fn page(&self) -> ProvidersPage {
        let (mut instances, (theirs, unreachable)) =
            tokio::join!(self.server_instances(), self.runner_instances());
        instances.extend(theirs);
        let mut devices: Vec<String> = self
            .parts
            .runners
            .machines()
            .into_iter()
            .filter(|machine| machine != SERVER_DEVICE)
            .collect();
        devices.sort();
        devices.dedup();
        ProvidersPage {
            descriptors: descriptors(),
            instances,
            unreachable,
            devices,
        }
    }

    /// Changes the instance `id` on the runner `device` as `change` says (its label, accent or
    /// whether it may be picked), and reads the runner's accounts again so what they say follows
    /// at once.
    ///
    /// # Errors
    ///
    /// [`ProviderChangeError`].
    pub async fn change(
        &self,
        device: &str,
        id: &str,
        change: &ProviderPatch,
    ) -> Result<ProviderInstance, ProviderChangeError> {
        self.write(
            device,
            id,
            &ProviderWrite {
                enabled: change.enabled,
                label: change.label.clone(),
                accent: change.accent.clone(),
                ..ProviderWrite::default()
            },
        )
        .await
    }

    /// Changes the instance `id` on the runner `device` as `write` says (each part given
    /// replaces the instance's; a secret goes to the runner's store), and reads the runner's
    /// accounts again.
    ///
    /// # Errors
    ///
    /// [`ProviderChangeError`].
    pub async fn write(
        &self,
        device: &str,
        id: &str,
        write: &ProviderWrite,
    ) -> Result<ProviderInstance, ProviderChangeError> {
        self.runner_device(device)?;
        // Only an instance's id is put into the runner's path.
        let instance = InstanceId::new(id).map_err(|_| unknown(device, id))?;
        check_write(&instance, write)?;
        let body = serde_json::to_value(write)
            .map_err(|error| ProviderChangeError::Invalid(error.to_string()))?;
        let route = format!("/providers/{instance}");
        let answer = self
            .forward(device, id, Verb::Put, &route, Some(body))
            .await?;
        self.answered(device, answer).await
    }

    /// Adds the instance `create` describes on its runner: its id as given, or made from its
    /// label (`_2` and on when taken there). Reads the runner's accounts again.
    ///
    /// # Errors
    ///
    /// [`ProviderChangeError`]: [`ProviderChangeError::Taken`] when the id given is taken.
    pub async fn create(
        &self,
        create: &ProviderCreate,
    ) -> Result<ProviderInstance, ProviderChangeError> {
        let device = create.device.as_str();
        self.runner_device(device)?;
        let label = create.write.label.as_deref().map_or("", str::trim);
        if label.is_empty() {
            return Err(ProviderChangeError::Invalid(
                "A provider needs a label of 1 to 60 characters.".to_owned(),
            ));
        }
        let given = create
            .id
            .as_deref()
            .map(|id| {
                InstanceId::new(id)
                    .map_err(|error| ProviderChangeError::Invalid(format!("{error}.")))
            })
            .transpose()?;
        let scratch_id = given
            .clone()
            .or_else(|| derive_id(label, &[]))
            .ok_or_else(|| {
                ProviderChangeError::Invalid("Not a label an id can be made from.".to_owned())
            })?;
        check_write(&scratch_id, &create.write)?;
        let listed = self.listed(device).await.ok_or_else(|| {
            ProviderChangeError::Runner(format!(
                "The runner on {device} didn't list its providers."
            ))
        })?;
        let taken: Vec<&str> = listed.iter().map(|instance| instance.id.as_str()).collect();
        let id = match given {
            Some(id) if taken.contains(&id.as_str()) => {
                return Err(ProviderChangeError::Taken {
                    device: device.to_owned(),
                    id: id.to_string(),
                });
            }
            Some(id) => id,
            None => derive_id(label, &taken).ok_or_else(|| {
                ProviderChangeError::Invalid("Not a label an id can be made from.".to_owned())
            })?,
        };
        let body = serde_json::to_value(NewProvider {
            id: id.to_string(),
            driver: create.driver.clone(),
            write: create.write.clone(),
        })
        .map_err(|error| ProviderChangeError::Invalid(error.to_string()))?;
        let answer = self
            .forward(device, id.as_str(), Verb::Post, "/providers", Some(body))
            .await?;
        self.answered(device, answer).await
    }

    /// Removes the instance `id` from the runner `device`, with its secrets, and reads the
    /// runner's accounts again.
    ///
    /// # Errors
    ///
    /// [`ProviderChangeError`].
    pub async fn delete(&self, device: &str, id: &str) -> Result<(), ProviderChangeError> {
        self.runner_device(device)?;
        let instance = InstanceId::new(id).map_err(|_| unknown(device, id))?;
        let route = format!("/providers/{instance}");
        self.forward(device, id, Verb::Delete, &route, None).await?;
        if let Err(error) = self.parts.runners.refresh_accounts(device).await {
            tracing::debug!(%device, %error, "a runner's accounts could not be read after a removal");
        }
        Ok(())
    }

    /// Refuses the server's own device and a device no runner has.
    fn runner_device(&self, device: &str) -> Result<(), ProviderChangeError> {
        if device == SERVER_DEVICE {
            return Err(ProviderChangeError::ServerDevice);
        }
        if !self
            .parts
            .runners
            .machines()
            .iter()
            .any(|known| known == device)
        {
            return Err(ProviderChangeError::UnknownDevice(device.to_owned()));
        }
        Ok(())
    }

    /// Sends a request about instance `id` to the runner `device`, its refusal said as a
    /// change's.
    async fn forward(
        &self,
        device: &str,
        id: &str,
        verb: Verb,
        route: &str,
        body: Option<Value>,
    ) -> Result<Value, ProviderChangeError> {
        match self
            .parts
            .runners
            .api()
            .call(device, verb, route, body)
            .await
        {
            Ok(answer) => Ok(answer),
            Err(RunnerError::Unknown(_)) => {
                Err(ProviderChangeError::UnknownDevice(device.to_owned()))
            }
            Err(RunnerError::Refused(why)) => {
                Err(self.why_refused(device, id, why, verb == Verb::Post).await)
            }
            Err(other) => Err(ProviderChangeError::Runner(other.to_string())),
        }
    }

    /// The runner's answer as the instance it holds now, after reading its accounts again.
    async fn answered(
        &self,
        device: &str,
        answer: Value,
    ) -> Result<ProviderInstance, ProviderChangeError> {
        let changed = instance_of(device, answer).ok_or_else(|| {
            ProviderChangeError::Runner(format!(
                "The runner on {device} answered with something that isn't a provider."
            ))
        })?;
        if let Err(error) = self.parts.runners.refresh_accounts(device).await {
            tracing::debug!(%device, %error, "a runner's accounts could not be read after a change");
        }
        Ok(changed)
    }

    /// Why the runner on `device` refused a change to `id` (or, `adding`, a new one): its
    /// instances, read again, say whether it has one of that id (a runner says only its words,
    /// not its status).
    async fn why_refused(
        &self,
        device: &str,
        id: &str,
        why: String,
        adding: bool,
    ) -> ProviderChangeError {
        match self.listed(device).await {
            Some(_) if adding => ProviderChangeError::Invalid(why),
            Some(listed) if listed.iter().any(|instance| instance.id == id) => {
                ProviderChangeError::Invalid(why)
            }
            Some(_) => ProviderChangeError::UnknownInstance {
                device: device.to_owned(),
                id: id.to_owned(),
            },
            None => ProviderChangeError::Runner(format!(
                "The runner on {device} doesn't change providers ({why})."
            )),
        }
    }

    /// The server's own agent accounts, less the ones the person removed, each with what the
    /// Claude probe found for it.
    async fn server_instances(&self) -> Vec<ProviderInstance> {
        let removed: Vec<String> = match self.parts.prefs.get(PrefKey::Removed).await {
            Ok(list) => list
                .and_then(|list| serde_json::from_str(&list).ok())
                .unwrap_or_default(),
            Err(error) => {
                tracing::warn!(%error, "the removed agent accounts could not be read");
                Vec::new()
            }
        };
        let accounts: Vec<&AgentAccount> = self
            .parts
            .accounts
            .iter()
            .filter(|account| !removed.contains(&account.id))
            .collect();
        let health = join_all(accounts.iter().map(|account| self.health_of(account))).await;
        accounts
            .into_iter()
            .zip(health)
            .zip(0_i64..)
            .map(|((account, health), order)| ProviderInstance {
                id: account.id.clone(),
                driver: ProviderDriver::Claude,
                device: SERVER_DEVICE.to_owned(),
                label: account.id.clone(),
                initials: initials(&account.id),
                accent: None,
                enabled: true,
                order: Some(order),
                groups: Vec::new(),
                groups_only: false,
                health,
                source: ProviderSource::Server,
                config: BTreeMap::new(),
                secrets: BTreeMap::new(),
                env: Vec::new(),
                modes: Vec::new(),
                registry: None,
            })
            .collect()
    }

    /// What the Claude probe found for `account`: kept when fresh, else looked at again (the
    /// list waits [`PROBE_WAIT`] at most for it); unknown when nothing has been found yet.
    async fn health_of(&self, account: &AgentAccount) -> ProviderHealth {
        let now = self.parts.clock.now();
        if let Some(fresh) = self
            .kept(&account.id)
            .filter(|probed| now.duration_since(probed.at) < HEALTH_FRESH)
        {
            return health_from(&fresh);
        }
        let started = self
            .probing
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(account.id.clone());
        if started {
            let service = self.clone();
            let account = account.clone();
            let probe = tokio::spawn(async move {
                let request = ClaudeProbeRequest {
                    binary_path: None,
                    config_dir: account.config_dir.clone(),
                };
                if let Some(status) = service.parts.probe.probe(&request).await {
                    let at = service.parts.clock.now();
                    service
                        .health
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .insert(account.id.clone(), Probed { status, at });
                }
                service
                    .probing
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&account.id);
            });
            drop(tokio::time::timeout(PROBE_WAIT, probe).await);
        }
        self.kept(&account.id)
            .map_or_else(ProviderHealth::default, |probed| health_from(&probed))
    }

    /// What the probe last found for the account `id`.
    fn kept(&self, id: &str) -> Option<Probed> {
        self.health
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
    }

    /// Every runner's instances, runners by name, and the names of the ones that didn't
    /// answer.
    async fn runner_instances(&self) -> (Vec<ProviderInstance>, Vec<String>) {
        let mut machines = self.parts.runners.machines();
        machines.sort();
        machines.dedup();
        let lists = join_all(machines.iter().map(|machine| self.listed(machine))).await;
        let mut instances = Vec::new();
        let mut unreachable = Vec::new();
        for (machine, listed) in machines.into_iter().zip(lists) {
            match listed {
                Some(listed) => instances.extend(listed),
                None => unreachable.push(machine),
            }
        }
        (instances, unreachable)
    }

    /// `machine`'s instances as its runner lists them, within [`RUNNER_WAIT`]; `None` when it
    /// doesn't answer, or answers with something that isn't a list of them.
    async fn listed(&self, machine: &str) -> Option<Vec<ProviderInstance>> {
        let asked = self
            .parts
            .runners
            .api()
            .call(machine, Verb::Get, "/providers", None);
        let answer = match tokio::time::timeout(RUNNER_WAIT, asked).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(error)) => {
                tracing::debug!(%machine, %error, "a runner's providers could not be read");
                return None;
            }
            Err(_) => {
                tracing::debug!(%machine, "a runner's providers took too long");
                return None;
            }
        };
        let listed: RunnerProviders = match serde_json::from_value(answer) {
            Ok(listed) => listed,
            Err(error) => {
                tracing::debug!(%machine, %error, "a runner's providers don't read");
                return None;
            }
        };
        Some(
            listed
                .instances
                .into_iter()
                .map(|instance| on_runner(machine, instance))
                .collect(),
        )
    }
}

/// The drivers this server knows, as the apps render them: every field of their forms.
#[must_use]
pub fn descriptors() -> Vec<ProviderDescriptor> {
    DRIVERS
        .iter()
        .map(|driver| ProviderDescriptor {
            driver: ProviderDriver::from(driver.kind.as_str()),
            label: driver.label.to_owned(),
            multi_instance: driver.multi_instance,
            model_prefixes: driver
                .model_prefixes
                .iter()
                .map(|&prefix| prefix.to_owned())
                .collect(),
            description: driver.description.to_owned(),
            featured: driver.featured,
            fields: driver.fields.iter().map(field_of).collect(),
            env: driver.env,
            modes: driver
                .modes
                .iter()
                .map(|mode| AccessMode::from(mode.word()))
                .collect(),
        })
        .collect()
}

/// A driver's field as the wire carries it.
fn field_of(field: &FieldSpec) -> ProviderField {
    ProviderField {
        key: field.key.to_owned(),
        title: field.title.to_owned(),
        help: field.help.to_owned(),
        placeholder: field.placeholder.map(str::to_owned),
        control: FieldControl::from(field.control.word()),
        options: match field.control {
            Control::Select(choices) => choices
                .iter()
                .map(|choice| Choice {
                    value: choice.value.to_owned(),
                    label: choice.label.to_owned(),
                })
                .collect(),
            _ => Vec::new(),
        },
        scope: emberhut_api::providers::FieldScope::from(field.scope.word()),
        required: field.required,
        visible_when: field.visible_when.map(|when| VisibleWhen {
            key: when.key.to_owned(),
            any_of: when.any_of.iter().map(|&v| v.to_owned()).collect(),
        }),
    }
}

/// `instance` as one of `machine`'s runner's: the device is the name the server reaches the
/// runner by, whatever the runner wrote.
fn on_runner(machine: &str, mut instance: ProviderInstance) -> ProviderInstance {
    machine.clone_into(&mut instance.device);
    instance.source = ProviderSource::Runner;
    instance
}

/// A runner's answer to a change as the instance it changed, if it is one.
fn instance_of(machine: &str, answer: Value) -> Option<ProviderInstance> {
    serde_json::from_value(answer)
        .ok()
        .map(|instance| on_runner(machine, instance))
}

/// No instance `id` on `device`.
fn unknown(device: &str, id: &str) -> ProviderChangeError {
    ProviderChangeError::UnknownInstance {
        device: device.to_owned(),
        id: id.to_owned(),
    }
}

/// An instance id made from `label`: lower case, each character but a letter or digit a `-`,
/// trimmed of them; `_2`, `_3` and on when one of `taken` has it. `None` for a label with no
/// letter or digit.
#[must_use]
pub fn derive_id(label: &str, taken: &[&str]) -> Option<InstanceId> {
    let made: String = label
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let base = made.trim_matches('-');
    if base.is_empty() {
        return None;
    }
    let fit = |suffix: &str| -> String {
        let room = 64 - suffix.len();
        let head: String = base.chars().take(room).collect();
        format!("{}{suffix}", head.trim_end_matches('-'))
    };
    let first = fit("");
    if !taken.contains(&first.as_str()) {
        return InstanceId::new(first).ok();
    }
    // One of the first `taken.len() + 1` suffixes is always free.
    (2..=taken.len() + 2)
        .map(|n| fit(&format!("_{n}")))
        .find(|candidate| !taken.contains(&candidate.as_str()))
        .and_then(|candidate| InstanceId::new(candidate).ok())
}

/// Whether `write` keeps the rules an instance's runner applies that the server can check
/// without the instance (a label 1 to 60 characters once trimmed, an accent `#rrggbb` or empty,
/// variable names the rules take, known modes), so a write that breaks them never reaches it.
fn check_write(id: &InstanceId, write: &ProviderWrite) -> Result<(), ProviderChangeError> {
    let invalid = |why: String| ProviderChangeError::Invalid(why);
    let mut scratch = ProviderRecord::new(id.clone(), DriverKind::Claude, id.as_str());
    scratch
        .apply(&emberhut_core::providers::ProviderPatch {
            enabled: write.enabled,
            label: write.label.clone(),
            accent: write.accent.clone(),
        })
        .map_err(|error| invalid(format!("{error}.")))?;
    for variable in write.env.iter().flatten() {
        if let Some(refusal) = emberhut_core::providers::secrets::env_refusal(&variable.name) {
            return Err(invalid(format!("{refusal}.")));
        }
    }
    if let Some(mode) = write
        .modes
        .iter()
        .flatten()
        .find(|mode| RuntimeMode::parse(mode.as_str()).is_none())
    {
        return Err(invalid(format!("{} is not an access mode.", mode.as_str())));
    }
    Ok(())
}

/// What the Claude probe found, as an instance's health.
fn health_from(probed: &Probed) -> ProviderHealth {
    let status = &probed.status;
    let installed = match &status.state {
        ClaudeCliState::NotInstalled => false,
        ClaudeCliState::Error => status.binary_path.is_some() || status.version.is_some(),
        _ => true,
    };
    let auth = if status.logged_in {
        ProviderAuth::Authenticated
    } else if matches!(status.state, ClaudeCliState::InstalledNotLoggedIn) {
        ProviderAuth::Unauthenticated
    } else {
        ProviderAuth::Unknown
    };
    let auth_detail = if status.logged_in {
        status
            .subscription
            .clone()
            .or_else(|| status.auth_method.clone())
    } else if auth == ProviderAuth::Unauthenticated {
        status.detail.clone()
    } else {
        None
    };
    let error = match &status.state {
        ClaudeCliState::Error => Some(
            status
                .detail
                .clone()
                .unwrap_or_else(|| "The Claude Code check failed.".to_owned()),
        ),
        ClaudeCliState::NotInstalled => Some(
            status
                .detail
                .clone()
                .unwrap_or_else(|| "Claude Code isn't installed on the server.".to_owned()),
        ),
        _ => None,
    };
    ProviderHealth {
        installed,
        version: status.version.clone(),
        auth,
        auth_detail,
        checked_at: Some(timestamp_to_api(probed.at)),
        error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(state: ClaudeCliState, logged_in: bool) -> ClaudeCliStatus {
        ClaudeCliStatus {
            state,
            binary_path: Some("/usr/bin/claude".to_owned()),
            version: Some("2.1.341".to_owned()),
            logged_in,
            auth_method: Some("claude.ai".to_owned()),
            subscription: Some("Claude Max".to_owned()),
            email: Some("someone@example.com".to_owned()),
            org_name: None,
            config_dir: None,
            detail: Some("Run claude login.".to_owned()),
        }
    }

    fn probed(status: ClaudeCliStatus) -> Probed {
        Probed {
            status,
            at: "2026-12-10T10:00:00Z".parse().unwrap(),
        }
    }

    #[test]
    fn acp_models_route_by_the_agent_s_list_then_the_family() {
        let extra = vec!["qwen-coder".to_owned()];
        assert!(runs_on_acp("gemini-pro-orchestrator-neon", &[]));
        assert!(runs_on_acp("gemini-4-neon-high", &[]));
        assert!(runs_on_acp("qwen-coder", &extra));
        assert!(!runs_on_acp("qwen-coder", &[]));
        assert!(!runs_on_acp("claude-opus-5-5[1m]", &extra));
        assert!(!runs_on_acp("a-model", &[]));
    }

    #[test]
    fn the_probe_s_findings_read_as_health_without_the_login_s_email() {
        let signed_in = health_from(&probed(status(ClaudeCliState::Ready, true)));
        assert!(signed_in.installed);
        assert_eq!(signed_in.auth, ProviderAuth::Authenticated);
        assert_eq!(signed_in.auth_detail.as_deref(), Some("Claude Max"));
        assert_eq!(signed_in.version.as_deref(), Some("2.1.341"));
        assert!(signed_in.checked_at.is_some() && signed_in.error.is_none());
        let wire = serde_json::to_string(&signed_in).unwrap();
        assert!(!wire.contains("example.com"), "{wire}");

        let out = health_from(&probed(status(ClaudeCliState::InstalledNotLoggedIn, false)));
        assert_eq!(out.auth, ProviderAuth::Unauthenticated);
        assert_eq!(out.auth_detail.as_deref(), Some("Run claude login."));

        let mut missing = status(ClaudeCliState::NotInstalled, false);
        missing.binary_path = None;
        missing.version = None;
        let missing = health_from(&probed(missing));
        assert!(!missing.installed);
        assert_eq!(missing.auth, ProviderAuth::Unknown);
        assert!(missing.error.is_some());
    }

    #[test]
    fn a_patch_that_breaks_the_runner_s_rules_is_refused_here() {
        let id = InstanceId::new("dev4").unwrap();
        let patch = |label: Option<&str>, accent: Option<&str>| ProviderPatch {
            enabled: Some(false),
            label: label.map(str::to_owned),
            accent: accent.map(str::to_owned),
        };
        let check = |p: ProviderPatch| {
            check_write(
                &id,
                &ProviderWrite {
                    enabled: p.enabled,
                    label: p.label,
                    accent: p.accent,
                    ..ProviderWrite::default()
                },
            )
        };
        assert!(check(patch(Some("Team Max 4"), Some("#C2410C"))).is_ok());
        assert!(check(patch(None, Some(""))).is_ok());
        assert!(matches!(
            check(patch(Some("   "), None)),
            Err(ProviderChangeError::Invalid(_))
        ));
        assert!(matches!(
            check(patch(None, Some("orange"))),
            Err(ProviderChangeError::Invalid(_))
        ));
    }

    #[test]
    fn a_write_with_a_denied_variable_or_an_unknown_mode_is_refused_here() {
        let id = InstanceId::new("dsh").unwrap();
        let env = |name: &str| ProviderWrite {
            env: Some(vec![emberhut_api::providers::EnvWrite {
                name: name.to_owned(),
                value: Some("x".to_owned()),
                sensitive: false,
            }]),
            ..ProviderWrite::default()
        };
        for denied in ["LD_PRELOAD", "path", "EMBERHUT_TOKEN", "1X"] {
            assert!(
                matches!(
                    check_write(&id, &env(denied)),
                    Err(ProviderChangeError::Invalid(_))
                ),
                "{denied}"
            );
        }
        assert!(check_write(&id, &env("OPENAI_API_KEY")).is_ok());
        let modes = ProviderWrite {
            modes: Some(vec![AccessMode::from("root")]),
            ..ProviderWrite::default()
        };
        assert!(matches!(
            check_write(&id, &modes),
            Err(ProviderChangeError::Invalid(_))
        ));
    }

    #[test]
    fn ids_are_made_from_labels_and_never_taken_twice() {
        let id = |label: &str, taken: &[&str]| derive_id(label, taken).map(|i| i.to_string());
        assert_eq!(id("Dev shell", &[]).as_deref(), Some("dev-shell"));
        assert_eq!(id("  Team (Max) 4! ", &[]).as_deref(), Some("team--max--4"));
        assert_eq!(
            id("Dev shell", &["dev-shell"]).as_deref(),
            Some("dev-shell_2")
        );
        assert_eq!(
            id("Dev shell", &["dev-shell", "dev-shell_2"]).as_deref(),
            Some("dev-shell_3")
        );
        assert_eq!(id("!!!", &[]), None);
        let long = "a".repeat(80);
        let made = id(&long, &[&"a".repeat(64)]).unwrap();
        assert_eq!(made.len(), 64);
        assert!(made.ends_with("_2"));
    }

    #[test]
    fn the_descriptors_are_the_core_s_drivers() {
        let listed = descriptors();
        assert_eq!(
            listed.iter().map(|d| d.driver.as_str()).collect::<Vec<_>>(),
            ["claude", "codex", "opencode", "acp", "http"]
        );
        assert_eq!(listed[3].model_prefixes, ["gemini-"]);
    }
}
