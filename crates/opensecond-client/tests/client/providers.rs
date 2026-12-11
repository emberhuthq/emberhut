//! Provider instances: the list, a change sent for the instance its path names, a new one, a
//! whole write and a removal; and a room's model picker.

use opensecond_api::providers::picker::{ModelKey, PickerChange};
use opensecond_api::providers::{
    AccessMode, ProviderCreate, ProviderPatch, ProviderSource, ProviderWrite,
};
use opensecond_client::Error;
use serde_json::json;

use crate::support::{Reply, TestServer, fresh};

/// An instance as the server lists it.
fn instance(enabled: bool) -> serde_json::Value {
    json!({
        "id": "dev4", "driver": "claude", "device": "build", "label": "Team Max 4",
        "initials": "TM", "enabled": enabled,
        "health": { "installed": true, "auth": "authenticated" }, "source": "runner"
    })
}

#[test]
fn the_list_reads_every_instance_and_who_didnt_answer() {
    let server = TestServer::start(|_| {
        Reply::Json(
            200,
            json!({
                "descriptors": [{ "driver": "acp", "label": "ACP agent", "multiInstance": true,
                                  "modelPrefixes": ["gemini-"],
                                  "description": "Any agent that speaks ACP.", "fields": [],
                                  "modes": ["supervised", "full"] }],
                "instances": [instance(true)],
                "unreachable": ["laptop"],
                "devices": ["build", "laptop"]
            }),
        )
    });
    let client = server.client(fresh("r1"));
    let page = client.providers().unwrap();
    assert_eq!(page.instances[0].source, ProviderSource::Runner);
    assert_eq!(page.unreachable, ["laptop"]);
    assert_eq!(page.devices, ["build", "laptop"]);
    let [sent] = server.requests_to("/api/providers").try_into().unwrap();
    assert_eq!(sent.method, "GET");
}

#[test]
fn a_change_is_sent_for_the_instance_its_path_names() {
    let server = TestServer::start(|_| Reply::Json(200, instance(false)));
    let client = server.client(fresh("r1"));
    let change = ProviderPatch {
        enabled: Some(false),
        ..ProviderPatch::default()
    };
    let changed = client.change_provider("build", "dev4", &change).unwrap();
    assert!(!changed.enabled);
    let [sent] = server
        .requests_to("/api/providers/build/dev4")
        .try_into()
        .unwrap();
    assert_eq!(sent.method, "PATCH");
    assert_eq!(sent.json(), json!({ "enabled": false }));

    for (device, id) in [("build/x", "dev4"), ("build", "../dev4"), ("build", "")] {
        assert!(
            matches!(
                client.change_provider(device, id, &change),
                Err(Error::InvalidPath(_))
            ),
            "{device} {id}"
        );
    }
}

#[test]
fn a_new_instance_a_write_and_a_removal_are_sent_as_they_are() {
    let server = TestServer::start(|request| {
        if request.method == "DELETE" {
            Reply::Empty(204, Vec::new())
        } else {
            Reply::Json(
                if request.method == "POST" { 201 } else { 200 },
                instance(true),
            )
        }
    });
    let client = server.client(fresh("r1"));
    let create: ProviderCreate = serde_json::from_value(json!({
        "device": "build", "driver": "acp", "label": "Dev shell",
        "config": { "command": "dsh" },
        "env": [{ "name": "KEY", "value": "v", "sensitive": true }]
    }))
    .unwrap();
    client.create_provider(&create).unwrap();
    let write = ProviderWrite {
        label: Some("Shell".to_owned()),
        ..ProviderWrite::default()
    };
    client.write_provider("build", "dev4", &write).unwrap();
    client.delete_provider("build", "dev4").unwrap();
    let [created] = server.requests_to("/api/providers").try_into().unwrap();
    assert_eq!(created.method, "POST");
    assert_eq!(created.json()["env"][0]["sensitive"], true);
    let one = server.requests_to("/api/providers/build/dev4");
    assert_eq!(
        one.iter().map(|r| r.method.as_str()).collect::<Vec<_>>(),
        ["PUT", "DELETE"]
    );
    assert_eq!(one[0].json(), json!({ "label": "Shell" }));
    assert!(matches!(
        client.delete_provider("build", "../x"),
        Err(Error::InvalidPath(_))
    ));
}

