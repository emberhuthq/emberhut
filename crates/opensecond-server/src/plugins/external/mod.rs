//! Out-of-process external plugin host (`ExternalPluginAdapter`, `ExternalPluginManager`,
//! loopback SSRF guard, and scoped capability-checked proxy) for `ADR 0042` Phase 3.

pub mod adapter;
pub mod protocol;
pub mod ssrf;

use std::collections::HashSet;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use opensecond_api::mcp::{JSONRPC, RpcRequest, RpcResponse, ToolsList, methods};
use opensecond_api::plugins::{
    ApproveExternalPluginRequest, DeleteExternalPluginResponse, ExternalPluginProxyRequest,
    ExternalPluginProxyResponse, ExternalPluginRecord, ExternalPluginsPage, ExternalProxyMethod,
    InstallExternalPluginRequest, InstallExternalPluginResponse, PluginHealthInfo,
    PluginHealthStatus as ApiHealthStatus, ProbeExternalPluginResponse,
    UpdateExternalPluginRequest,
};
use opensecond_api::time::Timestamp as ApiTimestamp;
use opensecond_core::Clock;
use opensecond_db::{
    Database, ExternalPluginProbeUpdate, ExternalPluginStoreError, NewExternalPlugin,
    StoredExternalPlugin,
};
use opensecond_plugin_sdk::{Capability, PluginEvent, PluginHealth, PluginHealthStatus};
use reqwest::Client;
use reqwest::header::{ACCEPT, CONTENT_TYPE};
use serde_json::{Value, json};
use url::Url;

use crate::convert::timestamp_to_api;
use crate::plugins::PluginRegistry;
use crate::plugins::external::adapter::{ExternalPluginAdapter, probe_adapter_health};
use crate::plugins::external::protocol::{
    ExternalManifestWire, ExternalToolWire, ValidatedExternalManifest, parse_string_list,
    validate_manifest, validate_slot_payload, validate_tools,
};
use crate::plugins::external::ssrf::{
    ExternalPluginError, MAX_MANIFEST_BYTES, MAX_MCP_BYTES, MAX_PROXY_BYTES, build_loopback_client,
    join_endpoint_path, send_bounded, validate_loopback_base_url,
};

const TRANSPORT_LOOPBACK_HTTP: &str = "loopback_http";
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);
const PROXY_TIMEOUT: Duration = Duration::from_secs(5);

/// Manages persistence, manifest probing, explicit capability approval, hot-mounting, health
/// probes, and scoped HTTP proxying for out-of-process external plugins.
#[derive(Clone, Debug)]
pub struct ExternalPluginManager {
    db: Database,
    clock: Arc<dyn Clock>,
    builtin_ids: Arc<HashSet<String>>,
    before_turn_timeout: Duration,
    probe_client: OnceLock<Result<Client, String>>,
    proxy_client: OnceLock<Result<Client, String>>,
}

impl ExternalPluginManager {
    /// Creates an external plugin manager backed by `db` and `clock`.
    #[must_use]
    pub fn new(
        db: Database,
        clock: Arc<dyn Clock>,
        builtin_ids: HashSet<String>,
        before_turn_timeout: Duration,
    ) -> Self {
        Self {
            db,
            clock,
            builtin_ids: Arc::new(builtin_ids),
            before_turn_timeout,
            probe_client: OnceLock::new(),
            proxy_client: OnceLock::new(),
        }
    }

    fn probe_client(&self) -> Result<&Client, ExternalPluginError> {
        self.probe_client
            .get_or_init(|| build_loopback_client(PROBE_TIMEOUT).map_err(|err| err.to_string()))
            .as_ref()
            .map_err(|err| ExternalPluginError::UpstreamUnreachable(err.clone()))
    }

    fn proxy_client(&self) -> Result<&Client, ExternalPluginError> {
        self.proxy_client
            .get_or_init(|| build_loopback_client(PROXY_TIMEOUT).map_err(|err| err.to_string()))
            .as_ref()
            .map_err(|err| ExternalPluginError::UpstreamUnreachable(err.clone()))
    }

