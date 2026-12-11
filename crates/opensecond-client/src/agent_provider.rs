//! What the server's agent thinks with (`/api/agent/provider`): the provider saved, checking one
//! and listing its models, saving it, and removing it.
//!
//! A request carries a key one way, to the server; no answer carries it back, and the request's
//! `Debug` leaves it out.

use std::time::Duration;

use opensecond_api::agent_provider::{
    AgentProvider, ClaudeCliStatus, ClaudeStatusQuery, ProviderRequest, ProviderTest,
};
use opensecond_api::paths;

use crate::exchange;
use crate::{Client, Error};

/// How long a check may take: the server gives the provider 15 s to answer, then words what
/// came back.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);

impl Client {
    /// The provider saved, without its key (`GET /api/agent/provider`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 404 from a server without the route; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn agent_provider(&self) -> Result<AgentProvider, Error> {
        exchange::json(self.get(paths::AGENT_PROVIDER, "")?)
    }

    /// Checks a provider with what it needs and lists its models, saving nothing
    /// (`POST /api/agent/provider/test`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] with the server's sentence: 400 for what the provider doesn't take,
    /// 422 for a key it refused, 502 when it didn't answer; as [`Client::agent_provider`].
    pub fn test_agent_provider(&self, request: &ProviderRequest) -> Result<ProviderTest, Error> {
        self.test_agent_provider_within(request, CHECK_TIMEOUT)
    }

    /// Checks a provider as [`Client::test_agent_provider`] does, giving the whole answer
    /// `within` (a quick look for a local Ollama that isn't worth waiting on).
    ///
    /// # Errors
    ///
    /// As [`Client::test_agent_provider`]; the transport's timeout once `within` is out.
    pub fn test_agent_provider_within(
        &self,
        request: &ProviderRequest,
        within: Duration,
    ) -> Result<ProviderTest, Error> {
        exchange::json(self.post_within(paths::AGENT_PROVIDER_TEST, request, within)?)
    }

    /// Checks a provider and saves it in place of whatever was saved
    /// (`PUT /api/agent/provider`); what is saved now.
    ///
    /// # Errors
    ///
    /// As [`Client::test_agent_provider`] (nothing is saved then).
    pub fn save_agent_provider(&self, request: &ProviderRequest) -> Result<AgentProvider, Error> {
        exchange::json(self.put_within(paths::AGENT_PROVIDER, request, CHECK_TIMEOUT)?)
    }

    /// Removes the saved provider and its key (`DELETE /api/agent/provider`): the agent runs on
    /// its CLI's own login again.
    ///
    /// # Errors
    ///
    /// As [`Client::agent_provider`].
    pub fn forget_agent_provider(&self) -> Result<AgentProvider, Error> {
        exchange::json(self.delete(paths::AGENT_PROVIDER)?)
    }

    /// Probes the host's Claude Code CLI and sign-in status (`GET /api/agent/provider/claude`).
    ///
    /// # Errors
    ///
    /// As [`Client::agent_provider`].
    pub fn claude_cli_status(&self) -> Result<ClaudeCliStatus, Error> {
        self.claude_cli_status_with(None, None)
    }

    /// Probes the host's Claude Code CLI using optional `binary_path` and `config_dir` overrides
    /// (`GET /api/agent/provider/claude`).
    ///
    /// # Errors
    ///
    /// As [`Client::agent_provider`].
    pub fn claude_cli_status_with(
        &self,
        binary_path: Option<&str>,
        config_dir: Option<&str>,
    ) -> Result<ClaudeCliStatus, Error> {
        let query = ClaudeStatusQuery {
            binary_path: binary_path.map(str::to_owned),
            config_dir: config_dir.map(str::to_owned),
        };
        exchange::json(self.get(paths::AGENT_PROVIDER_CLAUDE, &query.to_query())?)
    }
}
