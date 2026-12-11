//! The client over a fake transport: what it hands the transport for each kind of request, and
//! how it reads answers and streams that come back through it.

use std::borrow::Cow;
use std::collections::VecDeque;
use std::io::{self, Read};
use std::ops::ControlFlow;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use http::{HeaderMap, HeaderValue, Method, StatusCode};
use opensecond_api::auth::{AccessToken, RefreshToken};
use opensecond_api::headers::{self, ETag};
use opensecond_api::ids::{DeviceId, InstallId, RoomId};
use opensecond_api::live::{Live, LiveEvent};
use opensecond_api::talk::TalkRequest;
use serde_json::{Value, json};

use super::{Answer, Body, Request, Timeouts, Transport, TransportError, TransportErrorKind};
use crate::{
    Client, ClientConfig, Error, LiveEnd, MemorySessionStore, Session, SessionTokens, StatePoll,
    StateReply, Upload,
};

/// What the fake transport was handed.
#[derive(Debug)]
struct Sent {
    method: Method,
    path: String,
    headers: HeaderMap,
    body: Vec<u8>,
    streamed: bool,
    timeouts: Timeouts,
}

impl Sent {
    /// Its headers as (name, value) text, in the order they were added.
    fn header_list(&self) -> Vec<(String, String)> {
        self.headers
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_str().unwrap().to_owned()))
            .collect()
    }
}

/// What the fake transport does with the next request.
#[derive(Debug)]
enum Then {
    Answer(u16, Vec<(&'static str, &'static str)>, Vec<u8>),
    Fail(TransportError),
}

/// A transport that records each request (reading its body whole) and gives the next scripted
/// answer.
#[derive(Debug)]
struct Fake {
    base: String,
    sent: Mutex<Vec<Sent>>,
    script: Mutex<VecDeque<Then>>,
}

impl Fake {
    fn new(script: impl IntoIterator<Item = Then>) -> Arc<Self> {
        Arc::new(Self {
            base: "http://route.invalid".to_owned(),
            sent: Mutex::new(Vec::new()),
            script: Mutex::new(script.into_iter().collect()),
        })
    }

    fn sent(&self) -> Vec<Sent> {
        std::mem::take(&mut *self.sent.lock().unwrap())
    }
}

impl Transport for Fake {
    fn send(&self, request: Request<'_>, timeouts: Timeouts) -> Result<Answer, TransportError> {
        let (method, path, headers, body) = request.into_parts();
        let (body, streamed) = match body {
            Body::Empty => (Vec::new(), false),
            Body::Bytes(bytes) => (bytes.into_owned(), false),
            Body::Stream(mut reader) => {
                let mut bytes = Vec::new();
                reader.read_to_end(&mut bytes)?;
                (bytes, true)
            }
        };
        self.sent.lock().unwrap().push(Sent {
            method,
            path: path.to_string(),
            headers,
            body,
            streamed,
            timeouts,
        });
        match self
            .script
            .lock()
            .unwrap()
            .pop_front()
            .expect("a scripted answer")
        {
            Then::Answer(status, extra, body) => {
                let mut headers = HeaderMap::new();
                for (name, value) in extra {
                    headers.append(name, HeaderValue::from_static(value));
                }
                let status = StatusCode::from_u16(status).unwrap();
                Ok(Answer::new(status, headers, io::Cursor::new(body)))
            }
            Then::Fail(error) => Err(error),
        }
    }

    fn base_url(&self) -> Cow<'_, str> {
        Cow::Borrowed(&self.base)
    }
}

const USER_AGENT: &str = concat!("opensecond-client/", env!("CARGO_PKG_VERSION"));

fn config() -> ClientConfig {
    let second = Duration::from_secs;
    ClientConfig::new("http://configured.invalid")
        .unwrap()
        .with_connect_timeout(second(1))
        .with_request_timeout(second(2))
        .with_live_read_timeout(second(3))
        .with_upload_timeout(second(4))
}

/// A client over `fake`, signed in with an access token good for an hour.
fn client(fake: &Arc<Fake>) -> Client {
    let session = Session {
        install: InstallId::new("zr-test-install"),
        tokens: Some(SessionTokens {
            access: AccessToken::new("access-token"),
            refresh: RefreshToken::new("refresh-token"),
            device: Some(DeviceId::new(3)),
            access_expires: SystemTime::now() + Duration::from_secs(3600),
        }),
    };
    let store = MemorySessionStore::with_session(session);
    Client::with_transport(&config(), Arc::clone(fake), store).unwrap()
}

fn fixture(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../opensecond-api/tests/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(path).unwrap()
}