    /// Reconstructs an [`ExternalPluginAdapter`] from a persisted SQLite record.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError`] if the persisted URL or manifest JSON is invalid.
    pub fn adapter_from_stored(
        &self,
        stored: &StoredExternalPlugin,
    ) -> Result<ExternalPluginAdapter, ExternalPluginError> {
        let base_url = validate_loopback_base_url(&stored.endpoint_url)?;
        let validated = ValidatedExternalManifest::from_snapshot_json(
            &stored.manifest_json,
            &base_url,
            stored.mcp_endpoint_url.as_deref(),
        )?;
        let approved = parse_string_list(&stored.approved_capabilities_json);
        let config: Value = serde_json::from_str(&stored.config_json).unwrap_or_else(|_| json!({}));
        ExternalPluginAdapter::new(
            &validated,
            base_url,
            &approved,
            stored.capabilities_approved,
            stored.enabled,
            config,
            self.before_turn_timeout,
        )
    }

    /// Lists all installed external plugins with merged kernel health snapshots.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError::Storage`] on database query errors.
    pub async fn list(
        &self,
        registry: &PluginRegistry,
    ) -> Result<ExternalPluginsPage, ExternalPluginError> {
        let rows = self
            .db
            .external_plugins()
            .list()
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?;
        let mut plugins = Vec::with_capacity(rows.len());
        for row in rows {
            let health = self.live_or_disabled_health(registry, &row).await;
            plugins.push(record_from_stored(&row, health));
        }
        Ok(ExternalPluginsPage { plugins })
    }

