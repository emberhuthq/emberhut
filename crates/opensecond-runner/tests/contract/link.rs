//! The runner's own connection to its server, against the server's frame types
//! (`opensecond_api::runner::link`): the stand-in server takes the runner's WebSocket and sends
//! its requests over it, as the server does for a runner it can't call.

use std::collections::BTreeMap;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket};
use opensecond_api::runner::link::{Chunk, FromRunner, LinkRequest, ToRunner};
use serde_json::{Value, json};

use crate::runner::{Hut, TOKEN, events, hut};

/// An answer as it came over the connection.
#[derive(Debug)]
struct Answer {
    status: u16,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

/// The server's end of the runner's connection.
struct Server(WebSocket);

impl Server {
    /// The runner's next connection to the stand-in server.
    async fn of(h: &Hut) -> Self {
        let socket = tokio::time::timeout(Duration::from_secs(10), h.sockets.lock().await.recv())
            .await
            .expect("the runner connects")
            .unwrap();
        Self(socket)
    }

    async fn send(&mut self, frame: &ToRunner) {
        let text = serde_json::to_string(frame).unwrap();
        self.0.send(Message::Text(text.into())).await.unwrap();
    }

    /// The runner's next frame: a text one as its type, a binary one as its part.
    async fn next(&mut self) -> Result<FromRunner, (u64, Vec<u8>)> {
        loop {
            let message = tokio::time::timeout(Duration::from_secs(10), self.0.recv())
                .await
                .expect("a frame from the runner")
                .unwrap()
                .unwrap();
            match message {
                Message::Text(text) => return Ok(serde_json::from_str(text.as_str()).unwrap()),
                Message::Binary(bytes) => {
                    let chunk = Chunk::parse(&bytes).unwrap();
                    return Err((chunk.id, chunk.bytes.to_vec()));
                }
                _ => {}
            }
        }
    }

    /// Request `id`'s head.
    async fn head(&mut self, id: u64) -> (u16, BTreeMap<String, String>) {
        match self.next().await {
            Ok(FromRunner::Head {
                id: of,
                status,
                headers,
            }) if of == id => (status, headers),
            other => panic!("not request {id}'s head: {other:?}"),
        }
    }

    /// Request `id`'s whole answer, alone on the connection.
    async fn answer(&mut self, id: u64) -> Answer {
        let (status, headers) = self.head(id).await;
        let mut body = Vec::new();
        loop {
            match self.next().await {
                Err((of, bytes)) if of == id => body.extend(bytes),
                Ok(FromRunner::End { id: of, error }) if of == id => {
                    assert_eq!(error, None);
                    return Answer {
                        status,
                        headers,
                        body,
                    };
                }
                other => panic!("not request {id}'s: {other:?}"),
            }
        }
    }