fn json_answer(status: u16, body: &Value) -> Then {
    let content = vec![("content-type", "application/json")];
    Then::Answer(status, content, serde_json::to_vec(body).unwrap())
}

/// The headers every request of a signed-in device carries, then `more`.
fn signed(more: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut headers = vec![
        ("user-agent".to_owned(), USER_AGENT.to_owned()),
        ("authorization".to_owned(), "Bearer access-token".to_owned()),
    ];
    headers.extend(more.iter().map(|(n, v)| ((*n).to_owned(), (*v).to_owned())));
    headers
}

#[test]
fn a_poll_sends_the_held_state_and_the_looking_room() {
    let fake = Fake::new([Then::Answer(304, vec![("etag", "\"q1\"")], Vec::new())]);
    let poll = StatePoll::new(RoomId::MAIN)
        .held(Some(ETag::new("\"q1\"")))
        .looking(true);
    assert_eq!(client(&fake).state(&poll).unwrap(), StateReply::Unchanged);

    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(sent.method, Method::GET);
    assert_eq!(sent.path, "/api/state?room=1");
    assert_eq!(
        sent.header_list(),
        signed(&[("if-none-match", "\"q1\""), (headers::LOOKING, "1")])
    );
    assert!(sent.headers["authorization"].is_sensitive());
    assert!(sent.body.is_empty() && !sent.streamed);
    assert_eq!(sent.timeouts, config().request_timeouts());
}

#[test]
fn a_fresh_state_comes_with_its_etag() {
    let fake = Fake::new([Then::Answer(
        200,
        vec![("etag", "\"q2\"")],
        fixture("state.json"),
    )]);
    let reply = client(&fake).state(&StatePoll::new(RoomId::MAIN)).unwrap();
    let StateReply::Fresh { state, etag } = reply else {
        panic!("a fresh state: {reply:?}")
    };
    assert_eq!(etag, Some(ETag::new("\"q2\"")));
    assert_ne!(state.rooms.len(), 0);
    assert_eq!(fake.sent()[0].header_list(), signed(&[]));
}

#[test]
fn a_post_sends_its_json_body() {
    let talk: TalkRequest = serde_json::from_slice(&fixture("talk_request.json")).unwrap();
    let reply: Value = serde_json::from_slice(&fixture("talk_reply.json")).unwrap();
    let fake = Fake::new([json_answer(200, &reply)]);
    let answer = client(&fake).talk(&talk).unwrap();
    assert!(answer.started);

    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&sent.method, sent.path.as_str()),
        (&Method::POST, "/api/talk")
    );
    assert_eq!(
        sent.header_list(),
        signed(&[("content-type", "application/json")])
    );
    assert_eq!(sent.body, serde_json::to_vec(&talk).unwrap());
    assert!(!sent.streamed);
    assert_eq!(sent.timeouts, config().request_timeouts());
}

#[test]
fn the_live_stream_is_read_as_it_comes_through_the_transport() {
    let stream = "data: {\"text\":\"\",\"doing\":\"Reading\"}\n\n: ping\n\ndata: null\n\n";
    let fake = Fake::new([Then::Answer(
        200,
        vec![("content-type", "text/event-stream")],
        stream.as_bytes().to_vec(),
    )]);
    let mut events = Vec::new();
    let end = client(&fake)
        .follow_live(RoomId::MAIN, || false, |event| events.push(event))
        .unwrap();
    assert_eq!(end, LiveEnd::Closed);
    let working = LiveEvent::Working(Live {
        text: String::new(),
        doing: Some("Reading".to_owned()),
        steps: Vec::new(),
        ..Live::default()
    });
    assert_eq!(events, [working, LiveEvent::Idle]);

    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&sent.method, sent.path.as_str()),
        (&Method::GET, "/api/live?room=1")
    );
    assert_eq!(
        sent.header_list(),
        signed(&[("accept", "text/event-stream")])
    );
    assert_eq!(sent.timeouts, config().live_timeouts());
}

#[test]
fn an_upload_streams_its_bytes_with_their_length() {
    let reply: Value = serde_json::from_slice(&fixture("upload_reply.json")).unwrap();
    let fake = Fake::new([json_answer(200, &reply)]);
    let mut told = Vec::new();
    let file = client(&fake)
        .upload(&Upload::bytes("a b.png", vec![1, 2, 3, 4]), |progress| {
            told.push(progress.done);
            ControlFlow::Continue(())
        })
        .unwrap();
    assert_eq!(file.name, "Week 3 example.png");
    assert_eq!(
        told,
        [4],
        "the transport read the body through the progress"
    );

    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&sent.method, sent.path.as_str()),
        (&Method::POST, "/api/uploads?name=a%20b.png")
    );
    assert_eq!(
        sent.header_list(),
        signed(&[
            ("content-type", "application/octet-stream"),
            ("content-length", "4")
        ])
    );
    assert_eq!(sent.body, [1, 2, 3, 4]);
    assert!(sent.streamed);
    assert_eq!(sent.timeouts, config().transfer_timeouts());
}

