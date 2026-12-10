//! Provider instances: the list, and a change sent for the instance its path names.

use emberhut_api::providers::{ProviderPatch, ProviderSource};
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
                "descriptors": [{ "driver": "acp", "label": "ACP agent", "multiInstance": false,
                                  "modelPrefixes": ["gemini-"] }],
                "instances": [instance(true)],
                "unreachable": ["laptop"]
            }),
        )
    });
    let client = server.client(fresh("r1"));
    let page = client.providers().unwrap();
    assert_eq!(page.instances[0].source, ProviderSource::Runner);
    assert_eq!(page.unreachable, ["laptop"]);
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
