//! A runner's own connection to the server (`GET /api/runner/connect`): a stand-in runner
//! dials the app on a real socket and answers the server's requests in the connection's
//! frames, the calls of the routes and of the runner API go over it, a drop fails the call
//! under way and sends the next ones to the runner's address, and a paired runner that only
//! dials out is reached only while it is connected.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a stand-in runner in helpers: what it doesn't expect fails the test"
)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use opensecond_api::error::ErrorBody;
use opensecond_api::paths;
use opensecond_api::runner::link::{Chunk, FromRunner, ToRunner};
use opensecond_api::runner::pairing::{PairedRunner, RunnerCode, RunnersPage};
use opensecond_server::services::runner_api::{RunnerError, Verb};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;

use crate::common::{Call, TestApp, http_client, note_status};

/// The configured runner's token.
const BUILD: &str = "token-of-build";

/// A request the stand-in runner was sent, as it came over the connection.
#[derive(Clone, Debug, Default)]
struct Asked {
    method: String,
    path: String,
    query: String,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

/// What the stand-in runner saw: the requests and the cancelled ids.
#[derive(Clone, Debug, Default)]
struct Seen {
    asked: Arc<Mutex<Vec<Asked>>>,
    cancelled: Arc<Mutex<Vec<u64>>>,
    closed: tokio_util::sync::CancellationToken,
}

impl Seen {
    fn asked_to(&self, path: &str) -> Vec<Asked> {
        self.asked
            .lock()
            .unwrap()
            .iter()
            .filter(|asked| asked.path == path)
            .cloned()
            .collect()
    }
}

/// The app on a real socket: its address.
async fn served(app: &TestApp) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let router = app.router();
    tokio::spawn(async move { axum::serve(listener, router).await });
    format!("{address}")
}

/// Opens a connection to the app at `at` with `token`: the status of a refused one.
async fn dial(
    at: &str,
    token: &str,
) -> Result<
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
    u16,
> {
    let mut request = format!("ws://{at}{}", paths::RUNNER_CONNECT)
        .into_client_request()
        .unwrap();
    request
        .headers_mut()
        .insert("authorization", format!("Bearer {token}").parse().unwrap());
    match tokio_tungstenite::connect_async(request).await {
        Ok((socket, answer)) => {
            note_status("GET", paths::RUNNER_CONNECT, answer.status().as_u16());
            Ok(socket)
        }
        Err(tokio_tungstenite::tungstenite::Error::Http(answer)) => Err(answer.status().as_u16()),
        Err(other) => panic!("the dial failed: {other}"),
    }
}

/// A runner on the other end of a connection: it answers a few of the runner API's routes as
/// a runner would, keeps a live stream open until it is cancelled, takes an upload's parts
/// until its end, and drops the connection when asked for `/drop`.
async fn stand_in(at: &str, token: &str) -> Seen {
    let socket = dial(at, token).await.unwrap();
    let seen = Seen::default();
    let keep = seen.clone();
    tokio::spawn(async move {
        let (mut sink, mut stream) = socket.split();
        let mut uploads: BTreeMap<u64, Asked> = BTreeMap::new();
        while let Some(Ok(message)) = stream.next().await {
            let (id, asked) = match message {
                Message::Text(text) => match serde_json::from_str(text.as_str()).unwrap() {
                    ToRunner::Request(request) => {
                        let asked = Asked {
                            method: request.method,
                            path: request.path,
                            query: request.query,
                            headers: request.headers,
                            body: request.body.unwrap_or_default().into_bytes(),
                        };
                        if request.streamed {
                            uploads.insert(request.id, asked);
                            continue;
                        }
                        (request.id, asked)
                    }
                    ToRunner::End { id } => (id, uploads.remove(&id).unwrap()),
                    ToRunner::Cancel { id } => {
                        keep.cancelled.lock().unwrap().push(id);
                        continue;
                    }
                    _ => continue,
                },
                Message::Binary(bytes) => {
                    let chunk = Chunk::parse(&bytes).unwrap();
                    uploads.get_mut(&chunk.id).unwrap().body.extend(chunk.bytes);
                    continue;
                }
                _ => continue,
            };
            keep.asked.lock().unwrap().push(asked.clone());
            if asked.path == "/drop" {
                break;
            }
            for frame in answer(id, &asked) {
                if sink.send(frame).await.is_err() {
                    break;
                }
            }
        }
        keep.closed.cancel();
    });
    seen
}

