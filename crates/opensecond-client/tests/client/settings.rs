//! The person's changes and the pages behind Settings.

use opensecond_api::chrome::ChromeAction;
use opensecond_api::facts::FactCategory;
use opensecond_api::ids::{ChromeProfileId, QueuedId, RoomId, TrialId};
use opensecond_api::settings::SettingsAction;
use opensecond_api::switches::SwitchAction;
use opensecond_api::talk::BusySendMode;
use opensecond_client::Error;
use serde_json::json;

use crate::support::{Reply, TestServer, fixture, fresh};

#[test]
fn a_change_posts_its_own_keys() {
    let server = TestServer::start(|request| {
        if request.json().get("trialDrop").is_some() {
            Reply::Json(400, json!({ "ok": false, "error": "no such rule" }))
        } else {
            Reply::Json(200, json!({ "ok": true, "room": 1, "on": false }))
        }
    });
    let client = server.client(fresh("r1"));
    client.settings(SettingsAction::SetOn(false)).unwrap();
    client
        .settings(SettingsAction::BusySendMode(BusySendMode::Interrupt))
        .unwrap();
    client
        .settings(SettingsAction::ShowContextIndicator(false))
        .unwrap();
    client
        .settings(SettingsAction::QueueCancel {
            room: RoomId::new(2),
            message: QueuedId::new(15),
        })
        .unwrap();
    client
        .settings(SettingsAction::QueueRunNow {
            room: RoomId::new(2),
            message: QueuedId::new(16),
        })
        .unwrap();
    let error = client
        .settings(SettingsAction::TrialDrop(TrialId::new(9)))
        .unwrap_err();
    assert!(
        matches!(&error, Error::Status { status: 400, message: Some(m) } if m == "no such rule"),
        "{error:?}"
    );
    let sent = server.requests_to("/api/settings");
    assert_eq!(sent[0].method, "POST");
    assert_eq!(sent[0].json(), json!({ "on": false }));
    assert_eq!(sent[1].json(), json!({ "busySendMode": "interrupt" }));
    assert_eq!(sent[2].json(), json!({ "showContextIndicator": false }));
    assert_eq!(
        sent[3].json(),
        json!({ "queueCancel": { "room": 2, "message": 15 } })
    );
    assert_eq!(
        sent[4].json(),
        json!({ "queueRunNow": { "room": 2, "message": 16 } })
    );
    assert_eq!(sent[5].json(), json!({ "trialDrop": 9 }));
}

#[test]
fn the_switches_are_read_and_switched() {
    let server = TestServer::start(|request| match request.method.as_str() {
        "GET" => Reply::Json(200, fixture("switches.json")),
        _ if request.json()["name"] == "assistant" => Reply::Json(
            400,
            json!({ "error": "The assistant's own tools are always on" }),
        ),
        _ => Reply::Json(200, fixture("switches.json")),
    });
    let client = server.client(fresh("r1"));
    assert_eq!(client.switches().unwrap().mcp.len(), 4);
    let off = SwitchAction::Skill {
        name: "simplify".into(),
        on: false,
    };
    assert_eq!(client.switch(&off).unwrap().skills.len(), 3);
    let fixed = SwitchAction::Mcp {
        name: "assistant".into(),
        on: false,
    };
    let error = client.switch(&fixed).unwrap_err();
    assert!(
        matches!(&error, Error::Status { status: 400, message: Some(m) } if m.contains("always on")),
        "{error:?}"
    );
    let sent = server.requests_to("/api/switches");
    assert_eq!(
        sent[1].json(),
        json!({ "kind": "skill", "name": "simplify", "on": false })
    );
}

#[test]
fn a_server_without_switches_answers_404() {
    let server = TestServer::start(|_| Reply::Text(404, "Not found"));
    let error = server.client(fresh("r1")).switches().unwrap_err();
    assert!(
        matches!(error, Error::Status { status: 404, .. }),
        "{error:?}"
    );
}

#[test]
fn the_facts_are_read() {
    let server = TestServer::start(|_| Reply::Json(200, fixture("facts.json")));
    let page = server.client(fresh("r1")).facts().unwrap();
    assert_eq!(page.facts[0].category, FactCategory::People);
    assert_eq!(page.trials.len(), 1);
    assert_eq!(server.requests_to("/api/facts")[0].method, "GET");
}

#[test]
fn a_chrome_change_answers_with_the_profiles() {
    let server = TestServer::start(|request| {
        if request.json()["kind"] == "pause" {
            Reply::Json(
                409,
                json!({ "ok": false, "error": "That Chrome isn't connected" }),
            )
        } else {
            Reply::Json(200, fixture("chrome_reply.json"))
        }
    });
    let client = server.client(fresh("r1"));
    let add = ChromeAction::Add {
        label: "Side project".into(),
    };
    let reply = client.chrome(&add).unwrap();
    assert_eq!(reply.pairing.unwrap().label, "Side project");
    let pause = ChromeAction::Pause {
        id: ChromeProfileId::new(3),
        minutes: None,
    };
    let error = client.chrome(&pause).unwrap_err();
    assert!(
        matches!(&error, Error::Status { status: 409, message: Some(m) } if m.contains("connected")),
        "{error:?}"
    );
    assert_eq!(
        server.requests_to("/api/chrome")[0].json(),
        json!({ "kind": "add", "label": "Side project" })
    );
}

#[test]
fn the_memory_export_comes_with_the_servers_file_name() {
    let server = TestServer::start(|request| match request.path.as_str() {
        "/api/memory/export" => Reply::BytesWith(
            200,
            b"PK zip".to_vec(),
            vec![
                ("Content-Type", "application/zip".to_owned()),
                (
                    "Content-Disposition",
                    "attachment; filename=\"memory-2026-11-28.zip\"".to_owned(),
                ),
            ],
        ),
        _ => Reply::Json(404, json!({ "error": "No such route" })),
    });
    let client = server.client(fresh("r1"));
    let export = client.memory_export().unwrap();
    assert_eq!(export.name.as_deref(), Some("memory-2026-11-28.zip"));
    assert_eq!(export.bytes, b"PK zip");
    let sent = &server.requests_to("/api/memory/export")[0];
    assert_eq!(sent.method, "GET");
    assert!(sent.header("authorization").is_some(), "behind the sign-in");
}

#[test]
fn a_refused_memory_export_says_why() {
    let server = TestServer::start(|_| Reply::Json(403, json!({ "error": "Not from here" })));
    let error = server.client(fresh("r1")).memory_export().unwrap_err();
    assert!(
        matches!(&error, Error::Status { status: 403, message: Some(m) } if m == "Not from here"),
        "{error:?}"
    );
}
