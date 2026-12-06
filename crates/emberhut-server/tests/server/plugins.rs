//! `GET /api/plugins` HTTP route coverage and auth checks.

use emberhut_api::paths;
use emberhut_api::plugins::PluginsPage;

use crate::common::{Call, TestApp};

#[tokio::test]
pub(crate) async fn plugins_route_lists_registered_plugins_and_requires_sign_in() {
    let app = TestApp::new().await;
    assert_eq!(app.call(Call::get(paths::PLUGINS)).await.status, 401);

    let session = app.sign_in().await;
    let reply = app.call(Call::get(paths::PLUGINS).token(&session)).await;
    assert_eq!(reply.status, 200);
    let page: PluginsPage = reply.read_as();
    assert_eq!(page.plugins, Vec::new());
}
