//! A restart never loses a turn of the person's: on shutdown the running turns finish while
//! the server still answers, what is said meanwhile and what a stop cuts off is marked, and the
//! next start answers it once, as if it had just been said.
#![expect(
    clippy::unwrap_used,
    reason = "test helpers: a failure fails the test that called them"
)]

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use opensecond_core::message::HistoryQuery;
use opensecond_core::{MessageId, RoomId};
use opensecond_db::TurnMark;
use opensecond_server::services::talk::Said;
use serde_json::json;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use crate::common::{REQUEST_TIMEOUT, TestApp};
use crate::fake_cli::{FakeCli, KILLED, agent, config, init, is_request, is_user, result, until};

/// The note a failed turn leaves in the chat.
const FAILED: &str = "Something went wrong while answering. Try again.";

/// `app` served on a socket of its own until the sender is used, draining for up to `drain`.
struct Served {
    address: SocketAddr,
    stop: oneshot::Sender<()>,
    server: JoinHandle<std::io::Result<()>>,
}

async fn serve(app: &TestApp, drain: Duration) -> Served {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (stop, stopped) = oneshot::channel::<()>();
    let server = tokio::spawn(opensecond_server::run(
        listener,
        app.state.clone(),
        REQUEST_TIMEOUT,
        opensecond_server::Stopping {
            drain,
            grace: Duration::from_secs(5),
        },
        async {
            stopped.await.ok();
        },
    ));
    Served {
        address,
        stop,
        server,
    }
}

/// The texts of `room`'s chat, oldest first.
async fn chat(app: &TestApp, room: RoomId) -> Vec<String> {
    app.state
        .state()
        .state(room)
        .await
        .unwrap()
        .chat
        .into_iter()
        .map(|line| line.text)
        .collect()
}

/// The marks of the turns answering `ids`, for those that have one.
async fn marks(app: &TestApp, ids: &[MessageId]) -> BTreeMap<MessageId, TurnMark> {
    let db = opensecond_db::Database::connect(&app.url).await.unwrap();
    db.messages().turn_marks(ids).await.unwrap()
}

/// Says `text` in Main: the message's id.
async fn say(app: &TestApp, text: &str) -> MessageId {
    app.state
        .talk()
        .talk(RoomId::MAIN, text.to_owned(), None)
        .await
        .unwrap()
        .message()
        .unwrap()
        .id
}

/// A CLI that answers every message with `Echo: <text>`.
fn echoing() -> Arc<FakeCli> {
    FakeCli::new(|_, line| {
        if !is_user(line) {
            return Vec::new();
        }
        let said = line["message"]["content"].as_str().unwrap_or_default();
        vec![init("s-1"), result(&format!("Echo: {said}"))]
    })
}

/// A CLI that starts on every message and never answers by itself; asked to stop, it ends the
/// turn without a word, as the real one does.
fn working() -> Arc<FakeCli> {
    FakeCli::new(|_, line| {
        if is_user(line) {
            vec![init("s-1")]
        } else if is_request(line, "interrupt") {
            vec![result("")]
        } else {
            Vec::new()
        }
    })
}

