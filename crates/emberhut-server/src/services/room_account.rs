//! Per-room account overrides (`GET`/`POST /api/rooms/{id}/account`) and unified runtime
//! account/provider badges (`State.roomAccount`).
//!
//! Claude rooms select between the workspace default (`Auto` with most headroom, or a global pin)
//! and a room-level account override stored under `roomAccount:<room>` (inherited down child
//! rooms via [`RoomTree`]), exposing live `5h`/`7d` quota meters and rate-limit resets.
//! Non-Claude ACP engines (such as Gemini) and single-key providers report clean provider status
//! via [`ProviderAccountInfo`] without quota bars or multi-account selection.

use std::collections::HashMap;
use std::sync::Arc;

use emberhut_api::ember_model::Provider;
use emberhut_api::ids::MachineId;
use emberhut_api::room_account::{
    AccountMode, ProviderAccountInfo, ProviderStatus, RoomAccountBadge, RoomAccountChange,
    RoomAccountOption, RoomAccountPage,
};
use emberhut_core::account::{AccountUse, PROVIDER_CLAUDE, SCOPE_ANY, window};
use emberhut_core::message::{Author, NewMessage};
use emberhut_core::room_target::ResolvedTarget;
use emberhut_core::tree::RoomTree;
use emberhut_core::{Clock, RoomId};
use emberhut_db::{
    DbError, MessageStore, PrefKey, PrefStore, RoomStore, SettingStore, UsageStore,
    room_account_key,
};
use jiff::Timestamp;

use crate::convert::{room_to_api, timestamp_to_api};
use crate::services::accounts::AccountService;
use crate::services::agent_provider::{Provider as AgentProviderKind, ProviderStore};
use crate::services::ember_model::EmberModels;
use crate::services::room_target::RoomTargetService;
use crate::services::runners::RunnerService;

/// Why reading or changing a room's account failed or was refused.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum RoomAccountError {
    /// The account change is invalid for the room's provider, target, or account state.
    #[error("{0}")]
    Refused(String),
    /// The requested room does not exist.
    #[error("no such room")]
    NotFound,
    /// Reading or writing settings failed.
    #[error("database error")]
    Database(#[from] DbError),
}

/// Dependencies needed to construct [`RoomAccountService`].
#[derive(Clone, Debug)]
pub struct RoomAccountParts {
    /// Room settings (`roomAccount:<room>`).
    pub settings: SettingStore,
    /// Rooms store for existence and inheritance checks.
    pub rooms: RoomStore,
    /// Chat store for account-change event lines.
    pub messages: MessageStore,
    /// Runner account usage rows.
    pub usage: UsageStore,
    /// Global account preferences (`PrefKey::Pin`, `PrefKey::On`).
    pub prefs: PrefStore,
    /// Runner directory and human place labels.
    pub runners: RunnerService,
    /// Room model catalog and active model resolution.
    pub models: EmberModels,
    /// Execution target resolution (`Server` vs runner hut).
    pub targets: RoomTargetService,
    /// Shared account service providing server failover pool limits.
    pub accounts: AccountService,
    /// Saved non-subscription provider configuration, when configured.
    pub providers: ProviderStore,
    /// Server clock.
    pub clock: Arc<dyn Clock>,
}

/// Resolves and persists per-room account overrides and runtime status badges. Cheap to clone.
#[derive(Clone, Debug)]
pub struct RoomAccountService {
    inner: Arc<RoomAccountParts>,
}

struct TargetContext {
    machine: Option<String>,
    place: String,
}

struct ResolvedClaude {
    options: Vec<RoomAccountOption>,
    default_mode: AccountMode,
    default_pin: Option<String>,
    default_label: String,
    current: RoomAccountBadge,
    checked: Option<Timestamp>,
}

impl RoomAccountService {
    /// Creates a new [`RoomAccountService`] from `parts`.
    #[must_use]
    pub fn new(parts: RoomAccountParts) -> Self {
        Self {
            inner: Arc::new(parts),
        }
    }