    /// Probes a loopback external plugin manifest and either returns a preview (`probe_only`) or
    /// persists it fail-closed (`enabled = false`, `capabilities_approved = false`).
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError`] when SSRF validation fails, manifest is invalid, endpoint is
    /// unreachable, or plugin id is already taken.
    pub async fn install(
        &self,
        registry: &PluginRegistry,
        req: InstallExternalPluginRequest,
    ) -> Result<InstallExternalPluginResponse, ExternalPluginError> {
        let (base_url, validated) = self
            .probe_remote(
                &req.endpoint_url,
                req.mcp_endpoint_url.as_deref(),
                &self.builtin_ids,
            )
            .await?;

        if req.probe_only {
            let now = self.clock.now();
            let preview_row = StoredExternalPlugin {
                id: validated.id.clone(),
                name: validated.name.clone(),
                version: validated.version.clone(),
                description: validated.description.clone(),
                endpoint_url: base_url.as_str().to_owned(),
                mcp_endpoint_url: validated
                    .mcp_endpoint
                    .as_ref()
                    .map(|u| u.as_str().to_owned()),
                transport: TRANSPORT_LOOPBACK_HTTP.to_owned(),
                manifest_json: validated.to_snapshot_json()?,
                declared_capabilities_json: serde_json::to_string(&validated.capability_names())
                    .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?,
                approved_capabilities_json: "[]".to_owned(),
                capabilities_approved: false,
                enabled: false,
                config_json: "{}".to_owned(),
                installed_at: now,
                approved_at: None,
                updated_at: now,
                last_probed_at: Some(now),
            };
            let health = match self.probe_client() {
                Ok(client) => probe_adapter_health(client, &base_url)
                    .await
                    .unwrap_or_else(|err| PluginHealth::degraded(err.to_string())),
                Err(err) => PluginHealth::degraded(err.to_string()),
            };
            return Ok(InstallExternalPluginResponse {
                installed: false,
                plugin: record_from_stored(&preview_row, health),
            });
        }

        let new_row = NewExternalPlugin {
            id: validated.id.clone(),
            name: validated.name.clone(),
            version: validated.version.clone(),
            description: validated.description.clone(),
            endpoint_url: base_url.as_str().to_owned(),
            mcp_endpoint_url: validated
                .mcp_endpoint
                .as_ref()
                .map(|u| u.as_str().to_owned()),
            transport: TRANSPORT_LOOPBACK_HTTP.to_owned(),
            manifest_json: validated.to_snapshot_json()?,
            declared_capabilities_json: serde_json::to_string(&validated.capability_names())
                .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?,
        };
        let stored = self
            .db
            .external_plugins()
            .insert(new_row, self.clock.now())
            .await
            .map_err(map_store_err)?;

        let adapter = self.adapter_from_stored(&stored)?;
        registry
            .upsert_external_adapter(Arc::new(adapter), false)
            .await
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;

        let health = registry
            .health_tracker()
            .merge_health(&stored.id, PluginHealth::disabled());
        emit_external_lifecycle(registry, &stored.id, "installed");
        Ok(InstallExternalPluginResponse {
            installed: true,
            plugin: record_from_stored(&stored, health),
        })
    }

    /// Explicitly approves all or a declared subset of capabilities for `id`, optionally enabling
    /// the adapter immediately.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError`] when `id` is missing or any requested capability was not declared.
    pub async fn approve(
        &self,
        registry: &PluginRegistry,
        id: &str,
        req: ApproveExternalPluginRequest,
    ) -> Result<ExternalPluginRecord, ExternalPluginError> {
        let existing = self
            .db
            .external_plugins()
            .get(id)
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?
            .ok_or_else(|| ExternalPluginError::NotFound(id.to_owned()))?;
        let declared = parse_string_list(&existing.declared_capabilities_json);

        let approved_caps = if let Some(requested) = req.capabilities {
            let mut filtered = Vec::new();
            let mut seen = HashSet::new();
            for raw in requested {
                let cap = raw.trim().to_owned();
                if Capability::from_str_name(&cap).is_none() || !declared.contains(&cap) {
                    return Err(ExternalPluginError::UndeclaredCapability(cap));
                }
                if seen.insert(cap.clone()) {
                    filtered.push(cap);
                }
            }
            filtered
        } else {
            declared
        };

        let approved_json = serde_json::to_string(&approved_caps)
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?;
        let updated = self
            .db
            .external_plugins()
            .approve(id, approved_json, req.enable, self.clock.now())
            .await
            .map_err(map_store_err)?;

        let adapter = self.adapter_from_stored(&updated)?;
        registry
            .upsert_external_adapter(
                Arc::new(adapter),
                updated.capabilities_approved && updated.enabled,
            )
            .await
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;

        let health = self.live_or_disabled_health(registry, &updated).await;
        emit_external_lifecycle(registry, &updated.id, "approved");
        Ok(record_from_stored(&updated, health))
    }

    /// Enables, disables, or updates JSON configuration for an installed external plugin.
    /// Enabling before explicit capability approval is refused (`NotApproved`).
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError`] when missing, unapproved, invalid JSON object config, or tool
    /// activation fails.
    pub async fn update(
        &self,
        registry: &PluginRegistry,
        id: &str,
        req: UpdateExternalPluginRequest,
    ) -> Result<ExternalPluginRecord, ExternalPluginError> {
        let config_json = match req.config {
            Some(Value::Object(obj)) => Some(
                serde_json::to_string(&Value::Object(obj))
                    .map_err(|err| ExternalPluginError::InvalidConfig(err.to_string()))?,
            ),
            Some(_) => {
                return Err(ExternalPluginError::InvalidConfig(
                    "external plugin config must be a JSON object".to_owned(),
                ));
            }
            None => None,
        };

        let updated = self
            .db
            .external_plugins()
            .update(id, req.enabled, config_json, self.clock.now())
            .await
            .map_err(map_store_err)?;

        let adapter = self.adapter_from_stored(&updated)?;
        registry
            .upsert_external_adapter(
                Arc::new(adapter),
                updated.capabilities_approved && updated.enabled,
            )
            .await
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;

        let health = self.live_or_disabled_health(registry, &updated).await;
        emit_external_lifecycle(registry, &updated.id, "updated");
        Ok(record_from_stored(&updated, health))
    }

    /// Runs a live loopback manifest + `/health` probe for `id`.
    ///
    /// If the plugin's manifest added new capabilities outside its approved set, approval is
    /// revoked fail-closed (`capabilities_changed = true`). If reachable and healthy with no
    /// capability drift, resets any open hook circuit breaker.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError::NotFound`] or [`ExternalPluginError::Storage`].
    pub async fn probe(
        &self,
        registry: &PluginRegistry,
        id: &str,
    ) -> Result<ProbeExternalPluginResponse, ExternalPluginError> {
        let existing = self
            .db
            .external_plugins()
            .get(id)
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?
            .ok_or_else(|| ExternalPluginError::NotFound(id.to_owned()))?;

        let started = Instant::now();
        let probe_res = self
            .probe_remote(
                &existing.endpoint_url,
                existing.mcp_endpoint_url.as_deref(),
                &self.builtin_ids,
            )
            .await;
        let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

        match probe_res {
            Ok((base_url, validated)) => {
                self.apply_probe_success(registry, id, &existing, &base_url, &validated, latency_ms)
                    .await
            }
            Err(err) => {
                let reported = if existing.enabled {
                    PluginHealth::degraded(err.to_string())
                } else {
                    PluginHealth::disabled()
                };
                let merged = registry.health_tracker().merge_health(id, reported);
                Ok(ProbeExternalPluginResponse {
                    plugin: record_from_stored(&existing, merged),
                    capabilities_changed: false,
                    reachable: false,
                    latency_ms,
                })
            }
        }
    }

    async fn apply_probe_success(
        &self,
        registry: &PluginRegistry,
        id: &str,
        existing: &StoredExternalPlugin,
        base_url: &Url,
        validated: &ValidatedExternalManifest,
        latency_ms: u64,
    ) -> Result<ProbeExternalPluginResponse, ExternalPluginError> {
        if validated.id != existing.id {
            let degraded = registry.health_tracker().merge_health(
                id,
                PluginHealth::degraded(format!(
                    "Probe manifest id '{}' mismatched installed id '{}'",
                    validated.id, existing.id
                )),
            );
            return Ok(ProbeExternalPluginResponse {
                plugin: record_from_stored(existing, degraded),
                capabilities_changed: false,
                reachable: false,
                latency_ms,
            });
        }

        let approved_set: HashSet<String> = parse_string_list(&existing.approved_capabilities_json)
            .into_iter()
            .collect();
        let new_caps = validated.capability_names();
        let capabilities_changed = existing.capabilities_approved
            && new_caps.iter().any(|cap| !approved_set.contains(cap));

        let updated = self
            .db
            .external_plugins()
            .update_probe(
                id,
                ExternalPluginProbeUpdate {
                    name: validated.name.clone(),
                    version: validated.version.clone(),
                    description: validated.description.clone(),
                    mcp_endpoint_url: validated
                        .mcp_endpoint
                        .as_ref()
                        .map(|u| u.as_str().to_owned()),
                    manifest_json: validated.to_snapshot_json()?,
                    declared_capabilities_json: serde_json::to_string(&new_caps)
                        .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?,
                    revoke_approval: capabilities_changed,
                },
                self.clock.now(),
            )
            .await
            .map_err(map_store_err)?;

        let remote_health = match self.probe_client() {
            Ok(client) => probe_adapter_health(client, base_url)
                .await
                .unwrap_or_else(|err| PluginHealth::degraded(err.to_string())),
            Err(err) => PluginHealth::degraded(err.to_string()),
        };

        if !capabilities_changed
            && updated.capabilities_approved
            && updated.enabled
            && remote_health.status == PluginHealthStatus::Healthy
        {
            registry.health_tracker().reset_circuit(id);
        }

        let adapter = self.adapter_from_stored(&updated)?;
        registry
            .upsert_external_adapter(
                Arc::new(adapter),
                updated.capabilities_approved && updated.enabled,
            )
            .await
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;

        let merged = if updated.enabled {
            registry.health_tracker().merge_health(id, remote_health)
        } else {
            registry
                .health_tracker()
                .merge_health(id, PluginHealth::disabled())
        };
        emit_external_lifecycle(registry, &updated.id, "probed");
        Ok(ProbeExternalPluginResponse {
            plugin: record_from_stored(&updated, merged),
            capabilities_changed,
            reachable: true,
            latency_ms,
        })
    }

    /// Cleanly tears down and deletes external plugin `id`.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError::NotFound`] or [`ExternalPluginError::Storage`].
    pub async fn uninstall(
        &self,
        registry: &PluginRegistry,
        id: &str,
    ) -> Result<DeleteExternalPluginResponse, ExternalPluginError> {
        let existing = self
            .db
            .external_plugins()
            .get(id)
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?;
        if existing.is_none() {
            return Err(ExternalPluginError::NotFound(id.to_owned()));
        }
        registry.remove_external_adapter(id).await;
        let removed = self
            .db
            .external_plugins()
            .delete(id)
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?;
        emit_external_lifecycle(registry, id, "uninstalled");
        Ok(DeleteExternalPluginResponse {
            id: id.to_owned(),
            removed,
        })
    }

    /// Forwards a capability-checked, SSRF-guarded HTTP request to an approved, enabled external
    /// plugin's loopback endpoint and validates any returned declarative
    /// [`opensecond_api::plugins::ExternalSlotPayload`].
    ///
    /// # Errors
    ///
    /// [`ExternalPluginError`] on missing plugin, unapproved/disabled state, missing capability,
    /// invalid relative path, redirect, oversized payload, or upstream error.
    pub async fn proxy(
        &self,
        id: &str,
        req: ExternalPluginProxyRequest,
    ) -> Result<ExternalPluginProxyResponse, ExternalPluginError> {
        let row = self
            .db
            .external_plugins()
            .get(id)
            .await
            .map_err(|err| ExternalPluginError::Storage(err.to_string()))?
            .ok_or_else(|| ExternalPluginError::NotFound(id.to_owned()))?;

        if !row.capabilities_approved {
            return Err(ExternalPluginError::NotApproved(id.to_owned()));
        }
        if !row.enabled {
            return Err(ExternalPluginError::Disabled(id.to_owned()));
        }

        let approved = parse_string_list(&row.approved_capabilities_json);
        let has_routes = approved
            .iter()
            .any(|cap| cap == Capability::RegisterRoutes.as_str());
        if !has_routes {
            return Err(ExternalPluginError::CapabilityDenied {
                plugin_id: id.to_owned(),
                capability: Capability::RegisterRoutes.as_str().to_owned(),
            });
        }

        if let Some(required) = req
            .capability
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if Capability::from_str_name(required).is_none() {
                return Err(ExternalPluginError::UndeclaredCapability(
                    required.to_owned(),
                ));
            }
            if !approved.iter().any(|cap| cap == required) {
                return Err(ExternalPluginError::CapabilityDenied {
                    plugin_id: id.to_owned(),
                    capability: required.to_owned(),
                });
            }
        }

        let base_url = validate_loopback_base_url(&row.endpoint_url)?;
        let mut target_url = join_endpoint_path(&base_url, &req.path)?;
        if !req.query.is_empty() {
            target_url.query_pairs_mut().extend_pairs(req.query.iter());
        }

        let proxy_client = self.proxy_client()?;
        let mut builder = match req.method {
            ExternalProxyMethod::Get => proxy_client.get(target_url),
            ExternalProxyMethod::Post => proxy_client.post(target_url),
            ExternalProxyMethod::Put => proxy_client.put(target_url),
            ExternalProxyMethod::Patch => proxy_client.patch(target_url),
            ExternalProxyMethod::Delete => proxy_client.delete(target_url),
        }
        .header(ACCEPT, "application/json");

        if let Some(body) = req.body {
            let bytes = serde_json::to_vec(&body)
                .map_err(|err| ExternalPluginError::InvalidConfig(err.to_string()))?;
            builder = builder.header(CONTENT_TYPE, "application/json").body(bytes);
        }

        let (status, bytes) = send_bounded(builder, MAX_PROXY_BYTES).await?;
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice::<Value>(&bytes)
                .unwrap_or_else(|_| json!({ "text": String::from_utf8_lossy(&bytes) }))
        };
        let slot_payload = validate_slot_payload(&body);

        Ok(ExternalPluginProxyResponse {
            status,
            body,
            slot_payload,
        })
    }

    async fn live_or_disabled_health(
        &self,
        registry: &PluginRegistry,
        row: &StoredExternalPlugin,
    ) -> PluginHealth {
        if !row.enabled {
            return registry
                .health_tracker()
                .merge_health(&row.id, PluginHealth::disabled());
        }
        if !row.capabilities_approved {
            return registry.health_tracker().merge_health(
                &row.id,
                PluginHealth::degraded("Capabilities pending owner approval"),
            );
        }
        let reported = match validate_loopback_base_url(&row.endpoint_url) {
            Ok(base_url) => match self.probe_client() {
                Ok(client) => probe_adapter_health(client, &base_url)
                    .await
                    .unwrap_or_else(|err| PluginHealth::degraded(err.to_string())),
                Err(err) => PluginHealth::degraded(err.to_string()),
            },
            Err(err) => PluginHealth::failed(err.to_string()),
        };
        registry.health_tracker().merge_health(&row.id, reported)
    }

    async fn probe_remote(
        &self,
        endpoint_url: &str,
        mcp_override: Option<&str>,
        reserved_ids: &HashSet<String>,
    ) -> Result<(Url, ValidatedExternalManifest), ExternalPluginError> {
        let base_url = validate_loopback_base_url(endpoint_url)?;
        let manifest_url = join_endpoint_path(&base_url, "/manifest")?;
        let probe_client = self.probe_client()?;
        let (status, body) = send_bounded(
            probe_client
                .get(manifest_url)
                .header(ACCEPT, "application/json"),
            MAX_MANIFEST_BYTES,
        )
        .await?;
        if !(200..300).contains(&status) {
            let preview = String::from_utf8_lossy(&body);
            return Err(ExternalPluginError::UpstreamFailed {
                status,
                message: preview.into_owned(),
            });
        }
        let wire: ExternalManifestWire = serde_json::from_slice(&body)
            .map_err(|err| ExternalPluginError::InvalidManifest(format!("bad JSON: {err}")))?;
        let mut validated = validate_manifest(wire, &base_url, mcp_override, reserved_ids)?;

        if validated.tools.is_empty()
            && validated.capabilities.contains(&Capability::RegisterTools)
            && let Some(mcp_url) = &validated.mcp_endpoint
            && let Ok(discovered) = self.discover_mcp_tools(mcp_url).await
        {
            validated.tools = discovered;
        }

        Ok((base_url, validated))
    }

    async fn discover_mcp_tools(
        &self,
        mcp_url: &Url,
    ) -> Result<Vec<protocol::ValidatedExternalTool>, ExternalPluginError> {
        let rpc_req = RpcRequest {
            jsonrpc: JSONRPC.to_owned(),
            id: Some(Value::from(1)),
            method: methods::TOOLS_LIST.to_owned(),
            params: None,
        };
        let req_bytes = serde_json::to_vec(&rpc_req)
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;
        let probe_client = self.probe_client()?;
        let req = probe_client
            .post(mcp_url.clone())
            .header(ACCEPT, "application/json")
            .header(CONTENT_TYPE, "application/json")
            .body(req_bytes);
        let (status, resp_bytes) = send_bounded(req, MAX_MCP_BYTES).await?;
        if !(200..300).contains(&status) {
            return Err(ExternalPluginError::UpstreamFailed {
                status,
                message: "MCP tools/list failed".to_owned(),
            });
        }
        let rpc_resp: RpcResponse = serde_json::from_slice(&resp_bytes)
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;
        let Some(result) = rpc_resp.result else {
            return Ok(Vec::new());
        };
        let list: ToolsList = serde_json::from_value(result)
            .map_err(|err| ExternalPluginError::InvalidManifest(err.to_string()))?;
        let wire_tools = list
            .tools
            .into_iter()
            .map(|t| ExternalToolWire {
                name: t.name,
                description: t.description,
                scopes: Vec::new(),
                input_schema: Some(t.input_schema),
            })
            .collect();
        validate_tools(wire_tools, true)
    }
}

