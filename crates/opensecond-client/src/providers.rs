//! Provider instances on every device, with their health, an owner's new one, change to one or
//! removal of one ([`opensecond_api::providers`]), and a room's model picker
//! ([`opensecond_api::providers::picker`]).

use opensecond_api::ids::RoomId;
use opensecond_api::paths;
use opensecond_api::pools::{
    FailoverHistoryPage, FailoverHistoryQuery, PoolView, PoolWrite, PoolsPage,
};
use opensecond_api::providers::picker::{PickerChange, PickerPage, ProviderPreferences};
use opensecond_api::providers::registry::{
    AcpRegistryPage, AcpRegistryQuery, RegistryInstallReply, RegistryInstallRequest,
    RegistryUpdateRequest,
};
use opensecond_api::providers::{
    ProviderCreate, ProviderInstance, ProviderPatch, ProviderWrite, ProvidersPage,
};
use opensecond_api::runner::pairing::is_runner_name;

use crate::{Client, Error, exchange};

impl Client {
    /// The drivers the server knows and every provider instance (`GET /api/providers`): the
    /// server's own first, then each runner's, with the runners that didn't answer named in
    /// [`ProvidersPage::unreachable`].
    ///
    /// # Errors
    ///
    /// [`Error::SignInRequired`] without a signed-in device; the transport's and decoding
    /// errors.
    pub fn providers(&self) -> Result<ProvidersPage, Error> {
        exchange::json(self.get(paths::PROVIDERS, "")?)
    }