    /// Returns `(own, effective_override)` for `room`, walking parent rooms when unset and
    /// falling back to any legacy `ModelChoice.account` value.
    async fn saved_override(
        &self,
        room: RoomId,
    ) -> Result<(Option<String>, Option<String>), DbError> {
        let clean = |value: Option<String>| {
            value
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty() && s != "auto")
        };
        if let Some(own) = clean(self.inner.settings.get(&room_account_key(room)).await?) {
            return Ok((Some(own.clone()), Some(own)));
        }
        let rooms = self.inner.rooms.list().await?;
        let tree = RoomTree::from_rooms(&rooms);
        for ancestor in tree.inheritance_chain(room, false) {
            if ancestor == room {
                continue;
            }
            if let Some(inherited) =
                clean(self.inner.settings.get(&room_account_key(ancestor)).await?)
            {
                return Ok((None, Some(inherited)));
            }
        }
        if let Some((choice, _)) = self.inner.models.of(room).await?
            && let Some(legacy) = clean(choice.account)
        {
            return Ok((None, Some(legacy)));
        }
        Ok((None, None))
    }

    /// Effective per-room (or inherited parent) account override for `room`, ignoring global pin.
    ///
    /// # Errors
    ///
    /// [`DbError`] when reading settings or rooms fails.
    pub async fn resolved_override_for(&self, room: RoomId) -> Result<Option<String>, DbError> {
        let (_, effective) = self.saved_override(room).await?;
        Ok(effective)
    }

    /// Effective account id to launch Claude turns on for `room` (room override, else global
    /// pin, else `None` for Auto headroom balancing), filtering out unavailable choices when
    /// `target_machine` is given.
    ///
    /// # Errors
    ///
    /// [`DbError`] when reading settings or usage stores fails.
    pub async fn resolved_claude_account(
        &self,
        room: RoomId,
        target_machine: Option<&str>,
    ) -> Result<Option<String>, DbError> {
        let (_, room_override) = self.saved_override(room).await?;
        let chosen = match room_override {
            Some(id) => Some(id),
            None => self
                .inner
                .prefs
                .get(PrefKey::Pin)
                .await?
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty() && s != "auto"),
        };
        let Some(id) = chosen else {
            return Ok(None);
        };
        if let Some(machine) = target_machine {
            let mut rows = self.inner.usage.all().await?;
            self.inner.accounts.overlay_pool_limits(&mut rows);
            let now = self.inner.clock.now();
            let has_machine_rows = rows.iter().any(|row| row.machine == machine);
            if has_machine_rows {
                let valid_on_hut = rows.iter().any(|row| {
                    row.machine == machine
                        && row.id == id
                        && row.provider == PROVIDER_CLAUDE
                        && row.can_take_work(now)
                });
                if !valid_on_hut {
                    return Ok(None);
                }
            }
        }
        Ok(Some(id))
    }

    /// Returns the account/provider badge for `room` (`State.roomAccount`).
    ///
    /// # Errors
    ///
    /// [`DbError`] when reading stores fails.
    pub async fn badge(&self, room: RoomId) -> Result<Option<RoomAccountBadge>, DbError> {
        Ok(Some(self.build_page(room).await?.current))
    }

    /// Returns the full account picker page (`GET /api/rooms/{id}/account`).
    ///
    /// # Errors
    ///
    /// [`RoomAccountError::NotFound`] if `room` does not exist; [`RoomAccountError::Database`]
    /// on storage errors.
    pub async fn page(&self, room: RoomId) -> Result<RoomAccountPage, RoomAccountError> {
        if self.inner.rooms.get(room).await?.is_none() {
            return Err(RoomAccountError::NotFound);
        }
        self.build_page(room).await.map_err(RoomAccountError::from)
    }

    /// Updates `room`'s own account override (`Some(id)` to pin, `None` to follow default).
    ///
    /// # Errors
    ///
    /// [`RoomAccountError::NotFound`] if `room` does not exist; [`RoomAccountError::Refused`] if
    /// the active provider is non-selectable or the account cannot run on the room's target;
    /// [`RoomAccountError::Database`] on storage failures.
    pub async fn set(
        &self,
        room: RoomId,
        change: RoomAccountChange,
    ) -> Result<RoomAccountPage, RoomAccountError> {
        if self.inner.rooms.get(room).await?.is_none() {
            return Err(RoomAccountError::NotFound);
        }
        let wanted = change
            .account
            .map(|id| id.trim().to_owned())
            .filter(|id| !id.is_empty() && id != "auto");
        let previous = self.inner.settings.get(&room_account_key(room)).await?;
        match wanted {
            None => {
                self.inner.settings.remove(&room_account_key(room)).await?;
                if previous.is_some() {
                    self.append_event(room, "Account set back to workspace default.".to_owned())
                        .await?;
                }
            }
            Some(id) => {
                let page = self.build_page(room).await?;
                if !page.selectable {
                    return Err(RoomAccountError::Refused(
                        "This model manages its own account and cannot pin a Claude account."
                            .to_owned(),
                    ));
                }
                let Some(option) = page.accounts.iter().find(|opt| opt.id == id) else {
                    return Err(RoomAccountError::Refused(format!(
                        "Unknown account \"{id}\"."
                    )));
                };
                if !option.scope.is_empty() && option.scope != SCOPE_ANY {
                    return Err(RoomAccountError::Refused(format!(
                        "{} is reserved for {} work.",
                        option.name, option.scope
                    )));
                }
                if !option.available_on_target {
                    return Err(RoomAccountError::Refused(
                        option.unavailable_why.clone().unwrap_or_else(|| {
                            format!("{} is unavailable on this room's target.", option.name)
                        }),
                    ));
                }
                self.inner
                    .settings
                    .set(&room_account_key(room), &id)
                    .await?;
                if previous.as_deref() != Some(id.as_str()) {
                    self.append_event(
                        room,
                        format!("Now using account {} in this room.", option.name),
                    )
                    .await?;
                }
            }
        }
        self.build_page(room).await.map_err(RoomAccountError::from)
    }

    async fn append_event(&self, room: RoomId, text: String) -> Result<(), DbError> {
        self.inner
            .messages
            .append(
                NewMessage {
                    room,
                    author: Author::Event,
                    text,
                    reply_to: None,
                },
                self.inner.clock.now(),
            )
            .await?;
        Ok(())
    }

    async fn build_page(&self, room: RoomId) -> Result<RoomAccountPage, DbError> {
        let model_choice = self.inner.models.of(room).await?.map(|(choice, _)| choice);
        let provider = model_choice
            .as_ref()
            .map_or(Provider::Claude, |choice| choice.provider);
        let target = self.resolve_target(room).await?;

        if provider == Provider::Gemini {
            return Ok(self.gemini_page(room, target));
        }

        let (own, effective_override) = self.saved_override(room).await?;
        let candidates = self.collect_claude_candidates().await?;
        if candidates.is_empty()
            && target.machine.is_none()
            && let Some(non_claude_page) = self.saved_provider_page(room, &target).await?
        {
            return Ok(non_claude_page);
        }
        if candidates.is_empty() {
            return Ok(self.single_cli_page(room, target));
        }

        let resolved = self
            .resolve_claude_page(
                &candidates,
                own.as_deref(),
                effective_override.as_deref(),
                &target,
            )
            .await?;

        Ok(RoomAccountPage {
            room: room_to_api(room),
            provider: PROVIDER_CLAUDE.to_owned(),
            own,
            default_mode: resolved.default_mode,
            default_pin: resolved.default_pin,
            default_label: resolved.default_label,
            current: resolved.current,
            selectable: true,
            provider_info: None,
            accounts: resolved.options,
            checked: resolved.checked.map(timestamp_to_api),
        })
    }

    async fn resolve_target(&self, room: RoomId) -> Result<TargetContext, DbError> {
        match self.inner.targets.resolve_for(room).await? {
            ResolvedTarget::Hut {
                pinned, hut_label, ..
            } => Ok(TargetContext {
                machine: Some(pinned.machine),
                place: hut_label,
            }),
            ResolvedTarget::Server => Ok(TargetContext {
                machine: None,
                place: "Server".to_owned(),
            }),
        }
    }

    fn gemini_page(&self, room: RoomId, target: TargetContext) -> RoomAccountPage {
        let plan = self
            .inner
            .models
            .options()
            .into_iter()
            .find(|opt| opt.provider == Provider::Gemini)
            .and_then(|opt| opt.accounts.into_iter().next())
            .filter(|plan| !plan.trim().is_empty());
        let label = plan.clone().unwrap_or_else(|| "Gemini ACP".to_owned());
        let why_down = self.inner.models.why_down(Provider::Gemini);
        let (status, note) = match why_down {
            Some(why) => (status_from_why(&why), Some(why)),
            None => (
                ProviderStatus::Connected,
                Some("Quota is managed by Google.".to_owned()),
            ),
        };
        let info = ProviderAccountInfo {
            kind: "gemini".to_owned(),
            label: label.clone(),
            plan,
            auth_mode: Some("CLI session".to_owned()),
            status: status.clone(),
            note,
            supports_usage: false,
        };
        let badge = RoomAccountBadge {
            provider: "gemini".to_owned(),
            mode: AccountMode::ProviderManaged,
            own: false,
            account_id: None,
            label: label.clone(),
            target_machine: target.machine.map(MachineId::new),
            used_5h: None,
            resets_5h: None,
            used_7d: None,
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: status == ProviderStatus::Connected,
            fallback_label: None,
            checked: None,
            provider_info: Some(info.clone()),
        };
        RoomAccountPage {
            room: room_to_api(room),
            provider: "gemini".to_owned(),
            own: None,
            default_mode: AccountMode::ProviderManaged,
            default_pin: None,
            default_label: label,
            current: badge,
            selectable: false,
            provider_info: Some(info),
            accounts: Vec::new(),
            checked: None,
        }
    }

    async fn saved_provider_page(
        &self,
        room: RoomId,
        target: &TargetContext,
    ) -> Result<Option<RoomAccountPage>, DbError> {
        let Some(saved) = self.inner.providers.current().await? else {
            return Ok(None);
        };
        if saved.provider == AgentProviderKind::Claude {
            return Ok(None);
        }
        let kind = saved.provider.kind().as_str().to_owned();
        let label = saved.provider.name().to_owned();
        let auth_mode = if saved.provider == AgentProviderKind::Ollama {
            "Local endpoint".to_owned()
        } else {
            "API key".to_owned()
        };
        let why_down = self.inner.models.why_down(Provider::Claude);
        let (status, note) = match why_down {
            Some(why) => (status_from_why(&why), Some(why)),
            None => (
                ProviderStatus::Connected,
                Some(format!(
                    "{label} usage is billed directly by your provider."
                )),
            ),
        };
        let info = ProviderAccountInfo {
            kind: kind.clone(),
            label: label.clone(),
            plan: saved.model,
            auth_mode: Some(auth_mode),
            status: status.clone(),
            note,
            supports_usage: false,
        };
        let badge = RoomAccountBadge {
            provider: kind.clone(),
            mode: AccountMode::ProviderManaged,
            own: false,
            account_id: None,
            label: label.clone(),
            target_machine: target.machine.clone().map(MachineId::new),
            used_5h: None,
            resets_5h: None,
            used_7d: None,
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: status == ProviderStatus::Connected,
            fallback_label: None,
            checked: None,
            provider_info: Some(info.clone()),
        };
        Ok(Some(RoomAccountPage {
            room: room_to_api(room),
            provider: kind,
            own: None,
            default_mode: AccountMode::ProviderManaged,
            default_pin: None,
            default_label: label,
            current: badge,
            selectable: false,
            provider_info: Some(info),
            accounts: Vec::new(),
            checked: None,
        }))
    }

    fn single_cli_page(&self, room: RoomId, target: TargetContext) -> RoomAccountPage {
        let why_down = self.inner.models.why_down(Provider::Claude);
        let (status, note) = match why_down {
            Some(why) => (status_from_why(&why), Some(why)),
            None => (
                ProviderStatus::Connected,
                Some("Using the host Claude CLI login.".to_owned()),
            ),
        };
        let info = ProviderAccountInfo {
            kind: PROVIDER_CLAUDE.to_owned(),
            label: "Claude CLI".to_owned(),
            plan: None,
            auth_mode: Some("CLI login".to_owned()),
            status: status.clone(),
            note,
            supports_usage: false,
        };
        let badge = RoomAccountBadge {
            provider: PROVIDER_CLAUDE.to_owned(),
            mode: AccountMode::ProviderManaged,
            own: false,
            account_id: None,
            label: "Claude CLI".to_owned(),
            target_machine: target.machine.map(MachineId::new),
            used_5h: None,
            resets_5h: None,
            used_7d: None,
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: status == ProviderStatus::Connected,
            fallback_label: None,
            checked: None,
            provider_info: Some(info.clone()),
        };
        RoomAccountPage {
            room: room_to_api(room),
            provider: PROVIDER_CLAUDE.to_owned(),
            own: None,
            default_mode: AccountMode::ProviderManaged,
            default_pin: None,
            default_label: "Claude CLI".to_owned(),
            current: badge,
            selectable: false,
            provider_info: Some(info),
            accounts: Vec::new(),
            checked: None,
        }
    }

    async fn collect_claude_candidates(&self) -> Result<Vec<AccountUse>, DbError> {
        let active_runners = self.inner.runners.machines();
        let mut rows: Vec<AccountUse> = self
            .inner
            .usage
            .all()
            .await?
            .into_iter()
            .filter(|account| {
                account.provider == PROVIDER_CLAUDE && active_runners.contains(&account.machine)
            })
            .collect();
        self.inner.accounts.overlay_pool_limits(&mut rows);

        let now = self.inner.clock.now();
        for (id, limit) in self.inner.accounts.pool_snapshot() {
            if rows.iter().any(|existing| existing.id == id) {
                continue;
            }
            let mut item = AccountUse::new("__server__", id.clone(), id);
            item.logged_in = true;
            if let Some(lim) = limit.filter(|l| l.until > now) {
                item.limited_until = Some(lim.until);
                item.limited_why = Some(lim.why);
            }
            rows.push(item);
        }
        Ok(rows)
    }

    #[expect(
        clippy::too_many_lines,
        reason = "combines per-account headroom, target availability, and active badge selection in one pass"
    )]
    async fn resolve_claude_page(
        &self,
        candidates: &[AccountUse],
        own: Option<&str>,
        effective_override: Option<&str>,
        target: &TargetContext,
    ) -> Result<ResolvedClaude, DbError> {
        let now = self.inner.clock.now();
        let server_pool_ids: Vec<String> = self
            .inner
            .accounts
            .pool_snapshot()
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        let global_pin = self
            .inner
            .prefs
            .get(PrefKey::Pin)
            .await?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty() && s != "auto");

        // Group candidates by id so we pick the freshest usage snapshot per account.
        let mut order: Vec<String> = Vec::new();
        let mut by_id: HashMap<String, Vec<&AccountUse>> = HashMap::new();
        for row in candidates {
            let visible = row.scope == SCOPE_ANY
                || effective_override == Some(row.id.as_str())
                || global_pin.as_deref() == Some(row.id.as_str());
            if !visible {
                continue;
            }
            if !by_id.contains_key(&row.id) {
                order.push(row.id.clone());
            }
            by_id.entry(row.id.clone()).or_default().push(row);
        }

        let mut options: Vec<(f64, bool, RoomAccountOption)> = Vec::with_capacity(order.len());
        let mut newest_check: Option<Timestamp> = None;

        for id in &order {
            let entries = &by_id[id];
            let freshest = entries
                .iter()
                .copied()
                .max_by(|a, b| a.checked.cmp(&b.checked))
                .unwrap_or(entries[0]);
            if let Some(checked) = freshest.checked
                && newest_check.is_none_or(|prev| checked > prev)
            {
                newest_check = Some(checked);
            }

            let mut places: Vec<String> = Vec::new();
            for entry in entries {
                let place = if entry.machine == "__server__" {
                    "Server".to_owned()
                } else {
                    self.inner.runners.place(&entry.machine)
                };
                if !places.contains(&place) {
                    places.push(place);
                }
            }
            if server_pool_ids.contains(id) && !places.iter().any(|p| p == "Server") {
                places.push("Server".to_owned());
            }

            let (available_on_target, unavailable_why) =
                target_availability(entries, &server_pool_ids, target, id);

            let (five, five_resets) = window(freshest.used5h, freshest.resets5h, now);
            let (week, week_resets) = window(freshest.used7d, freshest.resets7d, now);
            let five = five.map(clamp_pct);
            let week = week.map(clamp_pct);
            let limited = freshest.limited(now);
            let limited_until = freshest.limited_until.filter(|_| limited);
            let limited_why = freshest.limited_why.clone().filter(|_| limited);
            let headroom = 100.0 - five.unwrap_or(0.0).max(week.unwrap_or(0.0));

            options.push((
                headroom,
                freshest.opt_in,
                RoomAccountOption {
                    id: id.clone(),
                    name: freshest.short_name(),
                    provider: PROVIDER_CLAUDE.to_owned(),
                    scope: freshest.scope.clone(),
                    logged_in: freshest.logged_in,
                    used_5h: five,
                    resets_5h: five_resets.map(timestamp_to_api),
                    used_7d: week,
                    resets_7d: week_resets.map(timestamp_to_api),
                    limited_until: limited_until.map(timestamp_to_api),
                    limited_why,
                    best: false,
                    available_on_target,
                    unavailable_why,
                    places,
                    checked: freshest.checked.map(timestamp_to_api),
                },
            ));
        }

        let best_idx = options
            .iter()
            .enumerate()
            .filter(|(_, (_, opt_in, opt))| {
                !opt_in
                    && opt.available_on_target
                    && opt.logged_in
                    && opt.limited_until.is_none()
                    && (opt.scope.is_empty() || opt.scope == SCOPE_ANY)
            })
            .max_by(|(idx_a, (room_a, _, _)), (idx_b, (room_b, _, _))| {
                room_a.total_cmp(room_b).then_with(|| idx_b.cmp(idx_a))
            })
            .map(|(idx, _)| idx)
            .or_else(|| {
                options
                    .iter()
                    .enumerate()
                    .filter(|(_, (_, _, opt))| {
                        opt.available_on_target && opt.logged_in && opt.limited_until.is_none()
                    })
                    .max_by(|(idx_a, (room_a, _, _)), (idx_b, (room_b, _, _))| {
                        room_a.total_cmp(room_b).then_with(|| idx_b.cmp(idx_a))
                    })
                    .map(|(idx, _)| idx)
            });
        if let Some(idx) = best_idx
            && let Some((_, _, opt)) = options.get_mut(idx)
        {
            opt.best = true;
        }

        let flat_options: Vec<RoomAccountOption> =
            options.into_iter().map(|(_, _, opt)| opt).collect();
        let best_opt = best_idx.and_then(|idx| flat_options.get(idx));

        let global_pin = global_pin.filter(|pin| flat_options.iter().any(|opt| opt.id == *pin));
        let (default_mode, default_label) = if let Some(pin) = &global_pin {
            let name = flat_options
                .iter()
                .find(|opt| opt.id == *pin)
                .map_or_else(|| pin.clone(), |opt| opt.name.clone());
            (AccountMode::Pinned, name)
        } else {
            let label = best_opt.map_or_else(
                || "Auto (most room)".to_owned(),
                |opt| format!("Auto ({})", opt.name),
            );
            (AccountMode::Auto, label)
        };

        let on_fallback = self
            .inner
            .prefs
            .get(PrefKey::On)
            .await?
            .filter(|id| flat_options.iter().any(|opt| opt.id == *id));

        let effective_pin = effective_override.or(global_pin.as_deref());
        let current = build_claude_badge(
            &flat_options,
            best_opt,
            on_fallback.as_deref(),
            effective_pin,
            own.is_some(),
            target.machine.as_deref(),
            newest_check,
        );

        Ok(ResolvedClaude {
            options: flat_options,
            default_mode,
            default_pin: global_pin,
            default_label,
            current,
            checked: newest_check,
        })
    }
}