#[tokio::test]
async fn a_running_turn_finishes_while_the_server_drains_and_what_is_said_meanwhile_comes_after() {
    let app = TestApp::new().await;
    app.assistant.answers(&["Thinking"], Some("Done."));
    app.assistant.hold();
    let served = serve(&app, Duration::from_secs(30)).await;
    let first = say(&app, "first").await;
    until(|| !app.assistant.turns().is_empty()).await;

    served.stop.send(()).unwrap();
    until(|| app.state.talk().is_draining()).await;
    assert!(
        !app.assistant.turns()[0].stopping.is_cancelled(),
        "draining does not hurry the running turn"
    );
    // The server still answers while it drains, and keeps what is said for the restart.
    let session = app.sign_in().await;
    let answer = crate::common::http_client()
        .post(format!("http://{}/api/talk", served.address))
        .bearer_auth(session.tokens.access.as_str())
        .header("content-type", "application/json")
        .body(json!({ "text": "second" }).to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), reqwest::StatusCode::OK);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        !served.server.is_finished(),
        "the running turn is waited for"
    );

    app.assistant.release();
    tokio::time::timeout(Duration::from_secs(5), served.server)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(chat(&app, RoomId::MAIN).await, ["first", "second", "Done."]);
    assert_eq!(
        app.assistant.turns().len(),
        1,
        "no turn started while draining"
    );
    let db = opensecond_db::Database::connect(&app.url).await.unwrap();
    let page = db
        .messages()
        .page(RoomId::MAIN, HistoryQuery::default())
        .await
        .unwrap();
    let second = page[1].id;
    assert_eq!(
        marks(&app, &[first, second]).await,
        BTreeMap::from([(second, TurnMark::Interrupted)]),
        "the first was answered; the second waits for the restart"
    );

    let app = app.restart().await;
    app.assistant.answers(&[], Some("Later."));
    assert_eq!(app.state.talk().replay().await.unwrap(), 1);
    app.settle().await;
    assert_eq!(
        chat(&app, RoomId::MAIN).await,
        ["first", "second", "Done.", "Later."]
    );
    let turns = app.assistant.turns();
    assert_eq!(turns.len(), 1);
    assert_eq!(turns[0].said.id, second);
    assert_eq!(turns[0].prompt, "second", "as if it had just been said");
    assert!(turns[0].from_owner);
    assert_eq!(
        marks(&app, &[second]).await,
        BTreeMap::from([(second, TurnMark::Replayed)])
    );
    assert_eq!(app.state.talk().replay().await.unwrap(), 0, "only once");
}

#[tokio::test]
async fn a_cli_stopped_together_with_the_server_cuts_its_turn_off_and_the_restart_answers_it() {
    let cli = working();
    let app = TestApp::with_agent(agent(&cli, config(&[]))).await;
    let said = say(&app, "build it").await;
    until(|| cli.said().len() == 1).await;
    // A service manager signals the server and its processes at once: here the CLI's end is
    // seen first, the shutdown a moment later.
    cli.kill(0);
    tokio::time::sleep(Duration::from_millis(100)).await;
    let talk = app.state.talk();
    talk.drain();
    assert!(talk.drained(Duration::from_secs(5)).await);
    assert_eq!(
        chat(&app, RoomId::MAIN).await,
        ["build it"],
        "no failure note: the turn was cut off, not failed"
    );
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Interrupted)])
    );

    let echo = echoing();
    let app = app.restart_with_agent(agent(&echo, config(&[]))).await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 1);
    app.settle().await;
    assert_eq!(
        chat(&app, RoomId::MAIN).await,
        ["build it", "Echo: build it"]
    );
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    assert_eq!(echo.said(), ["build it"], "answered again exactly once");
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Replayed)])
    );
}

#[tokio::test]
async fn a_replay_cut_off_again_ends_with_the_failure_note_and_is_never_sent_a_third_time() {
    let cli = working();
    let app = TestApp::with_agent(agent(&cli, config(&[]))).await;
    let said = say(&app, "hello").await;
    until(|| cli.said().len() == 1).await;
    app.state.talk().drain();
    cli.kill(0);
    assert!(app.state.talk().drained(Duration::from_secs(5)).await);

    // The replay is cut off by the next shutdown too.
    let again = working();
    let app = app.restart_with_agent(agent(&again, config(&[]))).await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 1);
    until(|| again.said().len() == 1).await;
    app.state.talk().drain();
    again.kill(0);
    assert!(app.state.talk().drained(Duration::from_secs(5)).await);
    assert_eq!(chat(&app, RoomId::MAIN).await, ["hello"]);

    let echo = echoing();
    let app = app.restart_with_agent(agent(&echo, config(&[]))).await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    app.settle().await;
    assert!(echo.said().is_empty(), "not sent a third time");
    assert_eq!(chat(&app, RoomId::MAIN).await, ["hello", FAILED]);
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Replayed)])
    );
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    assert_eq!(chat(&app, RoomId::MAIN).await, ["hello", FAILED]);
}

