//! The ember's model (`/api/ember/model`), with scripted agents in place of the real ones: a
//! room's model picks the agent (Claude's CLI, or the ACP agent for Gemini), a switch is noted
//! in the room, the ACP session gets the agent CLI's system prompt and the server's MCP endpoint
//! with the room's token over the protocol, the reply is the last text it wrote, and a turn it
//! can't take goes to another model, the room told why.
#![expect(clippy::unwrap_used, reason = "a test: a failure here fails it")]

use std::sync::Arc;

use emberhut_api::ember_model::Provider;
use emberhut_api::mcp::SERVER_NAME;
use emberhut_api::paths;
use emberhut_core::RoomId;
use emberhut_db::Database;
use emberhut_server::services::acp::engine::EngineSwitch;
use emberhut_server::services::acp::{AcpAssistant, AcpConfig};
use emberhut_server::services::claude::ClaudeAssistant;
use emberhut_server::services::ember_model::{Catalog, EmberModels};
use emberhut_server::services::talk::Assistant;
use serde_json::{Value, json};

use crate::common::{Call, TestApp};
use crate::fake_cli::{FakeCli, config, init, is_user, result};
use emberhut_core::session::Session;

/// A CLI that answers every message with `CLI: <text>`.
fn cli() -> Arc<FakeCli> {
    FakeCli::new(|_, line| {
        if !is_user(line) {
            return Vec::new();
        }
        let said = line["message"]["content"].as_str().unwrap_or_default();
        vec![init("s-1"), result(&format!("CLI: {said}"))]
    })
}

/// An ACP agent that answers a prompt with a note, a tool call and `ACP: <text>`; its new
/// session is `a-1`. `refuse`: the method it refuses.
fn acp(refuse: Option<&'static str>) -> Arc<FakeCli> {
    FakeCli::new(move |_, line| {
        let id = line["id"].clone();
        let method = line["method"].as_str().unwrap_or_default();
        if Some(method) == refuse {
            return vec![
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000,
                "message": "not today" } })
                .to_string(),
            ];
        }
        let done =
            |result: Value| json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string();
        let update = |update: Value| {
            json!({ "jsonrpc": "2.0", "method": "session/update",
                "params": { "sessionId": "a-1", "update": update } })
            .to_string()
        };
        match method {
            "initialize" => vec![done(json!({ "protocolVersion": 1 }))],
            "session/new" => vec![done(json!({ "sessionId": "a-1" }))],
            "session/resume" | "session/set_model" => vec![done(json!({}))],
            "session/prompt" => {
                let said = line["params"]["prompt"][0]["text"]
                    .as_str()
                    .unwrap_or_default();
                vec![
                    update(json!({ "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": "Let me look." } })),
                    update(json!({ "sessionUpdate": "tool_call", "toolCallId": "c-1",
                        "name": "mcp_emberhut_tasks", "rawInput": {}, "status": "in_progress" })),
                    update(json!({ "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": "ACP: " } })),
                    update(json!({ "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": said } })),
                    done(json!({ "stopReason": "end_turn" })),
                ]
            }
            _ => Vec::new(),
        }
    })
}

/// The engine switch over `cli` and `acp`: Claude's `a-model` (the default) and `b-model`,
/// and Gemini Neon (`a-neon`) on the ACP agent.
async fn app_on(cli: &Arc<FakeCli>, acp: &Arc<FakeCli>) -> TestApp {
    let made: Arc<std::sync::Mutex<Option<EmberModels>>> = Arc::default();
    let kept = Arc::clone(&made);
    let agent = switch(cli, acp, made);
    TestApp::with_agent_and(
        move |db, clock, _| agent(db, clock),
        move |dependencies, _| emberhut_server::app::Dependencies {
            ember_models: kept.lock().unwrap().clone(),
            ..dependencies
        },
    )
    .await
}