fn target_availability(
    entries: &[&AccountUse],
    server_pool_ids: &[String],
    target: &TargetContext,
    id: &str,
) -> (bool, Option<String>) {
    if let Some(machine) = &target.machine {
        let Some(on_hut) = entries.iter().copied().find(|row| row.machine == *machine) else {
            return (false, Some(format!("Not configured on {}", target.place)));
        };
        if !on_hut.enabled {
            return (false, Some(format!("Turned off on {}", target.place)));
        }
        if !on_hut.logged_in {
            return (false, Some(format!("Not signed in on {}", target.place)));
        }
        return (true, None);
    }

    if !server_pool_ids.is_empty() && !server_pool_ids.iter().any(|known| known == id) {
        return (false, Some("Not configured on Server".to_owned()));
    }
    let any_enabled = entries.iter().any(|row| row.enabled && row.logged_in);
    if !any_enabled {
        let reason = if entries.iter().all(|row| !row.enabled) {
            "Turned off"
        } else {
            "Not signed in"
        };
        return (false, Some(reason.to_owned()));
    }
    (true, None)
}

fn build_claude_badge(
    options: &[RoomAccountOption],
    best: Option<&RoomAccountOption>,
    on_fallback: Option<&str>,
    effective_pin: Option<&str>,
    own: bool,
    target_machine: Option<&str>,
    newest_check: Option<Timestamp>,
) -> RoomAccountBadge {
    let target_machine = target_machine.map(MachineId::new);
    if let Some(pin) = effective_pin
        && let Some(pinned) = options.iter().find(|opt| opt.id == pin)
    {
        return pinned_claude_badge(pinned, best, own, target_machine, newest_check);
    }

    let active = best
        .or_else(|| {
            on_fallback.and_then(|id| {
                options.iter().find(|opt| {
                    opt.id == id && opt.available_on_target && opt.limited_until.is_none()
                })
            })
        })
        .or_else(|| options.iter().find(|opt| opt.available_on_target))
        .or_else(|| options.first());

    auto_claude_badge(active, own, target_machine, newest_check)
}

