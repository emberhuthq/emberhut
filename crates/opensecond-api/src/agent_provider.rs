//! `/api/agent/provider`: what the server's agent thinks with, chosen from a signed-in device
//! (`docs/api.md`, "Agent provider"): Claude Code on the owner's own Claude login, an Anthropic
//! API key, or another model provider (`DeepSeek`, `OpenRouter`, a local Ollama, any
//! Anthropic-compatible endpoint, and `OpenAI` and OpenAI-compatible endpoints through the
//! server's `OpenAI` bridge).
//!
//! A key goes one way: a device sends it, the server checks it with the provider and keeps it
//! in its secrets folder, and no answer ever carries it back. What the apps read is which
//! provider is saved, the key's last four characters, the base URL and model, when the provider
//! last accepted them, and whether the agent runs on them ([`AgentProvider::in_use`]).

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::open_enum::open_enum;
use crate::query::push_encoded;
use crate::time::Timestamp;

open_enum! {
    /// Live detection and sign-in state of the Claude Code CLI on the server host.
    pub enum ClaudeCliState {
        /// Installed and signed in.
        Ready = "ready",
        /// Installed, but not signed in yet.
        InstalledNotLoggedIn = "installed_not_logged_in",
        /// Executable was not found on `PATH`, login shell `PATH`, or common install locations.
        NotInstalled = "not_installed",
        /// Detection or auth status probing failed or timed out.
        Error = "error",
    }
}

/// Live detection and authentication status of the Claude Code CLI (`GET /api/agent/provider/claude`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ClaudeCliStatus {
    /// Current state of the Claude Code CLI.
    pub state: ClaudeCliState,
    /// Resolved executable path on the server host, when found.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binary_path: Option<String>,
    /// Reported CLI version string (for example `2.1.322`), when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Whether the CLI reports an active login.
    pub logged_in: bool,
    /// Authentication method reported by the CLI (for example `claude.ai`), when logged in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_method: Option<String>,
    /// Human-readable subscription tier or plan label (for example `Claude Max (20x)`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subscription: Option<String>,
    /// Signed-in account email reported by the CLI, when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    /// Organization name reported by the CLI, when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub org_name: Option<String>,
    /// Effective `CLAUDE_CONFIG_DIR` reported or probed, when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_dir: Option<String>,
    /// Diagnostic or next-step guidance for the owner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Optional query parameters for `GET /api/agent/provider/claude`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema, utoipa::IntoParams), into_params(parameter_in = Query))]
pub struct ClaudeStatusQuery {
    /// Optional custom path to the `claude` CLI binary to probe instead of auto-detection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binary_path: Option<String>,
    /// Optional `CLAUDE_CONFIG_DIR` to probe for a separate Claude account profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_dir: Option<String>,
}

impl ClaudeStatusQuery {
    /// Encodes the non-empty parameters as a URL query string without the leading `?`.
    #[must_use]
    pub fn to_query(&self) -> String {
        let mut parts = Vec::new();
        if let Some(binary_path) = self
            .binary_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let mut part = String::from("binaryPath=");
            push_encoded(&mut part, binary_path);
            parts.push(part);
        }
        if let Some(config_dir) = self
            .config_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let mut part = String::from("configDir=");
            push_encoded(&mut part, config_dir);
            parts.push(part);
        }
        parts.join("&")
    }
}

open_enum! {
    /// A model provider the agent can be pointed at.
    pub enum ProviderKind {
        /// Claude Code on the owner's own Claude login (the agent CLI's, or the server's
        /// configured accounts): no key.
        Claude = "claude",
        /// Anthropic's API, with an API key (`sk-ant-…`).
        Anthropic = "anthropic",
        /// `DeepSeek`'s API, with an API key, through its Anthropic-compatible endpoint.
        DeepSeek = "deepseek",
        /// `OpenRouter`, with an API key, through its Anthropic-compatible endpoint.
        OpenRouter = "openrouter",
        /// A local Ollama, 0.14 or later (`http://localhost:11434` unless a base URL says
        /// otherwise): no key.
        Ollama = "ollama",
        /// Any endpoint that speaks Anthropic's Messages API: a base URL, a key and a model.
        AnthropicCompatible = "anthropic-compatible",
        /// `OpenAI`'s API, with an API key and a model, through the server's `OpenAI` bridge.
        OpenAi = "openai",
        /// Any endpoint that speaks `OpenAI`'s Chat Completions API (vLLM, LM Studio, Groq,
        /// Together...): a base URL, a model, and a key when it needs one; through the server's
        /// `OpenAI` bridge.
        OpenAiCompatible = "openai-compatible",
    }
}