#[test]
fn a_download_is_written_as_it_is_read() {
    let fake = Fake::new([Then::Answer(
        200,
        vec![("content-length", "5")],
        b"abcde".to_vec(),
    )]);
    let mut file = Vec::new();
    let mut told = Vec::new();
    let size = client(&fake)
        .download("/uploads/a.png?v=2", &mut file, |progress| {
            told.push(progress);
            ControlFlow::Continue(())
        })
        .unwrap();
    assert_eq!((size, file.as_slice()), (5, &b"abcde"[..]));
    assert_eq!(told.last().map(|p| (p.done, p.total)), Some((5, Some(5))));

    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&sent.method, sent.path.as_str()),
        (&Method::GET, "/uploads/a.png?v=2")
    );
    assert_eq!(
        sent.header_list(),
        signed(&[("accept-encoding", "identity")])
    );
    assert_eq!(sent.timeouts, config().transfer_timeouts());
}

#[test]
fn a_refused_token_is_renewed_and_the_request_sent_again() {
    let sign_in: Value = serde_json::from_slice(&fixture("error_sign_in.json")).unwrap();
    let mut renewed: Value = serde_json::from_slice(&fixture("auth_accepted.json")).unwrap();
    renewed["expires"] = json!("2099-01-01T00:00:00.000Z");
    let machines: Value = serde_json::from_slice(&fixture("machines.json")).unwrap();
    let fake = Fake::new([
        json_answer(401, &sign_in),
        json_answer(200, &renewed),
        json_answer(200, &machines),
    ]);
    let page = client(&fake).machines().unwrap();
    assert_ne!(page.machines.len(), 0);

    let [first, renewal, again] = <[Sent; 3]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&first.method, first.path.as_str()),
        (&Method::GET, "/api/machines")
    );
    assert_eq!(first.header_list(), signed(&[]));
    assert_eq!(
        (&renewal.method, renewal.path.as_str()),
        (&Method::POST, "/api/auth/refresh")
    );
    assert_eq!(
        renewal.header_list(),
        [
            ("user-agent".to_owned(), USER_AGENT.to_owned()),
            ("content-type".to_owned(), "application/json".to_owned())
        ],
        "a renewal carries no access token"
    );
    let body: Value = serde_json::from_slice(&renewal.body).unwrap();
    assert_eq!(
        body,
        json!({ "refresh": "refresh-token", "install": "zr-test-install" })
    );
    assert_eq!(again.path, "/api/machines");
    assert_eq!(
        again.headers["authorization"],
        "Bearer access-token-for-tests"
    );
}

#[test]
fn a_refusal_in_an_answer_is_the_servers_words() {
    let refused: Value = serde_json::from_slice(&fixture("error_refused.json")).unwrap();
    let fake = Fake::new([json_answer(400, &refused)]);
    let talk: TalkRequest = serde_json::from_slice(&fixture("talk_request.json")).unwrap();
    let error = client(&fake).talk(&talk).unwrap_err();
    assert!(
        matches!(error, Error::Status { status: 400, ref message } if message.as_deref() == refused["error"].as_str()),
        "{error}"
    );
}

#[test]
fn a_transport_failure_is_a_network_error() {
    let fake = Fake::new([Then::Fail(TransportError::timeout("no answer in time"))]);
    let error = client(&fake).machines().unwrap_err();
    assert!(error.is_transient());
    let Error::Network(network) = error else {
        panic!("a network error: {error}")
    };
    assert!(network.is_timeout());
    assert_eq!(network.to_string(), "no answer in time");
}

