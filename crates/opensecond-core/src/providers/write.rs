//! An owner's full change to an instance, or a new one: its identity, its driver's config
//! fields, its environment and its access modes, checked against its driver's
//! [`ProviderDescriptor`].
//!
//! Working out a change never touches a secret store: [`ProviderRecord::plan_write`] gives the
//! record as it would be and the [`SecretOp`]s that go with it, and the device carries out both.
//! A secret's value is in a write once, on its way to the store; a record holds only its key.

use std::collections::BTreeMap;

use super::compaction::{
    IdleCompactionMode, MAX_AUTO_COMPACT_WINDOW, MAX_IDLE_TIMEOUT_MINUTES, MIN_AUTO_COMPACT_WINDOW,
    MIN_IDLE_TIMEOUT_MINUTES,
};
use super::modes::RuntimeMode;
use super::schema::{Control, FieldSpec, descriptor};
use super::secrets::{
    EnvEntry, EnvRefusal, SecretOp, env_refusal, env_secret_key, env_value_ok, secret_key,
};
use super::{
    DriverKind, HttpEndpoint, InstanceId, PatchError, ProviderDescriptor, ProviderPatch,
    ProviderRecord,
};

/// A config field's value: a line of text or a list of words.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(untagged))]
pub enum ConfigValue {
    /// Text (an empty one clears an optional field, or a secret).
    Text(String),
    /// A list of words (arguments, model ids).
    List(Vec<String>),
}

/// One environment variable in a write.
#[derive(Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct EnvWrite {
    /// Its name.
    pub name: String,
    /// Its value. Left out for a sensitive one that is already set: it keeps its value.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub value: Option<String>,
    /// Whether its value goes to the secret store (and is never shown again).
    #[cfg_attr(feature = "serde", serde(default))]
    pub sensitive: bool,
}

impl std::fmt::Debug for EnvWrite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let value = match (&self.value, self.sensitive) {
            (None, _) => "None",
            (Some(_), true) => "Some(••••)",
            (Some(v), false) => v.as_str(),
        };
        f.debug_struct("EnvWrite")
            .field("name", &self.name)
            .field("value", &value)
            .field("sensitive", &self.sensitive)
            .finish()
    }
}

/// An owner's change to an instance: each part given replaces the instance's. The quick
/// switches (`enabled`, `label`, `accent`) are a [`ProviderPatch`]'s.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct ProviderWrite {
    /// May it be picked.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub enabled: Option<bool>,
    /// Its name in words (1 to 60 characters).
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub label: Option<String>,
    /// Its colour, `#rrggbb`; an empty string clears it.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub accent: Option<String>,
    /// Config fields by key; a field left out keeps its value, an empty text clears it.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub config: Option<BTreeMap<String, ConfigValue>>,
    /// Its whole environment, replacing the one it has.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub env: Option<Vec<EnvWrite>>,
    /// The access modes it may run with (empty: all of its driver's).
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub modes: Option<Vec<RuntimeMode>>,
    /// Failover priority order (lower tried first).
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub order: Option<i64>,
    /// Work groups it takes inside a pool.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub groups: Option<Vec<String>>,
    /// Whether it takes only its groups' work.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub groups_only: Option<bool>,
    /// Whether it is opt-in only inside a pool.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub opt_in: Option<bool>,
}

impl ProviderWrite {
    /// The quick-switch part of it.
    #[must_use]
    pub fn patch(&self) -> ProviderPatch {
        ProviderPatch {
            enabled: self.enabled,
            label: self.label.clone(),
            accent: self.accent.clone(),
            order: self.order,
            groups: self.groups.clone(),
            groups_only: self.groups_only,
            opt_in: self.opt_in,
        }
    }
}

impl From<ProviderPatch> for ProviderWrite {
    fn from(p: ProviderPatch) -> Self {
        Self {
            enabled: p.enabled,
            label: p.label,
            accent: p.accent,
            order: p.order,
            groups: p.groups,
            groups_only: p.groups_only,
            opt_in: p.opt_in,
            ..Self::default()
        }
    }
}

