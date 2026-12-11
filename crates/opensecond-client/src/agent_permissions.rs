//! The agent tool permission mode (`/api/agent/permissions`): reading the persisted setting
//! and effective CLI flags, and switching between `full`, `web_and_tools`, and `strict`.

use opensecond_api::agent_permissions::{AgentPermissions, AgentPermissionsRequest};
use opensecond_api::paths;

use crate::exchange;
use crate::{Client, Error};

impl Client {
    /// Reads the persisted agent permission mode and effective CLI flags
    /// (`GET /api/agent/permissions`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 404 from a server without the route; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn agent_permissions(&self) -> Result<AgentPermissions, Error> {
        exchange::json(self.get(paths::AGENT_PERMISSIONS, "")?)
    }

    /// Updates the persisted agent permission mode (`PUT /api/agent/permissions`) and returns
    /// the updated configuration.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 with the server's reason for an unsupported mode;
    /// [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn set_agent_permissions(
        &self,
        request: &AgentPermissionsRequest,
    ) -> Result<AgentPermissions, Error> {
        exchange::json(self.put(paths::AGENT_PERMISSIONS, request)?)
    }
}
