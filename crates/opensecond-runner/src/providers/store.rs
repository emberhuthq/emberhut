//! `providers.json`: every provider instance this runner has, in one file only its owner may
//! read. It is the one list the runner reads (each time, as the owner may edit it while the
//! runner runs) and writes.
//!
//! The file is `{"version": 1, "instances": [<record>, ...]}`, each record a
//! [`ProviderRecord`] in camelCase. When there is none, the first read (or the runner's start)
//! makes it once from what came before: the accounts file (`accountsFile`), the rows of an
//! older `accounts.json` beside it that the accounts file doesn't list, and the configured ACP
//! agent. Those files are copied to `<file>.pre-providers` and never changed; a runner with
//! neither starts with the agent's default login.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use opensecond_core::providers::{
    DriverKind, InstanceId, PatchError, ProviderPatch, ProviderRecord, ProviderWrite, SecretOp,
    SecretStore as _, WriteError,
};
use serde::{Deserialize, Serialize};

use super::secrets::FileSecretStore;
use crate::accounts::list::{self, Account};
use crate::config::{AcpSetup, Config};

/// The providers file's format version this runner reads and writes.
pub const VERSION: u32 = 1;
/// The id of the ACP agent's instance.
pub const ACP_ID: &str = "acp";
/// What a copy of a file the import read is called: `<file>` and this.
pub const BACKUP_SUFFIX: &str = ".pre-providers";

/// The file as written.
#[derive(Debug, Serialize, Deserialize)]
struct File {
    version: u32,
    #[serde(default)]
    instances: Vec<ProviderRecord>,
}

/// A providers file that is wrong or can't be had, with why.
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct ProvidersError(pub String);

