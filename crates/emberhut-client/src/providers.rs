//! Provider instances on every device, with their health, and an owner's change to one
//! ([`emberhut_api::providers`]).

use emberhut_api::paths;
use emberhut_api::providers::{ProviderInstance, ProviderPatch, ProvidersPage};
use emberhut_api::runner::pairing::is_runner_name;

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
        let path = paths::provider(device, id);
        let id_fits = (1..=64).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        if !is_runner_name(device) || !id_fits {
            return Err(Error::InvalidPath(path));
        }
        exchange::json(self.patch(&path, change)?)
    }
}
