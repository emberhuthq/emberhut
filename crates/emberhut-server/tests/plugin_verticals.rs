//! End-to-end integration tests for Phase 2c built-in vertical plugins (`emberhut-plugin-parties`,
//! `emberhut-plugin-health`, `emberhut-plugin-dark`) in a standalone test binary so `tests/server`,
//! `tests/server_routes`, and `tests/services` unwind tables remain small.
#![expect(
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "end-to-end integration tests exercise multi-step vertical plugin workflows concisely"
)]

use std::collections::{BTreeSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request};
use emberhut_api::health::Health;
use emberhut_api::mcp::{CallToolResult, InitializeResult, RpcResponse, ToolsList};
use emberhut_api::party::{PartiesPage, PartyReply};
use emberhut_api::paths;
use emberhut_api::plugins::{PluginHealthStatus, PluginLiveEvent, PluginSlotKind, PluginsPage};
use emberhut_core::{DeviceDetails, ManualClock, MessageId, OsRandom, RoomId};
use emberhut_db::{Database, DatabaseUrl, SettingKey};
use emberhut_plugin_dark::DARK_PLUGIN_ID;
use emberhut_plugin_dark::dto::{DarkConfigView, DarkRevisionsResponse, DarkSummaryResponse};
use emberhut_plugin_health::HEALTH_PLUGIN_ID;
use emberhut_plugin_health::dto::{
    HealthConfigView, HealthDaysResponse, HealthPluginSummaryResponse, HealthSyncLogResponse,
    ScreenTimeDaysResponse,
};
use emberhut_plugin_parties::PARTIES_PLUGIN_ID;
use emberhut_plugin_parties::dto::{
    PartiesActivityResponse, PartiesConfigView, PartiesSummaryResponse,
};
use emberhut_plugin_sdk::TurnContextInput;
use emberhut_server::app::{AppState, Dependencies};
use emberhut_server::config::AuthMode;
use emberhut_server::plugins::builtin_plugins;
use emberhut_server::services::chat_model::{
    ChatModel, ChatModelError, ChatPiece, ChatReply, ChatRequest, Pieces,
};
use emberhut_server::services::dark::DarkModels;
use emberhut_server::services::health_data::{HealthProject, WalkTaskError, WalkTasks};
use emberhut_server::services::personal::PersonalDependencies;
use futures_util::future::BoxFuture;
use http_body_util::BodyExt as _;
use jiff::Timestamp;
use jiff::tz::TimeZone;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use tower::ServiceExt as _;

#[derive(Debug, Default)]
struct FakeChatModel {
    state: Mutex<FakeModelState>,
    speaking: Notify,
    released: Notify,
}

#[derive(Debug, Default)]
struct FakeModelState {
    requests: Vec<ChatRequest>,
    replies: VecDeque<Result<String, String>>,
    supervisor: Option<String>,
    held: bool,
    down: bool,
}

impl FakeChatModel {
    fn hold(&self, held: bool) {
        self.state.lock().unwrap().held = held;
    }

    fn down(&self, down: bool) {
        self.state.lock().unwrap().down = down;
    }

    fn requests(&self) -> Vec<ChatRequest> {
        self.state.lock().unwrap().requests.clone()
    }
}

impl ChatModel for FakeChatModel {
    fn chat<'a>(
        &'a self,
        request: ChatRequest,
        pieces: Pieces<'a>,
        stop: &'a CancellationToken,
    ) -> BoxFuture<'a, Result<ChatReply, ChatModelError>> {
        Box::pin(async move {
            let supervising = request.model == emberhut_core::party::SUPERVISOR_MODEL
                && request
                    .system
                    .starts_with("You run a lively group conversation");
            let (held, down, reply) = {
                let mut state = self.state.lock().unwrap();
                state.requests.push(request);
                let reply = if supervising {
                    Ok(state
                        .supervisor
                        .clone()
                        .unwrap_or_else(|| "{\"next\": \"p1\"}".to_owned()))
                } else {
                    state
                        .replies
                        .pop_front()
                        .unwrap_or_else(|| Ok("Local model reply.".to_owned()))
                };
                (
                    state.held && !supervising,
                    state.down && !supervising,
                    reply,
                )
            };
            if down {
                return Err(ChatModelError::Stream("local model offline".to_owned()));
            }
            if held {
                pieces(ChatPiece::Text("Half a tho".to_owned()));
                self.speaking.notify_one();
                tokio::select! {
                    () = stop.cancelled() => return Err(ChatModelError::Cancelled),
                    () = self.released.notified() => {
                        return Ok(ChatReply {
                            text: "Half a tho".to_owned(),
                            tokens_in: 10,
                            tokens_out: 1,
                        });
                    }
                }
            }
            match reply {
                Ok(text) => {
                    pieces(ChatPiece::Text(text.clone()));
                    Ok(ChatReply {
                        text,
                        tokens_in: 120,
                        tokens_out: 24,
                    })
                }
                Err(err) => Err(ChatModelError::Stream(err)),
            }
        })
    }

    fn is_up(&self) -> BoxFuture<'_, bool> {
        Box::pin(async move { !self.state.lock().unwrap().down })
    }
}

#[derive(Debug, Default)]
struct FakeWalkTasks {
    script: Mutex<WalkScript>,
}

#[derive(Debug, Default)]
struct WalkScript {
    open: Vec<(i64, String)>,
    closed: Vec<(i64, String, Timestamp)>,
    logged: Vec<(String, String)>,
}

impl FakeWalkTasks {
    fn set_open(&self, tasks: &[(i64, &str)]) {
        self.script.lock().unwrap().open = tasks
            .iter()
            .map(|(id, title)| (*id, (*title).to_owned()))
            .collect();
    }

