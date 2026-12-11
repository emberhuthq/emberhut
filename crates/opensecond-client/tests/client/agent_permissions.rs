//! Agent permission mode client methods: read, update, and handle server refusals.

use opensecond_api::agent_permissions::{AgentPermissionMode, AgentPermissionsRequest};
use opensecond_client::Error;
use serde_json::json;

use crate::support::{Reply, TestServer, fresh};

#[test]
fn reads_and_updates_agent_permissions() {
    let server = TestServer::start(|request| match request.method.as_str() {
        "GET" => Reply::Json(
            200,
            json!({
                "mode": "full",
                "cliPermissionMode": "bypassPermissions",
                "allowedTools": [],
                "updatedAt": null
            }),
        ),
        "PUT" => Reply::Json(
            200,
            json!({
                "mode": "web_and_tools",
                "cliPermissionMode": "dontAsk",
                "allowedTools": ["WebSearch", "WebFetch"],
                "updatedAt": "2026-12-05T01:00:00Z"
            }),
        ),
        _ => Reply::Json(405, json!({ "error": "method not allowed" })),
    });
    let client = server.client(fresh("r1"));
    let initial = client.agent_permissions().unwrap();
    assert_eq!(initial.mode, AgentPermissionMode::Full);
    assert_eq!(initial.cli_permission_mode, "bypassPermissions");

    let updated = client
        .set_agent_permissions(&AgentPermissionsRequest {
            mode: AgentPermissionMode::WebAndTools,
        })
        .unwrap();
    assert_eq!(updated.mode, AgentPermissionMode::WebAndTools);
    assert_eq!(updated.cli_permission_mode, "dontAsk");
    assert_eq!(updated.allowed_tools, ["WebSearch", "WebFetch"]);

    let sent = server.requests_to("/api/agent/permissions");
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].method, "GET");
    assert_eq!(sent[1].method, "PUT");
    assert_eq!(sent[1].json(), json!({ "mode": "web_and_tools" }));
}

#[test]
fn invalid_mode_returns_servers_refusal() {
    let server = TestServer::start(|_| {
        Reply::Json(
            400,
            json!({ "ok": false, "error": "mode: must be one of full, web_and_tools, strict" }),
        )
    });
    let error = server
        .client(fresh("r1"))
        .set_agent_permissions(&AgentPermissionsRequest {
            mode: AgentPermissionMode::from("invalid"),
        })
        .unwrap_err();
    assert!(
        matches!(&error, Error::Status { status: 400, message: Some(m) } if m.contains("full, web_and_tools, strict")),
        "{error:?}"
    );
}
