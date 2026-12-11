//! The Dark room: what the client sends and how it reads the answers and streams.

use opensecond_api::dark::DarkRequest;
use serde_json::json;

use crate::support::{Reply, TestServer, fixture, fresh};

#[test]
fn a_stopped_client_ends_the_dark_rooms_stream() {
    const ANSWER: [&str; 2] = [
        "data: {\"delta\":\"Bis\"}\n\n",
        ": ping\n\ndata: {\"delta\":\"cuit.\"}\n\n",
    ];
    let server = TestServer::start(|_| Reply::Stream(ANSWER.to_vec()));
    let client = server.client(fresh("r1"));
    let mut written = String::new();
    client
        .send_dark(&DarkRequest { text: "Hi".into() }, |event| {
            written.extend(event.delta);
            client.stop().unwrap();
        })
        .unwrap();
    assert_eq!(written, "Bis", "ended at the item after the stop");
}

#[test]
fn the_dark_room_reads_streams_and_clears() {
    const ANSWER: [&str; 3] = [
        "data: {\"thinking\":true}\n\n",
        "data: {\"delta\":\"Bis\"}\n\ndata: {\"delta\":\"cuit.\"}\n\n",
        "data: {\"done\":{\"id\":4,\"role\":\"assistant\",\"text\":\"Biscuit.\",\"at\":\"2026-11-25T10:01:03.000Z\"}}\n\n",
    ];
    let server = TestServer::start(|request| match request.method.as_str() {
        "GET" => Reply::Json(200, fixture("dark.json")),
        "POST" => Reply::Stream(ANSWER.to_vec()),
        _ => Reply::Json(200, json!({"ok": true})),
    });
    let client = server.client(fresh("r1"));
    assert_eq!(client.dark().unwrap().chat.len(), 2);
    let mut written = String::new();
    let mut done = None;
    client
        .send_dark(
            &DarkRequest {
                text: "A dog's name?".into(),
            },
            |event| {
                written.extend(event.delta);
                done = done.take().or(event.done);
            },
        )
        .unwrap();
    assert_eq!(written, "Biscuit.");
    assert_eq!(done.unwrap().text, "Biscuit.");
    client.clear_dark().unwrap();
    let requests = server.requests_to("/api/dark");
    assert_eq!(requests[1].json(), json!({"text": "A dog's name?"}));
    assert_eq!(requests[2].method, "DELETE");
}

#[test]
fn a_dark_message_while_one_is_answered_is_refused_with_the_servers_words() {
    let server = TestServer::start(|_| {
        Reply::Json(409, json!({"error": "A reply is still being written."}))
    });
    let error = server
        .client(fresh("r1"))
        .send_dark(&DarkRequest { text: "Hi".into() }, |_| {})
        .unwrap_err();
    assert!(error.to_string().contains("still being written"), "{error}");
}