/// The stand-in runner's frames for request `id`.
fn answer(id: u64, asked: &Asked) -> Vec<Message> {
    let text = |frame: &FromRunner| Message::Text(serde_json::to_string(frame).unwrap().into());
    let head = |status: u16, kind: &str| {
        text(&FromRunner::Head {
            id,
            status,
            headers: BTreeMap::from([("content-type".to_owned(), kind.to_owned())]),
        })
    };
    let part = |bytes: &[u8]| Message::Binary(Chunk::body(id, bytes).into());
    let end = text(&FromRunner::End { id, error: None });
    let json = |status: u16, body: &Value| {
        vec![
            head(status, "application/json"),
            part(body.to_string().as_bytes()),
            end.clone(),
        ]
    };
    match (asked.method.as_str(), asked.path.as_str()) {
        ("GET", "/health") => json(200, &json!({ "ok": true })),
        ("GET", "/accounts") => json(200, &json!({ "machine": "build", "accounts": [] })),
        ("POST", "/sessions/r-1a2b/send") => json(
            200,
            &json!({ "ok": true, "turn": "r-1a2b:2", "queued": false }),
        ),
        ("POST", "/sessions/r-1a2b/stop") => json(409, &json!({ "error": "it stopped already" })),
        ("GET", "/sessions/r-1a2b/transcript") => json(
            200,
            &json!({ "session": { "id": "r-1a2b", "title": "Session", "status": "running", "account": "work" },
                     "events": [{ "seq": 1, "kind": "text", "text": "Over the connection" }], "earlier": false }),
        ),
        // A live stream: its head and a first step, and no end until it is cancelled.
        ("GET", "/sessions/r-1a2b/live") => vec![
            head(200, "text/event-stream"),
            part(b"data: {\"type\":\"step\"}\n\n"),
        ],
        ("PUT", "/sessions/r-1a2b/files") => json(
            200,
            &json!({ "path": "/inbox/r-1a2b/notes.txt", "size": asked.body.len(), "name": "notes.txt" }),
        ),
        ("GET", "/files") => vec![
            head(200, "application/octet-stream"),
            part(b"abc"),
            part(b"def"),
            part(b"ghi"),
            end,
        ],
        _ => json(404, &json!({ "error": "not found" })),
    }
}

/// An app whose configuration names the runner `build` (the fake, at its address).
async fn app() -> TestApp {
    let app = TestApp::new().await;
    app.runners.on(&[("build", "Build box", BUILD)]);
    app
}

