//! The real server and this runner together: the runner pairs with a code and no address of
//! its own, dials out, and the server reaches it over that connection only, through its own
//! routes (a new session, its transcript and live stream) and its regular look.

use std::time::Duration;

use futures_util::StreamExt as _;
use opensecond_core::DeviceDetails;
use opensecond_db::{Database, DatabaseUrl};
use opensecond_server::app::{AppState, Dependencies};
use opensecond_server::config::AuthMode;
use opensecond_server::services::pairing::CodeMaker;
use serde_json::{Value, json};

use crate::runner::{Pairing, hut_with};

/// The real server over a fresh database on a free port: its state, its address and the
/// folder its database is in.
async fn server() -> (AppState, String, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    // From the path, so a Windows drive and backslashes make a URL the driver takes.
    let url = DatabaseUrl::from_path(&dir.path().join("opensecond.db")).unwrap();
    let db = Database::connect(&url).await.unwrap();
    let state = AppState::new(&db, Dependencies::default(), AuthMode::Enforce);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = format!("http://{}", listener.local_addr().unwrap());
    let router = opensecond_server::app::router(state.clone(), Duration::from_secs(30));
    tokio::spawn(async move { axum::serve(listener, router).await });
    (state, at, dir)
}

#[tokio::test(flavor = "multi_thread")]
#[expect(
    clippy::too_many_lines,
    reason = "one runner from its pairing to a session read live through the server"
)]
async fn a_runner_with_no_address_is_reached_over_its_own_connection() {
    let (state, at, _db) = server().await;
    let code = state
        .runner_pairing()
        .new_code(CodeMaker::CommandLine)
        .await
        .unwrap()
        .code
        .to_string();
    let h = hut_with(
        false,
        Some(Pairing {
            server: at.clone(),
            code,
        }),
    )
    .await;
    for _ in 0..500 {
        if state.runner_links().is_connected("laptop") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(state.runner_links().is_connected("laptop"), "it dialed out");
    assert_eq!(state.runners().api().address("laptop"), None);

    let device = state
        .auth()
        .open_session(&DeviceDetails::new(
            Some("Laptop"),
            Some("Example 1"),
            Some("install-1"),
        ))
        .await
        .unwrap();
    let bearer = format!("Bearer {}", device.tokens.access.as_str());
    let http = opensecond_runner::client::client().unwrap();
    let call = |method: reqwest::Method, path: &str| {
        http.request(method, format!("{at}{path}"))
            .header("authorization", &bearer)
    };

    // Its regular look: health, providers, and pools, over the connection.
    state.runners().tick().await;
    let look = state.runners().looks().remove("laptop").unwrap();
    assert_eq!(look.error, None, "it answered over its connection");
    let providers: Value = call(reqwest::Method::GET, "/api/providers")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(providers.to_string().contains("Account a"), "{providers}");
    let pools = call(reqwest::Method::GET, "/api/pools")
        .send()
        .await
        .unwrap();
    assert_eq!(pools.status(), 200);

    // A new session of the person's own, through the server's route.
    let opened = call(reqwest::Method::POST, "/api/runner/sessions")
        .json(&json!({ "machine": "laptop", "cwd": h.work, "text": "Run the tests", "title": "Tidy" }))
        .send()
        .await
        .unwrap();
    assert_eq!(opened.status(), 200);
    let opened: Value = opened.json().await.unwrap();
    let id = opened["id"].as_str().unwrap().to_owned();

    // Its transcript and its live stream, read through the server.
    let mut transcript = Value::Null;
    for _ in 0..200 {
        transcript = call(
            reqwest::Method::GET,
            &format!("/api/runner/sessions/{id}/transcript"),
        )
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        if transcript["session"]["status"] == "completed" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(transcript["session"]["status"], "completed", "{transcript}");
    assert_eq!(transcript["session"]["place"], "Laptop");
    assert!(
        transcript.to_string().contains("All green."),
        "{transcript}"
    );
    let live = call(
        reqwest::Method::GET,
        &format!("/api/runner/sessions/{id}/live?after=0"),
    )
    .send()
    .await
    .unwrap();
    assert_eq!(live.status(), 200);
    let mut live = live.bytes_stream();
    let first = tokio::time::timeout(Duration::from_secs(10), live.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(first.starts_with(b"data: {"), "{first:?}");
    let watchers = &h.runner.as_ref().unwrap().sessions.watchers;
    assert!(watchers.has(&id));
    drop(live);
    for _ in 0..200 {
        if !watchers.has(&id) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(
        !watchers.has(&id),
        "closing the app's stream ends the runner's"
    );
    h.close().await;
}