fn pinned_claude_badge(
    pinned: &RoomAccountOption,
    best: Option<&RoomAccountOption>,
    own: bool,
    target_machine: Option<MachineId>,
    newest_check: Option<Timestamp>,
) -> RoomAccountBadge {
    let usable = pinned.available_on_target && pinned.logged_in && pinned.limited_until.is_none();
    let fallback_label = if usable {
        None
    } else {
        best.filter(|b| b.id != pinned.id).map(|b| b.name.clone())
    };
    RoomAccountBadge {
        provider: PROVIDER_CLAUDE.to_owned(),
        mode: AccountMode::Pinned,
        own,
        account_id: Some(pinned.id.clone()),
        label: pinned.name.clone(),
        target_machine,
        used_5h: pinned.used_5h,
        resets_5h: pinned.resets_5h.clone(),
        used_7d: pinned.used_7d,
        resets_7d: pinned.resets_7d.clone(),
        limited_until: pinned.limited_until.clone(),
        limited_why: pinned.limited_why.clone(),
        available: usable,
        fallback_label,
        checked: pinned
            .checked
            .clone()
            .or_else(|| newest_check.map(timestamp_to_api)),
        provider_info: Some(ProviderAccountInfo {
            kind: PROVIDER_CLAUDE.to_owned(),
            label: pinned.name.clone(),
            plan: None,
            auth_mode: Some("Subscription".to_owned()),
            status: badge_status(usable, pinned.limited_until.is_some(), pinned.logged_in),
            note: pinned
                .limited_why
                .clone()
                .or_else(|| pinned.unavailable_why.clone()),
            supports_usage: pinned.used_5h.is_some() || pinned.used_7d.is_some(),
        }),
    }
}