    fn closed(&self) -> Vec<(i64, String, Timestamp)> {
        self.script.lock().unwrap().closed.clone()
    }
}

impl WalkTasks for FakeWalkTasks {
    fn project(&self) -> BoxFuture<'_, Result<Option<HealthProject>, WalkTaskError>> {
        Box::pin(async { Ok(Some(HealthProject { id: 9, goal: None })) })
    }

    fn open_tasks(
        &self,
        _project: HealthProject,
    ) -> BoxFuture<'_, Result<Vec<(i64, String)>, WalkTaskError>> {
        let open = self.script.lock().unwrap().open.clone();
        Box::pin(async move { Ok(open) })
    }

    fn close(
        &self,
        task: i64,
        evidence: String,
        done_at: Timestamp,
    ) -> BoxFuture<'_, Result<(), WalkTaskError>> {
        let mut script = self.script.lock().unwrap();
        script.open.retain(|(id, _)| *id != task);
        script.closed.push((task, evidence, done_at));
        Box::pin(async { Ok(()) })
    }

    fn log(
        &self,
        _project: HealthProject,
        title: String,
        evidence: String,
        _done_at: Timestamp,
    ) -> BoxFuture<'_, Result<i64, WalkTaskError>> {
        self.script.lock().unwrap().logged.push((title, evidence));
        Box::pin(async { Ok(77) })
    }
}

struct TestHarness {
    dir: TempDir,
    clock: Arc<ManualClock>,
    party_model: Arc<FakeChatModel>,
    dark_local: Arc<FakeChatModel>,
    dark_cloud: Arc<FakeChatModel>,
    walks: Arc<FakeWalkTasks>,
    state: AppState,
}

async fn setup_app_with(disable_plugins: &[&str]) -> TestHarness {
    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(ManualClock::new(
        "2026-12-06T12:00:00Z".parse::<Timestamp>().unwrap(),
    ));
    let url = DatabaseUrl::from_path(&dir.path().join("emberhut.db")).unwrap();
    let db = Database::connect(&url).await.unwrap();
    for id in disable_plugins {
        let key: SettingKey<bool> = SettingKey::named(format!("plugin:{id}:enabled"));
        db.settings().set(&key, &false).await.unwrap();
    }

    let party_model = Arc::new(FakeChatModel::default());
    let dark_local = Arc::new(FakeChatModel::default());
    let dark_cloud = Arc::new(FakeChatModel::default());
    let walks = Arc::new(FakeWalkTasks::default());

    let deps = Dependencies {
        clock: Arc::clone(&clock) as _,
        random: Arc::new(OsRandom),
        secrets_dir: dir.path().join("secrets"),
        home: Some(dir.path().join("home")),
        party_model: Arc::clone(&party_model) as _,
        dark: DarkModels {
            cloud: Arc::clone(&dark_cloud) as _,
            cloud_label: "Cloud".to_owned(),
            local: Some((Arc::clone(&dark_local) as _, "Local".to_owned())),
        },
        personal: PersonalDependencies {
            walk_tasks: Some(Arc::clone(&walks) as _),
            zone: TimeZone::UTC,
            ..PersonalDependencies::default()
        },
        plugins: builtin_plugins(),
        ..Dependencies::default()
    };

    let state = AppState::new(&db, deps, AuthMode::Enforce);
    state.plugins().boot().await.unwrap();

    TestHarness {
        dir,
        clock,
        party_model,
        dark_local,
        dark_cloud,
        walks,
        state,
    }
}

async fn sign_in_bearer(state: &AppState) -> String {
    let session = state
        .auth()
        .open_session(&DeviceDetails::new(
            Some("verticals-test-device"),
            Some("Test"),
            Some("verticals-device-1"),
        ))
        .await
        .unwrap();
    format!("Bearer {}", session.tokens.access.as_str())
}

async fn send_req(router: &Router, req: Request<Body>) -> (u16, String, Vec<u8>) {
    let response = router.clone().oneshot(req).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    (status, text, bytes.to_vec())
}

async fn get_json(router: &Router, path: &str, bearer: &str) -> (u16, String) {
    let (st, text, _) = send_req(
        router,
        Request::get(path)
            .header("authorization", bearer)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    (st, text)
}

async fn post_json(router: &Router, path: &str, bearer: &str, body: Value) -> (u16, String) {
    let (st, text, _) = send_req(
        router,
        Request::post(path)
            .header("authorization", bearer)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap(),
    )
    .await;
    (st, text)
}

async fn mcp_call_at(
    router: &Router,
    endpoint: &str,
    bearer: &str,
    id: u64,
    method: &str,
    params: Value,
) -> Value {
    let (status, body, _) = send_req(
        router,
        Request::post(endpoint)
            .header("authorization", bearer)
            .header("content-type", "application/json")
            .header("accept", "application/json, text/event-stream")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "method": method,
                    "params": params,
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(
        status, 200,
        "mcp {endpoint} {method} returned {status}: {body}"
    );
    let rpc: RpcResponse = serde_json::from_str(&body).unwrap();
    assert!(
        rpc.result.is_some(),
        "expected result on {endpoint} {method}, got error {:?}",
        rpc.error
    );
    rpc.result.unwrap()
}

async fn wait_for_plugin_sse_event(
    sse_body: &mut Body,
    plugin_id: &str,
    expected_topic: &str,
) -> PluginLiveEvent {
    let mut buffer = String::new();
    let res = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            while let Some(end) = buffer.find("\n\n") {
                let block: String = buffer.drain(..end + 2).collect();
                let mut evt_name: Option<String> = None;
                let mut data_lines: Vec<String> = Vec::new();
                for line in block.lines() {
                    if let Some(ev) = line.strip_prefix("event: ") {
                        evt_name = Some(ev.to_owned());
                    } else if let Some(d) = line.strip_prefix("data: ") {
                        data_lines.push(d.to_owned());
                    }
                }
                if evt_name.as_deref() == Some(emberhut_api::plugins::PLUGIN_EVENT) {
                    let parsed: PluginLiveEvent =
                        serde_json::from_str(&data_lines.join("\n")).unwrap();
                    if parsed.plugin_id == plugin_id && parsed.topic == expected_topic {
                        return parsed;
                    }
                }
            }
            let frame = sse_body.frame().await.unwrap().unwrap();
            if let Ok(chunk) = frame.into_data() {
                buffer.push_str(std::str::from_utf8(&chunk).unwrap());
            }
        }
    })
    .await;
    assert!(
        res.is_ok(),
        "timed out waiting for {plugin_id} SSE plugin_event '{expected_topic}'"
    );
    res.unwrap()
}

