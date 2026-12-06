//! `GET /api/plugins` HTTP route coverage and auth checks.

use emberhut_api::paths;
use emberhut_api::plugins::{PluginHealthStatus, PluginsPage};

use crate::common::{Call, TestApp};

#[tokio::test]
pub(crate) async fn plugins_route_lists_registered_plugins_and_requires_sign_in() {
    let app = TestApp::new().await;
    assert_eq!(app.call(Call::get(paths::PLUGINS)).await.status, 401);

    let session = app.sign_in().await;
    let reply = app.call(Call::get(paths::PLUGINS).token(&session)).await;
    assert_eq!(reply.status, 200);
    let page: PluginsPage = reply.read_as();
    assert_eq!(page.plugins.len(), 3);
    let focus = page.plugins.iter().find(|p| p.id == "focus").unwrap();
    assert!(focus.enabled);
    assert_eq!(focus.route_prefix.as_deref(), Some("/api/plugins/focus"));
    assert_eq!(focus.health.status, PluginHealthStatus::Healthy);
    let briefings = page.plugins.iter().find(|p| p.id == "briefings").unwrap();
    assert!(briefings.enabled);
    assert_eq!(
        briefings.route_prefix.as_deref(),
        Some("/api/plugins/briefings")
    );
    assert_eq!(briefings.health.status, PluginHealthStatus::Healthy);
    let memory = page.plugins.iter().find(|p| p.id == "memory").unwrap();
    assert!(memory.enabled);
    assert_eq!(memory.route_prefix.as_deref(), Some("/api/plugins/memory"));
    assert_eq!(memory.health.status, PluginHealthStatus::Healthy);
}