#[tokio::test]
async fn the_drain_waits_no_longer_than_its_cap_and_the_turn_it_cut_off_is_answered_after() {
    let cli = working();
    let app = TestApp::with_agent(agent(&cli, config(&[]))).await;
    let cap = Duration::from_millis(300);
    let served = serve(&app, cap).await;
    let said = say(&app, "long job").await;
    until(|| cli.said().len() == 1).await;

    let stopped = tokio::time::Instant::now();
    served.stop.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(5), served.server)
        .await
        .expect("the server stops soon after the cap")
        .unwrap()
        .unwrap();
    assert!(stopped.elapsed() >= cap, "not before the cap");
    assert!(
        cli.lines()
            .iter()
            .any(|(_, line)| is_request(line, "interrupt")),
        "the turn was told to stop at the cap"
    );
    assert_eq!(chat(&app, RoomId::MAIN).await, ["long job"]);
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Interrupted)])
    );

    let echo = echoing();
    let app = app.restart_with_agent(agent(&echo, config(&[]))).await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 1);
    app.settle().await;
    assert_eq!(
        chat(&app, RoomId::MAIN).await,
        ["long job", "Echo: long job"]
    );
}

#[tokio::test]
async fn a_message_a_crash_left_unanswered_is_answered_at_the_next_start() {
    let app = TestApp::new().await;
    app.assistant.answers(&["Thinking"], Some("Never sent."));
    app.assistant.hold();
    let said = say(&app, "are you there").await;
    until(|| !app.assistant.turns().is_empty()).await;
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Waiting)])
    );

    // No shutdown: the process is gone with the turn in the middle.
    let app = app.restart().await;
    app.assistant.answers(&[], Some("Yes."));
    assert_eq!(app.state.talk().replay().await.unwrap(), 1);
    app.settle().await;
    assert_eq!(chat(&app, RoomId::MAIN).await, ["are you there", "Yes."]);
}

#[tokio::test]
async fn a_mark_older_than_the_replay_window_is_settled_without_an_answer() {
    let app = TestApp::new().await;
    app.assistant.answers(&["Thinking"], Some("Never sent."));
    app.assistant.hold();
    let said = say(&app, "are you there").await;
    until(|| !app.assistant.turns().is_empty()).await;

    // The process is gone with the turn in the middle, and comes back much later.
    let app = app.restart().await;
    app.clock.advance(jiff::SignedDuration::from_hours(2));
    app.assistant.answers(&[], Some("Yes."));
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    app.settle().await;
    assert_eq!(chat(&app, RoomId::MAIN).await, ["are you there"]);
    assert_eq!(
        marks(&app, &[said]).await,
        BTreeMap::from([(said, TurnMark::Replayed)])
    );
}

#[tokio::test]
async fn a_cli_stopped_by_a_signal_with_no_shutdown_still_fails_its_turn() {
    let cli = FakeCli::new(|_, line| {
        if is_user(line) {
            vec![init("s-1"), KILLED.to_owned()]
        } else {
            Vec::new()
        }
    });
    let app = TestApp::with_agent(agent(&cli, config(&[]))).await;
    let said = say(&app, "hello").await;
    app.settle().await;
    assert_eq!(chat(&app, RoomId::MAIN).await, ["hello", FAILED]);
    assert!(marks(&app, &[said]).await.is_empty(), "settled");
}

#[tokio::test]
async fn an_answered_turn_leaves_no_mark_and_nothing_to_replay() {
    let echo = echoing();
    let app = TestApp::with_agent(agent(&echo, config(&[]))).await;
    let said = say(&app, "hi").await;
    app.settle().await;
    assert!(marks(&app, &[said]).await.is_empty());
    let echo_again = echoing();
    let app = app
        .restart_with_agent(agent(&echo_again, config(&[])))
        .await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    assert_eq!(echo_again.said(), Vec::<String>::new());
}