/// Why a write can't be made.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum WriteError {
    /// The label or accent is wrong.
    #[error(transparent)]
    Patch(#[from] PatchError),
    /// This version doesn't know the driver, so it can't check its fields.
    #[error("{0} is not a driver this runner knows")]
    UnknownDriver(String),
    /// A driver doesn't take more than one instance on a device.
    #[error("this device already has its one {0} instance")]
    OneOnly(String),
    /// An instance with the id is already there.
    #[error("there is already a provider {0} on this device")]
    Taken(String),
    /// A field the driver doesn't have.
    #[error("{0} is not a field of this provider")]
    UnknownField(String),
    /// A field's value is the wrong shape or not one of its choices.
    #[error("{field}: {why}")]
    Field {
        /// The field.
        field: String,
        /// What is wrong.
        why: String,
    },
    /// A required field is empty.
    #[error("{0} is required")]
    Required(String),
    /// An environment variable can't be taken.
    #[error(transparent)]
    Env(#[from] EnvRefusal),
    /// A sensitive variable has no value and none is kept.
    #[error("{0} needs a value")]
    EnvValue(String),
    /// A mode the driver doesn't offer.
    #[error("this provider doesn't offer the {0} mode")]
    Mode(String),
}

fn field_err(field: &str, why: impl Into<String>) -> WriteError {
    WriteError::Field {
        field: field.to_owned(),
        why: why.into(),
    }
}

impl ProviderRecord {
    /// Its driver's descriptor.
    ///
    /// # Errors
    /// This version doesn't know the driver.
    pub fn descriptor(&self) -> Result<&'static ProviderDescriptor, WriteError> {
        descriptor(&self.driver).ok_or_else(|| WriteError::UnknownDriver(self.driver.to_string()))
    }

    /// The value of its non-secret config field `key`, when set.
    #[must_use]
    pub fn config_value(&self, key: &str) -> Option<ConfigValue> {
        let text = |v: &Option<String>| v.clone().map(ConfigValue::Text);
        let list = |v: &Vec<String>| (!v.is_empty()).then(|| ConfigValue::List(v.clone()));
        match (&self.driver, key) {
            (
                DriverKind::Claude | DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode,
                "command",
            ) => text(&self.command),
            (
                DriverKind::Claude | DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode,
                "args",
            ) => list(&self.args),
            (DriverKind::Claude, "configDir") => text(&self.config_dir),
            (DriverKind::Claude, "email") => text(&self.email),
            (DriverKind::Claude, "idleTimeoutMinutes") => self
                .compaction
                .as_ref()
                .and_then(|c| c.idle_timeout_minutes)
                .map(|m| ConfigValue::Text(m.to_string())),
            (DriverKind::Claude, "autoCompactWindow") => self
                .compaction
                .as_ref()
                .and_then(|c| c.auto_compact_window)
                .map(|w| ConfigValue::Text(w.to_string())),
            (DriverKind::Claude, "idleCompaction") => self
                .compaction
                .as_ref()
                .and_then(|c| c.idle_compaction)
                .map(|m| ConfigValue::Text(m.word().to_owned())),
            (DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode, "models") => {
                list(&self.acp_models)
            }
            (DriverKind::Codex, "codexHome") => text(&self.codex_home),
            (DriverKind::Codex, "shadowHome") => text(&self.shadow_home),
            (DriverKind::OpenCode, "serverUrl") => text(&self.server_url),
            (DriverKind::Http, "endpoint") => Some(ConfigValue::Text(
                match self.endpoint.unwrap_or_default() {
                    HttpEndpoint::Api => "api",
                    HttpEndpoint::Bedrock => "bedrock",
                }
                .to_owned(),
            )),
            (DriverKind::Http, "baseUrl") => text(&self.base_url),
            (DriverKind::Http, "region") => text(&self.region),
            _ => None,
        }
    }

    /// Every non-secret config field that is set, by key. Never a secret.
    #[must_use]
    pub fn config_values(&self) -> BTreeMap<String, ConfigValue> {
        let Ok(d) = self.descriptor() else {
            return BTreeMap::new();
        };
        d.fields
            .iter()
            .filter(|f| f.control != Control::Secret)
            .filter_map(|f| self.config_value(f.key).map(|v| (f.key.to_owned(), v)))
            .collect()
    }

    /// The store key of each of its secret fields that has one, by field key.
    #[must_use]
    pub fn secret_fields(&self) -> BTreeMap<String, String> {
        let mut out = BTreeMap::new();
        if self.driver == DriverKind::Http
            && let Some(k) = &self.key_file
        {
            out.insert("apiKey".to_owned(), k.clone());
        }
        if self.driver == DriverKind::OpenCode
            && let Some(k) = &self.server_password_key
        {
            out.insert("serverPassword".to_owned(), k.clone());
        }
        out
    }

    /// Every store key it holds: its secret fields' and its sensitive variables'.
    #[must_use]
    pub fn secret_keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.secret_fields().into_values().collect();
        keys.extend(self.env.iter().filter_map(|e| e.secret.clone()));
        keys
    }

    /// A new instance of `driver` with `id` and `write` (which must give a label), checked
    /// against the device's `existing` instances. Returns it and the secret store's changes.
    ///
    /// # Errors
    /// [`WriteError`].
    pub fn create(
        id: InstanceId,
        driver: DriverKind,
        write: &ProviderWrite,
        existing: &[Self],
    ) -> Result<(Self, Vec<SecretOp>), WriteError> {
        if existing.iter().any(|r| r.id == id) {
            return Err(WriteError::Taken(id.to_string()));
        }
        let d = descriptor(&driver).ok_or_else(|| WriteError::UnknownDriver(driver.to_string()))?;
        if !d.multi_instance && existing.iter().any(|r| r.driver == driver) {
            return Err(WriteError::OneOnly(d.label.to_owned()));
        }
        let label = write.label.clone().unwrap_or_default();
        let blank = Self::new(id, driver, label.trim());
        // An empty label is refused by the patch check.
        let mut first = write.clone();
        first.label = Some(label);
        let (record, ops) = blank.plan_write(&first)?;
        Ok((record, ops))
    }

    /// The record as `write` would leave it, and the secret store's changes. Every required
    /// field the driver shows must be set afterwards.
    ///
    /// # Errors
    /// [`WriteError`].
    pub fn plan_write(&self, write: &ProviderWrite) -> Result<(Self, Vec<SecretOp>), WriteError> {
        let d = self.descriptor()?;
        let mut next = self.clone();
        next.apply(&write.patch())?;
        let mut ops = Vec::new();
        if let Some(config) = &write.config {
            for (key, value) in config {
                let field = d
                    .field(key)
                    .ok_or_else(|| WriteError::UnknownField(key.clone()))?;
                next.set_field(field, value, &mut ops)?;
            }
        }
        if let Some(env) = &write.env {
            next.env = plan_env(&self.id, &self.env, env, &mut ops)?;
        }
        if let Some(modes) = &write.modes {
            if let Some(m) = modes.iter().find(|m| !d.modes.contains(m)) {
                return Err(WriteError::Mode(m.word().to_owned()));
            }
            let mut modes = modes.clone();
            modes.sort_unstable();
            modes.dedup();
            next.modes = if modes.len() == d.modes.len() {
                Vec::new()
            } else {
                modes
            };
        }
        let pending: BTreeMap<&str, bool> = ops
            .iter()
            .filter_map(|op| match op {
                SecretOp::Put(k, _) => Some((k.as_str(), true)),
                SecretOp::Remove(_) => None,
            })
            .collect();
        for f in d.fields.iter().filter(|f| f.required) {
            let shown = f.visible(|k| match next.config_value(k) {
                Some(ConfigValue::Text(t)) => Some(t),
                _ => None,
            });
            let set = if f.control == Control::Secret {
                next.secret_fields().contains_key(f.key)
                    || pending.contains_key(secret_key(&next.id, f.key).as_str())
            } else {
                next.config_value(f.key).is_some()
            };
            if shown && !set {
                return Err(WriteError::Required(f.title.to_owned()));
            }
        }
        Ok((next, ops))
    }

    /// Sets one config field to `value`.
    fn set_field(
        &mut self,
        field: &FieldSpec,
        value: &ConfigValue,
        ops: &mut Vec<SecretOp>,
    ) -> Result<(), WriteError> {
        let key = field.key;
        let text = match value {
            ConfigValue::Text(t) if !field.control.is_list() => Some(t.trim().to_owned()),
            ConfigValue::List(_) if field.control.is_list() => None,
            _ => {
                return Err(field_err(
                    key,
                    if field.control.is_list() {
                        "a list of words"
                    } else {
                        "a line of text"
                    },
                ));
            }
        };
        let list = match value {
            ConfigValue::List(items) => {
                if items.len() > 64 || items.iter().any(|a| a.len() > 4096 || a.contains('\0')) {
                    return Err(field_err(key, "at most 64 rows of up to 4096 characters"));
                }
                items.clone()
            }
            ConfigValue::Text(_) => Vec::new(),
        };
        let text = text.unwrap_or_default();
        if text.len() > 4096 || text.contains('\0') || text.contains('\n') {
            return Err(field_err(key, "one line of up to 4096 characters"));
        }
        let opt = || (!text.is_empty()).then(|| text.clone());
        if let Control::Select(choices) = field.control
            && (!text.is_empty() || field.required)
            && !choices.iter().any(|c| c.value == text)
        {
            return Err(field_err(key, "not one of its choices"));
        }
        match (&self.driver, key) {
            (
                DriverKind::Claude | DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode,
                "command",
            ) => self.command = opt(),
            (
                DriverKind::Claude | DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode,
                "args",
            ) => self.args = list,
            (DriverKind::Claude, _) => self.set_claude_field(key, opt())?,
            (DriverKind::Acp | DriverKind::Codex | DriverKind::OpenCode, "models") => {
                self.acp_models = parse_models(key, &list)?;
            }
            (DriverKind::Codex, "codexHome") => self.codex_home = opt(),
            (DriverKind::Codex, "shadowHome") => self.shadow_home = opt(),
            (DriverKind::OpenCode, "serverUrl" | "serverPassword") => {
                self.set_opencode_field(key, &text, ops)?;
            }
            (DriverKind::Http, "endpoint") => {
                self.endpoint = Some(if text == "bedrock" {
                    HttpEndpoint::Bedrock
                } else {
                    HttpEndpoint::Api
                });
            }
            (DriverKind::Http, "baseUrl") => {
                if let Some(u) = opt()
                    && !(u.starts_with("https://") || u.starts_with("http://"))
                {
                    return Err(field_err(key, "an http(s) address"));
                }
                self.base_url = opt();
            }
            (DriverKind::Http, "region") => self.region = opt(),
            (DriverKind::Http, "apiKey") => {
                let store_key = self
                    .key_file
                    .clone()
                    .unwrap_or_else(|| secret_key(&self.id, key));
                set_secret_field(&mut self.key_file, &store_key, &text, ops);
            }
            _ => return Err(WriteError::UnknownField(key.to_owned())),
        }
        Ok(())
    }

    fn set_claude_field(&mut self, key: &str, value: Option<String>) -> Result<(), WriteError> {
        match key {
            "configDir" => self.config_dir = value,
            "email" => self.email = value,
            "idleTimeoutMinutes" => {
                let mut policy = self.compaction.take().unwrap_or_default();
                policy.idle_timeout_minutes = match value {
                    None => None,
                    Some(raw) => {
                        let mins: u32 = raw
                            .parse()
                            .map_err(|_| field_err(key, "a whole number of minutes"))?;
                        if !(MIN_IDLE_TIMEOUT_MINUTES..=MAX_IDLE_TIMEOUT_MINUTES).contains(&mins) {
                            return Err(field_err(
                                key,
                                format!(
                                    "between {MIN_IDLE_TIMEOUT_MINUTES} and {MAX_IDLE_TIMEOUT_MINUTES} minutes"
                                ),
                            ));
                        }
                        Some(mins)
                    }
                };
                self.compaction = (!policy.is_empty()).then_some(policy);
            }
            "autoCompactWindow" => {
                let mut policy = self.compaction.take().unwrap_or_default();
                policy.auto_compact_window = match value {
                    None => None,
                    Some(raw) => {
                        let tokens: u32 = raw
                            .parse()
                            .map_err(|_| field_err(key, "a whole number of tokens"))?;
                        if !(MIN_AUTO_COMPACT_WINDOW..=MAX_AUTO_COMPACT_WINDOW).contains(&tokens) {
                            return Err(field_err(
                                key,
                                format!(
                                    "between {MIN_AUTO_COMPACT_WINDOW} and {MAX_AUTO_COMPACT_WINDOW} tokens"
                                ),
                            ));
                        }
                        Some(tokens)
                    }
                };
                self.compaction = (!policy.is_empty()).then_some(policy);
            }
            "idleCompaction" => {
                let mut policy = self.compaction.take().unwrap_or_default();
                policy.idle_compaction = match value {
                    None => None,
                    Some(raw) => match IdleCompactionMode::parse(&raw) {
                        Some(IdleCompactionMode::Default) => None,
                        Some(mode) => Some(mode),
                        None => return Err(field_err(key, "not one of its choices")),
                    },
                };
                self.compaction = (!policy.is_empty()).then_some(policy);
            }
            _ => return Err(WriteError::UnknownField(key.to_owned())),
        }
        Ok(())
    }

    fn set_opencode_field(
        &mut self,
        key: &str,
        text: &str,
        ops: &mut Vec<SecretOp>,
    ) -> Result<(), WriteError> {
        match key {
            "serverUrl" => {
                if text.is_empty() {
                    self.server_url = None;
                } else {
                    let parsed =
                        url::Url::parse(text).map_err(|_| field_err(key, "an http(s) address"))?;
                    if !matches!(parsed.scheme(), "http" | "https")
                        || parsed.host_str().is_none_or(str::is_empty)
                        || !parsed.username().is_empty()
                        || parsed.password().is_some()
                    {
                        return Err(field_err(key, "an http(s) address without credentials"));
                    }
                    self.server_url = Some(text.to_owned());
                }
            }
            "serverPassword" => {
                let store_key = self
                    .server_password_key
                    .clone()
                    .unwrap_or_else(|| secret_key(&self.id, key));
                set_secret_field(&mut self.server_password_key, &store_key, text, ops);
            }
            _ => return Err(WriteError::UnknownField(key.to_owned())),
        }
        Ok(())
    }
}