#[test]
fn a_stream_that_breaks_is_a_network_error() {
    /// A body that fails after its first event.
    struct Breaks(io::Cursor<&'static [u8]>);
    impl Read for Breaks {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            match self.0.read(buffer)? {
                0 => Err(io::Error::new(io::ErrorKind::ConnectionReset, "reset")),
                read => Ok(read),
            }
        }
    }
    /// A transport whose live stream breaks.
    #[derive(Debug)]
    struct Breaking(String);
    impl Transport for Breaking {
        fn send(&self, _: Request<'_>, _: Timeouts) -> Result<Answer, TransportError> {
            let body = Breaks(io::Cursor::new(b"data: null\n\n"));
            Ok(Answer::new(StatusCode::OK, HeaderMap::new(), body))
        }

        fn base_url(&self) -> Cow<'_, str> {
            Cow::Borrowed(&self.0)
        }
    }
    let client = Client::with_transport(
        &config(),
        Breaking(String::new()),
        MemorySessionStore::new(),
    )
    .unwrap();
    let mut events = Vec::new();
    let error = client
        .follow_live(RoomId::MAIN, || false, |event| events.push(event))
        .unwrap_err();
    assert_eq!(events, [LiveEvent::Idle]);
    assert!(matches!(error, Error::Network(_)), "{error}");
}

#[test]
fn the_base_url_is_the_transports() {
    let fake = Fake::new([]);
    assert_eq!(client(&fake).base_url(), "http://route.invalid");
    let direct = Client::new(&config(), MemorySessionStore::new()).unwrap();
    assert_eq!(direct.base_url(), "http://configured.invalid");
}

#[test]
fn a_wrapper_sees_and_changes_whole_requests_and_answers() {
    /// Adds a header to every request and every answer, and upper-cases answers' bodies.
    #[derive(Debug)]
    struct Marking<T>(T);
    impl<T: Transport> Transport for Marking<T> {
        fn send(
            &self,
            mut request: Request<'_>,
            timeouts: Timeouts,
        ) -> Result<Answer, TransportError> {
            request
                .headers_mut()
                .insert("x-wrapped", HeaderValue::from_static("yes"));
            let (status, mut headers, mut body) = self.0.send(request, timeouts)?.into_parts();
            headers.insert("x-unwrapped", HeaderValue::from_static("yes"));
            let mut text = Vec::new();
            body.read_to_end(&mut text)?;
            text.make_ascii_uppercase();
            Ok(Answer::new(status, headers, io::Cursor::new(text)))
        }

        fn base_url(&self) -> Cow<'_, str> {
            self.0.base_url()
        }
    }
    let fake = Fake::new([
        Then::Answer(200, Vec::new(), b"bytes".to_vec()),
        Then::Answer(200, Vec::new(), b"more".to_vec()),
    ]);
    let store = MemorySessionStore::new();
    let marking = Arc::new(Marking(Arc::clone(&fake)));
    let client = Client::with_transport(&config(), Arc::clone(&marking), store).unwrap();
    assert_eq!(client.file("/uploads/a.txt").unwrap(), b"BYTES");
    let [sent] = <[Sent; 1]>::try_from(fake.sent()).unwrap();
    assert_eq!(sent.headers["x-wrapped"], "yes");
    assert!(!sent.headers.contains_key("authorization"), "signed out");

    let request = Request::new(Method::GET, "/uploads/b.txt".parse().unwrap());
    let mut answer = marking.send(request, Timeouts::default()).unwrap();
    assert_eq!(answer.headers()["x-unwrapped"], "yes");
    let mut text = String::new();
    answer.body_mut().read_to_string(&mut text).unwrap();
    assert_eq!(text, "MORE");
}

/// Sends a request again, once, when the first attempt sent nothing, as the trait's contract
/// says a transport may.
#[derive(Debug)]
struct Retrying<T>(T);

impl<T: Transport> Transport for Retrying<T> {
    fn send(&self, request: Request<'_>, timeouts: Timeouts) -> Result<Answer, TransportError> {
        let Some(copy) = request.try_clone() else {
            return self.0.send(request, timeouts);
        };
        match self.0.send(copy, timeouts) {
            Err(error) if error.kind() == TransportErrorKind::NotSent => {
                self.0.send(request, timeouts)
            }
            sent => sent,
        }
    }

    fn base_url(&self) -> Cow<'_, str> {
        self.0.base_url()
    }
}

fn not_sent() -> Then {
    Then::Fail(TransportError::new("refused").with_kind(TransportErrorKind::NotSent))
}

#[test]
fn a_request_that_sent_nothing_may_go_again_whole() {
    let talk: TalkRequest = serde_json::from_slice(&fixture("talk_request.json")).unwrap();
    let reply: Value = serde_json::from_slice(&fixture("talk_reply.json")).unwrap();
    let fake = Fake::new([not_sent(), json_answer(200, &reply)]);
    let store = MemorySessionStore::new();
    let client = Client::with_transport(&config(), Retrying(Arc::clone(&fake)), store).unwrap();
    assert!(client.talk(&talk).unwrap().started);
    let [first, again] = <[Sent; 2]>::try_from(fake.sent()).unwrap();
    assert_eq!(first.path, again.path);
    assert_eq!(first.headers, again.headers);
    assert_eq!(first.body, again.body);
    assert_eq!(again.body, serde_json::to_vec(&talk).unwrap());
}