#[test]
fn a_removal_refused_says_why() {
    let server = TestServer::start(|_| {
        Reply::Json(
            409,
            json!({ "ok": false, "error": "set in its configuration" }),
        )
    });
    let client = server.client(fresh("r1"));
    match client.delete_provider("build", "personal") {
        Err(Error::Status { status, message }) => {
            assert_eq!(status, 409);
            assert_eq!(message.as_deref(), Some("set in its configuration"));
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_room_s_picker_is_read_and_changed() {
    let page = json!({
        "instances": [{
            "id": "personal", "driver": "claude", "device": "server", "label": "personal",
            "initials": "PE", "auth": "authenticated", "available": true,
            "models": [{ "id": "claude-opus-5-5", "name": "Claude Opus 5.5", "shortName": "Opus 5.5",
                         "isDefault": true,
                         "options": [{ "kind": "select", "id": "effort", "label": "Effort",
                                       "role": "reasoning", "default": "high",
                                       "choices": [{ "value": "high", "label": "High" }] }] }],
            "modes": [{ "mode": "full", "label": "Full access", "allowed": true }]
        }],
        "favorites": [],
        "selection": { "instanceId": "personal", "model": "claude-opus-5-5",
                       "options": [{ "id": "effort", "value": "high" }], "mode": "full" },
        "ceiling": "full"
    });
    let server = TestServer::start(move |_| Reply::Json(200, page.clone()));
    let client = server.client(fresh("r1"));
    let room = opensecond_api::ids::RoomId::new(7);
    let read = client.picker(room).unwrap();
    assert_eq!(read.instances[0].models[0].short_name, "Opus 5.5");
    assert_eq!(read.ceiling, AccessMode::Full);
    let change = PickerChange {
        favorites: Some(vec![ModelKey {
            instance_id: "personal".to_owned(),
            model: "claude-opus-5-5".to_owned(),
        }]),
        ..PickerChange::default()
    };
    client.change_picker(room, &change).unwrap();
    let sent = server.requests_to("/api/rooms/7/picker");
    assert_eq!(
        sent.iter().map(|r| r.method.as_str()).collect::<Vec<_>>(),
        ["GET", "PUT"]
    );
    assert_eq!(
        sent[1].json(),
        json!({ "favorites": [{ "instanceId": "personal", "model": "claude-opus-5-5" }] })
    );
}

fn registry_test_server() -> TestServer {
    let catalog = json!({
        "agents": [{
            "id": "amp-acp",
            "name": "Amp",
            "version": "0.13.0",
            "description": "Amp coding agent",
            "distribution": "binary",
            "integrity": "sha256",
            "sha256": "aa".repeat(32),
            "artifact": "https://example.test/amp.tar.gz",
            "envNames": ["AMP_API_KEY"]
        }],
        "total": 1,
        "sandboxAvailable": "auto"
    });
    let pending_reply = json!({
        "status": "approval_required",
        "approval": {
            "id": 91,
            "agent": "main",
            "kind": "install_agent",
            "target": "build:amp-acp@0.13.0",
            "summary": "Install Amp 0.13.0 (binary) on build",
            "state": "pending",
            "approver": "owner",
            "waitsOnOwner": true,
            "payloadHash": "ab".repeat(32),
            "createdAt": "2026-12-10T12:00:00Z",
            "expiresAt": "2026-12-10T12:30:00Z"
        }
    });
    let installed_reply = json!({
        "status": "installed",
        "instance": {
            "id": "amp",
            "driver": "acp",
            "device": "build",
            "label": "Amp",
            "initials": "AM",
            "enabled": true,
            "health": { "installed": true, "auth": "unknown" },
            "source": "runner",
            "registry": {
                "agentId": "amp-acp",
                "installedVersion": "0.13.0",
                "distribution": "binary",
                "sandbox": "auto"
            }
        }
    });

    TestServer::start(move |request| {
        if request.path == "/api/acp-registry" {
            Reply::Json(200, catalog.clone())
        } else if request.path == "/api/providers/build/registry"
            && request.json().get("approvalId").is_none()
        {
            Reply::Json(202, pending_reply.clone())
        } else if request.path == "/api/providers/build/registry" {
            Reply::Json(201, installed_reply.clone())
        } else if request.path == "/api/providers/build/amp/update" {
            Reply::Json(200, installed_reply.clone())
        } else {
            Reply::Json(404, json!({ "error": "not found" }))
        }
    })
}

#[test]
fn registry_search_and_install_use_expected_routes() {
    use opensecond_api::ids::ApprovalId;
    use opensecond_api::providers::registry::{
        AcpRegistryQuery, RegistryInstallRequest, RegistryInstallStatus, SandboxMode,
    };

    let server = registry_test_server();
    let client = server.client(fresh("r1"));

    let page = client
        .acp_registry(&AcpRegistryQuery {
            q: Some("amp acp".to_owned()),
            device: Some("build".to_owned()),
            limit: Some(10),
            refresh: true,
        })
        .unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.agents[0].id, "amp-acp");
    assert_eq!(
        server.requests_to("/api/acp-registry")[0].query,
        "q=amp%20acp&device=build&limit=10&refresh=true"
    );

    let mut req = RegistryInstallRequest {
        agent_id: "amp-acp".to_owned(),
        version: "0.13.0".to_owned(),
        label: Some("Amp".to_owned()),
        id: None,
        accent: None,
        sandbox: Some(SandboxMode::Auto),
        allow_unverified: false,
        allow_package_managers: false,
        approval_id: None,
    };
    let asked = client.install_registry_provider("build", &req).unwrap();
    assert_eq!(asked.status, RegistryInstallStatus::ApprovalRequired);
    assert_eq!(asked.approval.unwrap().id, ApprovalId::new(91));

    req.approval_id = Some(ApprovalId::new(91));
    let done = client.install_registry_provider("build", &req).unwrap();
    assert_eq!(done.status, RegistryInstallStatus::Installed);
    assert_eq!(done.instance.unwrap().id, "amp");
}

#[test]
fn registry_update_and_path_checks_work() {
    use opensecond_api::ids::ApprovalId;
    use opensecond_api::providers::registry::{
        RegistryInstallRequest, RegistryInstallStatus, RegistryUpdateRequest,
    };

    let server = registry_test_server();
    let client = server.client(fresh("r1"));

    let updated = client
        .update_registry_provider(
            "build",
            "amp",
            &RegistryUpdateRequest {
                version: Some("0.13.1".to_owned()),
                approval_id: Some(ApprovalId::new(92)),
                ..RegistryUpdateRequest::default()
            },
        )
        .unwrap();
    assert_eq!(updated.status, RegistryInstallStatus::Installed);

    assert!(matches!(
        client.install_registry_provider(
            "../bad",
            &RegistryInstallRequest {
                agent_id: "amp-acp".to_owned(),
                version: "0.13.0".to_owned(),
                label: None,
                id: None,
                accent: None,
                sandbox: None,
                allow_unverified: false,
                allow_package_managers: false,
                approval_id: None,
            },
        ),
        Err(Error::InvalidPath(_))
    ));
    assert!(matches!(
        client.update_registry_provider("build", "../bad", &RegistryUpdateRequest::default()),
        Err(Error::InvalidPath(_))
    ));
}