    /// Changes the instance `id` on `device` (`PATCH /api/providers/{device}/{id}`): each field
    /// `change` gives replaces the instance's. Answers with the instance as it is now.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] for a device or id no instance can have (never sent);
    /// [`Error::Status`] 400 for a change that breaks a rule, 404 for no such device or
    /// instance, 409 for one of the server's own, 502 when the runner didn't answer;
    /// [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn change_provider(
        &self,
        device: &str,
        id: &str,
        change: &ProviderPatch,
    ) -> Result<ProviderInstance, Error> {
        exchange::json(self.patch(&provider_path(device, id)?, change)?)
    }

    /// Adds an instance on a runner (`POST /api/providers`): its driver, label and
    /// configuration, its id made from its label when `create` gives none. Its secrets go to the
    /// runner's store; the answer says only whether each is set.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for an instance its driver doesn't take, 404 for no such device,
    /// 409 for the server itself or an id taken there, 502 when the runner didn't answer;
    /// [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn create_provider(&self, create: &ProviderCreate) -> Result<ProviderInstance, Error> {
        exchange::json(self.post(paths::PROVIDERS, create)?)
    }

    /// Changes the whole configuration of the instance `id` on `device`
    /// (`PUT /api/providers/{device}/{id}`): each part `write` gives replaces the instance's.
    ///
    /// # Errors
    ///
    /// As [`Client::change_provider`].
    pub fn write_provider(
        &self,
        device: &str,
        id: &str,
        write: &ProviderWrite,
    ) -> Result<ProviderInstance, Error> {
        exchange::json(self.put(&provider_path(device, id)?, write)?)
    }

    /// Removes the instance `id` on `device` and its secrets
    /// (`DELETE /api/providers/{device}/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] for a device or id no instance can have (never sent);
    /// [`Error::Status`] 404 for no such device or instance, 409 for one of the server's own,
    /// 502 when the runner didn't answer; [`Error::SignInRequired`] and the transport's errors.
    pub fn delete_provider(&self, device: &str, id: &str) -> Result<(), Error> {
        let answer = self.delete(&provider_path(device, id)?)?;
        if answer.status().is_success() {
            Ok(())
        } else {
            Err(exchange::refusal(answer))
        }
    }

    /// `room`'s model picker (`GET /api/rooms/{id}/picker`): the instances with their models and
    /// modes, the favourites, and what the room runs on now.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 404 for no such room; [`Error::SignInRequired`], the transport's and
    /// decoding errors.
    pub fn picker(&self, room: RoomId) -> Result<PickerPage, Error> {
        exchange::json(self.get(&paths::room_picker(room), "")?)
    }

    /// Changes `room`'s selection or the favourites (`PUT /api/rooms/{id}/picker`), answered
    /// with the page, its selection clamped.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for an instance or model the room can't run on, or too many
    /// favourites, 404 for no such room; [`Error::SignInRequired`], the transport's and decoding
    /// errors.
    pub fn change_picker(&self, room: RoomId, change: &PickerChange) -> Result<PickerPage, Error> {
        exchange::json(self.put(&paths::room_picker(room), change)?)
    }

    /// Searches compatible ACP Registry agents (`GET /api/acp-registry`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for invalid query parameters, 404 for an unknown `device`, 409 for
    /// `server`, 502 when no runner answered cleanly; [`Error::SignInRequired`], the transport's
    /// and decoding errors.
    pub fn acp_registry(&self, query: &AcpRegistryQuery) -> Result<AcpRegistryPage, Error> {
        exchange::json(self.get(paths::ACP_REGISTRY, &acp_registry_query(query))?)
    }

    /// Starts or completes a Proof-gated install of an ACP Registry agent on `device`
    /// (`POST /api/providers/{device}/registry`): returns `status == "approval_required"` (`202`)
    /// without `approval_id`, or `status == "installed"` (`201`) once approved.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] for a device name a runner cannot have (never sent);
    /// [`Error::Status`] 400 for invalid request or policy violation, 403 for a missing,
    /// unapproved, tampered, or reused `approval_id`, 404 for no such device, 409 for `server` or
    /// an existing explicit `id`, 502 when the runner fails; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn install_registry_provider(
        &self,
        device: &str,
        request: &RegistryInstallRequest,
    ) -> Result<RegistryInstallReply, Error> {
        if !is_runner_name(device) {
            return Err(Error::InvalidPath(paths::provider_registry_install(device)));
        }
        exchange::json(self.post(&paths::provider_registry_install(device), request)?)
    }

    /// Starts or completes a Proof-gated version update of an installed ACP Registry instance
    /// `id` on `device` (`POST /api/providers/{device}/{id}/update`): returns `202` without
    /// `approval_id`, or `200` once approved.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] for a device or id no instance can have (never sent); as
    /// [`Client::install_registry_provider`].
    pub fn update_registry_provider(
        &self,
        device: &str,
        id: &str,
        request: &RegistryUpdateRequest,
    ) -> Result<RegistryInstallReply, Error> {
        check_runner_device_and_id(device, id, || paths::provider_registry_update(device, id))?;
        exchange::json(self.post(&paths::provider_registry_update(device, id), request)?)
    }

    /// Reads synced owner preferences (`GET /api/providers/preferences`).
    ///
    /// # Errors
    ///
    /// [`Error::SignInRequired`], [`Error::Status`], the transport's and decoding errors.
    pub fn provider_preferences(&self) -> Result<ProviderPreferences, Error> {
        exchange::json(self.get(paths::PROVIDER_PREFERENCES, "")?)
    }

    /// Saves synced owner preferences (`PUT /api/providers/preferences`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 when bounds are exceeded; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn save_provider_preferences(
        &self,
        prefs: &ProviderPreferences,
    ) -> Result<ProviderPreferences, Error> {
        exchange::json(self.put(paths::PROVIDER_PREFERENCES, prefs)?)
    }

    /// Lists configured failover pools (`GET /api/pools`) with live member states and any
    /// unreachable runners.
    ///
    /// # Errors
    ///
    /// [`Error::SignInRequired`], [`Error::Status`], the transport's and decoding errors.
    pub fn pools(&self) -> Result<PoolsPage, Error> {
        exchange::json(self.get(paths::POOLS, "")?)
    }

    /// Reads one failover pool (`GET /api/pools/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] when `id` is not a valid pool id; [`Error::Status`] 404 when not
    /// found; [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn pool(&self, id: &str) -> Result<PoolView, Error> {
        exchange::json(self.get(&pool_path(id)?, "")?)
    }

    /// Creates a failover pool (`POST /api/pools`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 on validation/family mismatch, 404 on missing member, 409 on
    /// duplicate id; [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn create_pool(&self, write: &PoolWrite) -> Result<PoolView, Error> {
        exchange::json(self.post(paths::POOLS, write)?)
    }

    /// Updates a failover pool (`PUT /api/pools/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] when `id` is not a valid pool id; [`Error::Status`] 400 on
    /// validation/family mismatch, 404 when pool or member is missing; [`Error::SignInRequired`],
    /// the transport's and decoding errors.
    pub fn update_pool(&self, id: &str, write: &PoolWrite) -> Result<PoolView, Error> {
        exchange::json(self.put(&pool_path(id)?, write)?)
    }

    /// Deletes a failover pool (`DELETE /api/pools/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidPath`] when `id` is not a valid pool id; [`Error::Status`] 404 when not
    /// found; [`Error::SignInRequired`] and transport errors.
    pub fn delete_pool(&self, id: &str) -> Result<(), Error> {
        let answer = self.delete(&pool_path(id)?)?;
        if answer.status().is_success() {
            Ok(())
        } else {
            Err(exchange::refusal(answer))
        }
    }

    /// Queries failover history (`GET /api/pools/failover-history`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 on invalid query parameters; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn failover_history(
        &self,
        query: &FailoverHistoryQuery,
    ) -> Result<FailoverHistoryPage, Error> {
        exchange::json(self.get(paths::POOL_FAILOVER_HISTORY, &failover_history_query(query))?)
    }
}