#[test]
fn a_streamed_request_goes_once_and_its_failure_back_to_the_caller() {
    let reply: Value = serde_json::from_slice(&fixture("upload_reply.json")).unwrap();
    let fake = Fake::new([not_sent(), json_answer(200, &reply)]);
    let store = MemorySessionStore::new();
    let client = Client::with_transport(&config(), Retrying(Arc::clone(&fake)), store).unwrap();
    let upload = Upload::bytes("a.png", vec![1, 2, 3]);
    let error = client
        .upload(&upload, |_| ControlFlow::Continue(()))
        .unwrap_err();
    assert!(matches!(error, Error::Network(_)), "{error}");
    assert_eq!(fake.sent().len(), 1, "sent once");
}

#[test]
fn guided_engine_setup_and_lite_token_round_trip() {
    let job = json!({
        "jobId": "es-1",
        "machine": "workstation",
        "deviceLabel": "Workstation",
        "engine": "acp",
        "state": "sign_in",
        "steps": [{ "id": "check", "title": "Checking Workstation", "state": "done" }],
        "signInUrl": "https://example.com/sign-in",
        "startedAt": "2026-12-09T10:00:00Z"
    });
    let fake = Fake::new([
        json_answer(200, &job),
        json_answer(200, &job),
        json_answer(200, &json!({ "signedIn": true })),
        json_answer(
            409,
            &json!({ "error": "A setup is already running on Workstation" }),
        ),
    ]);
    let client = client(&fake);
    let started = client
        .start_engine_setup(
            "workstation",
            opensecond_api::engine_setup::SetupEngine::Acp,
        )
        .unwrap();
    assert_eq!(started.job_id, "es-1");
    let again = client.engine_setup_job("workstation", "es-1").unwrap();
    assert_eq!(
        again.state,
        opensecond_api::engine_setup::EngineSetupState::SignIn
    );
    assert_eq!(
        again.sign_in_url.as_deref(),
        Some("https://example.com/sign-in")
    );
    assert!(client.set_lite_token(Some("tok")).unwrap());

    let view = json!({
        "mode": "ember_lite", "inEffect": "off", "hint": "Sign in to use Ember Lite",
        "liteUrl": "https://lite.example/v1/chat/completions", "signedIn": false,
        "localReady": false, "customKeySaved": false, "setByServer": false
    });
    let ai = Fake::new([
        json_answer(200, &view),
        json_answer(
            200,
            &json!({ "ok": true, "mode": "ember_lite", "message": "fine" }),
        ),
    ]);
    let ai_client = self::client(&ai);
    let got = ai_client.builtin_ai().unwrap();
    assert_eq!(
        got.in_effect,
        opensecond_api::builtin_ai::BuiltinAiMode::Off
    );
    assert!(ai_client.test_builtin_ai(None).unwrap().ok);
    let busy = client
        .start_engine_setup(
            "workstation",
            opensecond_api::engine_setup::SetupEngine::Claude,
        )
        .unwrap_err();
    assert!(matches!(busy, Error::Status { status: 409, .. }));
}

