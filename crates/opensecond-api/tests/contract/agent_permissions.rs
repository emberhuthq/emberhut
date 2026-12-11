//! Agent permission mode contract tests: persisted modes, effective CLI flags, and requests.

use opensecond_api::agent_permissions::{
    AgentPermissionMode, AgentPermissions, AgentPermissionsRequest,
};
use opensecond_api::time::Timestamp;
use serde_json::json;

use crate::support::{assert_round_trip, fixture, from_value, to_value, with_unknown_fields};

#[test]
fn reads_and_writes_agent_permissions_fixture() {
    let saved: AgentPermissions = assert_round_trip("agent_permissions.json");
    assert_eq!(saved.mode, AgentPermissionMode::WebAndTools);
    assert_eq!(saved.cli_permission_mode, "dontAsk");
    assert_eq!(saved.allowed_tools, ["WebSearch", "WebFetch"]);
    assert_eq!(saved.override_mode, None);
    assert_eq!(
        saved.updated_at.as_ref().map(Timestamp::as_str),
        Some("2026-12-05T01:00:00Z")
    );
}

#[test]
fn tolerates_unknown_fields_and_serializes_override_and_request() {
    let mut body = fixture("agent_permissions.json");
    with_unknown_fields(&mut body);
    assert_eq!(
        from_value::<AgentPermissions>(body),
        from_value::<AgentPermissions>(fixture("agent_permissions.json"))
    );

    let with_override = AgentPermissions {
        override_mode: Some("dontAsk".to_owned()),
        ..AgentPermissions::default()
    };
    assert_eq!(
        to_value(&with_override),
        json!({
            "mode": "full",
            "cliPermissionMode": "bypassPermissions",
            "allowedTools": [],
            "overrideMode": "dontAsk",
            "updatedAt": null
        })
    );

    let req: AgentPermissionsRequest = from_value(json!({ "mode": "strict" }));
    assert_eq!(req.mode, AgentPermissionMode::Strict);
    assert_eq!(to_value(&req), json!({ "mode": "strict" }));
}