#[tokio::test]
async fn all_six_builtin_plugins_register_and_verticals_toggle_independently() {
    let h = setup_app_with(&[]).await;
    let bearer = sign_in_bearer(&h.state).await;
    let router = emberhut_server::app::router(h.state.clone(), Duration::from_secs(10));

    let (st, body) = get_json(&router, paths::PLUGINS, &bearer).await;
    assert_eq!(st, 200);
    let page: PluginsPage = serde_json::from_str(&body).unwrap();
    assert_eq!(page.plugins.len(), 8);
    for id in [
        "focus",
        "briefings",
        "memory",
        "parties",
        "health",
        "dark",
        "perceive",
        "jisr",
    ] {
        let p = page
            .plugins
            .iter()
            .find(|p| p.id == id)
            .expect("plugin registered");
        assert!(p.enabled, "{id} should be enabled");
        assert_eq!(
            p.health.status,
            PluginHealthStatus::Healthy,
            "{id} should be healthy: {:?}",
            p.health
        );
    }

    let parties = page
        .plugins
        .iter()
        .find(|p| p.id == PARTIES_PLUGIN_ID)
        .unwrap();
    assert_eq!(
        parties.route_prefix.as_deref(),
        Some("/api/plugins/parties")
    );
    assert_eq!(parties.ui_slots.len(), 2);
    assert!(
        parties
            .ui_slots
            .iter()
            .any(|s| s.slot == PluginSlotKind::SettingsPanel && s.slot_id == "parties-settings")
    );
    assert!(
        parties
            .ui_slots
            .iter()
            .any(|s| s.slot == PluginSlotKind::SidebarSection && s.slot_id == "parties-sidebar")
    );

    let health = page
        .plugins
        .iter()
        .find(|p| p.id == HEALTH_PLUGIN_ID)
        .unwrap();
    assert_eq!(health.route_prefix.as_deref(), Some("/api/plugins/health"));
    assert_eq!(health.ui_slots.len(), 2);

    let dark = page
        .plugins
        .iter()
        .find(|p| p.id == DARK_PLUGIN_ID)
        .unwrap();
    assert_eq!(dark.route_prefix.as_deref(), Some("/api/plugins/dark"));
    assert_eq!(dark.ui_slots.len(), 1);
    assert_eq!(dark.hooks, Vec::<String>::new());

    h.state.plugins().shutdown(Duration::from_secs(2)).await;

    // Disabling each Phase 2c plugin independently disables only that plugin while leaving
    // sibling plugins and legacy endpoints operational.
    for disabled_id in [PARTIES_PLUGIN_ID, HEALTH_PLUGIN_ID, DARK_PLUGIN_ID] {
        let disabled = setup_app_with(&[disabled_id]).await;
        let tok = sign_in_bearer(&disabled.state).await;
        let r = emberhut_server::app::router(disabled.state.clone(), Duration::from_secs(10));

        let (st, list_body) = get_json(&r, paths::PLUGINS, &tok).await;
        assert_eq!(st, 200);
        let p_page: PluginsPage = serde_json::from_str(&list_body).unwrap();
        for p in &p_page.plugins {
            if p.id == disabled_id {
                assert!(!p.enabled, "{disabled_id} must be disabled");
                assert_eq!(p.health.status, PluginHealthStatus::Disabled);
            } else {
                assert!(p.enabled, "{} should stay enabled", p.id);
                assert_eq!(p.health.status, PluginHealthStatus::Healthy);
            }
        }

        let (summary_st, _) =
            get_json(&r, &format!("/api/plugins/{disabled_id}/summary"), &tok).await;
        assert_eq!(
            summary_st, 404,
            "disabled plugin {disabled_id} route must not mount"
        );

        let room_tok = disabled
            .state
            .agent_tokens()
            .for_room(RoomId::MAIN)
            .unwrap();
        let room_bearer = format!("Bearer {}", room_tok.as_str());
        let list_val = mcp_call_at(
            &r,
            paths::MCP_ROOM,
            &room_bearer,
            1,
            "tools/list",
            json!({}),
        )
        .await;
        let tools: ToolsList = serde_json::from_value(list_val).unwrap();
        let names: Vec<&str> = tools.tools.iter().map(|t| t.name.as_str()).collect();
        if disabled_id == PARTIES_PLUGIN_ID {
            assert!(!names.contains(&"parties_summary"));
            assert!(names.contains(&"health_plugin_summary"));
        } else if disabled_id == HEALTH_PLUGIN_ID {
            assert!(!names.contains(&"health_plugin_summary"));
            assert!(names.contains(&"parties_summary"));
        }

        let (legacy_health_st, _) = get_json(&r, paths::HEALTH, &tok).await;
        assert_eq!(legacy_health_st, 200);
        let (legacy_parties_st, _) = get_json(&r, paths::PARTIES, &tok).await;
        assert_eq!(legacy_parties_st, 200);
        let (legacy_dark_st, _) = get_json(&r, paths::DARK, &tok).await;
        assert_eq!(legacy_dark_st, 200);

        disabled
            .state
            .plugins()
            .shutdown(Duration::from_secs(2))
            .await;
    }
}

