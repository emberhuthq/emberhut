//! Out-of-process external plugin management and scoped proxy endpoints (`/api/plugins/external/*`).

use axum::Json;
use axum::extract::{Path, State};
use opensecond_api::error::ErrorBody;
use opensecond_api::plugins::{
    ApproveExternalPluginRequest, DeleteExternalPluginResponse, ExternalPluginProxyRequest,
    ExternalPluginProxyResponse, ExternalPluginRecord, ExternalPluginsPage,
    InstallExternalPluginRequest, InstallExternalPluginResponse, ProbeExternalPluginResponse,
    UpdateExternalPluginRequest,
};

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{Invalid, SignedIn, Valid, Viewer};

fn signed_in_with<T>(
    device: Result<SignedIn, ApiError>,
    body: Result<Valid<T>, Invalid>,
) -> Result<T, ApiError> {
    SignedIn::acting(device)?;
    let Valid(parsed) = body.map_err(ApiError::Invalid)?;
    Ok(parsed)
}

/// Lists installed external out-of-process plugins, their approval states, capabilities, and
/// live health snapshots.
#[utoipa::path(
    get,
    path = "/api/plugins/external",
    tag = "plugins",
    security(("bearer" = [])),
    responses(
        (
            status = 200,
            description = "Installed external plugins, capabilities, approval state, and health",
            body = ExternalPluginsPage
        ),
        (
            status = 401,
            description = "Sign-in is enforced and there is no session",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn list(
    State(app): State<AppState>,
    _viewer: Viewer,
) -> Result<Json<ExternalPluginsPage>, ApiError> {
    let page = app.plugins().external().list(app.plugins()).await?;
    Ok(Json(page))
}

/// Probes a loopback external plugin manifest and either returns a preview (`probeOnly`) or
/// persists the plugin fail-closed (`enabled = false`, `capabilitiesApproved = false`).
#[utoipa::path(
    post,
    path = "/api/plugins/external/install",
    tag = "plugins",
    security(("bearer" = [])),
    request_body = InstallExternalPluginRequest,
    responses(
        (
            status = 200,
            description = "Probed manifest preview or fail-closed installed external plugin",
            body = InstallExternalPluginResponse
        ),
        (
            status = 400,
            description = "Invalid loopback URL, SSRF violation, or invalid plugin manifest",
            body = ErrorBody
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 409,
            description = "External plugin identifier is already installed or reserved",
            body = ErrorBody
        ),
        (
            status = 502,
            description = "Loopback endpoint unreachable, returned redirect, or failed",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn install(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<Valid<InstallExternalPluginRequest>, Invalid>,
) -> Result<Json<InstallExternalPluginResponse>, ApiError> {
    let req = signed_in_with(device, body)?;
    let reply = app.plugins().external().install(app.plugins(), req).await?;
    Ok(Json(reply))
}

/// Explicitly approves declared capabilities for an installed external plugin.
#[utoipa::path(
    post,
    path = "/api/plugins/external/{id}/approve",
    tag = "plugins",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Installed external plugin identifier")),
    request_body = ApproveExternalPluginRequest,
    responses(
        (
            status = 200,
            description = "Capabilities approved; plugin ready to enable",
            body = ExternalPluginRecord
        ),
        (
            status = 400,
            description = "Requested undeclared capability or malformed body",
            body = ErrorBody
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 404,
            description = "External plugin not found",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn approve(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    Path(id): Path<String>,
    body: Result<Valid<ApproveExternalPluginRequest>, Invalid>,
) -> Result<Json<ExternalPluginRecord>, ApiError> {
    let req = signed_in_with(device, body)?;
    let record = app
        .plugins()
        .external()
        .approve(app.plugins(), &id, req)
        .await?;
    Ok(Json(record))
}

/// Enables, disables, or updates configuration for an installed external plugin. Enabling is
/// refused (`403`) until capabilities are explicitly approved.
#[utoipa::path(
    patch,
    path = "/api/plugins/external/{id}",
    tag = "plugins",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Installed external plugin identifier")),
    request_body = UpdateExternalPluginRequest,
    responses(
        (
            status = 200,
            description = "Updated external plugin state and configuration",
            body = ExternalPluginRecord
        ),
        (
            status = 400,
            description = "Malformed update body or invalid config object",
            body = ErrorBody
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 403,
            description = "Cannot enable before explicit capability approval",
            body = ErrorBody
        ),
        (
            status = 404,
            description = "External plugin not found",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn update(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    Path(id): Path<String>,
    body: Result<Valid<UpdateExternalPluginRequest>, Invalid>,
) -> Result<Json<ExternalPluginRecord>, ApiError> {
    let req = signed_in_with(device, body)?;
    let record = app
        .plugins()
        .external()
        .update(app.plugins(), &id, req)
        .await?;
    Ok(Json(record))
}

/// Runs a live loopback manifest + `/health` probe for an installed external plugin, revoking
/// approval fail-closed if new capabilities appear or recovering an open circuit breaker when
/// healthy.
#[utoipa::path(
    post,
    path = "/api/plugins/external/{id}/probe",
    tag = "plugins",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Installed external plugin identifier")),
    responses(
        (
            status = 200,
            description = "Probe outcome, reachability, latency, and updated health",
            body = ProbeExternalPluginResponse
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 404,
            description = "External plugin not found",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn probe(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    Path(id): Path<String>,
) -> Result<Json<ProbeExternalPluginResponse>, ApiError> {
    SignedIn::acting(device)?;
    let reply = app.plugins().external().probe(app.plugins(), &id).await?;
    Ok(Json(reply))
}

/// Cleanly tears down and uninstalls an external plugin.
#[utoipa::path(
    delete,
    path = "/api/plugins/external/{id}",
    tag = "plugins",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Installed external plugin identifier")),
    responses(
        (
            status = 200,
            description = "External plugin unmounted and deleted",
            body = DeleteExternalPluginResponse
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 404,
            description = "External plugin not found",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn remove(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    Path(id): Path<String>,
) -> Result<Json<DeleteExternalPluginResponse>, ApiError> {
    SignedIn::acting(device)?;
    let reply = app
        .plugins()
        .external()
        .uninstall(app.plugins(), &id)
        .await?;
    Ok(Json(reply))
}

/// Capability-checked scoped HTTP proxy to an enabled, approved external plugin's loopback
/// endpoint, returning upstream JSON and any validated declarative UI slot payload.
#[utoipa::path(
    post,
    path = "/api/plugins/external/{id}/proxy",
    tag = "plugins",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Installed external plugin identifier")),
    request_body = ExternalPluginProxyRequest,
    responses(
        (
            status = 200,
            description = "Proxied response and validated declarative UI slot payload",
            body = ExternalPluginProxyResponse
        ),
        (
            status = 400,
            description = "Invalid relative path or malformed proxy request",
            body = ErrorBody
        ),
        (
            status = 401,
            description = "No signed-in device",
            body = ErrorBody
        ),
        (
            status = 403,
            description = "Plugin disabled, unapproved, or lacking declared capability",
            body = ErrorBody
        ),
        (
            status = 404,
            description = "External plugin not found",
            body = ErrorBody
        ),
        (
            status = 502,
            description = "Loopback endpoint unreachable, returned redirect, or exceeded response cap",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn proxy(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    Path(id): Path<String>,
    body: Result<Valid<ExternalPluginProxyRequest>, Invalid>,
) -> Result<Json<ExternalPluginProxyResponse>, ApiError> {
    let req = signed_in_with(device, body)?;
    let reply = app.plugins().external().proxy(&id, req).await?;
    Ok(Json(reply))
}