    /// Asks `request` and reads its answer.
    async fn call(&mut self, request: LinkRequest) -> Answer {
        let id = request.id;
        self.send(&ToRunner::Request(request)).await;
        self.answer(id).await
    }
}

/// Request `id`: `method path?query`, with the runner's token when `token`.
fn asked(id: u64, method: &str, path: &str, token: bool) -> LinkRequest {
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    let mut headers = BTreeMap::new();
    if token {
        headers.insert("authorization".to_owned(), format!("Bearer {TOKEN}"));
    }
    LinkRequest {
        id,
        method: method.to_owned(),
        path: path.to_owned(),
        query: query.to_owned(),
        headers,
        body: None,
        streamed: false,
    }
}

/// Request `id`: `POST path` with `body` as JSON and the runner's token.
fn posted(id: u64, path: &str, body: &Value) -> LinkRequest {
    let mut request = asked(id, "POST", path, true);
    request
        .headers
        .insert("content-type".to_owned(), "application/json".to_owned());
    request.body = Some(body.to_string());
    request
}

/// A session opened over the connection, its first turn done: its id.
async fn session(h: &Hut, server: &mut Server, id: u64) -> String {
    let opened = server
        .call(posted(
            id,
            "/sessions",
            &json!({ "cwd": h.work, "title": "Tidy", "prompt": "Run the tests", "by": "owner" }),
        ))
        .await;
    assert_eq!(opened.status, 200, "{:?}", opened.json());
    let session = opened.json()["id"].as_str().unwrap().to_owned();
    h.until("the turn ends", |h| {
        !events(&h.heard, "turn_finished").is_empty()
    })
    .await;
    session
}

#[tokio::test]
async fn the_server_reaches_the_api_over_the_runners_connection_with_its_token() {
    let h = hut(false).await;
    let mut server = Server::of(&h).await;
    assert_eq!(
        h.dialed.lock().unwrap().first().cloned(),
        Some(format!("Bearer {TOKEN}")),
        "the runner dials with its token"
    );

    let accounts = server.call(asked(1, "GET", "/accounts", true)).await;
    assert_eq!(accounts.status, 200);
    assert_eq!(accounts.headers["content-type"], "application/json");
    assert_eq!(accounts.json()["machine"], "build");
    assert_eq!(accounts.json()["accounts"].as_array().unwrap().len(), 2);

    // Without the token, the API refuses as it does over HTTP; its health needs none.
    let refused = server.call(asked(2, "GET", "/accounts", false)).await;
    assert_eq!(refused.status, 401);
    assert_eq!(refused.json()["error"], "not this runner's token");
    let health = server.call(asked(3, "GET", "/health", false)).await;
    assert_eq!(
        (health.status, health.json()["ok"].clone()),
        (200, json!(true))
    );

    // A JSON body, and the API's own refusals.
    let id = session(&h, &mut server, 4).await;
    let sent = server
        .call(posted(
            5,
            &format!("/sessions/{id}/send"),
            &json!({ "prompt": "Again", "by": "owner" }),
        ))
        .await;
    assert_eq!(sent.status, 200, "{:?}", sent.json());
    assert_eq!(sent.json()["turn"], format!("{id}:2"));
    let missing = server
        .call(asked(6, "GET", "/sessions/r-00000000/transcript", true))
        .await;
    assert_eq!(missing.status, 404);
    assert_eq!(missing.json()["error"], "no session r-00000000 on build");
    let wrong = server.call(asked(7, "GET", "sessions", true)).await;
    assert_eq!(wrong.status, 400);
    h.close().await;
}

#[tokio::test]
async fn a_live_stream_comes_in_parts_until_the_server_cancels_it() {
    let h = hut(false).await;
    let mut server = Server::of(&h).await;
    let id = session(&h, &mut server, 1).await;

    server
        .send(&ToRunner::Request(asked(
            2,
            "GET",
            &format!("/sessions/{id}/live?after=0"),
            true,
        )))
        .await;
    let (status, headers) = server.head(2).await;
    assert_eq!(status, 200);
    assert_eq!(headers["content-type"], "text/event-stream");
    let mut text = String::new();
    while !text.contains("\"end\"") {
        match server.next().await {
            Err((2, bytes)) => text.push_str(&String::from_utf8_lossy(&bytes)),
            other => panic!("not the stream's: {other:?}"),
        }
    }
    assert!(text.starts_with("data: {"), "{text}");
    let watchers = &h.runner.as_ref().unwrap().sessions.watchers;
    assert!(watchers.has(&id), "the stream watches the session");

    // Cancelled, the request is dropped on the runner, and the connection goes on.
    server.send(&ToRunner::Cancel { id: 2 }).await;
    for _ in 0..100 {
        if !watchers.has(&id) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(!watchers.has(&id), "the stream is gone");
    let health = server.call(asked(3, "GET", "/health", false)).await;
    assert_eq!(health.status, 200);
    h.close().await;
}

#[tokio::test]
async fn a_file_goes_up_in_parts_and_comes_down_in_parts() {
    let h = hut(false).await;
    let mut server = Server::of(&h).await;
    let id = session(&h, &mut server, 1).await;

    // Up: the request says the body follows, then its parts, then its end.
    let mut upload = asked(
        2,
        "PUT",
        &format!("/sessions/{id}/files?name=notes.txt&by=owner"),
        true,
    );
    upload.streamed = true;
    upload
        .headers
        .insert("content-length".to_owned(), "11".to_owned());
    server.send(&ToRunner::Request(upload)).await;
    for part in [&b"hello "[..], b"world"] {
        server
            .0
            .send(Message::Binary(Chunk::body(2, part).into()))
            .await
            .unwrap();
    }
    server.send(&ToRunner::End { id: 2 }).await;
    let landed = server.answer(2).await;
    assert_eq!(landed.status, 200, "{:?}", landed.json());
    assert_eq!(landed.json()["size"], 11);
    let path = landed.json()["path"].as_str().unwrap().to_owned();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "hello world");

    // Down: a file bigger than one part comes in several.
    let big: Vec<u8> = (0..200_000u32)
        .map(|n| u8::try_from(n % 251).unwrap())
        .collect();
    let file = h.work.join("big.bin");
    std::fs::write(&file, &big).unwrap();
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair("path", &file.display().to_string())
        .append_pair("session", &id)
        .finish();
    server
        .send(&ToRunner::Request(asked(
            3,
            "GET",
            &format!("/files?{query}"),
            true,
        )))
        .await;
    let (status, headers) = server.head(3).await;
    assert_eq!(status, 200);
    assert_eq!(headers["content-length"], "200000");
    let (mut body, mut parts) = (Vec::new(), 0);
    loop {
        match server.next().await {
            Err((3, bytes)) => {
                assert!(bytes.len() <= opensecond_api::runner::link::CHUNK_MAX);
                parts += 1;
                body.extend(bytes);
            }
            Ok(FromRunner::End { id: 3, error: None }) => break,
            other => panic!("not the download's: {other:?}"),
        }
    }
    assert_eq!(body, big);
    assert!(parts > 1, "in parts");
    h.close().await;
}

#[tokio::test]
async fn the_runner_dials_again_when_the_server_drops_its_connection() {
    let h = hut(false).await;
    let first = Server::of(&h).await;
    let token_file = h.runner.as_ref().unwrap().config.token_file.clone();

    // Dropped, it dials again with the token as its file has it now: a wrong one is refused
    // (and tried again), the right one gets in.
    std::fs::write(&token_file, "not-the-token").unwrap();
    drop(first);
    h.until("a dial with the wrong token", |h| {
        h.dialed
            .lock()
            .unwrap()
            .iter()
            .any(|said| said == "Bearer not-the-token")
    })
    .await;
    std::fs::write(&token_file, TOKEN).unwrap();
    let mut again = Server::of(&h).await;
    let health = again.call(asked(1, "GET", "/health", false)).await;
    assert_eq!(health.status, 200);
    let dialed = h.dialed.lock().unwrap().clone();
    assert_eq!(dialed.first(), dialed.last(), "{dialed:?}");
    assert!(dialed.len() >= 3, "{dialed:?}");
    h.close().await;
}