/// Why an instance wasn't changed.
#[derive(Debug, thiserror::Error)]
pub enum UpdateError {
    /// No instance has that id.
    #[error("no provider {0} on this runner")]
    Missing(String),
    /// The change can't be made.
    #[error(transparent)]
    Patch(#[from] PatchError),
    /// The write breaks a rule of its driver's (a field, a variable, a mode, a taken id).
    #[error(transparent)]
    Write(#[from] WriteError),
    /// The file can't be read or written.
    #[error(transparent)]
    File(#[from] ProvidersError),
    /// A secret can't be written or removed.
    #[error(transparent)]
    Secret(#[from] super::secrets::SecretError),
}

/// What the one-time import made, for its log line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Imported {
    /// The instances written, by id, in the file's order.
    pub ids: Vec<String>,
    /// The files they came from (none: the starter list).
    pub from: Vec<PathBuf>,
}

/// The providers file of one runner, and what its import reads when there is none yet. Clones
/// share one lock, so a read-change-write of the runner's own never loses another's change.
#[derive(Debug, Clone)]
pub struct ProviderStore {
    file: PathBuf,
    accounts_file: PathBuf,
    acp: Option<AcpSetup>,
    secrets: FileSecretStore,
    lock: Arc<Mutex<()>>,
}

impl ProviderStore {
    /// The providers file of these settings.
    #[must_use]
    pub fn new(config: &Config) -> Self {
        Self::at(
            config.providers_file.clone(),
            config.accounts_file.clone(),
            config.acp.clone(),
        )
        .with_secrets(config.secrets_dir())
    }

    /// The providers file `file`, imported (when missing) from `accounts_file` and `acp`, its
    /// secrets in the `secrets` folder beside it.
    #[must_use]
    pub fn at(file: PathBuf, accounts_file: PathBuf, acp: Option<AcpSetup>) -> Self {
        let secrets = FileSecretStore::new(
            file.parent()
                .map_or_else(|| PathBuf::from("secrets"), |d| d.join("secrets")),
        );
        Self {
            file,
            accounts_file,
            acp,
            secrets,
            lock: Arc::default(),
        }
    }

    /// Keeps the instances' secrets in `dir`.
    #[must_use]
    pub fn with_secrets(mut self, dir: PathBuf) -> Self {
        self.secrets = FileSecretStore::new(dir);
        self
    }

    /// The instances' secrets.
    #[must_use]
    pub const fn secrets(&self) -> &FileSecretStore {
        &self.secrets
    }

    /// The ACP agent the settings configure, which the `acp` instance runs when it names no
    /// program of its own.
    #[must_use]
    pub const fn acp_setup(&self) -> Option<&AcpSetup> {
        self.acp.as_ref()
    }

    /// The file.
    #[must_use]
    pub fn file(&self) -> &Path {
        &self.file
    }

    /// Makes the file from what came before when there is none. `None`: it was there.
    ///
    /// # Errors
    /// The accounts file is wrong, or the file can't be written.
    pub fn ensure(&self) -> Result<Option<Imported>, ProvidersError> {
        if self.file.exists() {
            return Ok(None);
        }
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        if self.file.exists() {
            return Ok(None);
        }
        let imported = self.import()?;
        tracing::info!(
            "providers: made {} with {} from {}",
            self.file.display(),
            imported.ids.join(", "),
            if imported.from.is_empty() {
                "the starter list (no accounts file)".to_owned()
            } else {
                imported
                    .from
                    .iter()
                    .map(|f| f.display().to_string())
                    .collect::<Vec<_>>()
                    .join(" and ")
            }
        );
        Ok(Some(imported))
    }

    /// Every instance, in the file's order (made first when there is no file).
    ///
    /// # Errors
    /// The file can't be read, isn't a providers file, or lists an id twice.
    pub fn read(&self) -> Result<Vec<ProviderRecord>, ProvidersError> {
        self.ensure()?;
        read_file(&self.file)
    }

    /// Every instance, in the file's order; empty with a warning if the file cannot be read.
    #[must_use]
    pub fn list(&self) -> Vec<ProviderRecord> {
        self.read().unwrap_or_else(|e| {
            tracing::warn!("providers: {e}");
            Vec::new()
        })
    }

    /// One instance.
    ///
    /// # Errors
    /// The file is wrong.
    pub fn get(&self, id: &str) -> Result<Option<ProviderRecord>, ProvidersError> {
        Ok(self.read()?.into_iter().find(|r| r.id.as_str() == id))
    }

    /// Writes every instance (only the owner may read the file).
    ///
    /// # Errors
    /// An id is listed twice, or the file can't be written.
    pub fn write(&self, instances: &[ProviderRecord]) -> Result<(), ProvidersError> {
        write_file(&self.file, instances)
    }

    /// Reads the list, changes it with `f` and writes it back when `f` says it changed, under the
    /// store's lock. Returns what `f` returned.
    ///
    /// # Errors
    /// The file can't be read or written, or `f` refused.
    pub fn change<T, E: From<ProvidersError>>(
        &self,
        f: impl FnOnce(&mut Vec<ProviderRecord>) -> Result<(T, bool), E>,
    ) -> Result<T, E> {
        self.ensure()?;
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let mut list = read_file(&self.file)?;
        let (out, changed) = f(&mut list)?;
        if changed {
            write_file(&self.file, &list)?;
        }
        Ok(out)
    }

    /// Applies an owner's change to one instance and writes it. Returns the instance as it is
    /// now.
    ///
    /// # Errors
    /// No instance has the id, the change is wrong, or the file can't be read or written.
    pub fn update(&self, id: &str, patch: &ProviderPatch) -> Result<ProviderRecord, UpdateError> {
        self.change(|list| {
            let r = list
                .iter_mut()
                .find(|r| r.id.as_str() == id)
                .ok_or_else(|| UpdateError::Missing(id.to_owned()))?;
            let changed = r.apply(patch)?;
            Ok((r.clone(), changed))
        })
    }

    /// Adds a new instance of `driver` with `id` as `write` says (its label is required), its
    /// secrets stored before the file names them. Returns it.
    ///
    /// # Errors
    /// The id is taken, the write breaks a rule, a secret can't be stored, or the file can't be
    /// read or written.
    pub fn create(
        &self,
        id: InstanceId,
        driver: DriverKind,
        write: &ProviderWrite,
    ) -> Result<ProviderRecord, UpdateError> {
        let (record, ops) = self.change(|list| {
            let (record, ops) = ProviderRecord::create(id, driver, write, list)?;
            self.put_secrets(&ops)?;
            list.push(record.clone());
            Ok::<_, UpdateError>(((record, ops), true))
        })?;
        self.remove_secrets(&ops);
        Ok(record)
    }

    /// Atomically inserts a pre-validated registry provider record if its id is not taken.
    ///
    /// # Errors
    /// Returns [`UpdateError::Write`] with [`WriteError::Taken`] when the id already exists, or
    /// [`UpdateError::File`] when the store file cannot be read or written.
    pub fn install_registry_record(
        &self,
        record: ProviderRecord,
    ) -> Result<ProviderRecord, UpdateError> {
        self.change(|list| {
            if list.iter().any(|r| r.id == record.id) {
                return Err(UpdateError::Write(WriteError::Taken(record.id.to_string())));
            }
            list.push(record.clone());
            Ok((record, true))
        })
    }

    /// Atomically mutates an existing provider record under the store lock.
    ///
    /// # Errors
    /// Returns [`UpdateError::Missing`] when `id` is absent or the closure / persistence errors.
    pub fn update_record(
        &self,
        id: &str,
        f: impl FnOnce(&mut ProviderRecord) -> Result<(), UpdateError>,
    ) -> Result<ProviderRecord, UpdateError> {
        self.change(|list| {
            let r = list
                .iter_mut()
                .find(|r| r.id.as_str() == id)
                .ok_or_else(|| UpdateError::Missing(id.to_owned()))?;
            let before = r.clone();
            f(r)?;
            let changed = *r != before;
            Ok((r.clone(), changed))
        })
    }

    /// Changes one instance as `write` says. A write of only the quick switches (its label,
    /// accent and whether it may be picked) changes only those, as a patch does. New secrets
    /// are stored before the file is written and old ones removed after. Returns the instance
    /// as it is now.
    ///
    /// # Errors
    /// No instance has the id, the write breaks a rule, a secret can't be stored, or the file
    /// can't be read or written.
    pub fn configure(
        &self,
        id: &str,
        write: &ProviderWrite,
    ) -> Result<ProviderRecord, UpdateError> {
        let (record, ops) = self.change(|list| {
            let r = list
                .iter_mut()
                .find(|r| r.id.as_str() == id)
                .ok_or_else(|| UpdateError::Missing(id.to_owned()))?;
            if write.config.is_none() && write.env.is_none() && write.modes.is_none() {
                let changed = r.apply(&write.patch())?;
                return Ok(((r.clone(), Vec::new()), changed));
            }
            let (next, ops) = self.plan(r, write)?;
            self.put_secrets(&ops)?;
            let changed = next != *r;
            *r = next;
            Ok::<_, UpdateError>(((r.clone(), ops), changed))
        })?;
        self.remove_secrets(&ops);
        Ok(record)
    }

    /// Takes one instance off the list, then removes its secrets. Returns it.
    ///
    /// # Errors
    /// No instance has the id, or the file can't be read or written.
    pub fn delete(&self, id: &str) -> Result<ProviderRecord, UpdateError> {
        let gone = self.change(|list| {
            let at = list
                .iter()
                .position(|r| r.id.as_str() == id)
                .ok_or_else(|| UpdateError::Missing(id.to_owned()))?;
            Ok::<_, UpdateError>((list.remove(at), true))
        })?;
        let ops: Vec<SecretOp> = gone
            .secret_keys()
            .into_iter()
            .map(SecretOp::Remove)
            .collect();
        self.remove_secrets(&ops);
        Ok(gone)
    }

    /// The record `write` makes of `r`. The imported ACP agent's instance names no program of
    /// its own (it runs the configured one), so its program counts as set for the write's check
    /// and stays unset unless the write sets it.
    fn plan(
        &self,
        r: &ProviderRecord,
        write: &ProviderWrite,
    ) -> Result<(ProviderRecord, Vec<SecretOp>), WriteError> {
        let configured = (r.driver == DriverKind::Acp && r.command.is_none())
            .then_some(self.acp.as_ref())
            .flatten();
        let Some(acp) = configured else {
            return r.plan_write(write);
        };
        let mut stand_in = r.clone();
        stand_in.command = Some(acp.command.display().to_string());
        let (mut next, ops) = stand_in.plan_write(write)?;
        if !write
            .config
            .as_ref()
            .is_some_and(|c| c.contains_key("command"))
        {
            next.command = None;
        }
        Ok((next, ops))
    }

    /// Stores the secrets `ops` puts, in order.
    fn put_secrets(&self, ops: &[SecretOp]) -> Result<(), UpdateError> {
        for op in ops {
            if let SecretOp::Put(key, value) = op {
                self.secrets.put(key, value)?;
            }
        }
        Ok(())
    }

    /// Removes the secrets `ops` removes; one that can't be is logged (the file no longer names
    /// it).
    fn remove_secrets(&self, ops: &[SecretOp]) {
        for op in ops {
            if let SecretOp::Remove(key) = op
                && let Err(e) = self.secrets.remove(key)
            {
                tracing::warn!("providers: {e}");
            }
        }
    }

    /// Makes the file from the accounts file, the older `accounts.json` beside it and the ACP
    /// agent, backing up each file read.
    fn import(&self) -> Result<Imported, ProvidersError> {
        let mut from = Vec::new();
        let mut accounts: Vec<Account> = Vec::new();
        if let Some(text) = read_source(&self.accounts_file)? {
            accounts = list::parse_accounts(&text, &self.accounts_file.display().to_string())
                .map_err(|e| ProvidersError(e.0))?;
            from.push(self.accounts_file.clone());
        }
        if let Some(older) = self.older_file()
            && let Some(text) = read_source(&older)?
        {
            match list::parse_accounts(&text, &older.display().to_string()) {
                Ok(rows) => {
                    for a in rows {
                        if !accounts.iter().any(|x| x.id == a.id) {
                            accounts.push(a);
                        }
                    }
                    from.push(older);
                }
                Err(e) => tracing::warn!("providers: not importing {}: {e}", older.display()),
            }
        }
        if from.is_empty() {
            accounts = list::starter();
        }
        let mut records = accounts
            .iter()
            .map(|a| {
                ProviderRecord::try_from(a)
                    .map_err(|e| ProvidersError(format!("account {}: {e}", a.id)))
            })
            .collect::<Result<Vec<_>, _>>()?;
        if let Some(acp) = &self.acp {
            if records.iter().any(|r| r.id.as_str() == ACP_ID) {
                tracing::warn!(
                    "providers: an account is called {ACP_ID}, so the ACP agent has no instance"
                );
            } else {
                records.extend(acp_record(acp));
            }
        }
        for f in &from {
            back_up(f)?;
        }
        write_file(&self.file, &records)?;
        Ok(Imported {
            ids: records.iter().map(|r| r.id.to_string()).collect(),
            from,
        })
    }

    /// The older `accounts.json` beside the accounts file, when it is another file.
    fn older_file(&self) -> Option<PathBuf> {
        let older = self.accounts_file.parent()?.join("accounts.json");
        let same = match (older.canonicalize(), self.accounts_file.canonicalize()) {
            (Ok(a), Ok(b)) => a == b,
            _ => older == self.accounts_file,
        };
        (!same).then_some(older)
    }
}

/// The ACP agent's instance: its command's name as its label, its configured models.
#[must_use]
pub fn acp_record(acp: &AcpSetup) -> Option<ProviderRecord> {
    let label = acp
        .command
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("ACP agent");
    let mut r = ProviderRecord::new(InstanceId::new(ACP_ID).ok()?, DriverKind::Acp, label);
    r.acp_models.clone_from(&acp.models);
    Some(r)
}

/// A file's text, or `None` when there is no such file.
fn read_source(file: &Path) -> Result<Option<String>, ProvidersError> {
    match std::fs::read_to_string(file) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(ProvidersError(format!(
            "cannot read {}: {e}",
            file.display()
        ))),
    }
}

/// Copies `file` to `<file>.pre-providers` (owner-only) unless that copy is there already.
fn back_up(file: &Path) -> Result<(), ProvidersError> {
    let mut name = file.as_os_str().to_owned();
    name.push(BACKUP_SUFFIX);
    let copy = PathBuf::from(name);
    let fail = |e: std::io::Error| {
        ProvidersError(format!(
            "cannot back up {} to {}: {e}",
            file.display(),
            copy.display()
        ))
    };
    let bytes = std::fs::read(file).map_err(fail)?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    match options.open(&copy) {
        Ok(mut f) => std::io::Write::write_all(&mut f, &bytes).map_err(fail),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(fail(e)),
    }
}

fn read_file(file: &Path) -> Result<Vec<ProviderRecord>, ProvidersError> {
    let at = file.display();
    let text = std::fs::read_to_string(file)
        .map_err(|e| ProvidersError(format!("cannot read {at}: {e}")))?;
    let f: File = serde_json::from_str(&text)
        .map_err(|e| ProvidersError(format!("{at} is not a providers file: {e}")))?;
    if f.version != VERSION {
        return Err(ProvidersError(format!(
            "{at} is version {}; this runner reads version {VERSION}",
            f.version
        )));
    }
    check(&f.instances).map_err(|why| ProvidersError(format!("{at}: {why}")))?;
    Ok(f.instances)
}

fn write_file(file: &Path, instances: &[ProviderRecord]) -> Result<(), ProvidersError> {
    check(instances).map_err(ProvidersError)?;
    let fail = |e: std::io::Error| ProvidersError(format!("cannot write {}: {e}", file.display()));
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    let body = File {
        version: VERSION,
        instances: instances.to_vec(),
    };
    let mut text =
        serde_json::to_string_pretty(&body).map_err(|e| ProvidersError(e.to_string()))?;
    text.push('\n');
    crate::config::write_private(file, text.as_bytes()).map_err(fail)
}

/// Why a list can't be the file's: an id listed twice.
fn check(instances: &[ProviderRecord]) -> Result<(), String> {
    for (i, r) in instances.iter().enumerate() {
        if instances[..i].iter().any(|x| x.id == r.id) {
            return Err(format!("provider {} is listed twice", r.id));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(dir: &Path, acp: Option<AcpSetup>) -> ProviderStore {
        ProviderStore::at(dir.join("providers.json"), dir.join("accounts.json"), acp)
    }

    #[test]
    fn a_runner_without_accounts_starts_with_the_default_login() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path(), None);
        let made = s.ensure().unwrap().unwrap();
        assert_eq!(made.ids, ["default"]);
        assert_eq!(made.from, Vec::<PathBuf>::new());
        let list = s.read().unwrap();
        assert_eq!(list[0].label, "This machine's login");
        assert_eq!(list[0].driver, DriverKind::Claude);
        assert!(
            !d.path().join("accounts.json").exists(),
            "nothing else is written"
        );
        assert!(s.ensure().unwrap().is_none());
    }

    #[test]
    fn the_acp_agent_gets_an_instance_named_after_its_command() {
        let d = tempfile::tempdir().unwrap();
        let s = store(
            d.path(),
            Some(AcpSetup {
                command: PathBuf::from("/opt/tools/agy"),
                args: Vec::new(),
                models: vec!["qwen-coder".to_owned()],
            }),
        );
        let list = s.read().unwrap();
        let acp = list.iter().find(|r| r.id.as_str() == ACP_ID).unwrap();
        assert_eq!(
            (acp.label.as_str(), acp.driver.clone()),
            ("agy", DriverKind::Acp)
        );
        assert_eq!(acp.acp_models, ["qwen-coder"]);
    }

    #[test]
    fn an_owners_change_is_written_and_a_wrong_one_refused() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path(), None);
        let r = s
            .update(
                "default",
                &ProviderPatch {
                    label: Some("Home".to_owned()),
                    accent: Some("#C2410C".to_owned()),
                    enabled: None,
                    ..ProviderPatch::default()
                },
            )
            .unwrap();
        assert_eq!(r.label, "Home");
        assert_eq!(s.get("default").unwrap().unwrap().accent, r.accent);
        assert!(matches!(
            s.update("nobody", &ProviderPatch::default()),
            Err(UpdateError::Missing(_))
        ));
        assert!(matches!(
            s.update(
                "default",
                &ProviderPatch {
                    accent: Some("red".to_owned()),
                    ..ProviderPatch::default()
                }
            ),
            Err(UpdateError::Patch(PatchError::Accent))
        ));
    }

