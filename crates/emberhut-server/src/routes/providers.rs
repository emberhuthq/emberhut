//! `GET /api/providers` and `PATCH /api/providers/{device}/{id}`: every provider instance on
//! every device with its health, and an owner's change to one of a runner's (its label, accent
//! or whether it may be picked). Both from a signed-in device only, in either auth mode: the
//! list names the owner's logins and plans, and a change decides what runs their work.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use emberhut_api::error::ErrorBody;
use emberhut_api::providers::{ProviderInstance, ProviderPatch, ProvidersPage};

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{Invalid, SignedIn, Valid};
use crate::services::providers::ProviderChangeError;

/// The drivers this server knows and every provider instance: the server's own agent accounts
/// first, then each runner's (runners by name, each in its own order), each with its health. A
/// runner that doesn't answer within a few seconds is named in `unreachable`.
#[utoipa::path(
    get,
    path = "/api/providers",
    tag = "providers",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "The drivers and every instance", body = ProvidersPage),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
    )
)]
pub(super) async fn list(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
) -> Result<Json<ProvidersPage>, ApiError> {
    SignedIn::acting(device)?;
    Ok(Json(app.providers().page().await))
}

/// Changes a runner's instance: each field given replaces the instance's (its id, driver and
/// login never change). The runner that holds it writes the change, and the server reads that
/// runner's accounts again. The server's own instances can't be changed here.
#[utoipa::path(
    patch,
    path = "/api/providers/{device}/{id}",
    tag = "providers",
    security(("bearer" = [])),
    params(
        ("device" = String, Path, description = "The runner the instance is on"),
        ("id" = String, Path, description = "The instance's id"),
    ),
    request_body = ProviderPatch,
    responses(
        (status = 200, description = "The instance as it is now", body = ProviderInstance),
        (
            status = 400,
            description = "Not a change an instance takes (a label 1 to 60 characters, an accent \
                #rrggbb or empty); nothing was changed",
            body = ErrorBody
        ),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such device, or no such instance on it", body = ErrorBody),
        (
            status = 409,
            description = "The instance is one of the server's own, set in its configuration",
            body = ErrorBody
        ),
        (
            status = 502,
            description = "The runner didn't answer, or can't change its providers",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn change(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    target: Result<Path<(String, String)>, PathRejection>,
    body: Result<Valid<ProviderPatch>, Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path((machine, id))) = target else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    let change = match body {
        Ok(Valid(change)) => change,
        Err(error) => return error.into_response(),
    };
    match app.providers().change(&machine, &id, &change).await {
        Ok(instance) => Json(instance).into_response(),
        Err(error) => {
            let status = match &error {
                ProviderChangeError::Invalid(_) => StatusCode::BAD_REQUEST,
                ProviderChangeError::UnknownDevice(_)
                | ProviderChangeError::UnknownInstance { .. } => StatusCode::NOT_FOUND,
                ProviderChangeError::ServerDevice => StatusCode::CONFLICT,
                ProviderChangeError::Runner(_) => {
                    tracing::warn!(%error, "a runner didn't change a provider");
                    StatusCode::BAD_GATEWAY
                }
            };
            refusal(status, &error.to_string())
        }
    }
}

/// `status` with `{ ok: false, error }`.
fn refusal(status: StatusCode, error: &str) -> Response {
    (
        status,
        Json(ErrorBody {
            ok: Some(false),
            ..ErrorBody::new(error)
        }),
    )
        .into_response()
}
