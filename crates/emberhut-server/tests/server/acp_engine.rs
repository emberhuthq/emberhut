//! A room's assistant on the ACP agent (`emberhut-server engine acp`), with scripted agents
//! in place of the real ones: the room's engine setting picks the agent, the ACP session gets
//! the agent CLI's system prompt and the server's MCP endpoint with the room's token over the
//! protocol, the reply is the last text it wrote, and a turn it can't take goes to the agent
//! CLI.

use std::sync::{Arc, Mutex};

use emberhut_api::mcp::SERVER_NAME;
use emberhut_api::paths;
use emberhut_core::RoomId;
use emberhut_db::Database;
use emberhut_server::services::acp::engine::{Engine, EngineSwitch, GLOBAL, room_key};
use emberhut_server::services::acp::{AcpAssistant, AcpConfig};
use emberhut_server::services::claude::ClaudeAssistant;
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

/// The engine switch over `cli` and `acp`, the ACP agent's settings its own.
fn switch(
    cli: &Arc<FakeCli>,
    acp: &Arc<FakeCli>,
    db_out: Arc<Mutex<Option<emberhut_db::SettingStore>>>,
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
                model: Some("a-neon".to_owned()),
                workdir: Some("/work".into()),
                mcp_url: format!("http://127.0.0.1:18990{}", paths::MCP_ROOM),
                max_sessions: 4,
            },
            acp,
            db.settings(),
            clock,
        ));
        *db_out.lock().unwrap() = Some(db.settings());
        Arc::new(EngineSwitch::new(claude, acp, db.settings()))
    }
}

async fn last_reply(app: &TestApp, room: RoomId) -> String {
    let chat = app.state.state().state(room).await.unwrap().chat;
    chat.last()
        .map(|line| line.text.clone())
        .unwrap_or_default()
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

#[tokio::test]
async fn a_room_on_the_acp_engine_is_answered_by_the_acp_agent() {
    let (cli, agent) = (cli(), acp(None));
    let settings = Arc::default();
    let app = TestApp::with_agent(switch(&cli, &agent, Arc::clone(&settings))).await;
    let session = app.sign_in().await;

    // On the agent CLI by default.
    say(&app, &session, "One").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: One");
    assert!(agent.launches().is_empty());

    // Every room on the ACP agent.
    let store = settings.lock().unwrap().clone().unwrap();
    store.set(&GLOBAL, &Engine::Acp).await.unwrap();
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

    // One room back on the agent CLI, over the global choice.
    store
        .set(&room_key(RoomId::MAIN), &Engine::Cli)
        .await
        .unwrap();
    say(&app, &session, "Four").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: Four");
}

#[tokio::test]
async fn a_turn_the_acp_agent_cannot_take_goes_to_the_agent_cli() {
    let (cli, agent) = (cli(), acp(Some("session/new")));
    let settings = Arc::default();
    let app = TestApp::with_agent(switch(&cli, &agent, Arc::clone(&settings))).await;
    let session = app.sign_in().await;
    let store = settings.lock().unwrap().clone().unwrap();
    store.set(&GLOBAL, &Engine::Acp).await.unwrap();
    say(&app, &session, "Hello").await;
    assert_eq!(last_reply(&app, RoomId::MAIN).await, "CLI: Hello");
}

#[tokio::test]
async fn a_kept_acp_session_is_resumed() {
    let (cli, agent) = (cli(), acp(None));
    let settings = Arc::default();
    let app = TestApp::with_agent(switch(&cli, &agent, Arc::clone(&settings))).await;
    let session = app.sign_in().await;
    let store = settings.lock().unwrap().clone().unwrap();
    store.set(&GLOBAL, &Engine::Acp).await.unwrap();
    store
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