    fn local_command(label: &str) -> ProviderWrite {
        use opensecond_core::providers::{ConfigValue, EnvWrite};
        ProviderWrite {
            label: Some(label.to_owned()),
            config: Some(
                [("command".to_owned(), ConfigValue::Text("dsh".to_owned()))]
                    .into_iter()
                    .collect(),
            ),
            env: Some(vec![
                EnvWrite {
                    name: "DSH_KEY".to_owned(),
                    value: Some("dsh-0123456789abcdef".to_owned()),
                    sensitive: true,
                },
                EnvWrite {
                    name: "LOG".to_owned(),
                    value: Some("info".to_owned()),
                    sensitive: false,
                },
            ]),
            ..ProviderWrite::default()
        }
    }

    #[test]
    fn an_instance_is_created_changed_and_deleted_with_its_secrets() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path(), None);
        let id = InstanceId::new("dsh").unwrap();
        let made = s
            .create(id.clone(), DriverKind::Acp, &local_command("Dev shell"))
            .unwrap();
        assert_eq!(made.command.as_deref(), Some("dsh"));
        let key = "provider.dsh.env.DSH_KEY";
        assert_eq!(made.env[0].secret.as_deref(), Some(key));
        assert_eq!(
            s.secrets().get(key).unwrap().as_deref(),
            Some("dsh-0123456789abcdef")
        );
        let file = std::fs::read_to_string(s.file()).unwrap();
        assert!(!file.contains("dsh-0123456789abcdef"), "{file}");
        assert!(matches!(
            s.create(id, DriverKind::Acp, &local_command("Again")),
            Err(UpdateError::Write(WriteError::Taken(_)))
        ));

        // Dropping the sensitive variable removes its secret once the file no longer names it.
        let dropped = s
            .configure(
                "dsh",
                &ProviderWrite {
                    env: Some(Vec::new()),
                    ..ProviderWrite::default()
                },
            )
            .unwrap();
        assert_eq!(dropped.env, []);
        assert_eq!(s.secrets().get(key).unwrap(), None);
        // A quick switch alone changes only that.
        let off = s
            .configure(
                "dsh",
                &ProviderWrite {
                    enabled: Some(false),
                    ..ProviderWrite::default()
                },
            )
            .unwrap();
        assert!(!off.enabled && off.command.as_deref() == Some("dsh"));

        s.configure("dsh", &local_command("Dev shell")).unwrap();
        let gone = s.delete("dsh").unwrap();
        assert_eq!(gone.id.as_str(), "dsh");
        assert_eq!(s.secrets().get(key).unwrap(), None);
        assert!(s.get("dsh").unwrap().is_none());
        assert!(matches!(s.delete("dsh"), Err(UpdateError::Missing(_))));
    }

    #[test]
    fn the_imported_acp_instance_takes_a_write_without_a_program_of_its_own() {
        use opensecond_core::providers::RuntimeMode;
        let d = tempfile::tempdir().unwrap();
        let s = store(
            d.path(),
            Some(AcpSetup {
                command: PathBuf::from("/opt/tools/agy"),
                args: Vec::new(),
                models: Vec::new(),
            }),
        );
        let r = s
            .configure(
                ACP_ID,
                &ProviderWrite {
                    modes: Some(vec![RuntimeMode::Supervised]),
                    ..ProviderWrite::default()
                },
            )
            .unwrap();
        assert_eq!(r.modes, [RuntimeMode::Supervised]);
        assert_eq!(r.command, None, "it still runs the configured agent");
        // Another ACP instance needs its program.
        let missing = ProviderWrite {
            label: Some("Other".to_owned()),
            ..ProviderWrite::default()
        };
        assert!(matches!(
            s.create(InstanceId::new("other").unwrap(), DriverKind::Acp, &missing),
            Err(UpdateError::Write(WriteError::Required(_)))
        ));
    }

    #[test]
    fn a_wrong_file_says_why() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path(), None);
        std::fs::write(s.file(), r#"{"version": 2, "instances": []}"#).unwrap();
        assert!(s.read().unwrap_err().0.contains("version 2"));
        std::fs::write(
            s.file(),
            r#"{"version": 1, "instances": [{"id": "a", "driver": "claude", "label": "A"},
                {"id": "a", "driver": "claude", "label": "B"}]}"#,
        )
        .unwrap();
        assert!(s.read().unwrap_err().0.contains("twice"));
    }

    #[test]
    fn policy_fields_persist_through_configure_and_list() {
        let d = tempfile::tempdir().unwrap();
        let s = store(d.path(), None);
        let updated = s
            .configure(
                "default",
                &ProviderWrite {
                    order: Some(3),
                    groups: Some(vec!["work".to_owned(), "ops".to_owned()]),
                    groups_only: Some(true),
                    opt_in: Some(true),
                    ..ProviderWrite::default()
                },
            )
            .unwrap();
        assert_eq!(updated.order, Some(3));
        assert_eq!(updated.groups, ["work", "ops"]);
        assert!(updated.groups_only);
        assert!(updated.opt_in);

        let listed = s.list();
        let found = listed.iter().find(|r| r.id.as_str() == "default").unwrap();
        assert_eq!(found.order, Some(3));
        assert_eq!(found.groups, ["work", "ops"]);
        assert!(found.groups_only);
        assert!(found.opt_in);
    }
}