#[test]
fn room_target_and_message_trace_routes_round_trip() {
    let page = json!({
        "room": 2,
        "target": { "machine": "workstation", "cwd": "~/api", "worktree": true },
        "current": {
            "label": "workstation · api",
            "machine": "workstation",
            "folder": "~/api",
            "online": true,
            "own": true
        },
        "pinnable": true,
        "huts": [{ "machine": "workstation", "label": "Workstation", "online": true, "acp": false }],
        "unavailable": [{
            "model": "codex",
            "why": "Gemini isn't set up on Workstation yet",
            "missingEngine": "acp",
            "machine": "workstation",
            "deviceLabel": "Workstation",
            "canAutoSetup": true,
            "fallbackMachine": "home-pc",
            "fallbackLabel": "Home PC"
        }]
    });
    let trace = json!({
        "message": 42,
        "summary": { "steps": 2, "files": 1, "added": 3, "removed": 1, "commands": 1 },
        "steps": [
            { "id": "s1", "kind": "tool", "label": "Editing lib.rs", "status": "done" }
        ]
    });
    let fake = Fake::new([
        json_answer(200, &page),
        json_answer(200, &page),
        json_answer(200, &trace),
        json_answer(404, &json!({ "error": "trace not found" })),
    ]);
    let client = client(&fake);

    let got_page = client.room_target(RoomId::new(2)).unwrap();
    assert_eq!(got_page.current.label, "workstation · api");
    assert_eq!(got_page.unavailable.len(), 1);
    assert!(got_page.unavailable[0].can_auto_setup);
    assert_eq!(
        got_page.unavailable[0].fallback_label.as_deref(),
        Some("Home PC")
    );

    let change = opensecond_api::room_target::RoomTargetChange {
        target: Some(opensecond_api::room_target::RoomTarget::Pinned(
            opensecond_api::room_target::PinnedTarget {
                machine: "workstation".into(),
                cwd: "~/api".to_owned(),
                worktree: true,
            },
        )),
        server_once: false,
    };
    let updated = client.set_room_target(RoomId::new(2), &change).unwrap();
    assert!(updated.current.own);

    let fetched_trace = client
        .message_trace(opensecond_api::ids::MessageId::new(42))
        .unwrap();
    assert_eq!(fetched_trace.summary.steps, 2);
    assert_eq!(fetched_trace.summary.added, 3);

    let missing = client
        .message_trace(opensecond_api::ids::MessageId::new(99))
        .unwrap_err();
    assert!(matches!(missing, Error::Status { status: 404, .. }));

    let [req_target, send_target, req_trace, _] = <[Sent; 4]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&req_target.method, req_target.path.as_str()),
        (&Method::GET, "/api/rooms/2/target")
    );
    assert_eq!(
        (&send_target.method, send_target.path.as_str()),
        (&Method::POST, "/api/rooms/2/target")
    );
    let sent_change: Value = serde_json::from_slice(&send_target.body).unwrap();
    assert_eq!(
        sent_change,
        json!({ "target": { "machine": "workstation", "cwd": "~/api", "worktree": true } })
    );
    assert_eq!(
        (&req_trace.method, req_trace.path.as_str()),
        (&Method::GET, "/api/messages/42/trace")
    );
}

#[test]
fn provider_preferences_route_round_trip() {
    use opensecond_api::providers::picker::{ModelKey, ProviderPreferences};

    let prefs_body = json!({
        "favorites": [{ "instanceId": "personal", "model": "claude-sonnet-4-6" }],
        "modelOrder": { "personal": ["claude-opus-4-6", "claude-sonnet-4-6"] },
        "hiddenModels": [{ "instanceId": "work", "model": "claude-haiku-4-5" }]
    });
    let fake = Fake::new([json_answer(200, &prefs_body), json_answer(200, &prefs_body)]);
    let client = client(&fake);

    let prefs = client.provider_preferences().unwrap();
    assert_eq!(prefs.favorites.len(), 1);
    let saved_prefs = client
        .save_provider_preferences(&ProviderPreferences {
            favorites: vec![ModelKey {
                instance_id: "personal".to_owned(),
                model: "claude-sonnet-4-6".to_owned(),
            }],
            ..ProviderPreferences::default()
        })
        .unwrap();
    assert_eq!(saved_prefs.hidden_models.len(), 1);

    let sent = fake.sent();
    assert_eq!(
        (&sent[0].method, sent[0].path.as_str()),
        (&Method::GET, "/api/providers/preferences")
    );
    assert_eq!(
        (&sent[1].method, sent[1].path.as_str()),
        (&Method::PUT, "/api/providers/preferences")
    );
}

#[test]
fn pools_routes_round_trip() {
    use opensecond_api::pools::{PoolMemberWrite, PoolWrite};
    use opensecond_api::providers::ProviderDriver;

    let pool_view = json!({
        "id": "server-claude",
        "label": "Server Claude",
        "continuationFamily": "claude",
        "driver": "claude",
        "device": "server",
        "enabled": true,
        "defaultCooldownSecs": 3600,
        "relinkOnFailover": true,
        "members": [],
        "updatedAt": "2026-06-01T12:00:00Z"
    });
    let pools_page = json!({ "pools": [pool_view], "unreachable": [] });

    let fake = Fake::new([
        json_answer(200, &pools_page),
        json_answer(201, &pool_view),
        json_answer(200, &pool_view),
        json_answer(200, &pool_view),
        Then::Answer(204, Vec::new(), Vec::new()),
    ]);
    let client = client(&fake);

    assert_eq!(client.pools().unwrap().pools.len(), 1);
    let write = PoolWrite {
        id: Some("server-claude".to_owned()),
        label: "Server Claude".to_owned(),
        continuation_family: "claude".to_owned(),
        driver: ProviderDriver::Claude,
        device: Some("server".to_owned()),
        groups: Vec::new(),
        groups_only: false,
        enabled: true,
        default_cooldown_secs: Some(3600),
        relink_on_failover: Some(true),
        members: vec![PoolMemberWrite {
            instance_id: "personal".to_owned(),
            device: "server".to_owned(),
            order: 0,
            groups: Vec::new(),
            groups_only: false,
            opt_in: false,
            enabled: true,
        }],
    };
    assert_eq!(client.create_pool(&write).unwrap().id, "server-claude");
    assert_eq!(client.pool("server-claude").unwrap().id, "server-claude");
    assert_eq!(
        client.update_pool("server-claude", &write).unwrap().id,
        "server-claude"
    );
    client.delete_pool("server-claude").unwrap();

    let sent = fake.sent();
    assert_eq!(
        (&sent[0].method, sent[0].path.as_str()),
        (&Method::GET, "/api/pools")
    );
    assert_eq!(
        (&sent[1].method, sent[1].path.as_str()),
        (&Method::POST, "/api/pools")
    );
    assert_eq!(
        (&sent[2].method, sent[2].path.as_str()),
        (&Method::GET, "/api/pools/server-claude")
    );
    assert_eq!(
        (&sent[3].method, sent[3].path.as_str()),
        (&Method::PUT, "/api/pools/server-claude")
    );
    assert_eq!(
        (&sent[4].method, sent[4].path.as_str()),
        (&Method::DELETE, "/api/pools/server-claude")
    );
}