/// `PUT /api/agent/provider` and `POST /api/agent/provider/test`: a provider and what it needs.
/// Its `Debug` leaves the key out.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ProviderRequest {
    /// The provider.
    #[cfg_attr(feature = "validate", garde(skip))]
    pub provider: ProviderKind,
    /// Its API key: needed by `anthropic`, `deepseek`, `openrouter`, `anthropic-compatible`
    /// and `openai`, optional for `openai-compatible`, not taken by `claude` and `ollama`.
    /// Surrounding whitespace is ignored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub api_key: Option<String>,
    /// Where its API is: needed by `anthropic-compatible` (what the agent CLI is pointed at)
    /// and `openai-compatible` (`https://…/v1`); for `deepseek` (`https://api.deepseek.com`),
    /// `openrouter` (`https://openrouter.ai/api`), `ollama` (`http://localhost:11434`) and
    /// `openai` (`https://api.openai.com/v1`) in place of their usual address; not taken by
    /// `claude` and `anthropic`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub base_url: Option<String>,
    /// The model the agent runs on, as the provider names it: needed by `openrouter`,
    /// `ollama`, `anthropic-compatible`, `openai` and `openai-compatible` (to save; a test
    /// takes none); none: the provider's default (`deepseek-v4-pro` for `deepseek`) or, for
    /// `claude` and `anthropic`, the server's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub model: Option<String>,
    /// The model for quick side calls (titles, summaries, the guard's judge); none: the
    /// provider's default (`deepseek-v4-flash` for `deepseek`) or `model`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub fast_model: Option<String>,
    /// Optional custom path to the `claude` binary when `provider` is `claude`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub binary_path: Option<String>,
    /// Optional `CLAUDE_CONFIG_DIR` for multi-account isolation when `provider` is `claude`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub config_dir: Option<String>,
}

impl fmt::Debug for ProviderRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProviderRequest")
            .field("provider", &self.provider)
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("fast_model", &self.fast_model)
            .field("binary_path", &self.binary_path)
            .field("config_dir", &self.config_dir)
            .finish_non_exhaustive()
    }
}

/// What the server holds of the agent's provider, without the key: the answer of `GET`, `PUT`
/// and `DELETE /api/agent/provider`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct AgentProvider {
    /// The provider saved; left out when none is (the agent CLI runs on its own login).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<ProviderKind>,
    /// A key is saved for it.
    pub key_set: bool,
    /// The saved key's last four characters, to tell keys apart; only when one is saved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_hint: Option<String>,
    /// The base URL saved, when one was given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// The model saved, when one was given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// The model for quick side calls saved, when one was given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fast_model: Option<String>,
    /// Custom `claude` binary path saved for `claude`, when set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binary_path: Option<String>,
    /// Custom `CLAUDE_CONFIG_DIR` saved for `claude`, when set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_dir: Option<String>,
    /// When the provider last accepted what is saved; left out when the server didn't check it
    /// (a key put in the secrets folder by hand, or an unchecked `claude` save).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<Timestamp>,
    /// The agent can run on this provider: true for every provider this server knows
    /// (`openai` and `openai-compatible` run through its `OpenAI` bridge), false when nothing is
    /// saved. Kept for apps that read it.
    pub usable: bool,
    /// The server's agent sessions run on it now: no when no agent CLI is configured, when the
    /// server's configured accounts (`OPENSECOND_AGENT_ACCOUNTS`) are its credentials instead,
    /// or when what it needs isn't saved (its key's file removed, no model for a bridged one).
    pub in_use: bool,
}

impl AgentProvider {
    /// Nothing saved.
    pub const NONE: Self = Self {
        provider: None,
        key_set: false,
        key_hint: None,
        base_url: None,
        model: None,
        fast_model: None,
        binary_path: None,
        config_dir: None,
        checked_at: None,
        usable: false,
        in_use: false,
    };
}

/// One model a provider offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderModel {
    /// Its id, as a request names it.
    pub id: String,
    /// Its name for people, when the provider gives one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// `POST /api/agent/provider/test`'s answer: the provider accepted what was sent (nothing is
/// saved), and the models it lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderTest {
    /// Whether the provider check succeeded (`true` for verified keys/endpoints or a ready `claude` CLI).
    pub checked: bool,
    /// The models it lists, as it lists them; empty when it lists none or wasn't asked.
    pub models: Vec<ProviderModel>,
    /// Live Claude CLI probe details when testing `claude`, if probed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claude: Option<ClaudeCliStatus>,
}