fn switch(
    cli: &Arc<FakeCli>,
    acp: &Arc<FakeCli>,
    made: Arc<std::sync::Mutex<Option<EmberModels>>>,
) -> impl FnOnce(&Database, Arc<emberhut_core::ManualClock>) -> Arc<dyn Assistant> {
    let (cli, acp) = (Arc::clone(cli), Arc::clone(acp));
    move |db, clock| {
        let claude = Arc::new(ClaudeAssistant::new(
            config(&[]),
            cli,
            db.settings(),
            db.rooms(),
            Arc::clone(&clock) as _,
        ));
        let acp = Arc::new(AcpAssistant::new(
            AcpConfig {
                command: "acp-agent".into(),
                args: vec!["acp".to_owned()],
                model: None,
                workdir: Some("/work".into()),
                mcp_url: format!("http://127.0.0.1:18990{}", paths::MCP_ROOM),
                max_sessions: 4,
            },
            acp,
            db.settings(),
            Arc::clone(&clock) as _,
        ));
        let catalog = Catalog::default()
            .with(
                Provider::Claude,
                &["a-model=Claude A".to_owned(), "b-model=Claude B".to_owned()],
                vec![],
            )
            .with(
                Provider::Gemini,
                &["a-neon=Gemini Neon".to_owned()],
                vec!["A plan".to_owned()],
            );
        let models = EmberModels::new(
            db.settings(),
            db.rooms(),
            db.messages(),
            clock as _,
            catalog,
            Some(Arc::clone(&claude)),
        );
        *made.lock().unwrap() = Some(models.clone());
        Arc::new(EngineSwitch::new(claude, Some(acp), models))
    }
}

async fn chat(app: &TestApp, room: RoomId) -> Vec<(bool, String)> {
    let chat = app.state.state().state(room).await.unwrap().chat;
    chat.into_iter()
        .map(|line| (line.event, line.text))
        .collect()
}

async fn last_reply(app: &TestApp, room: RoomId) -> String {
    let chat = app.state.state().state(room).await.unwrap().chat;
    chat.iter()
        .rev()
        .find(|line| !line.event && !line.mine)
        .map_or_else(String::new, |line| line.text.clone())
}

async fn say(app: &TestApp, session: &Session, text: &str) {
    let said = app
        .call(
            Call::post(paths::TALK)
                .token(session)
                .json(&json!({ "text": text })),
        )
        .await;
    assert_eq!(said.status, 200);
    app.settle().await;
}

async fn choose(app: &TestApp, session: &Session, body: Value) -> Value {
    let reply = app
        .call(Call::post(paths::EMBER_MODEL).token(session).json(&body))
        .await;
    assert_eq!(reply.status, 200, "{:?}", reply.json());
    reply.json()
}