fn emit_external_lifecycle(registry: &PluginRegistry, plugin_id: &str, action: &str) {
    registry.events().publish_plugin_event(PluginEvent {
        plugin_id: plugin_id.to_owned(),
        topic: "external_plugin_changed".to_owned(),
        payload: json!({ "action": action }),
    });
}

fn map_store_err(err: ExternalPluginStoreError) -> ExternalPluginError {
    match err {
        ExternalPluginStoreError::AlreadyExists(id) => ExternalPluginError::AlreadyInstalled(id),
        ExternalPluginStoreError::NotFound(id) => ExternalPluginError::NotFound(id),
        ExternalPluginStoreError::NotApproved(id) => ExternalPluginError::NotApproved(id),
        ExternalPluginStoreError::Db(db_err) => ExternalPluginError::Storage(db_err.to_string()),
        other => ExternalPluginError::Storage(other.to_string()),
    }
}

fn record_from_stored(stored: &StoredExternalPlugin, health: PluginHealth) -> ExternalPluginRecord {
    let base_url = validate_loopback_base_url(&stored.endpoint_url).ok();
    let validated = base_url.as_ref().and_then(|url| {
        ValidatedExternalManifest::from_snapshot_json(
            &stored.manifest_json,
            url,
            stored.mcp_endpoint_url.as_deref(),
        )
        .ok()
    });
    let hooks = validated
        .as_ref()
        .map_or_default(ValidatedExternalManifest::hook_names);
    let ui_slots = validated.as_ref().map_or_default(|v| {
        v.ui_slots
            .iter()
            .map(protocol::ValidatedUiSlot::to_api)
            .collect()
    });
    let tools = validated.as_ref().map_or_default(|v| {
        v.tools
            .iter()
            .map(protocol::ValidatedExternalTool::to_api)
            .collect()
    });
    let settings_schema = validated.and_then(|v| v.settings_schema);
    let config = serde_json::from_str(&stored.config_json).unwrap_or_else(|_| json!({}));

    ExternalPluginRecord {
        id: stored.id.clone(),
        name: stored.name.clone(),
        version: stored.version.clone(),
        description: stored.description.clone(),
        endpoint_url: stored.endpoint_url.clone(),
        mcp_endpoint_url: stored.mcp_endpoint_url.clone(),
        transport: stored.transport.clone(),
        declared_capabilities: parse_string_list(&stored.declared_capabilities_json),
        approved_capabilities: parse_string_list(&stored.approved_capabilities_json),
        capabilities_approved: stored.capabilities_approved,
        enabled: stored.enabled,
        hooks,
        ui_slots,
        tools,
        settings_schema,
        config,
        health: map_health_info(health),
        installed_at: timestamp_to_api(stored.installed_at),
        approved_at: stored.approved_at.map(timestamp_to_api),
        updated_at: timestamp_to_api(stored.updated_at),
        last_probed_at: stored.last_probed_at.map(timestamp_to_api),
    }
}

fn map_health_info(health: PluginHealth) -> PluginHealthInfo {
    PluginHealthInfo {
        status: match health.status {
            PluginHealthStatus::Healthy => ApiHealthStatus::Healthy,
            PluginHealthStatus::Degraded => ApiHealthStatus::Degraded,
            PluginHealthStatus::CircuitOpen => ApiHealthStatus::CircuitOpen,
            PluginHealthStatus::Disabled => ApiHealthStatus::Disabled,
            PluginHealthStatus::Failed => ApiHealthStatus::Failed,
        },
        message: health.message,
        consecutive_failures: health.consecutive_failures,
        total_failures: health.total_failures,
        last_error: health.last_error,
        checked_at: health.checked_at.map(ApiTimestamp::from),
    }
}
