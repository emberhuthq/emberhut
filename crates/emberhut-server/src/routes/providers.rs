//! `/api/providers`: every provider instance on every device with its health (`GET`), a new one
//! on a runner (`POST`), and an owner's change to one of a runner's (`PATCH` its label, accent or
//! whether it may be picked; `PUT` its whole configuration) or its removal (`DELETE`). All from
//! a signed-in device only, in either auth mode: the list names the owner's logins and plans,
//! and a change decides what runs their work. A secret in a write goes to the runner's store
//! and is never answered with.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use emberhut_api::error::ErrorBody;
use emberhut_api::providers::{
    ProviderCreate, ProviderInstance, ProviderPatch, ProviderWrite, ProvidersPage,
};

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
        Err(error) => failure(&error),
    }
}

/// Adds an instance on a runner: its driver, label, accent, config, environment and modes. Its
/// id is the one given, or one made from its label (lower case, other characters `-`, with
/// `_2`, `_3` and on when taken there). Secrets (an API key, a sensitive variable) go to the
/// runner's secret store; the answer only says whether each is set.
#[utoipa::path(
    post,
    path = "/api/providers",
    tag = "providers",
    security(("bearer" = [])),
    request_body = ProviderCreate,
    responses(
        (status = 201, description = "The new instance", body = ProviderInstance),
        (
            status = 400,
            description = "Not an instance its driver takes (a label, an accent, a field, a \
                required field missing, a variable name the rules refuse, a mode); nothing was \
                added",
            body = ErrorBody
        ),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such device", body = ErrorBody),
        (
            status = 409,
            description = "The device is the server itself, or the id given is taken there",
            body = ErrorBody
        ),
        (
            status = 502,
            description = "The runner didn't answer, or can't add providers",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn create(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<Valid<ProviderCreate>, Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let create = match body {
        Ok(Valid(create)) => create,
        Err(error) => return error.into_response(),
    };
    match app.providers().create(&create).await {
        Ok(instance) => (StatusCode::CREATED, Json(instance)).into_response(),
        Err(error) => failure(&error),
    }
}

/// Changes a runner's instance's whole configuration: each part given replaces the
/// instance's (a config key left out keeps its value; an empty text clears it, or removes a
/// secret; the environment is replaced as a whole, a sensitive variable sent without a value
/// keeps the one stored). A `PATCH` body is a write too.
#[utoipa::path(
    put,
    path = "/api/providers/{device}/{id}",
    tag = "providers",
    security(("bearer" = [])),
    params(
        ("device" = String, Path, description = "The runner the instance is on"),
        ("id" = String, Path, description = "The instance's id"),
    ),
    request_body = ProviderWrite,
    responses(
        (status = 200, description = "The instance as it is now", body = ProviderInstance),
        (
            status = 400,
            description = "Not a write the instance takes (a label, an accent, a field, a \
                required field missing, a variable name the rules refuse, a mode); nothing was \
                changed",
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
pub(super) async fn write(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    target: Result<Path<(String, String)>, PathRejection>,
    body: Result<Valid<ProviderWrite>, Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path((machine, id))) = target else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    let write = match body {
        Ok(Valid(write)) => write,
        Err(error) => return error.into_response(),
    };
    match app.providers().write(&machine, &id, &write).await {
        Ok(instance) => Json(instance).into_response(),
        Err(error) => failure(&error),
    }
}

/// Removes a runner's instance and its secrets. Its agent folder, and any login in it, stays on
/// the device.
#[utoipa::path(
    delete,
    path = "/api/providers/{device}/{id}",
    tag = "providers",
    security(("bearer" = [])),
    params(
        ("device" = String, Path, description = "The runner the instance is on"),
        ("id" = String, Path, description = "The instance's id"),
    ),
    responses(
        (status = 204, description = "Removed"),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such device, or no such instance on it", body = ErrorBody),
        (
            status = 409,
            description = "The instance is one of the server's own, set in its configuration",
            body = ErrorBody
        ),
        (
            status = 502,
            description = "The runner didn't answer, or can't remove providers",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn remove(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    target: Result<Path<(String, String)>, PathRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path((machine, id))) = target else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    match app.providers().delete(&machine, &id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => failure(&error),
    }
}

/// A change's refusal, with its status.
fn failure(error: &ProviderChangeError) -> Response {
    let status = match error {
        ProviderChangeError::Invalid(_) => StatusCode::BAD_REQUEST,
        ProviderChangeError::UnknownDevice(_) | ProviderChangeError::UnknownInstance { .. } => {
            StatusCode::NOT_FOUND
        }
        ProviderChangeError::ServerDevice | ProviderChangeError::Taken { .. } => {
            StatusCode::CONFLICT
        }
        ProviderChangeError::Runner(_) => {
            tracing::warn!(%error, "a runner didn't change a provider");
            StatusCode::BAD_GATEWAY
        }
    };
    refusal(status, &error.to_string())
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
