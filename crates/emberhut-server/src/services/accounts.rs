//! The assistant's accounts: every account the runners use and its use, the Usage card, the
//! account the assistant itself runs on and the person's pin.
//!
//! Each runner keeps its own list of accounts and looks at their use itself; the server reads
//! every runner's list each minute ([`RunnerService::tick`]) and keeps it (the `usage` table).
//! "Check now" ([`AccountService::check_usage`]) asks every runner to look again, at most once in
//! 2 minutes. The person's pin is a pref (the `prefs` table): an account id the assistant runs
//! on until they set automatic again, unless it can't take work, when the assistant runs on the
//! one with the most room and says so (`pinOut`).

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, OnceLock, PoisonError, Weak};

use emberhut_api as api;
use emberhut_core::account::{AccountUse, PROVIDER_CLAUDE, SCOPE_ANY, check_pin, ranked, window};
use emberhut_core::failover::Limit;
use emberhut_core::{Clock, RoomId};
use emberhut_db::{DbError, PrefKey, PrefStore, RoomStore, UsageStore};
use jiff::{SignedDuration, Timestamp};

use crate::convert::{room_to_api, timestamp_to_api};
use crate::services::activity::ActivityLog;
use crate::services::runner_api::Verb;
use crate::services::runners::RunnerService;
use crate::services::talk::Assistant;

/// The shortest time between two looks the person asks for.
pub const CHECK_EVERY: SignedDuration = SignedDuration::from_mins(2);

