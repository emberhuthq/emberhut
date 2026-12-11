//! `GET`/`PUT /api/settings/builtin-ai` and `POST /api/settings/builtin-ai/test`: how the
//! built-in services (Focus, Memory, guided setup) run their model calls.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use opensecond_api::builtin_ai::{BuiltinAiTestResult, BuiltinAiUpdate, BuiltinAiView};
use opensecond_api::error::ErrorBody;

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{JsonBody, SignedIn, Viewer};

/// How the built-in services run their model calls: Ember Lite (the default), a model on the
/// owner's device, their own model, or off; and what runs now.
#[utoipa::path(
    get,
    path = "/api/settings/builtin-ai",
    tag = "settings",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "The built-in AI setting", body = BuiltinAiView),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
pub(super) async fn get(State(app): State<AppState>, _viewer: Viewer) -> Json<BuiltinAiView> {
    Json(app.builtin_ai().view())
}

/// Changes how the built-in services run their model calls. A custom model's key is kept as a
/// secret and never sent back.
#[utoipa::path(
    put,
    path = "/api/settings/builtin-ai",
    tag = "settings",
    security(("bearer" = [])),
    request_body = BuiltinAiUpdate,
    responses(
        (status = 200, description = "The setting, changed", body = BuiltinAiView),
        (status = 400, description = "A choice that can't be used", body = ErrorBody),
        (status = 401, description = "No signed-in device", body = ErrorBody),
    )
)]
pub(super) async fn put(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<JsonBody, crate::extract::Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let JsonBody(value) = match body {
        Ok(body) => body,
        Err(error) => return error.into_response(),
    };
    let Ok(update) = serde_json::from_value::<BuiltinAiUpdate>(value) else {
        return refused("The body must be { mode, customUrl?, customModel?, customKey? }");
    };
    match app.builtin_ai().set(&update).await {
        Ok(view) => Json(view).into_response(),
        Err(why) => refused(&why),
    }
}

/// Tries a choice (or, without a body, the saved one) on a sample message and says how it went.
#[utoipa::path(
    post,
    path = "/api/settings/builtin-ai/test",
    tag = "settings",
    security(("bearer" = [])),
    request_body(content = Option<BuiltinAiUpdate>, description = "A choice to try before keeping it"),
    responses(
        (status = 200, description = "How the sample reading went", body = BuiltinAiTestResult),
        (status = 400, description = "A body that isn't a choice", body = ErrorBody),
        (status = 401, description = "No signed-in device", body = ErrorBody),
    )
)]
pub(super) async fn test(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: axum::body::Bytes,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let update = if body.iter().all(u8::is_ascii_whitespace) {
        None
    } else {
        match serde_json::from_slice::<Option<BuiltinAiUpdate>>(&body) {
            Ok(update) => update,
            Err(_) => return refused("The body must be a built-in AI choice, or empty"),
        }
    };
    Json(app.builtin_ai().test(update.as_ref()).await).into_response()
}

fn refused(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(ErrorBody::new(message))).into_response()
}