#[tokio::test]
#[expect(clippy::too_many_lines, reason = "one story, start to end")]
pub(crate) async fn a_room_on_gemini_is_answered_by_the_acp_agent_and_the_switch_is_noted() {
    let (cli, agent) = (cli(), acp(None));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;

    // On the default, Claude's first model.
    say(&app, &session, "One").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: One");
    assert_eq!(agent.launches(), []);
    let shown = app
        .call(Call::get(paths::EMBER_MODEL).token(&session))
        .await
        .json();
    assert_eq!(shown["label"], "Claude A");
    assert_eq!(shown["options"].as_array().unwrap().len(), 3);
    assert_eq!(shown["options"][2]["accounts"], json!(["A plan"]));

    // Main on Gemini Neon: noted in the room, in the header, answered by the ACP agent.
    let main = i64::from(RoomId::MAIN);
    let now = choose(
        &app,
        &session,
        json!({ "room": main,
        "choice": { "provider": "gemini", "model": "a-neon" } }),
    )
    .await;
    let room = now["rooms"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["room"] == main)
        .unwrap()
        .clone();
    assert_eq!(room["label"], "Gemini Neon");
    assert_eq!(room["own"]["model"], "a-neon");
    let lines = chat(&app, RoomId::MAIN).await;
    assert_eq!(
        lines.last().unwrap(),
        &(true, "Now answering with Gemini Neon.".to_owned())
    );
    let state = app.state.state().state(RoomId::MAIN).await.unwrap();
    let badge = state.ember_model.unwrap();
    assert_eq!(
        (badge.label.as_str(), badge.own, badge.available),
        ("Gemini Neon", true, true)
    );

    say(&app, &session, "Two").await;
    assert_eq!(
        last_reply(&app, RoomId::MAIN).await,
        "ACP: Two",
        "the last text it wrote"
    );
    say(&app, &session, "Three").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "ACP: Three");
    assert_eq!(
        agent.launches().len(),
        1,
        "the session is kept between turns"
    );
    let launch = &agent.launches()[0];
    assert_eq!(launch.program.to_str(), Some("acp-agent"));
    assert_eq!(launch.args, ["acp"]);

    let lines: Vec<Value> = agent.lines().into_iter().map(|(_, line)| line).collect();
    let methods: Vec<&str> = lines.iter().filter_map(|l| l["method"].as_str()).collect();
    assert_eq!(
        methods,
        [
            "initialize",
            "session/new",
            "session/set_model",
            "session/prompt",
            "session/prompt"
        ]
    );
    let new = &lines[1]["params"];
    let token = app.state.agent_tokens().for_room(RoomId::MAIN).unwrap();
    assert_eq!(
        new["mcpServers"],
        json!([{ "type": "http", "name": SERVER_NAME,
            "url": format!("http://127.0.0.1:18990{}", paths::MCP_ROOM),
            "headers": [{ "name": "x-emberhut-schemas", "value": "flat" },
                { "name": "Authorization", "value": format!("Bearer {}", token.as_str()) }] }])
    );
    let prompt = new["_meta"]["antigravity"]["systemPrompt"]["append"]
        .as_str()
        .unwrap();
    assert!(
        prompt.contains("Answer in one line."),
        "the configured prompt: {prompt}"
    );
    assert!(
        prompt.contains("Rooms: you are in"),
        "the agent CLI's own rules and room"
    );
    assert_eq!(new["cwd"], "/work");
    assert_eq!(lines[2]["params"]["modelId"], "a-neon");
    assert!(
        launch.args.iter().all(|arg| !arg.contains(token.as_str())),
        "the token is not on its command line"
    );

    // Back on the default: Claude again, the history kept, the switch noted.
    choose(&app, &session, json!({ "room": main, "choice": null })).await;
    assert_eq!(
        chat(&app, RoomId::MAIN).await.last().unwrap(),
        &(true, "Now answering with Claude A.".to_owned())
    );
    say(&app, &session, "Four").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: Four");
}

#[tokio::test]
async fn a_room_s_claude_model_starts_its_session_on_it() {
    let (cli, agent) = (cli(), acp(None));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    say(&app, &session, "One").await;
    choose(
        &app,
        &session,
        json!({ "room": i64::from(RoomId::MAIN),
        "choice": { "provider": "claude", "model": "b-model" } }),
    )
    .await;
    say(&app, &session, "Two").await;
    let launches = cli.launches();
    assert_eq!(launches.len(), 2, "started again on the new model");
    assert_eq!(launches[1].flag("--model"), Some("b-model"));
    assert_eq!(
        launches[1].flag("--resume"),
        Some("s-1"),
        "the conversation goes on"
    );
}

#[tokio::test]
pub(crate) async fn a_model_that_can_t_be_chosen_is_refused() {
    let (cli, agent) = (cli(), acp(None));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    for body in [
        json!({ "choice": { "provider": "gemini", "model": "no-such" } }),
        json!({ "choice": { "provider": "gemini", "model": "a-neon", "account": "no-such" } }),
        json!({ "room": 999, "choice": null }),
        json!({ "choice": null }),
        json!({ "choice": "Gemini" }),
    ] {
        let refused = app
            .call(Call::post(paths::EMBER_MODEL).token(&session).json(&body))
            .await;
        assert_eq!(refused.status, 400, "{body}");
        assert_eq!(refused.json()["ok"], false);
    }
    let shown = app
        .call(Call::get(paths::EMBER_MODEL).token(&session))
        .await
        .json();
    assert_eq!(shown["label"], "Claude A", "nothing changed");
    let huge = json!({ "choice": { "provider": "gemini", "model": "x".repeat(3 * 1024 * 1024) } })
        .to_string();
    let too_large = app
        .call(Call::post(paths::EMBER_MODEL).token(&session).raw(&huge))
        .await;
    assert_eq!(too_large.status, 413);
}