/// Waits until `machine`'s connection is live, or isn't.
async fn until_connected(app: &TestApp, machine: &str, connected: bool) {
    for _ in 0..200 {
        if app.state.runner_links().is_connected(machine) == connected {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("{machine} never connected: {connected}");
}

/// An event of `build`'s session `r-1a2b`, so the server knows the session's runner.
async fn report(app: &TestApp) {
    let answer = app
        .call(
            Call::post("/api/runner/events")
                .header("authorization", &format!("Bearer {BUILD}"))
                .json(&json!({
                    "machine": "build", "kind": "activity", "at": "2026-11-28T10:00:00.000Z",
                    "session": { "id": "r-1a2b", "title": "Tidy", "status": "running", "account": "work" },
                })),
        )
        .await;
    assert_eq!(answer.status, 200, "{}", answer.text);
}

#[tokio::test(flavor = "multi_thread")]
pub(crate) async fn a_connected_runner_gets_the_servers_calls_over_its_connection() {
    let app = app().await;
    let at = served(&app).await;
    let runner = stand_in(&at, BUILD).await;
    until_connected(&app, "build", true).await;
    report(&app).await;
    let session = app.sign_in().await;

    // A reply, through its route: over the connection, with the runner's token.
    let answer = app
        .call(
            Call::post("/api/runner/sessions/r-1a2b/send")
                .token(&session)
                .json(&json!({ "text": "Go on" })),
        )
        .await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    let sent = &runner.asked_to("/sessions/r-1a2b/send")[0];
    assert_eq!(sent.headers["authorization"], format!("Bearer {BUILD}"));
    assert_eq!(sent.headers["content-type"], "application/json");
    let body: Value = serde_json::from_slice(&sent.body).unwrap();
    assert_eq!(body["prompt"], "Go on");
    assert_eq!(
        app.runners.requests_to("/sessions/r-1a2b/send"),
        [],
        "not at the address"
    );

    // The transcript, with its query, and a refusal in the runner's words.
    let answer = app
        .call(
            Call::get("/api/runner/sessions/r-1a2b/transcript")
                .query("after=4&limit=10")
                .token(&session),
        )
        .await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    assert_eq!(answer.json()["events"][0]["text"], "Over the connection");
    assert_eq!(answer.json()["session"]["place"], "Build box");
    let asked = &runner.asked_to("/sessions/r-1a2b/transcript")[0];
    assert!(asked.query.contains("after=4"), "{}", asked.query);
    let answer = app
        .call(Call::post("/api/runner/sessions/r-1a2b/stop").token(&session))
        .await;
    assert_eq!(answer.status, 502);
    assert_eq!(answer.read_as::<ErrorBody>().error, "it stopped already");

    // The live stream, on the app's socket: the runner's bytes as they come, and when the app
    // closes it, the request is cancelled on the runner.
    let live = http_client()
        .get(format!(
            "http://{at}/api/runner/sessions/r-1a2b/live?after=3"
        ))
        .bearer_auth(session.tokens.access.as_str())
        .send()
        .await
        .unwrap();
    assert_eq!(live.status(), 200);
    assert_eq!(live.headers()["content-type"], "text/event-stream");
    let mut body = live.bytes_stream();
    let first = tokio::time::timeout(Duration::from_secs(10), body.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(&first[..], b"data: {\"type\":\"step\"}\n\n");
    assert!(runner.cancelled.lock().unwrap().is_empty());
    drop(body);
    for _ in 0..200 {
        if !runner.cancelled.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(runner.cancelled.lock().unwrap().len(), 1, "cancelled once");

    // A file up and one down, as the transfers make them.
    let api = app.state.runners().api();
    let file = app.dir().join("notes.txt");
    std::fs::write(&file, b"hello over the connection").unwrap();
    let landed = api
        .upload("build", "/sessions/r-1a2b/files?name=notes.txt", &file)
        .await
        .unwrap();
    assert_eq!(landed["path"], "/inbox/r-1a2b/notes.txt");
    let put = &runner.asked_to("/sessions/r-1a2b/files")[0];
    assert_eq!(put.method, "PUT");
    assert_eq!(put.body, b"hello over the connection");
    assert_eq!(put.headers["content-length"], "25");
    let to = app.dir().join("down.bin");
    let got = api
        .download("build", "/files?path=/work/app/out.txt", &to, 1 << 20)
        .await
        .unwrap();
    assert_eq!(got, 9);
    assert_eq!(std::fs::read(&to).unwrap(), b"abcdefghi");
    let small = api
        .download("build", "/files?path=/work/app/out.txt", &to, 4)
        .await;
    assert_eq!(
        small.unwrap_err(),
        RunnerError::Local("over the limit".to_owned())
    );

    // Its health counts as reachable over the connection, and the regular look uses it.
    assert_eq!(api.health("build").await, Ok(()));
    app.state.runners().tick().await;
    let look = app.state.runners().looks().remove("build").unwrap();
    assert_eq!(look.error, None);
    assert_eq!(app.runners.requests_to("/health"), [], "not at the address");
}

#[tokio::test(flavor = "multi_thread")]
pub(crate) async fn a_drop_fails_the_call_under_way_and_the_next_goes_to_the_address() {
    let app = app().await;
    let at = served(&app).await;
    let runner = stand_in(&at, BUILD).await;
    until_connected(&app, "build", true).await;
    let api = app.state.runners().api();
    assert_eq!(
        api.call("build", Verb::Get, "/accounts", None)
            .await
            .unwrap()["machine"],
        "build"
    );

    let dropped = api.call("build", Verb::Get, "/drop", None).await;
    let error = dropped.unwrap_err();
    assert_eq!(
        error,
        RunnerError::Unreachable {
            machine: "build".to_owned(),
            cause: "the connection dropped".to_owned()
        }
    );
    assert_eq!(
        error.to_string(),
        "the runner on build didn't answer (the connection dropped)"
    );
    runner.closed.cancelled().await;
    until_connected(&app, "build", false).await;

    // Not connected, the configured runner is called at its address again.
    app.runners
        .answer("build", "/accounts", json!({ "from": "its address" }));
    let answer = api
        .call("build", Verb::Get, "/accounts", None)
        .await
        .unwrap();
    assert_eq!(answer["from"], "its address");
    assert_eq!(app.runners.requests_to("/accounts").len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
pub(crate) async fn the_connection_needs_a_runners_token_and_one_per_runner_is_kept() {
    let app = app().await;
    let refused = app.call(Call::get(paths::RUNNER_CONNECT)).await;
    assert_eq!(refused.status, 401);
    assert_eq!(
        refused.read_as::<ErrorBody>().error,
        "runners use their token"
    );
    let session = app.sign_in().await;
    let device = app
        .call(Call::get(paths::RUNNER_CONNECT).token(&session))
        .await;
    assert_eq!(device.status, 401, "a device's session is not a runner's");
    let plain = app
        .call(Call::get(paths::RUNNER_CONNECT).header("authorization", &format!("Bearer {BUILD}")))
        .await;
    assert_eq!(plain.status, 400);
    assert_eq!(
        plain.read_as::<ErrorBody>().error,
        "Not a WebSocket request"
    );

    let at = served(&app).await;
    assert_eq!(dial(&at, "not-a-token").await.err(), Some(401));

    // A second connection of the same runner replaces the first, whose socket closes.
    let first = stand_in(&at, BUILD).await;
    until_connected(&app, "build", true).await;
    let second = stand_in(&at, BUILD).await;
    tokio::time::timeout(Duration::from_secs(10), first.closed.cancelled())
        .await
        .expect("the first connection is closed");
    let api = app.state.runners().api();
    api.call("build", Verb::Get, "/accounts", None)
        .await
        .unwrap();
    assert_eq!(second.asked_to("/accounts").len(), 1);
    assert_eq!(first.asked_to("/accounts").len(), 0);
}

#[tokio::test(flavor = "multi_thread")]
pub(crate) async fn a_paired_runner_that_only_dials_out_is_reached_while_it_is_connected() {
    let app = app().await;
    let session = app.sign_in().await;
    let made = app
        .call(Call::post("/api/runners/codes").token(&session))
        .await
        .read_as::<RunnerCode>();
    let paired = app
        .call(Call::post("/api/runner/pair").json(&json!({
            "code": made.code, "name": "laptop", "url": "connect",
            "platform": "linux", "version": "1.4.0",
        })))
        .await;
    assert_eq!(paired.status, 200, "{}", paired.text);
    let token = paired.read_as::<PairedRunner>().token;
    let page = app
        .call(Call::get("/api/runners").token(&session))
        .await
        .read_as::<RunnersPage>();
    assert_eq!(
        page.runner("laptop").unwrap().url,
        "",
        "no address of its own"
    );

    let api = app.state.runners().api();
    assert_eq!(api.address("laptop"), None);
    assert_eq!(
        api.call("laptop", Verb::Get, "/accounts", None)
            .await
            .unwrap_err()
            .to_string(),
        "the runner on laptop didn't answer (it isn't connected)"
    );
    assert!(
        api.health("laptop")
            .await
            .unwrap_err()
            .starts_with("not connected")
    );

    let at = served(&app).await;
    let runner = stand_in(&at, &token).await;
    until_connected(&app, "laptop", true).await;
    api.call("laptop", Verb::Get, "/accounts", None)
        .await
        .unwrap();
    let asked = &runner.asked_to("/accounts")[0];
    assert_eq!(asked.headers["authorization"], format!("Bearer {token}"));

    // Forgotten, its connection is closed at once.
    let answer = app
        .call(Call::delete("/api/runners/laptop").token(&session))
        .await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    tokio::time::timeout(Duration::from_secs(10), runner.closed.cancelled())
        .await
        .expect("its connection is closed");
    assert!(!app.state.runner_links().is_connected("laptop"));
    assert_eq!(dial(&at, &token).await.err(), Some(401));
}

/// An instant as the contract writes it.
fn written(at: jiff::Timestamp) -> String {
    at.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// The runners' list's row for `name`.
async fn row(app: &TestApp, session: &opensecond_core::session::Session, name: &str) -> Value {
    let answer = app.call(Call::get("/api/runners").token(session)).await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    answer.json()["runners"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["name"] == name)
        .cloned()
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
pub(crate) async fn the_list_says_whether_each_runner_is_connected_and_when_it_was_last_seen() {
    let app = app().await;
    let session = app.sign_in().await;
    let made = app
        .call(Call::post("/api/runners/codes").token(&session))
        .await
        .read_as::<RunnerCode>();
    let paired = app
        .call(Call::post("/api/runner/pair").json(&json!({
            "code": made.code, "name": "laptop", "platform": "linux", "version": "1.4.0",
        })))
        .await;
    let token = paired.read_as::<PairedRunner>().token;
    let before = row(&app, &session, "laptop").await;
    assert_eq!(before["connected"], false);
    assert!(
        before.get("lastSeen").is_none(),
        "not heard from yet: {before}"
    );
    assert_eq!(row(&app, &session, "build").await["connected"], false);

    // It dials in: connected, seen as it connected.
    let at = served(&app).await;
    let dialed_at = app.clock_now();
    let runner = stand_in(&at, &token).await;
    until_connected(&app, "laptop", true).await;
    let connected = row(&app, &session, "laptop").await;
    assert_eq!(connected["connected"], true);
    assert_eq!(connected["lastSeen"], written(dialed_at));

    // It drops: not connected, seen as its connection closed.
    app.advance_minutes(5);
    let dropped_at = written(app.clock_now());
    drop(
        app.state
            .runners()
            .api()
            .call("laptop", Verb::Get, "/drop", None)
            .await,
    );
    runner.closed.cancelled().await;
    let mut after = Value::Null;
    for _ in 0..200 {
        after = row(&app, &session, "laptop").await;
        if after["lastSeen"] == dropped_at {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(after["connected"], false, "{after}");
    assert_eq!(after["lastSeen"], dropped_at, "{after}");
}
