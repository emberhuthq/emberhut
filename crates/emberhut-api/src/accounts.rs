//! The assistant's accounts: every account the runners use and its use (`GET /api/accounts`,
//! the state's `accounts`), the Usage card (the state's `usage`), the account the assistant
//! itself runs on (`assistantAccount`) and the person's pin
//! (`POST /api/accounts/use`), and taking an account off (`DELETE /api/accounts/{id}`).
//!
//! Use is in percent (0 to 100) here; the state's `account` has it as a share (0 to 1).

use serde::{Deserialize, Serialize};

use crate::runner::accounts::ClaudeAccount;
use crate::usage::{AssistantAccount, UsageRow};

/// `GET /api/accounts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct AccountsPage {
    /// Every account the runners use, by machine.
    pub accounts: Vec<ClaudeAccount>,
    /// The account the assistant runs on (`assistantAccount`, listed in [`crate::wire`]).
    #[serde(rename = "assistantAccount")]
    pub assistant: AssistantAccount,
}

/// `DELETE /api/accounts/{id}`'s answer: where the account was taken off, the devices that
/// couldn't be reached (they still list it until they are), and the accounts as they are now.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RemoveAccountReply {
    /// `true`.
    pub ok: bool,
    /// The account's id.
    pub id: String,
    /// The machines that listed it and took it off (`server` for the server's own accounts).
    pub removed_from: Vec<String>,
    /// The machines that couldn't be reached: they keep it until it is removed there too.
    pub offline_machines: Vec<String>,
    /// Every account the runners use now, by machine.
    pub accounts: Vec<ClaudeAccount>,
    /// Every account's use now.
    pub usage: Vec<UsageRow>,
    /// The account the assistant runs on now (`assistantAccount`).
    #[serde(rename = "assistantAccount")]
    pub assistant: AssistantAccount,
}
