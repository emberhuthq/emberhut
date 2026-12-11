//! `GET` [`opensecond_api::paths::PLUGINS`]: registered microkernel plugins, health, routes, and
//! declarative UI slots.

use axum::Json;
use axum::extract::State;
use opensecond_api::error::ErrorBody;
use opensecond_api::plugins::PluginsPage;

use crate::app::AppState;
use crate::extract::Viewer;

/// Registered microkernel plugins, their capabilities, mounted route prefixes, UI slot
/// descriptors, and live health.
#[utoipa::path(
    get,
    path = "/api/plugins",
    tag = "plugins",
    security(("bearer" = [])),
    responses(
        (
            status = 200,
            description = "Registered microkernel plugins, their health, routes, and UI slots",
            body = PluginsPage
        ),
        (
            status = 401,
            description = "Sign-in is enforced and there is no session",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn list(State(app): State<AppState>, _viewer: Viewer) -> Json<PluginsPage> {
    let plugins = app.plugins().list().await;
    Json(PluginsPage { plugins })
}
