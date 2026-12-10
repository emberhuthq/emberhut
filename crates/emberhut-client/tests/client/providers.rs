//! Provider instances: the list, a change sent for the instance its path names, a new one, a
//! whole write and a removal; and a room's model picker.

use emberhut_api::providers::picker::{ModelKey, PickerChange};
use emberhut_api::providers::{
    AccessMode, ProviderCreate, ProviderPatch, ProviderSource, ProviderWrite,
};
use emberhut_client::Error;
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
    let room = emberhut_api::ids::RoomId::new(7);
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