#[tokio::test]
async fn parties_plugin_e2e_config_presets_hooks_mcp_and_sse() {
    let h = setup_app_with(&[]).await;
    let bearer = sign_in_bearer(&h.state).await;
    let router = emberhut_server::app::router(h.state.clone(), Duration::from_secs(10));

    // Update defaults via plugin config and verify legacy GET /api/parties reflects them.
    let (st, cfg_body) = post_json(
        &router,
        "/api/plugins/parties/config",
        &bearer,
        json!({
            "turnContextEnabled": true,
            "defaultMaxTurns": 16,
            "defaultMaxTokens": 200_000,
            "defaultModel": "claude-sonnet-5-5"
        }),
    )
    .await;
    assert_eq!(st, 200);
    let cfg: PartiesConfigView = serde_json::from_str(&cfg_body).unwrap();
    assert_eq!(cfg.default_max_turns, 16);
    assert_eq!(cfg.default_max_tokens, 200_000);
    assert_eq!(cfg.default_model, "claude-sonnet-5-5");

    let (st, legacy_body) = get_json(&router, paths::PARTIES, &bearer).await;
    assert_eq!(st, 200);
    let legacy_page: PartiesPage = serde_json::from_str(&legacy_body).unwrap();
    let defaults = legacy_page.defaults.expect("party defaults present");
    assert_eq!(defaults.max_turns, 16);
    assert_eq!(defaults.max_tokens, 200_000);
    assert_eq!(defaults.model, "claude-sonnet-5-5");

    // Subscribe to LiveHub SSE before mutating a custom preset.
    let sse_resp = router
        .clone()
        .oneshot(
            Request::get("/api/live?room=1&v=3")
                .header("authorization", &bearer)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sse_resp.status(), 200);
    let mut sse_body = sse_resp.into_body();

    let (st, upsert_body) = post_json(
        &router,
        "/api/plugins/parties/presets",
        &bearer,
        json!({
            "action": "upsert",
            "presetId": "architect",
            "name": "Systems Architect",
            "role": "Challenge scalability bottlenecks rigorously.",
            "model": "claude-opus-5-5",
            "color": "#2563EB"
        }),
    )
    .await;
    assert_eq!(st, 200);
    let sum_after_upsert: PartiesSummaryResponse = serde_json::from_str(&upsert_body).unwrap();
    assert_eq!(sum_after_upsert.presets_count, 1);
    assert_eq!(sum_after_upsert.custom_presets[0].preset_id, "architect");

    let evt = wait_for_plugin_sse_event(&mut sse_body, PARTIES_PLUGIN_ID, "preset_upserted").await;
    assert_eq!(evt.payload["presetId"], "architect");

    // Idle workspace injects zero Parties turn-context frames within ADR 0042's 250ms budget.
    let idle_input = TurnContextInput {
        room: RoomId::MAIN,
        message_id: MessageId::new(1),
        prompt_preview: "Check deployment logs".to_owned(),
        active_task_id: None,
        remaining_token_budget: 256,
    };
    let t0 = Instant::now();
    let idle_frames = h
        .state
        .plugins()
        .hooks()
        .before_turn_context(&idle_input)
        .await;
    let elapsed = t0.elapsed();
    assert!(elapsed < Duration::from_millis(250), "elapsed: {elapsed:?}");
    assert!(
        !idle_frames
            .iter()
            .any(|f| f.content.contains("Active party"))
    );

    // Start a party while holding model replies so it stays Running in memory and DB.
    h.party_model.hold(true);
    let (st, created_body) = post_json(
        &router,
        paths::PARTIES,
        &bearer,
        json!({
            "title": "Microkernel boundaries",
            "topic": "Should vertical domains isolate storage?",
            "personas": [
                { "name": "Ada", "role": "Kernel purist", "model": "claude-opus-5-5" },
                { "name": "Ben", "role": "Pragmatist", "model": "claude-sonnet-5-5" }
            ]
        }),
    )
    .await;
    assert_eq!(st, 200, "create party failed: {created_body}");
    let created: PartyReply = serde_json::from_str(&created_body).unwrap();
    let party_id = created.party.unwrap().id.get();

    tokio::time::timeout(Duration::from_secs(3), h.party_model.speaking.notified())
        .await
        .unwrap();

    let (st, running_sum_body) = get_json(&router, "/api/plugins/parties/summary", &bearer).await;
    assert_eq!(st, 200);
    let running_sum: PartiesSummaryResponse = serde_json::from_str(&running_sum_body).unwrap();
    assert_eq!(running_sum.counts.running, 1);
    assert_eq!(running_sum.active_parties.len(), 1);
    assert_eq!(
        running_sum.active_parties[0].title,
        "Microkernel boundaries"
    );

    let t1 = Instant::now();
    let active_frames = h
        .state
        .plugins()
        .hooks()
        .before_turn_context(&idle_input)
        .await;
    let elapsed = t1.elapsed();
    assert!(elapsed < Duration::from_millis(250), "elapsed: {elapsed:?}");
    let party_frame = active_frames
        .iter()
        .find(|f| f.content.contains("Microkernel boundaries"))
        .expect("expected active party turn-context frame");
    assert!(party_frame.content.contains("Active multi-persona parties"));
    assert!(party_frame.content.contains("turns)"));

    // Stop and delete party via legacy endpoints, verifying activity sync and empty turn frame.
    let (st, _) = post_json(
        &router,
        &format!("{}/{party_id}/stop", paths::PARTIES),
        &bearer,
        json!({}),
    )
    .await;
    assert_eq!(st, 200);
    h.party_model.hold(false);
    let (st, _) = post_json(
        &router,
        &format!("{}/{party_id}/delete", paths::PARTIES),
        &bearer,
        json!({}),
    )
    .await;
    assert_eq!(st, 200);

    let after_stop = h
        .state
        .plugins()
        .hooks()
        .before_turn_context(&idle_input)
        .await;
    assert!(
        !after_stop
            .iter()
            .any(|f| f.content.contains("Microkernel boundaries"))
    );

    let (st, act_body) = get_json(&router, "/api/plugins/parties/activity?limit=10", &bearer).await;
    assert_eq!(st, 200);
    let act: PartiesActivityResponse = serde_json::from_str(&act_body).unwrap();
    assert!(act.activity.iter().any(|a| a.kind == "created"));
    assert!(act.activity.iter().any(|a| a.kind == "stopped"));
    assert!(act.activity.iter().any(|a| a.kind == "deleted"));

    // MCP tool discovery & invocation without colliding with legacy `party_start`/`parties`.
    let room_bearer = format!(
        "Bearer {}",
        h.state
            .agent_tokens()
            .for_room(RoomId::MAIN)
            .unwrap()
            .as_str()
    );
    let _: InitializeResult = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            1,
            "initialize",
            json!({
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "0.1.0" }
            }),
        )
        .await,
    )
    .unwrap();
    let list: ToolsList = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            2,
            "tools/list",
            json!({}),
        )
        .await,
    )
    .unwrap();
    let unique: BTreeSet<&str> = list.tools.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(unique.len(), list.tools.len(), "duplicate MCP tools found");
    for tool in [
        "party_start",
        "parties",
        "parties_summary",
        "parties_preset_action",
        "parties_configure",
    ] {
        assert!(unique.contains(tool), "missing expected tool {tool}");
    }

    let tool_res: CallToolResult = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            3,
            "tools/call",
            json!({
                "name": "parties_preset_action",
                "arguments": { "action": "delete", "presetId": "architect" }
            }),
        )
        .await,
    )
    .unwrap();
    assert_ne!(tool_res.is_error, Some(true));

    h.state.plugins().shutdown(Duration::from_secs(2)).await;
}