/// Why the pin wasn't changed.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum AccountError {
    /// The account can't be pinned, in words.
    #[error(transparent)]
    Refused(#[from] emberhut_core::account::PinRefusal),
    /// The request can't be done as asked, in words (a wrong id, an unknown machine).
    #[error("{0}")]
    Invalid(String),
    /// The database failed.
    #[error("database error")]
    Database(#[from] DbError),
}

/// The machine name the server's own accounts go by (the failover pool's).
pub const SERVER_MACHINE: &str = "server";

/// Whether `id` is an account id (letters, digits, `-` and `_`, 1 to 40 of them), as the
/// runners name them.
#[must_use]
pub fn is_account_id(id: &str) -> bool {
    (1..=40).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The accounts and the person's choice.
#[derive(Clone, Debug)]
pub struct AccountService {
    usage: UsageStore,
    prefs: PrefStore,
    runners: RunnerService,
    activity: ActivityLog,
    clock: Arc<dyn Clock>,
    asked: Arc<Mutex<Option<Timestamp>>>,
    rooms: Option<RoomStore>,
    assistant: Arc<OnceLock<Weak<dyn Assistant>>>,
}

impl AccountService {
    /// The service over the stores, reading the runners through `runners`.
    #[must_use]
    pub fn new(
        usage: UsageStore,
        prefs: PrefStore,
        runners: RunnerService,
        activity: ActivityLog,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            usage,
            prefs,
            runners,
            activity,
            clock,
            asked: Arc::default(),
            rooms: None,
            assistant: Arc::default(),
        }
    }

    /// Attaches `rooms` so [`Self::assistant`] can name rooms holding active sessions.
    #[must_use]
    pub fn with_rooms(mut self, rooms: RoomStore) -> Self {
        self.rooms = Some(rooms);
        self
    }

    /// Binds the server's runtime assistant so live failover limits and open-room accounts
    /// appear alongside runner usage data.
    pub fn use_assistant(&self, assistant: Weak<dyn Assistant>) {
        drop(self.assistant.set(assistant));
    }

    /// Live accounts from the server's failover pool and their active limits, if bound.
    #[must_use]
    pub fn pool_snapshot(&self) -> Vec<(String, Option<Limit>)> {
        self.assistant
            .get()
            .and_then(Weak::upgrade)
            .map_or_else(Vec::new, |assistant| assistant.accounts())
    }

    /// Overlays live server failover pool limits onto `accounts`.
    pub fn overlay_pool_limits(&self, accounts: &mut [AccountUse]) {
        let now = self.clock.now();
        let limits: HashMap<String, Limit> = self
            .pool_snapshot()
            .into_iter()
            .filter_map(|(id, limit)| limit.filter(|l| l.until > now).map(|l| (id, l)))
            .collect();
        for account in accounts {
            if let Some(limit) = limits.get(&account.id)
                && account.limited_until.is_none_or(|u| limit.until > u)
            {
                account.limited_until = Some(limit.until);
                if account.limited_why.is_none() {
                    account.limited_why = Some(limit.why.clone());
                }
            }
        }
    }

    async fn known(&self) -> Result<Vec<AccountUse>, DbError> {
        let runners = self.runners.machines();
        let mut accounts: Vec<AccountUse> = self
            .usage
            .all()
            .await?
            .into_iter()
            .filter(|account| runners.contains(&account.machine))
            .collect();
        self.overlay_pool_limits(&mut accounts);
        Ok(accounts)
    }

    fn known_with_pool_fallback(&self, mut accounts: Vec<AccountUse>) -> Vec<AccountUse> {
        for (id, limit) in self.pool_snapshot() {
            if accounts.iter().any(|existing| existing.id == id) {
                continue;
            }
            let mut item = AccountUse::new("server", id.clone(), id);
            item.logged_in = true;
            if let Some(lim) = limit {
                item.limited_until = Some(lim.until);
                item.limited_why = Some(lim.why);
            }
            accounts.push(item);
        }
        accounts
    }

    /// Every account the runners use, each with its machine: in the runners' configured order,
    /// each runner's in its own order.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn all(&self) -> Result<Vec<api::runner::accounts::ClaudeAccount>, DbError> {
        let now = self.clock.now();
        let accounts = self.known().await?;
        let mut rows = Vec::with_capacity(accounts.len());
        for machine in self.runners.machines() {
            let place = self.runners.place(&machine);
            for account in accounts.iter().filter(|account| account.machine == machine) {
                let limited = account.limited(now);
                rows.push(api::runner::accounts::ClaudeAccount {
                    id: account.id.clone(),
                    name: account.name.clone(),
                    scope: Some(account.scope.clone()),
                    order: account.rank,
                    enabled: Some(account.enabled),
                    logged_in: Some(account.logged_in),
                    email: account.email.clone(),
                    plan: account.plan.clone(),
                    used_5h: account.used5h,
                    used_7d: account.used7d,
                    resets_5h: account.resets5h.map(timestamp_to_api),
                    resets_7d: account.resets7d.map(timestamp_to_api),
                    limited_until: account
                        .limited_until
                        .filter(|_| limited)
                        .map(timestamp_to_api),
                    limited_why: account.limited_why.clone().filter(|_| limited),
                    checked: account.checked.map(timestamp_to_api),
                    error: account.error.clone(),
                    machine: Some(api::ids::MachineId::new(machine.clone())),
                    place: Some(place.clone()),
                });
            }
        }
        Ok(rows)
    }

    /// The Usage card: one row per account any work may run on (the freshest look of an
    /// account on several runners), names and percentages only; `best` has the most room.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn usage_card(&self) -> Result<Vec<api::usage::UsageRow>, DbError> {
        let now = self.clock.now();
        let accounts: Vec<AccountUse> = self
            .known()
            .await?
            .into_iter()
            .filter(|account| account.provider == PROVIDER_CLAUDE && account.scope == SCOPE_ANY)
            .collect();
        let mut freshest: BTreeMap<&str, &AccountUse> = BTreeMap::new();
        let mut order = Vec::new();
        for account in &accounts {
            match freshest.get(account.id.as_str()) {
                Some(had) if had.checked >= account.checked => {}
                Some(_) => {
                    freshest.insert(&account.id, account);
                }
                None => {
                    order.push(account.id.as_str());
                    freshest.insert(&account.id, account);
                }
            }
        }
        let mut rows: Vec<(f64, api::usage::UsageRow)> = order
            .into_iter()
            .filter_map(|id| freshest.get(id).copied())
            .map(|account| {
                let (five, five_resets) = window(account.used5h, account.resets5h, now);
                let (week, week_resets) = window(account.used7d, account.resets7d, now);
                let mut places: Vec<String> = Vec::new();
                for other in accounts.iter().filter(|other| other.id == account.id) {
                    let place = self.runners.place(&other.machine);
                    if !places.contains(&place) {
                        places.push(place);
                    }
                }
                let room = 100.0 - five.unwrap_or(0.0).max(week.unwrap_or(0.0));
                (
                    room,
                    api::usage::UsageRow {
                        id: account.id.clone(),
                        name: account.short_name(),
                        scope: account.scope.clone(),
                        logged_in: account.logged_in,
                        used_5h: five,
                        resets_5h: five_resets.map(timestamp_to_api),
                        used_7d: week,
                        resets_7d: week_resets.map(timestamp_to_api),
                        limited_until: account
                            .limited_until
                            .filter(|_| account.limited(now))
                            .map(timestamp_to_api),
                        checked: account.checked.map(timestamp_to_api),
                        places,
                        best: false,
                    },
                )
            })
            .collect();
        let best = rows
            .iter()
            .enumerate()
            .filter(|(_, (_, row))| {
                row.logged_in
                    && row.limited_until.is_none()
                    && (row.used_5h.is_some() || row.used_7d.is_some())
            })
            .max_by(|(_, (a, _)), (_, (b, _))| a.total_cmp(b))
            .map(|(at, _)| at);
        if let Some(at) = best
            && let Some((_, row)) = rows.get_mut(at)
        {
            row.best = true;
        }
        Ok(rows.into_iter().map(|(_, row)| row).collect())
    }

    /// The account the assistant runs on, and the person's choice.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn assistant(&self) -> Result<api::usage::AssistantAccount, DbError> {
        let accounts = self.known_with_pool_fallback(self.known().await?);
        let pin = self
            .prefs
            .get(PrefKey::Pin)
            .await?
            .filter(|pin| accounts.iter().any(|account| &account.id == pin));
        let now = self.clock.now();
        let pin_out = pin.as_ref().is_some_and(|pin| {
            !ranked(&accounts, None, now)
                .iter()
                .any(|account| &account.id == pin)
        });
        let open_rooms = self.open_rooms().await?;
        Ok(api::usage::AssistantAccount {
            on: self.prefs.get(PrefKey::On).await?,
            mode: if pin.is_some() { "pinned" } else { "auto" }.to_owned(),
            pin,
            pin_out,
            rooms: open_rooms,
            waits: None,
        })
    }

    async fn open_rooms(&self) -> Result<Vec<api::usage::AccountRoom>, DbError> {
        let Some(assistant) = self.assistant.get().and_then(Weak::upgrade) else {
            return Ok(Vec::new());
        };
        let active = assistant.open_room_accounts();
        if active.is_empty() {
            return Ok(Vec::new());
        }
        let names: HashMap<RoomId, String> = match &self.rooms {
            Some(store) => store
                .list()
                .await?
                .into_iter()
                .map(|r| (r.id, r.name))
                .collect(),
            None => HashMap::new(),
        };
        Ok(active
            .into_iter()
            .map(|(room, account)| api::usage::AccountRoom {
                room: room_to_api(room),
                name: names
                    .get(&room)
                    .cloned()
                    .unwrap_or_else(|| format!("Room {}", room.get())),
                account: Some(account),
            })
            .collect())
    }

    /// Notes the account the assistant's main room runs on now (its runtime says).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn set_on(&self, id: Option<&str>) -> Result<(), DbError> {
        self.prefs.set(PrefKey::On, id).await
    }

    /// The person's choice: pin the assistant to `id`, or `None` (`auto`) to let it run on the
    /// account with the most room. The assistant's account after it, with the rooms that move
    /// later.
    ///
    /// # Errors
    ///
    /// [`AccountError::Refused`] for an account no runner lists or the assistant doesn't run
    /// on; [`AccountError::Database`].
    pub async fn use_account(
        &self,
        id: Option<&str>,
    ) -> Result<api::usage::AssistantAccount, AccountError> {
        let id = id.filter(|id| !id.is_empty() && *id != "auto");
        let accounts = self.known_with_pool_fallback(self.known().await?);
        let line = if let Some(id) = id {
            check_pin(&accounts, id)?;
            let name = accounts
                .iter()
                .find(|account| account.id == id)
                .map_or_else(|| id.to_owned(), |account| account.name.clone());
            format!("Pinned the assistant to {name}")
        } else {
            "Set the assistant's account to Auto".to_owned()
        };
        self.prefs.set(PrefKey::Pin, id).await?;
        if let Err(error) = self.activity.note(line).await {
            tracing::warn!(%error, "an activity line could not be written");
        }
        let mut account = self.assistant().await?;
        account.waits = Some(Vec::new());
        Ok(account)
    }

    /// Takes account `id` off `machine` (a runner, or [`SERVER_MACHINE`] for the server's own
    /// accounts), or off every runner and the server with `None`. Each runner forgets it (its
    /// agent folder and login stay on that machine); a runner that can't be reached keeps it
    /// and is named in `offline_machines`. Its use is forgotten wherever it went, and
    /// everywhere when no machine lists it any more; the pin and the account Main runs on are
    /// cleared when they named it and nothing lists it now.
    ///
    /// # Errors
    ///
    /// [`AccountError::Invalid`] for a wrong id or an unknown machine;
    /// [`AccountError::Database`].
    pub async fn remove_account(
        &self,
        id: &str,
        machine: Option<&str>,
    ) -> Result<api::accounts::RemoveAccountReply, AccountError> {
        if !is_account_id(id) {
            return Err(AccountError::Invalid(
                "An account id is letters, digits, - and _.".to_owned(),
            ));
        }
        let runners = self.runners.machines();
        let machine = machine.map(str::trim).filter(|m| !m.is_empty());
        if let Some(m) = machine
            && m != SERVER_MACHINE
            && !runners.iter().any(|known| known == m)
        {
            return Err(AccountError::Invalid(format!("No device {m}.")));
        }
        let before = self.known_with_pool_fallback(self.known().await?);
        let name = before
            .iter()
            .find(|account| account.id == id)
            .map_or_else(|| id.to_owned(), |account| account.name.clone());
        let targets: Vec<String> = match machine {
            Some(SERVER_MACHINE) => Vec::new(),
            Some(m) => vec![m.to_owned()],
            None => runners,
        };
        let path = format!("/accounts/{id}");
        let mut removed_from = Vec::new();
        let mut offline_machines = Vec::new();
        for target in targets {
            match self
                .runners
                .api()
                .call(&target, Verb::Delete, &path, None)
                .await
            {
                Ok(answer) => {
                    if answer.get("removed").and_then(serde_json::Value::as_bool) == Some(true) {
                        removed_from.push(target.clone());
                    }
                    self.usage.delete_account(id, Some(&target)).await?;
                    if let Err(error) = self.runners.refresh_accounts(&target).await {
                        tracing::debug!(machine = %target, %error, "a runner's accounts could not be read");
                    }
                }
                Err(error) => {
                    tracing::info!(machine = %target, %error, "an account could not be removed there");
                    offline_machines.push(target);
                }
            }
        }
        if machine.is_none_or(|m| m == SERVER_MACHINE) && self.remove_from_pool(id).await? {
            removed_from.push(SERVER_MACHINE.to_owned());
        }
        if machine.is_none() && offline_machines.is_empty() {
            // Rows of machines no longer configured, or that never said they had it.
            self.usage.delete_account(id, None).await?;
        }
        let left = self.known_with_pool_fallback(self.known().await?);
        if !left.iter().any(|account| account.id == id) {
            for key in [PrefKey::Pin, PrefKey::On] {
                if self.prefs.get(key).await?.as_deref() == Some(id) {
                    self.prefs.set(key, None).await?;
                }
            }
        }
        if let Err(error) = self.activity.note(format!("Removed account {name}")).await {
            tracing::warn!(%error, "an activity line could not be written");
        }
        Ok(api::accounts::RemoveAccountReply {
            ok: true,
            id: id.to_owned(),
            removed_from,
            offline_machines,
            accounts: self.all().await?,
            usage: self.usage_card().await?,
            assistant: self.assistant().await?,
        })
    }

    /// Takes `id` out of the server's own failover pool, now and after a restart (the
    /// `Removed` pref): whether it was in it.
    async fn remove_from_pool(&self, id: &str) -> Result<bool, DbError> {
        let in_pool = self.pool_snapshot().iter().any(|(known, _)| known == id);
        if !in_pool {
            return Ok(false);
        }
        if let Some(assistant) = self.assistant.get().and_then(Weak::upgrade) {
            assistant.remove_account(id);
        }
        let mut removed: Vec<String> = self
            .prefs
            .get(PrefKey::Removed)
            .await?
            .and_then(|list| serde_json::from_str(&list).ok())
            .unwrap_or_default();
        if !removed.iter().any(|known| known == id) {
            removed.push(id.to_owned());
            let list = serde_json::to_string(&removed).unwrap_or_else(|_| "[]".to_owned());
            self.prefs.set(PrefKey::Removed, Some(&list)).await?;
        }
        Ok(true)
    }

    /// Asks every runner to look at its accounts' use now, and reads their lists again once
    /// they have, in the background: `false` (nothing asked) when the last ask was less than 2
    /// minutes ago.
    #[must_use]
    pub fn check_usage(&self) -> bool {
        let now = self.clock.now();
        {
            let mut asked = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
            if asked.is_some_and(|at| now.duration_since(at) < CHECK_EVERY) {
                return false;
            }
            *asked = Some(now);
        }
        for machine in self.runners.machines() {
            let runners = self.runners.clone();
            tokio::spawn(async move {
                if let Err(error) = runners
                    .api()
                    .call(&machine, Verb::Post, "/accounts/check", None)
                    .await
                {
                    tracing::debug!(%machine, %error, "a runner's accounts could not be checked");
                    return;
                }
                if let Err(error) = runners.refresh_accounts(&machine).await {
                    tracing::debug!(%machine, %error, "a runner's accounts could not be read");
                }
            });
        }
        true
    }

    /// The state's `account`: the account the assistant runs on and its use (shares, 0 to 1),
    /// every field `null` until the runtime has said which one.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn state_account(&self) -> Result<api::state::Account, DbError> {
        let on = self.prefs.get(PrefKey::On).await?;
        let accounts = self.known().await?;
        let found = on
            .as_deref()
            .and_then(|on| accounts.iter().find(|account| account.id == on));
        let share = |used: Option<f64>| used.map(|used| used / 100.0);
        Ok(match found {
            None => api::state::Account {
                id: on,
                logged_in: Some(false),
                ..api::state::Account::default()
            },
            Some(account) => api::state::Account {
                id: on.clone(),
                email: account.email.clone(),
                plan: account.plan.clone(),
                logged_in: Some(account.logged_in),
                used5h: share(account.used5h),
                resets5h: account.resets5h.map(timestamp_to_api),
                used7d: share(account.used7d),
                resets7d: account.resets7d.map(timestamp_to_api),
                limited_until: account
                    .limited_until
                    .filter(|_| account.limited(self.clock.now()))
                    .map(timestamp_to_api),
                at: account.checked.map(timestamp_to_api),
            },
        })
    }
}