fn auto_claude_badge(
    active: Option<&RoomAccountOption>,
    own: bool,
    target_machine: Option<MachineId>,
    newest_check: Option<Timestamp>,
) -> RoomAccountBadge {
    let (
        label,
        account_id,
        five,
        five_resets,
        week,
        week_resets,
        limited_until,
        limited_why,
        available,
        checked,
        logged_in,
    ) = match active {
        Some(opt) => (
            format!("Auto · {}", opt.name),
            Some(opt.id.clone()),
            opt.used_5h,
            opt.resets_5h.clone(),
            opt.used_7d,
            opt.resets_7d.clone(),
            opt.limited_until.clone(),
            opt.limited_why.clone(),
            opt.available_on_target && opt.logged_in && opt.limited_until.is_none(),
            opt.checked.clone(),
            opt.logged_in,
        ),
        None => (
            "Auto".to_owned(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            false,
            None,
            false,
        ),
    };

    RoomAccountBadge {
        provider: PROVIDER_CLAUDE.to_owned(),
        mode: AccountMode::Auto,
        own,
        account_id,
        label: label.clone(),
        target_machine,
        used_5h: five,
        resets_5h: five_resets,
        used_7d: week,
        resets_7d: week_resets,
        limited_until: limited_until.clone(),
        limited_why: limited_why.clone(),
        available,
        fallback_label: None,
        checked: checked.or_else(|| newest_check.map(timestamp_to_api)),
        provider_info: Some(ProviderAccountInfo {
            kind: PROVIDER_CLAUDE.to_owned(),
            label,
            plan: None,
            auth_mode: Some("Subscription".to_owned()),
            status: badge_status(available, limited_until.is_some(), logged_in),
            note: limited_why,
            supports_usage: five.is_some() || week.is_some(),
        }),
    }
}

const fn clamp_pct(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 100.0)
    } else {
        0.0
    }
}