#[tokio::test]
async fn health_plugin_e2e_separation_walks_hooks_mcp_and_sse() {
    let h = setup_app_with(&[]).await;
    let bearer = sign_in_bearer(&h.state).await;
    let router = emberhut_server::app::router(h.state.clone(), Duration::from_secs(10));

    // Core system GET /health remains distinct and unauthenticated.
    let (sys_st, sys_body, _) = send_req(
        &router,
        Request::get(paths::HEALTH).body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(sys_st, 200);
    let sys_health: Health = serde_json::from_str(&sys_body).unwrap();
    assert!(sys_health.ok);

    let sse_resp = router
        .clone()
        .oneshot(
            Request::get("/api/live?room=1&v=3")
                .header("authorization", &bearer)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sse_resp.status(), 200);
    let mut sse_body = sse_resp.into_body();

    h.walks.set_open(&[(42, "Evening 20 min walk")]);
    let (st, upload_body) = post_json(
        &router,
        paths::HEALTH_DAYS,
        &bearer,
        json!({
            "days": [{
                "date": "2026-12-06",
                "steps": 9200,
                "exerciseMin": 34,
                "workouts": [{ "type": "Walking", "min": 25, "at": "08:15" }]
            }],
            "tz": "UTC"
        }),
    )
    .await;
    assert_eq!(st, 200, "health upload failed: {upload_body}");

    let sse_evt = wait_for_plugin_sse_event(&mut sse_body, HEALTH_PLUGIN_ID, "sync_recorded").await;
    assert_eq!(sse_evt.payload["source"], "apple_health");
    assert_eq!(sse_evt.payload["daysSaved"], 1);
    assert_eq!(h.walks.closed().len(), 1);
    assert_eq!(h.walks.closed()[0].0, 42);

    let (st, st_upload) = post_json(
        &router,
        paths::SCREENTIME,
        &bearer,
        json!({
            "days": [{
                "date": "2026-12-06",
                "device": "MacBook",
                "minutes": 185,
                "apps": [{ "id": "com.apple.Terminal", "min": 120 }]
            }]
        }),
    )
    .await;
    assert_eq!(st, 200, "screentime upload failed: {st_upload}");

    let (st, summary_body) = get_json(&router, "/api/plugins/health/summary", &bearer).await;
    assert_eq!(st, 200);
    let summary: HealthPluginSummaryResponse = serde_json::from_str(&summary_body).unwrap();
    assert_eq!(summary.plugin_id, HEALTH_PLUGIN_ID);
    assert_eq!(summary.today.date, "2026-12-06");
    assert_eq!(summary.today.steps, Some(9200.0));
    assert_eq!(summary.today.exercise_min, Some(34.0));
    assert_eq!(summary.counts.sync_events_count, 2);
    assert_eq!(summary.counts.walk_closures_count, 1);

    let (st, days_body) = get_json(&router, "/api/plugins/health/days?days=7", &bearer).await;
    assert_eq!(st, 200);
    let days: HealthDaysResponse = serde_json::from_str(&days_body).unwrap();
    assert_eq!(days.days.len(), 1);

    let (st, screen_body) =
        get_json(&router, "/api/plugins/health/screentime?days=7", &bearer).await;
    assert_eq!(st, 200);
    let screen: ScreenTimeDaysResponse = serde_json::from_str(&screen_body).unwrap();
    assert_eq!(screen.days.len(), 1);

    let (st, log_body) = get_json(&router, "/api/plugins/health/sync-log?limit=10", &bearer).await;
    assert_eq!(st, 200);
    let sync_log: HealthSyncLogResponse = serde_json::from_str(&log_body).unwrap();
    assert_eq!(sync_log.sync_events.len(), 2);
    assert_eq!(sync_log.walk_closures.len(), 1);

    // Turning off autoCloseWalkTasks prevents closing new open walk tasks on subsequent syncs.
    let (st, cfg_body) = post_json(
        &router,
        "/api/plugins/health/config",
        &bearer,
        json!({
            "autoCloseWalkTasks": false,
            "stepsTarget": 10000.0,
            "turnContextEnabled": true
        }),
    )
    .await;
    assert_eq!(st, 200);
    let cfg: HealthConfigView = serde_json::from_str(&cfg_body).unwrap();
    assert!(!cfg.auto_close_walk_tasks);
    assert_eq!(cfg.steps_target, 10_000.0);

    h.walks.set_open(&[(43, "Next day 20 min walk")]);
    h.clock.advance(jiff::SignedDuration::from_hours(24));
    let bearer = sign_in_bearer(&h.state).await;
    let (st, _) = post_json(
        &router,
        paths::HEALTH_DAYS,
        &bearer,
        json!({
            "days": [{
                "date": "2026-12-07",
                "steps": 10500,
                "exerciseMin": 40,
                "workouts": [{ "type": "Walking", "min": 30, "at": "09:00" }]
            }],
            "tz": "UTC"
        }),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(h.walks.closed().len(), 1, "walk 43 must stay open");

    // Prompt-gated before_turn_context verification within ADR 0042's 250ms phase budget.
    let unrelated = TurnContextInput {
        room: RoomId::MAIN,
        message_id: MessageId::new(1),
        prompt_preview: "Check CI workflow".to_owned(),
        active_task_id: None,
        remaining_token_budget: 256,
    };
    let t0 = Instant::now();
    let frames_off = h
        .state
        .plugins()
        .hooks()
        .before_turn_context(&unrelated)
        .await;
    let elapsed = t0.elapsed();
    assert!(elapsed < Duration::from_millis(250), "elapsed: {elapsed:?}");
    assert!(!frames_off.iter().any(|f| f.content.contains("steps")));

    let health_q = TurnContextInput {
        prompt_preview: "How many steps did I walk today?".to_owned(),
        ..unrelated
    };
    let t1 = Instant::now();
    let frames_on = h
        .state
        .plugins()
        .hooks()
        .before_turn_context(&health_q)
        .await;
    let elapsed = t1.elapsed();
    assert!(elapsed < Duration::from_millis(250), "elapsed: {elapsed:?}");
    let h_frame = frames_on
        .iter()
        .find(|f| f.content.contains("10500/10000 steps"))
        .expect("expected today health summary frame");
    assert!(h_frame.content.contains("exercise 40 min"));

    // MCP health plugin tools work cleanly alongside legacy `health` & `screen_time`.
    let room_bearer = format!(
        "Bearer {}",
        h.state
            .agent_tokens()
            .for_room(RoomId::MAIN)
            .unwrap()
            .as_str()
    );
    let list: ToolsList = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            1,
            "tools/list",
            json!({}),
        )
        .await,
    )
    .unwrap();
    let names: BTreeSet<&str> = list.tools.iter().map(|t| t.name.as_str()).collect();
    for tool in [
        "health",
        "screen_time",
        "health_plugin_summary",
        "health_sync_log",
        "health_plugin_configure",
    ] {
        assert!(names.contains(tool), "missing health MCP tool {tool}");
    }

    let tool_res: CallToolResult = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            2,
            "tools/call",
            json!({ "name": "health_plugin_summary", "arguments": {} }),
        )
        .await,
    )
    .unwrap();
    assert_ne!(tool_res.is_error, Some(true));
    assert!(format!("{:?}", tool_res.content).contains("10500"));

    h.state.plugins().shutdown(Duration::from_secs(2)).await;
}