#[tokio::test]
pub(crate) async fn the_model_needs_a_session() {
    let app = TestApp::new().await;
    assert_eq!(app.call(Call::get(paths::EMBER_MODEL)).await.status, 401);
    let answer = app
        .call(Call::post(paths::EMBER_MODEL).json(&json!({ "choice": null })))
        .await;
    assert_eq!(answer.status, 401);
}

#[tokio::test]
pub(crate) async fn without_a_model_configured_the_route_says_so() {
    let app = TestApp::new().await;
    let session = app.sign_in().await;
    assert_eq!(
        app.call(Call::get(paths::EMBER_MODEL).token(&session))
            .await
            .status,
        503
    );
    let answer = app
        .call(Call::post(paths::EMBER_MODEL).token(&session).json(&json!({
            "choice": { "provider": "claude", "model": "a-model" } })))
        .await;
    assert_eq!(answer.status, 400, "not one of the options");
}

#[tokio::test]
async fn a_turn_gemini_cannot_take_goes_to_claude_and_the_room_is_told() {
    let (cli, agent) = (cli(), acp(Some("session/new")));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    choose(
        &app,
        &session,
        json!({ "choice": { "provider": "gemini", "model": "a-neon" } }),
    )
    .await;
    say(&app, &session, "Hello").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: Hello");
    let told: Vec<String> = chat(&app, RoomId::MAIN)
        .await
        .into_iter()
        .filter(|(event, text)| *event && text.contains("isn't available"))
        .map(|(_, text)| text)
        .collect();
    assert_eq!(told.len(), 1, "{told:?}");
    assert!(
        told[0].starts_with("Gemini Neon isn't available now: it refused the turn"),
        "{}",
        told[0]
    );
    assert!(
        told[0].contains("Claude A answers here meanwhile"),
        "{}",
        told[0]
    );
    let badge = app
        .state
        .state()
        .state(RoomId::MAIN)
        .await
        .unwrap()
        .ember_model
        .unwrap();
    assert!(!badge.available);
    // Told once an outage.
    say(&app, &session, "Again").await;
    let told = chat(&app, RoomId::MAIN)
        .await
        .into_iter()
        .filter(|(_, t)| t.contains("isn't available"))
        .count();
    assert_eq!(told, 1);
}

#[tokio::test]
async fn a_kept_acp_session_is_resumed() {
    let (cli, agent) = (cli(), acp(None));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    choose(
        &app,
        &session,
        json!({ "choice": { "provider": "gemini", "model": "a-neon" } }),
    )
    .await;
    let db = Database::connect(&app.url).await.unwrap();
    db.settings()
        .set(
            &emberhut_db::SettingKey::<String>::named(format!("acpSession:{}", RoomId::MAIN)),
            &"a-0".to_owned(),
        )
        .await
        .unwrap();
    say(&app, &session, "Again").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "ACP: Again");
    let lines: Vec<Value> = agent.lines().into_iter().map(|(_, line)| line).collect();
    assert_eq!(lines[1]["method"], "session/resume");
    assert_eq!(lines[1]["params"]["sessionId"], "a-0");
}

/// Antigravity's last text when Gemini refused the turn's request (a room's turns
/// ended with it as the "answer", and the next turn went on in the same process).
const INVALID: &str = "\n⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.\n";