fn status_from_why(why: &str) -> ProviderStatus {
    let lower = why.to_ascii_lowercase();
    if lower.contains("limit") || lower.contains("quota") || lower.contains("rate") {
        ProviderStatus::Limited
    } else if lower.contains("sign")
        || lower.contains("auth")
        || lower.contains("token")
        || lower.contains("key")
    {
        ProviderStatus::Expired
    } else {
        ProviderStatus::Unconfigured
    }
}

const fn badge_status(usable: bool, limited: bool, logged_in: bool) -> ProviderStatus {
    if usable {
        ProviderStatus::Connected
    } else if limited {
        ProviderStatus::Limited
    } else if !logged_in {
        ProviderStatus::Expired
    } else {
        ProviderStatus::Unconfigured
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_pct_handles_nan_and_bounds() {
        assert!((clamp_pct(-5.0) - 0.0).abs() < f64::EPSILON);
        assert!((clamp_pct(140.0) - 100.0).abs() < f64::EPSILON);
        assert!((clamp_pct(f64::NAN) - 0.0).abs() < f64::EPSILON);
        assert!((clamp_pct(42.5) - 42.5).abs() < f64::EPSILON);
    }

    #[test]
    fn status_from_why_classifies_limit_vs_auth() {
        assert_eq!(status_from_why("Hit usage limit"), ProviderStatus::Limited);
        assert_eq!(status_from_why("Sign in expired"), ProviderStatus::Expired);
        assert_eq!(
            status_from_why("Not installed"),
            ProviderStatus::Unconfigured
        );
    }
}