#[tokio::test]
async fn dark_plugin_e2e_privacy_isolation_routing_policy_and_zero_tools() {
    let h = setup_app_with(&[]).await;
    let bearer = sign_in_bearer(&h.state).await;
    let router = emberhut_server::app::router(h.state.clone(), Duration::from_secs(10));

    // Zero assistant MCP tools contain "dark" in room or worker tool listings.
    let room_bearer = format!(
        "Bearer {}",
        h.state
            .agent_tokens()
            .for_room(RoomId::MAIN)
            .unwrap()
            .as_str()
    );
    let room_tools: ToolsList = serde_json::from_value(
        mcp_call_at(
            &router,
            paths::MCP_ROOM,
            &room_bearer,
            1,
            "tools/list",
            json!({}),
        )
        .await,
    )
    .unwrap();
    for tool in &room_tools.tools {
        assert!(
            !tool.name.to_ascii_lowercase().contains("dark"),
            "Dark Room must expose zero MCP tools, found {}",
            tool.name
        );
    }

    // Querying /api/plugins/dark/summary before /api/dark leaves dark.db uncreated on disk.
    let dark_db_path = h.dir.path().join("dark.db");
    assert!(!dark_db_path.exists());
    let (st, before_body) = get_json(&router, "/api/plugins/dark/summary", &bearer).await;
    assert_eq!(st, 200);
    let before: DarkSummaryResponse = serde_json::from_str(&before_body).unwrap();
    assert_eq!(before.plugin_id, DARK_PLUGIN_ID);
    assert_eq!(before.isolation.isolated_file_name, "dark.db");
    assert!(before.isolation.excluded_from_backups);
    assert!(before.isolation.zero_assistant_tools);
    assert!(before.isolation.zero_turn_hooks);
    assert!(!before.isolation.store_initialized);
    assert!(
        !dark_db_path.exists(),
        "/api/plugins/dark/summary must not open or create dark.db"
    );

    // Send an off-the-record canary phrase to POST /api/dark and verify strict zero leakage.
    let canary = "DARK_CANARY_XYZZY_948271";
    let (st, sse_text, _) = send_req(
        &router,
        Request::post(paths::DARK)
            .header("authorization", &bearer)
            .header("content-type", "application/json")
            .body(Body::from(json!({ "text": canary }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, 200, "dark say failed: {sse_text}");
    assert!(sse_text.contains("Local model reply."));
    assert!(dark_db_path.exists());

    let (st, after_body) = get_json(&router, "/api/plugins/dark/summary", &bearer).await;
    assert_eq!(st, 200);
    let after: DarkSummaryResponse = serde_json::from_str(&after_body).unwrap();
    assert!(after.isolation.store_initialized);
    assert_eq!(after.telemetry.local_replies, 1);
    assert_eq!(after.telemetry.cloud_fallbacks, 0);
    assert!(!after_body.contains(canary));

    for db_name in ["emberhut.db", "emberhut.db-wal"] {
        let p = h.dir.path().join(db_name);
        if p.exists() {
            let bytes = std::fs::read(&p).unwrap();
            assert!(
                !bytes.windows(canary.len()).any(|w| w == canary.as_bytes()),
                "off-the-record canary leaked into {db_name}"
            );
        }
    }

    // When local model fails with allowCloudFallback=true, fallback runs & counter increments.
    h.dark_local.down(true);
    let (st, _) = post_json(
        &router,
        paths::DARK,
        &bearer,
        json!({ "text": "fallback test" }),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(h.dark_cloud.requests().len(), 1);

    let (st, sum2_body) = get_json(&router, "/api/plugins/dark/summary", &bearer).await;
    assert_eq!(st, 200);
    let sum2: DarkSummaryResponse = serde_json::from_str(&sum2_body).unwrap();
    assert_eq!(sum2.telemetry.cloud_fallbacks, 1);

    // Disable allowCloudFallback via plugin config; verify cloud fallback is blocked & revision stored.
    let (st, cfg_body) = post_json(
        &router,
        "/api/plugins/dark/config",
        &bearer,
        json!({
            "preferLocal": true,
            "allowCloudFallback": false,
            "localTemperature": 0.2
        }),
    )
    .await;
    assert_eq!(st, 200);
    let cfg: DarkConfigView = serde_json::from_str(&cfg_body).unwrap();
    assert!(!cfg.allow_cloud_fallback);

    let (st, _) = post_json(
        &router,
        paths::DARK,
        &bearer,
        json!({ "text": "no fallback" }),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(
        h.dark_cloud.requests().len(),
        1,
        "cloud fallback must not run when allowCloudFallback=false"
    );

    // Clear increments clears telemetry counter.
    let (st, _, _) = send_req(
        &router,
        Request::delete(paths::DARK)
            .header("authorization", &bearer)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, 200);

    let (st, sum3_body) = get_json(&router, "/api/plugins/dark/summary", &bearer).await;
    assert_eq!(st, 200);
    let sum3: DarkSummaryResponse = serde_json::from_str(&sum3_body).unwrap();
    assert_eq!(sum3.telemetry.clears, 1);
    assert_eq!(sum3.revisions_count, 1);

    let (st, rev_body) = get_json(&router, "/api/plugins/dark/revisions?limit=10", &bearer).await;
    assert_eq!(st, 200);
    let revs: DarkRevisionsResponse = serde_json::from_str(&rev_body).unwrap();
    assert_eq!(revs.revisions.len(), 1);
    assert!(!revs.revisions[0].allow_cloud_fallback);
    assert!(!rev_body.contains(canary));

    h.state.plugins().shutdown(Duration::from_secs(2)).await;
}

#[tokio::test]
async fn vertical_plugins_openapi_routes_cover_every_documented_status() {
    let h = setup_app_with(&[]).await;
    let bearer = sign_in_bearer(&h.state).await;
    let router = emberhut_server::app::router(h.state.clone(), Duration::from_secs(10));

    let doc: Value = serde_json::to_value(emberhut_server::openapi()).unwrap();
    let mut expected_statuses = BTreeSet::new();
    for (path, item) in doc["paths"].as_object().unwrap() {
        if !(path.starts_with("/api/plugins/parties/")
            || path.starts_with("/api/plugins/health/")
            || path.starts_with("/api/plugins/dark/"))
        {
            continue;
        }
        for (method, op) in item.as_object().unwrap() {
            for status in op["responses"].as_object().unwrap().keys() {
                expected_statuses.insert((
                    method.to_uppercase(),
                    path.clone(),
                    status.parse::<u16>().unwrap(),
                ));
            }
        }
    }
    assert_ne!(expected_statuses, BTreeSet::new());

    let mut observed = BTreeSet::new();
    let mut check = |method: &str, path: &str, status: u16, body: &str| {
        observed.insert((method.to_owned(), path.to_owned(), status));
        let op = &doc["paths"][path][method.to_lowercase()];
        let resp = &op["responses"][&status.to_string()];
        assert!(
            resp.is_object(),
            "undocumented {method} {path} {status}: {body}"
        );
        if let Some(schema) = resp["content"]["application/json"]["schema"].as_object() {
            let mut root = doc.clone();
            for (k, v) in schema {
                root[k] = v.clone();
            }
            let validator = jsonschema::validator_for(&root).unwrap();
            let parsed: Value = serde_json::from_str(body).unwrap();
            let errs: Vec<String> = validator
                .iter_errors(&parsed)
                .map(|e| format!("{e} at {}", e.instance_path()))
                .collect();
            assert_eq!(
                errs,
                Vec::<String>::new(),
                "{method} {path} {status} schema errors"
            );
        }
    };

    // Unauthenticated 401 on all 12 vertical plugin endpoints.
    for (method, path) in [
        ("GET", "/api/plugins/parties/summary"),
        ("POST", "/api/plugins/parties/config"),
        ("POST", "/api/plugins/parties/presets"),
        ("GET", "/api/plugins/parties/activity"),
        ("GET", "/api/plugins/health/summary"),
        ("POST", "/api/plugins/health/config"),
        ("GET", "/api/plugins/health/days"),
        ("GET", "/api/plugins/health/screentime"),
        ("GET", "/api/plugins/health/sync-log"),
        ("GET", "/api/plugins/dark/summary"),
        ("POST", "/api/plugins/dark/config"),
        ("GET", "/api/plugins/dark/revisions"),
    ] {
        let req = Request::builder()
            .method(Method::from_bytes(method.as_bytes()).unwrap())
            .uri(path)
            .body(Body::empty())
            .unwrap();
        let (st, body, _) = send_req(&router, req).await;
        assert_eq!(st, 401, "{method} {path} expected 401");
        check(method, path, st, &body);
    }

    // Parties 200, 400, 404
    let (st, body) = get_json(&router, "/api/plugins/parties/summary", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/parties/summary", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/parties/config",
        &bearer,
        json!({ "defaultMaxTurns": 10 }),
    )
    .await;
    assert_eq!(st, 200);
    check("POST", "/api/plugins/parties/config", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/parties/config",
        &bearer,
        json!({ "defaultMaxTurns": 0 }),
    )
    .await;
    assert_eq!(st, 400);
    check("POST", "/api/plugins/parties/config", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/parties/presets",
        &bearer,
        json!({ "action": "upsert", "presetId": "oa", "name": "QA", "role": "Review schemas" }),
    )
    .await;
    assert_eq!(st, 200);
    check("POST", "/api/plugins/parties/presets", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/parties/presets",
        &bearer,
        json!({ "action": "invalid" }),
    )
    .await;
    assert_eq!(st, 400);
    check("POST", "/api/plugins/parties/presets", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/parties/presets",
        &bearer,
        json!({ "action": "delete", "presetId": "nonexistent" }),
    )
    .await;
    assert_eq!(st, 404);
    check("POST", "/api/plugins/parties/presets", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/parties/activity", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/parties/activity", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/parties/activity?limit=0", &bearer).await;
    assert_eq!(st, 400);
    check("GET", "/api/plugins/parties/activity", st, &body);

    // Health 200, 400
    let (st, body) = get_json(&router, "/api/plugins/health/summary", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/health/summary", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/health/config",
        &bearer,
        json!({ "stepsTarget": 9000.0 }),
    )
    .await;
    assert_eq!(st, 200);
    check("POST", "/api/plugins/health/config", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/health/config",
        &bearer,
        json!({ "stepsTarget": 10.0 }),
    )
    .await;
    assert_eq!(st, 400);
    check("POST", "/api/plugins/health/config", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/days", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/health/days", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/days?days=0", &bearer).await;
    assert_eq!(st, 400);
    check("GET", "/api/plugins/health/days", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/screentime", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/health/screentime", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/screentime?days=0", &bearer).await;
    assert_eq!(st, 400);
    check("GET", "/api/plugins/health/screentime", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/sync-log", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/health/sync-log", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/health/sync-log?limit=0", &bearer).await;
    assert_eq!(st, 400);
    check("GET", "/api/plugins/health/sync-log", st, &body);

    // Dark 200, 400
    let (st, body) = get_json(&router, "/api/plugins/dark/summary", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/dark/summary", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/dark/config",
        &bearer,
        json!({ "localTopK": 40 }),
    )
    .await;
    assert_eq!(st, 200);
    check("POST", "/api/plugins/dark/config", st, &body);

    let (st, body) = post_json(
        &router,
        "/api/plugins/dark/config",
        &bearer,
        json!({ "localTemperature": 9.0 }),
    )
    .await;
    assert_eq!(st, 400);
    check("POST", "/api/plugins/dark/config", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/dark/revisions", &bearer).await;
    assert_eq!(st, 200);
    check("GET", "/api/plugins/dark/revisions", st, &body);

    let (st, body) = get_json(&router, "/api/plugins/dark/revisions?limit=0", &bearer).await;
    assert_eq!(st, 400);
    check("GET", "/api/plugins/dark/revisions", st, &body);

    assert_eq!(
        observed, expected_statuses,
        "vertical plugin OpenAPI statuses mismatch"
    );

    h.state.plugins().shutdown(Duration::from_secs(2)).await;
}