#[test]
fn failover_history_route_round_trip() {
    use opensecond_api::pools::{ContinuationOutcome, FailoverHistoryQuery};

    let history_page = json!({
        "events": [{
            "id": 9,
            "at": "2026-06-01T12:05:00Z",
            "poolId": "server-claude",
            "continuationFamily": "claude",
            "driver": "claude",
            "device": "server",
            "fromInstance": "personal",
            "fromLabel": "Personal",
            "toInstance": "work",
            "toLabel": "Work",
            "reason": "hit limit",
            "outcome": "relinked"
        }],
        "hasMore": false
    });
    let fake = Fake::new([json_answer(200, &history_page)]);
    let client = client(&fake);

    let history = client
        .failover_history(&FailoverHistoryQuery {
            pool: Some("server-claude".to_owned()),
            limit: Some(10),
            ..FailoverHistoryQuery::default()
        })
        .unwrap();
    assert_eq!(history.events.len(), 1);
    assert_eq!(history.events[0].outcome, ContinuationOutcome::Relinked);

    let sent = fake.sent();
    assert_eq!(
        (&sent[0].method, sent[0].path.as_str()),
        (
            &Method::GET,
            "/api/pools/failover-history?pool=server-claude&limit=10"
        )
    );
}

#[test]
fn task_thread_branch_and_steer_round_trip() {
    let branch_reply = json!({
        "ok": true,
        "task": 42,
        "key": "T-42",
        "room": 15,
        "parent": 2,
        "anchor": 108,
        "thread": {
            "room": 15,
            "task": 42,
            "key": "T-42",
            "title": "Fix lock",
            "status": "working",
            "live": "running",
            "replies": 0
        }
    });
    let steer_reply = json!({
        "ok": true,
        "room": 15,
        "task": 42,
        "message": 201,
        "to": "worker",
        "queued": true
    });
    let fake = Fake::new([
        json_answer(200, &branch_reply),
        json_answer(200, &steer_reply),
    ]);
    let client = client(&fake);

    let branched = client
        .branch_message(
            opensecond_api::ids::MessageId::new(108),
            &opensecond_api::task_thread::BranchTaskRequest {
                title: Some("Fix lock".to_owned()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(branched.room, RoomId::new(15));

    let steered = client
        .steer_thread(
            RoomId::new(15),
            &opensecond_api::task_thread::ThreadSteerRequest {
                text: "Check timeout".to_owned(),
                files: Vec::new(),
                reply_to: None,
                reply_quote: None,
                quotes: Vec::new(),
            },
        )
        .unwrap();
    assert!(steered.queued);

    let [req_branch, req_steer] = <[Sent; 2]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&req_branch.method, req_branch.path.as_str()),
        (&Method::POST, "/api/messages/108/branch")
    );
    assert_eq!(
        (&req_steer.method, req_steer.path.as_str()),
        (&Method::POST, "/api/rooms/15/steer")
    );
}

#[test]
fn track_session_round_trip_and_refusal() {
    let track_reply = json!({
        "ok": true,
        "task": 51,
        "key": "T-51",
        "room": 19,
        "parent": 2,
        "anchor": 144,
        "session": "r-a1b2",
        "thread": {
            "room": 19,
            "task": 51,
            "key": "T-51",
            "title": "Audit locks",
            "status": "working",
            "live": "running",
            "replies": 1
        }
    });
    let fake = Fake::new([
        json_answer(200, &track_reply),
        json_answer(400, &json!({ "error": "Already tracked" })),
    ]);
    let client = client(&fake);

    let tracked = client
        .track_session(
            &"r-a1b2".into(),
            &opensecond_api::task_thread::TrackSessionRequest {
                room: RoomId::new(2),
                title: None,
            },
        )
        .unwrap();
    assert_eq!(tracked.session.as_str(), "r-a1b2");

    let double_track = client
        .track_session(
            &"r-a1b2".into(),
            &opensecond_api::task_thread::TrackSessionRequest {
                room: RoomId::new(2),
                title: None,
            },
        )
        .unwrap_err();
    assert!(matches!(double_track, Error::Status { status: 400, .. }));

    let [req_track, _] = <[Sent; 2]>::try_from(fake.sent()).unwrap();
    assert_eq!(
        (&req_track.method, req_track.path.as_str()),
        (&Method::POST, "/api/runner/sessions/r-a1b2/track")
    );
}

#[test]
#[expect(
    clippy::too_many_lines,
    reason = "covers card GET/PUT, links GET/POST/DELETE, and refusal in one sequence"
)]
fn node_card_and_links_round_trip_and_refusal() {
    let card_resp = json!({
        "room": 2,
        "card": {
            "room": 2,
            "summary": "Goal: ship contract\nState: tests green",
            "updatedAt": "2026-11-30T08:00:00Z"
        }
    });
    let saved_card = json!({
        "room": 2,
        "summary": "Updated summary",
        "updatedAt": "2026-11-30T08:05:00Z"
    });
    let links_resp = json!({
        "room": 2,
        "links": [
            {
                "id": 9,
                "from": 2,
                "to": 4,
                "peer": 4,
                "peerName": "Backend",
                "peerTask": 12,
                "kind": "depends_on",
                "direction": "outgoing",
                "note": "Needs API spec",
                "createdAt": "2026-11-30T08:01:00Z",
                "updatedAt": "2026-11-30T08:01:00Z"
            }
        ]
    });
    let set_link_reply = json!({
        "ok": true,
        "link": links_resp["links"][0]
    });
    let drop_link_reply = json!({ "ok": true });
    let fake = Fake::new([
        json_answer(200, &card_resp),
        json_answer(200, &saved_card),
        json_answer(200, &links_resp),
        json_answer(200, &set_link_reply),
        json_answer(200, &drop_link_reply),
        json_answer(400, &json!({ "error": "Cycle refused" })),
    ]);
    let client = client(&fake);
    let room = RoomId::new(2);

    let got_card = client.room_card(room).unwrap();
    assert_eq!(got_card.room, room);
    assert_eq!(
        got_card.card.as_ref().map(|c| c.summary.as_str()),
        Some("Goal: ship contract\nState: tests green")
    );

    let put_card = client
        .set_room_card(
            room,
            &opensecond_api::node::SetNodeCardRequest {
                summary: "Updated summary".to_owned(),
            },
        )
        .unwrap();
    assert_eq!(put_card.summary, "Updated summary");

    let got_links = client.room_links(room).unwrap();
    assert_eq!(got_links.links.len(), 1);
    assert_eq!(got_links.links[0].peer_name, "Backend");

    let created = client
        .set_room_link(
            room,
            &opensecond_api::node::SetNodeLinkRequest {
                to: RoomId::new(4),
                kind: opensecond_api::node::LinkKind::DependsOn,
                note: Some("Needs API spec".to_owned()),
            },
        )
        .unwrap();
    assert!(created.ok);

    let dropped = client.drop_room_link(room, 9).unwrap();
    assert!(dropped.ok);

    let refused = client
        .set_room_link(
            room,
            &opensecond_api::node::SetNodeLinkRequest {
                to: RoomId::new(2),
                kind: opensecond_api::node::LinkKind::DependsOn,
                note: None,
            },
        )
        .unwrap_err();
    assert!(matches!(refused, Error::Status { status: 400, .. }));

    let sent = fake.sent();
    let pairs: Vec<_> = sent.iter().map(|s| (&s.method, s.path.as_str())).collect();
    assert_eq!(
        pairs,
        vec![
            (&Method::GET, "/api/rooms/2/card"),
            (&Method::PUT, "/api/rooms/2/card"),
            (&Method::GET, "/api/rooms/2/links"),
            (&Method::POST, "/api/rooms/2/links"),
            (&Method::DELETE, "/api/rooms/2/links/9"),
            (&Method::POST, "/api/rooms/2/links"),
        ]
    );
}
