//! Dynamic Parties MCP tools registered in `ToolRegistry` (avoiding collisions with legacy
//! `party_start` and `parties`).

use emberhut_plugin_sdk::{
    NoPluginArgs, PluginError, PluginTool, PluginToolContext, PluginToolOutput,
    PluginToolRegistrar, ToolScope,
};
use futures_util::future::BoxFuture;
use garde::Validate;
use serde::Deserialize;
use utoipa::ToSchema;

use crate::dto::{PartiesConfigUpdateRequest, PartyPresetActionRequest};
use crate::service::{PartiesOpError, PartiesPluginService};

const PARTIES_READ_SCOPES: &[ToolScope] = &[ToolScope::Room, ToolScope::Worker];

pub(crate) fn register(
    registry: &mut PluginToolRegistrar<'_>,
    service: &PartiesPluginService,
) -> Result<(), PluginError> {
    registry.register(PARTIES_READ_SCOPES, PartiesSummaryTool(service.clone()))?;
    registry.register(&[ToolScope::Room], PartiesPresetActionTool(service.clone()))?;
    registry.register(&[ToolScope::Room], PartiesConfigureTool(service.clone()))?;
    Ok(())
}

fn map_tool_err(err: PartiesOpError) -> PluginError {
    match err {
        PartiesOpError::NotFound(msg) | PartiesOpError::BadRequest(msg) => {
            PluginError::ToolRefused(msg)
        }
        PartiesOpError::Internal(inner) => inner,
    }
}

#[derive(Debug)]
struct PartiesSummaryTool(PartiesPluginService);

impl PluginTool for PartiesSummaryTool {
    type Args = NoPluginArgs;

    fn name(&self) -> &'static str {
        "parties_summary"
    }

    fn description(&self) -> &'static str {
        "Inspect Parties plugin health, active running parties, spend totals, custom persona \
         presets, and recent party activity."
    }

    fn call<'a>(
        &'a self,
        _ctx: &'a PluginToolContext,
        _args: Self::Args,
    ) -> BoxFuture<'a, Result<PluginToolOutput, PluginError>> {
        Box::pin(async move {
            let summary = self.0.summary().await.map_err(map_tool_err)?;
            PluginToolOutput::json(&summary)
        })
    }
}

#[derive(Debug, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PartiesPresetActionArgs {
    /// Action: `upsert` or `delete`.
    #[garde(length(min = 1, max = 32))]
    action: String,
    /// Optional preset id (required for `delete`).
    #[garde(length(min = 1, max = 128))]
    preset_id: Option<String>,
    /// Persona display name (required for `upsert`).
    #[garde(length(min = 1, max = 80))]
    name: Option<String>,
    /// Persona role prompt (required for `upsert`).
    #[garde(length(min = 1, max = 2000))]
    role: Option<String>,
    /// Preferred model id (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`).
    #[garde(length(min = 1, max = 100))]
    model: Option<String>,
    /// Optional color tag.
    #[garde(length(max = 32))]
    color: Option<String>,
}

#[derive(Debug)]
struct PartiesPresetActionTool(PartiesPluginService);

impl PluginTool for PartiesPresetActionTool {
    type Args = PartiesPresetActionArgs;

    fn name(&self) -> &'static str {
        "parties_preset_action"
    }

    fn description(&self) -> &'static str {
        "Create, update, or delete a custom Parties persona preset."
    }

    fn call<'a>(
        &'a self,
        _ctx: &'a PluginToolContext,
        args: Self::Args,
    ) -> BoxFuture<'a, Result<PluginToolOutput, PluginError>> {
        Box::pin(async move {
            let summary = self
                .0
                .mutate_preset(PartyPresetActionRequest {
                    action: args.action,
                    preset_id: args.preset_id,
                    name: args.name,
                    role: args.role,
                    model: args.model,
                    color: args.color,
                })
                .await
                .map_err(map_tool_err)?;
            PluginToolOutput::json(&summary)
        })
    }
}

#[derive(Debug, Default, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PartiesConfigureArgs {
    /// Enable or disable `before_turn_context` notice of running parties.
    #[garde(skip)]
    turn_context_enabled: Option<bool>,
    /// Default turn cap (`1..=100`).
    #[garde(range(min = 1, max = 100))]
    default_max_turns: Option<u32>,
    /// Default token cap (`5_000..=2_000_000`).
    #[garde(range(min = 5_000, max = 2_000_000))]
    default_max_tokens: Option<u64>,
    /// Default persona model id (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`).
    #[garde(length(min = 1, max = 100))]
    default_model: Option<String>,
}

#[derive(Debug)]
struct PartiesConfigureTool(PartiesPluginService);

impl PluginTool for PartiesConfigureTool {
    type Args = PartiesConfigureArgs;

    fn name(&self) -> &'static str {
        "parties_configure"
    }

    fn description(&self) -> &'static str {
        "Update Parties plugin defaults (turnContextEnabled, defaultMaxTurns, defaultMaxTokens, \
         defaultModel)."
    }

    fn call<'a>(
        &'a self,
        _ctx: &'a PluginToolContext,
        args: Self::Args,
    ) -> BoxFuture<'a, Result<PluginToolOutput, PluginError>> {
        Box::pin(async move {
            let cfg = self
                .0
                .update_config(PartiesConfigUpdateRequest {
                    turn_context_enabled: args.turn_context_enabled,
                    default_max_turns: args.default_max_turns,
                    default_max_tokens: args.default_max_tokens,
                    default_model: args.default_model,
                })
                .await
                .map_err(map_tool_err)?;
            PluginToolOutput::json(&cfg)
        })
    }
}