#[tokio::test]
async fn every_turn_that_ends_without_a_shutdown_leaves_no_mark_and_nothing_to_replay() {
    let app = TestApp::new().await;
    let talk = app.state.talk();
    let mut said = Vec::new();
    app.assistant.answers(&[], Some("Hi."));
    said.push(say(&app, "answered").await);
    app.settle().await;
    let quoted = said[0];
    said.push(
        talk.talk(RoomId::MAIN, "in reply".to_owned(), Some(quoted))
            .await
            .unwrap()
            .message()
            .unwrap()
            .id,
    );
    app.settle().await;
    app.assistant.answers(&[], Some("NO_REPLY"));
    said.push(say(&app, "nothing to say").await);
    app.settle().await;
    app.assistant.answers(&[], None);
    said.push(say(&app, "no reply").await);
    app.settle().await;
    app.assistant.fails();
    said.push(say(&app, "fails").await);
    app.settle().await;
    app.assistant.answers(&[], Some("Never."));
    app.assistant.panics();
    said.push(say(&app, "panics").await);
    app.settle().await;
    assert!(marks(&app, &said).await.is_empty(), "every turn settled");

    let app = app.restart().await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    app.settle().await;
    assert!(
        app.assistant.turns().is_empty(),
        "nothing old is sent again"
    );
}

#[tokio::test]
async fn a_turn_the_owner_stops_leaves_no_mark() {
    let cli = working();
    let app = TestApp::with_agent(agent(&cli, config(&[]))).await;
    let said = say(&app, "long job").await;
    until(|| cli.said().len() == 1).await;
    app.state.talk().interrupt(RoomId::MAIN).await.unwrap();
    app.settle().await;
    assert!(marks(&app, &[said]).await.is_empty());

    let echo = echoing();
    let app = app.restart_with_agent(agent(&echo, config(&[]))).await;
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    app.settle().await;
    assert_eq!(
        echo.said(),
        Vec::<String>::new(),
        "nothing old is sent again"
    );
}

#[tokio::test]
async fn messages_queued_when_the_drain_starts_are_answered_in_turn_after_the_restart() {
    let app = TestApp::new().await;
    app.assistant.answers(&["Thinking"], Some("Done."));
    app.assistant.hold();
    let first = say(&app, "first").await;
    until(|| !app.assistant.turns().is_empty()).await;
    let talk = app.state.talk();
    for text in ["second", "third"] {
        assert!(matches!(
            talk.talk(RoomId::MAIN, text.to_owned(), None)
                .await
                .unwrap(),
            Said::Queued(_)
        ));
    }
    talk.drain();
    app.assistant.release();
    assert!(talk.drained(Duration::from_secs(5)).await);
    assert_eq!(app.assistant.turns().len(), 1, "the waiting turns gave up");
    assert!(marks(&app, &[first]).await.is_empty());
    assert_eq!(chat(&app, RoomId::MAIN).await, ["first", "Done."]);

    let app = app.restart().await;
    app.assistant.answers(&[], Some("Got it."));
    assert_eq!(app.state.talk().replay().await.unwrap(), 0);
    assert_eq!(app.state.talk().resume_held().await.unwrap(), 2);
    app.settle().await;
    let prompts: Vec<String> = app
        .assistant
        .turns()
        .into_iter()
        .map(|turn| turn.prompt)
        .collect();
    assert_eq!(
        prompts,
        ["second", "third"],
        "each in its own turn, in order"
    );
    assert_eq!(
        chat(&app, RoomId::MAIN).await,
        ["first", "Done.", "second", "Got it.", "third", "Got it."]
    );
    let db = opensecond_db::Database::connect(&app.url).await.unwrap();
    assert_eq!(db.queued_messages().all().await.unwrap().len(), 0);
}