/// Validates a pool id before formatting `/api/pools/{id}`.
fn pool_path(id: &str) -> Result<String, Error> {
    let path = paths::pool(id);
    if !is_valid_pool_id(id) {
        return Err(Error::InvalidPath(path));
    }
    Ok(path)
}

fn is_valid_pool_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && id.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// Validates a runner device name and instance id before sending a request.
fn check_runner_device_and_id(
    device: &str,
    id: &str,
    path_on_error: impl FnOnce() -> String,
) -> Result<(), Error> {
    let id_fits = (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !is_runner_name(device) || !id_fits {
        return Err(Error::InvalidPath(path_on_error()));
    }
    Ok(())
}

/// The path of the instance `id` on `device`, when both are ones an instance can have.
fn provider_path(device: &str, id: &str) -> Result<String, Error> {
    let path = paths::provider(device, id);
    check_runner_device_and_id(device, id, || path.clone())?;
    Ok(path)
}

/// Query string (without `?`) for [`AcpRegistryQuery`].
fn acp_registry_query(query: &AcpRegistryQuery) -> String {
    let mut out = String::new();
    let mut append = |key: &str, value: &str| {
        const HEX: &[u8; 16] = b"0123456789ABCDEF";
        if !out.is_empty() {
            out.push('&');
        }
        out.push_str(key);
        out.push('=');
        for byte in value.as_bytes() {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                out.push(char::from(*byte));
            } else {
                out.push('%');
                out.push(char::from(HEX[usize::from(byte >> 4)]));
                out.push(char::from(HEX[usize::from(byte & 0x0F)]));
            }
        }
    };
    if let Some(q) = query.q.as_deref() {
        append("q", q);
    }
    if let Some(device) = query.device.as_deref() {
        append("device", device);
    }
    if let Some(limit) = query.limit {
        append("limit", &limit.to_string());
    }
    if query.refresh {
        append("refresh", "true");
    }
    out
}

/// Query string (without `?`) for [`FailoverHistoryQuery`].
fn failover_history_query(query: &FailoverHistoryQuery) -> String {
    let mut out = String::new();
    let mut append = |key: &str, value: &str| {
        const HEX: &[u8; 16] = b"0123456789ABCDEF";
        if !out.is_empty() {
            out.push('&');
        }
        out.push_str(key);
        out.push('=');
        for byte in value.as_bytes() {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                out.push(char::from(*byte));
            } else {
                out.push('%');
                out.push(char::from(HEX[usize::from(byte >> 4)]));
                out.push(char::from(HEX[usize::from(byte & 0x0F)]));
            }
        }
    };
    if let Some(pool) = query.pool.as_deref() {
        append("pool", pool);
    }
    if let Some(instance) = query.instance.as_deref() {
        append("instance", instance);
    }
    if let Some(device) = query.device.as_deref() {
        append("device", device);
    }
    if let Some(room) = query.room {
        append("room", &room.get().to_string());
    }
    if let Some(limit) = query.limit {
        append("limit", &limit.to_string());
    }
    if let Some(before) = query.before {
        append("before", &before.to_string());
    }
    out
}