/// An ACP agent whose first prompt Gemini refuses: after a tool call when `acted`, before
/// anything when not; it answers `ACP: <text>` after that.
fn refusing(acted: bool) -> Arc<FakeCli> {
    let prompts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    FakeCli::new(move |_, line| {
        let id = line["id"].clone();
        let done =
            |result: Value| json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string();
        let update = |update: Value| {
            json!({ "jsonrpc": "2.0", "method": "session/update",
                "params": { "sessionId": "a-1", "update": update } })
            .to_string()
        };
        let text = |text: &str| {
            update(json!({ "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": text } }))
        };
        match line["method"].as_str().unwrap_or_default() {
            "initialize" => vec![done(json!({ "protocolVersion": 1 }))],
            "session/new" => vec![done(json!({ "sessionId": "a-1" }))],
            "session/resume" | "session/set_model" => vec![done(json!({}))],
            "session/prompt" => {
                let said = line["params"]["prompt"][0]["text"]
                    .as_str()
                    .unwrap_or_default();
                if prompts.fetch_add(1, std::sync::atomic::Ordering::SeqCst) > 0 {
                    return vec![
                        text(&format!("ACP: {said}")),
                        done(json!({ "stopReason": "end_turn" })),
                    ];
                }
                let mut lines = Vec::new();
                if acted {
                    lines.push(update(json!({ "sessionUpdate": "tool_call",
                        "toolCallId": "c-1", "name": "mcp_emberhut_task_done",
                        "rawInput": {}, "status": "completed" })));
                }
                lines.push(text(INVALID));
                lines.push(done(json!({ "stopReason": "end_turn" })));
                lines
            }
            _ => Vec::new(),
        }
    })
}

#[tokio::test]
async fn a_gemini_refusal_is_said_plainly_and_the_next_turn_starts_a_fresh_agent() {
    let (cli, agent) = (cli(), refusing(true));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    choose(
        &app,
        &session,
        json!({ "choice": { "provider": "gemini", "model": "a-neon" } }),
    )
    .await;

    say(&app, &session, "One").await;
    let reply = last_reply(&app, RoomId::MAIN).await;
    assert!(
        reply.starts_with(
            "Gemini refused this request: Request contains an invalid argument \
             (INVALID_ARGUMENT, HTTP 400). "
        ),
        "the reason in plain words, not the raw line: {reply}"
    );
    assert!(!reply.contains('⚠'), "{reply}");
    assert!(reply.contains("switch this room to Claude"), "{reply}");
    assert_eq!(agent.stopped(), [0], "the agent that refused isn't kept");

    say(&app, &session, "Two").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "ACP: Two");
    assert_eq!(agent.launches().len(), 2, "a fresh agent for the next turn");
    let second: Vec<Value> = agent
        .lines()
        .into_iter()
        .filter(|(launch, _)| *launch == 1)
        .map(|(_, line)| line)
        .collect();
    assert_eq!(second[1]["method"], "session/resume");
    assert_eq!(
        second[1]["params"]["sessionId"], "a-1",
        "the same conversation goes on"
    );
    assert_eq!(cli.launches().len(), 0, "Gemini answered both turns");
}

#[tokio::test]
async fn a_gemini_refusal_before_anything_happened_goes_to_claude_and_says_why() {
    let (cli, agent) = (cli(), refusing(false));
    let app = app_on(&cli, &agent).await;
    let session = app.sign_in().await;
    choose(
        &app,
        &session,
        json!({ "choice": { "provider": "gemini", "model": "a-neon" } }),
    )
    .await;
    say(&app, &session, "Hello").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: Hello");
    let told: Vec<String> = chat(&app, RoomId::MAIN)
        .await
        .into_iter()
        .filter(|(event, text)| *event && text.contains("isn't available"))
        .map(|(_, text)| text)
        .collect();
    assert_eq!(told.len(), 1, "{told:?}");
    assert!(
        told[0].starts_with(
            "Gemini Neon isn't available now: Gemini refused this request: Request contains an \
             invalid argument (INVALID_ARGUMENT, HTTP 400)."
        ),
        "{}",
        told[0]
    );
}