fn parse_models(key: &str, list: &[String]) -> Result<Vec<String>, WriteError> {
    let mut models: Vec<String> = Vec::new();
    for m in list.iter().map(|m| m.trim()).filter(|m| !m.is_empty()) {
        if m.chars().any(char::is_whitespace) {
            return Err(field_err(key, "model ids have no spaces"));
        }
        if !models.iter().any(|x| x == m) {
            models.push(m.to_owned());
        }
    }
    Ok(models)
}

fn set_secret_field(
    slot: &mut Option<String>,
    store_key: &str,
    text: &str,
    ops: &mut Vec<SecretOp>,
) {
    if text.is_empty() {
        if slot.take().is_some() {
            ops.push(SecretOp::Remove(store_key.to_owned()));
        }
    } else {
        *slot = Some(store_key.to_owned());
        ops.push(SecretOp::Put(store_key.to_owned(), text.to_owned()));
    }
}

/// The environment `asked` leaves an instance with, given the one it has (`had`), adding the
/// store's changes to `ops`.
fn plan_env(
    id: &InstanceId,
    had: &[EnvEntry],
    asked: &[EnvWrite],
    ops: &mut Vec<SecretOp>,
) -> Result<Vec<EnvEntry>, WriteError> {
    if asked.len() > 64 {
        return Err(field_err("env", "at most 64 variables"));
    }
    let mut out: Vec<EnvEntry> = Vec::new();
    for w in asked {
        if let Some(refusal) = env_refusal(&w.name) {
            return Err(refusal.into());
        }
        if out.iter().any(|e| e.name == w.name) {
            return Err(EnvRefusal::Twice(w.name.clone()).into());
        }
        if w.value.as_deref().is_some_and(|v| !env_value_ok(v)) {
            return Err(EnvRefusal::Value(w.name.clone()).into());
        }
        let before = had.iter().find(|e| e.name == w.name);
        let entry = if w.sensitive {
            let key = env_secret_key(id, &w.name);
            match &w.value {
                Some(v) => {
                    ops.push(SecretOp::Put(key.clone(), v.clone()));
                    EnvEntry {
                        name: w.name.clone(),
                        value: None,
                        secret: Some(key),
                    }
                }
                None => match before.and_then(|e| e.secret.clone()) {
                    Some(kept) => EnvEntry {
                        name: w.name.clone(),
                        value: None,
                        secret: Some(kept),
                    },
                    None => return Err(WriteError::EnvValue(w.name.clone())),
                },
            }
        } else {
            EnvEntry {
                name: w.name.clone(),
                value: Some(w.value.clone().unwrap_or_default()),
                secret: None,
            }
        };
        out.push(entry);
    }
    for gone in had.iter().filter_map(|e| e.secret.as_ref()) {
        if !out.iter().any(|e| e.secret.as_ref() == Some(gone)) {
            ops.push(SecretOp::Remove(gone.clone()));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(s: &str) -> InstanceId {
        InstanceId::new(s).unwrap()
    }

    fn text(s: &str) -> ConfigValue {
        ConfigValue::Text(s.to_owned())
    }

    fn config(pairs: &[(&str, ConfigValue)]) -> BTreeMap<String, ConfigValue> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect()
    }

    #[test]
    fn a_local_acp_command_is_created_with_its_args_and_env() {
        let write = ProviderWrite {
            label: Some("Dev shell".to_owned()),
            accent: Some("#7C3AED".to_owned()),
            config: Some(config(&[
                ("command", text("dsh")),
                (
                    "args",
                    ConfigValue::List(vec!["acp".to_owned(), "--fast".to_owned()]),
                ),
            ])),
            env: Some(vec![
                EnvWrite {
                    name: "OPENAI_API_KEY".to_owned(),
                    value: Some("sk-very-secret-value-1234".to_owned()),
                    sensitive: true,
                },
                EnvWrite {
                    name: "LOG".to_owned(),
                    value: Some("info".to_owned()),
                    sensitive: false,
                },
            ]),
            ..ProviderWrite::default()
        };
        let (r, ops) = ProviderRecord::create(id("dsh"), DriverKind::Acp, &write, &[]).unwrap();
        assert_eq!(r.command.as_deref(), Some("dsh"));
        assert_eq!(r.args, ["acp", "--fast"]);
        assert_eq!(
            r.env[0].secret.as_deref(),
            Some("provider.dsh.env.OPENAI_API_KEY")
        );
        assert_eq!(r.env[0].value, None);
        assert_eq!(r.env[1].value.as_deref(), Some("info"));
        assert_eq!(
            ops,
            [SecretOp::Put(
                "provider.dsh.env.OPENAI_API_KEY".to_owned(),
                "sk-very-secret-value-1234".to_owned()
            )]
        );
        assert!(!r.config_values().contains_key("apiKey"));
        let missing = ProviderWrite {
            label: Some("x".to_owned()),
            ..ProviderWrite::default()
        };
        assert_eq!(
            ProviderRecord::create(id("x"), DriverKind::Acp, &missing, &[]).unwrap_err(),
            WriteError::Required("Executable".to_owned())
        );
        assert_eq!(
            ProviderRecord::create(id("dsh"), DriverKind::Acp, &write, &[r]).unwrap_err(),
            WriteError::Taken("dsh".to_owned())
        );
    }

    #[test]
    fn denied_variables_and_unknown_fields_are_refused() {
        let r = ProviderRecord::new(id("c"), DriverKind::Claude, "C");
        for name in [
            "LD_PRELOAD",
            "DYLD_INSERT_LIBRARIES",
            "PATH",
            "OPENSECOND_TOKEN",
        ] {
            let w = ProviderWrite {
                env: Some(vec![EnvWrite {
                    name: name.to_owned(),
                    value: Some("x".to_owned()),
                    sensitive: false,
                }]),
                ..ProviderWrite::default()
            };
            assert!(
                matches!(
                    r.plan_write(&w),
                    Err(WriteError::Env(EnvRefusal::Denied(_)))
                ),
                "{name}"
            );
        }
        let w = ProviderWrite {
            config: Some(config(&[("apiKey", text("x"))])),
            ..ProviderWrite::default()
        };
        assert_eq!(
            r.plan_write(&w).unwrap_err(),
            WriteError::UnknownField("apiKey".to_owned())
        );
    }

    #[test]
    fn a_sensitive_variable_keeps_its_value_until_changed_or_dropped() {
        let mut r = ProviderRecord::new(id("a"), DriverKind::Acp, "A");
        r.command = Some("agy".to_owned());
        r.env = vec![EnvEntry {
            name: "KEY".to_owned(),
            value: None,
            secret: Some("provider.a.env.KEY".to_owned()),
        }];
        let keep = ProviderWrite {
            env: Some(vec![EnvWrite {
                name: "KEY".to_owned(),
                value: None,
                sensitive: true,
            }]),
            ..ProviderWrite::default()
        };
        let (kept, ops) = r.plan_write(&keep).unwrap();
        assert_eq!(kept.env, r.env);
        assert_eq!(ops, []);
        let (dropped, ops) = r
            .plan_write(&ProviderWrite {
                env: Some(vec![]),
                ..ProviderWrite::default()
            })
            .unwrap();
        assert_eq!(dropped.env, []);
        assert_eq!(ops, [SecretOp::Remove("provider.a.env.KEY".to_owned())]);
        let fresh = ProviderRecord::new(id("b"), DriverKind::Acp, "B");
        assert_eq!(
            fresh.plan_write(&keep).unwrap_err(),
            WriteError::EnvValue("KEY".to_owned())
        );
    }

    #[test]
    fn an_api_key_is_write_only_and_bedrock_needs_a_region() {
        let w = ProviderWrite {
            label: Some("Team API".to_owned()),
            config: Some(config(&[
                ("endpoint", text("api")),
                ("apiKey", text("sk-ant-0123456789")),
            ])),
            ..ProviderWrite::default()
        };
        let (r, ops) = ProviderRecord::create(id("team"), DriverKind::Http, &w, &[]).unwrap();
        assert_eq!(r.key_file.as_deref(), Some("provider.team.apiKey"));
        assert_eq!(ops.len(), 1);
        assert!(!r.config_values().contains_key("apiKey"));
        assert_eq!(r.secret_fields()["apiKey"], "provider.team.apiKey");
        let bedrock = ProviderWrite {
            config: Some(config(&[("endpoint", text("bedrock"))])),
            ..ProviderWrite::default()
        };
        assert_eq!(
            r.plan_write(&bedrock).unwrap_err(),
            WriteError::Required("AWS region".to_owned())
        );
        let bad = ProviderWrite {
            config: Some(config(&[("endpoint", text("vertex"))])),
            ..ProviderWrite::default()
        };
        assert!(matches!(r.plan_write(&bad), Err(WriteError::Field { .. })));
    }

    #[test]
    fn modes_narrow_and_all_of_them_is_none() {
        let r = ProviderRecord::new(id("c"), DriverKind::Claude, "C");
        let (n, _) = r
            .plan_write(&ProviderWrite {
                modes: Some(vec![RuntimeMode::AutoEdits, RuntimeMode::Supervised]),
                ..ProviderWrite::default()
            })
            .unwrap();
        assert_eq!(n.modes, [RuntimeMode::Supervised, RuntimeMode::AutoEdits]);
        let (n, _) = r
            .plan_write(&ProviderWrite {
                modes: Some(RuntimeMode::ALL.to_vec()),
                ..ProviderWrite::default()
            })
            .unwrap();
        assert_eq!(n.modes, []);
    }

    #[test]
    fn claude_compaction_codex_and_opencode_fields_validate_and_persist() {
        let claude = ProviderRecord::new(id("c"), DriverKind::Claude, "C");
        let (c, _) = claude
            .plan_write(&ProviderWrite {
                config: Some(config(&[
                    ("idleTimeoutMinutes", text("30")),
                    ("autoCompactWindow", text("350000")),
                    ("idleCompaction", text("before-cache-expires")),
                ])),
                ..ProviderWrite::default()
            })
            .unwrap();
        let comp = c.compaction.as_ref().unwrap();
        assert_eq!(comp.idle_timeout_minutes, Some(30));
        assert_eq!(comp.auto_compact_window, Some(350_000));
        assert_eq!(
            comp.idle_compaction,
            Some(IdleCompactionMode::BeforeCacheExpires)
        );
        assert!(
            claude
                .plan_write(&ProviderWrite {
                    config: Some(config(&[("autoCompactWindow", text("50000"))])),
                    ..ProviderWrite::default()
                })
                .is_err()
        );

        let (codex, _) = ProviderRecord::create(
            id("codex-work"),
            DriverKind::Codex,
            &ProviderWrite {
                label: Some("Codex Work".to_owned()),
                config: Some(config(&[
                    ("codexHome", text("/tmp/codex-shared")),
                    ("shadowHome", text("/tmp/codex-shadow")),
                    ("models", ConfigValue::List(vec!["gpt-5.4".to_owned()])),
                ])),
                ..ProviderWrite::default()
            },
            &[],
        )
        .unwrap();
        assert_eq!(codex.codex_home.as_deref(), Some("/tmp/codex-shared"));
        assert_eq!(codex.shadow_home.as_deref(), Some("/tmp/codex-shadow"));
        assert_eq!(codex.acp_models, ["gpt-5.4"]);

        let (oc, ops) = ProviderRecord::create(
            id("oc"),
            DriverKind::OpenCode,
            &ProviderWrite {
                label: Some("OpenCode".to_owned()),
                config: Some(config(&[
                    ("serverUrl", text("http://127.0.0.1:4096")),
                    ("serverPassword", text("opencode-pass-1234")),
                ])),
                ..ProviderWrite::default()
            },
            &[],
        )
        .unwrap();
        assert_eq!(oc.server_url.as_deref(), Some("http://127.0.0.1:4096"));
        assert_eq!(
            oc.server_password_key.as_deref(),
            Some("provider.oc.serverPassword")
        );
        assert_eq!(
            ops,
            [SecretOp::Put(
                "provider.oc.serverPassword".to_owned(),
                "opencode-pass-1234".to_owned()
            )]
        );
        assert!(!oc.config_values().contains_key("serverPassword"));
    }
}
