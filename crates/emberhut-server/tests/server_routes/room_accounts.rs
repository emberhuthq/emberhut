//! Per-room account overrides (`GET`/`POST /api/rooms/{id}/account`), `State.roomAccount`,
//! non-Claude ACP provider status without fake meters, headroom Auto selection, and hut
//! session account forwarding.
#![expect(
    clippy::unwrap_used,
    reason = "integration tests assert explicit HTTP and DB responses directly"
)]
#![expect(
    clippy::too_many_lines,
    reason = "end-to-end room account scenarios assert multi-step state cleanly"
)]

use std::sync::Arc;

use emberhut_api::chat::ChatPage;
use emberhut_api::ember_model::Provider;
use emberhut_api::paths;
use emberhut_api::room_account::{AccountMode, ProviderStatus, RoomAccountPage};
use emberhut_api::state::State;
use emberhut_core::RoomId;
use emberhut_core::account::{AccountUse, PROVIDER_CLAUDE};
use emberhut_core::task::Who;
use emberhut_db::{Database, NewTask, NewTaskThread};
use emberhut_server::app::Dependencies;
use emberhut_server::services::acp::engine::EngineSwitch;
use emberhut_server::services::acp::{AcpAssistant, AcpConfig};
use emberhut_server::services::claude::{ClaudeAssistant, Launch};
use emberhut_server::services::ember_model::{Catalog, EmberModels};
use emberhut_server::services::talk::Assistant;
use jiff::Timestamp;
use serde_json::json;

use crate::common::{Call, TestApp};
use crate::fake_cli::{FakeCli, config, error_result, init, is_user, rejected, result};

fn api_room_id(room: RoomId) -> emberhut_api::ids::RoomId {
    emberhut_api::ids::RoomId::from(room.get())
}

fn launch_account(launch: &Launch) -> String {
    launch
        .var("CLAUDE_CONFIG_DIR")
        .unwrap_or_default()
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_owned()
}

fn make_account(
    machine: &str,
    id: &str,
    name: &str,
    five: f64,
    week: f64,
    checked: Timestamp,
) -> AccountUse {
    let mut a = AccountUse::new(machine, id, name);
    a.logged_in = true;
    a.enabled = true;
    a.used5h = Some(five);
    a.used7d = Some(week);
    a.resets5h = Some(
        checked
            .checked_add(jiff::SignedDuration::from_hours(3))
            .unwrap(),
    );
    a.resets7d = Some(
        checked
            .checked_add(jiff::SignedDuration::from_hours(48))
            .unwrap(),
    );
    a.checked = Some(checked);
    a
}

fn stub_cli() -> Arc<FakeCli> {
    FakeCli::new(|_, line| {
        if !is_user(line) {
            return Vec::new();
        }
        let said = line["message"]["content"].as_str().unwrap_or_default();
        vec![init("s-local"), result(&format!("CLI: {said}"))]
    })
}

async fn switch_app(cli: Arc<FakeCli>, account_dirs: &[(&str, &str)]) -> TestApp {
    let dirs: Vec<(String, String)> = account_dirs
        .iter()
        .map(|&(id, dir)| (id.to_owned(), dir.to_owned()))
        .collect();
    let made: Arc<std::sync::Mutex<Option<EmberModels>>> = Arc::default();
    let kept = Arc::clone(&made);
    TestApp::with_agent_and(
        move |db, clock, _| {
            let pairs: Vec<(&str, &str)> =
                dirs.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            let claude = Arc::new(
                ClaudeAssistant::new(
                    config(&pairs),
                    Arc::clone(&cli) as _,
                    db.settings(),
                    db.rooms(),
                    Arc::clone(&clock) as _,
                )
                .with_accounts(db.prefs())
                .with_usage(db.usage()),
            );
            let acp = Arc::new(AcpAssistant::new(
                AcpConfig {
                    command: "acp-agent".into(),
                    args: vec!["acp".to_owned()],
                    model: None,
                    workdir: Some("/work".into()),
                    mcp_url: format!("http://127.0.0.1:18990{}", paths::MCP_ROOM),
                    max_sessions: 4,
                },
                cli as _,
                db.settings(),
                Arc::clone(&clock) as _,
            ));
            let catalog = Catalog::default()
                .with(
                    Provider::Claude,
                    &["claude-sonnet-4-6=Claude Sonnet 4.6".to_owned()],
                    account_dirs
                        .iter()
                        .map(|(id, _)| (*id).to_owned())
                        .collect(),
                )
                .with(
                    Provider::Gemini,
                    &["gemini-pro-orchestrator-neon=Gemini Neon".to_owned()],
                    vec!["Google AI Ultra".to_owned()],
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
            Arc::new(EngineSwitch::new(claude, Some(acp), models)) as Arc<dyn Assistant>
        },
        move |dependencies, _| Dependencies {
            ember_models: kept.lock().unwrap().clone(),
            ..dependencies
        },
    )
    .await
}

#[tokio::test]
pub(crate) async fn claude_room_accounts_support_auto_override_inheritance_clear_and_validation() {
    let app = switch_app(
        stub_cli(),
        &[("max-1", "/accounts/max-1"), ("max-2", "/accounts/max-2")],
    )
    .await;
    app.runners.on(&[("box", "Workstation", "tok-box")]);
    app.state.runners().heard("box");

    let db = Database::connect(&app.url).await.unwrap();
    let now = app.clock_now();
    let mut non_claude = make_account("box", "openrouter", "OpenRouter", 0.0, 0.0, now);
    non_claude.provider = "api".to_owned();
    non_claude.opt_in = true;
    let mut scoped = make_account("box", "team-only", "Team Only", 5.0, 5.0, now);
    scoped.scope = "team".to_owned();
    db.usage()
        .replace(
            "box",
            &[
                make_account("box", "max-1", "Max 1 (personal)", 65.0, 40.0, now),
                make_account("box", "max-2", "Max 2 (work)", 12.0, 20.0, now),
                non_claude,
                scoped,
            ],
            now,
        )
        .await
        .unwrap();

    let parent = db.rooms().create("Backend", now).await.unwrap();
    let (_task, child) = db
        .tasks()
        .create_with_thread(
            NewTask {
                title: "Thread".to_owned(),
                thread: Some(NewTaskThread {
                    parent: parent.id,
                    anchor: None,
                    name: None,
                }),
                ..NewTask::default()
            },
            Who::Person,
            now,
        )
        .await
        .unwrap();
    let child = child.unwrap();

    // Unauthenticated access -> 401; invalid id -> 400; missing room -> 404.
    assert_eq!(
        app.call(Call::get(&paths::room_account(api_room_id(parent.id))))
            .await
            .status,
        401
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_account(api_room_id(parent.id)))
                .json(&json!({ "account": "max-1" })),
        )
        .await
        .status,
        401
    );

    let session = app.sign_in().await;
    assert_eq!(
        app.call(Call::get("/api/rooms/0/account").token(&session))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::get("/api/rooms/999999/account").token(&session))
            .await
            .status,
        404
    );
    assert_eq!(
        app.call(
            Call::post("/api/rooms/999999/account")
                .token(&session)
                .json(&json!({ "account": "max-1" })),
        )
        .await
        .status,
        404
    );

    // Default Auto mode picks Max 2 (80% room > 35% room), excluding non-Claude & scoped rows.
    let initial: RoomAccountPage = app
        .call(Call::get(&paths::room_account(api_room_id(parent.id))).token(&session))
        .await
        .read_as();
    assert_eq!(initial.provider, PROVIDER_CLAUDE);
    assert_eq!(initial.own, None);
    assert_eq!(initial.default_mode, AccountMode::Auto);
    assert_eq!(initial.default_label, "Auto (Max 2)");
    assert!(initial.selectable);
    assert_eq!(initial.accounts.len(), 2);
    assert_eq!(
        initial
            .accounts
            .iter()
            .filter(|opt| opt.best)
            .map(|opt| opt.id.as_str())
            .collect::<Vec<_>>(),
        ["max-2"]
    );
    assert_eq!(initial.current.mode, AccountMode::Auto);
    assert!(!initial.current.own);
    assert_eq!(initial.current.label, "Auto · Max 2");
    assert_eq!(initial.current.used_5h, Some(12.0));
    assert_eq!(initial.current.used_7d, Some(20.0));

    // State carries `roomAccount` for the requested room.
    let state: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", parent.id.get()))
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(state.room_account, Some(initial.current.clone()));

    // Pin parent room to Max 1.
    let pinned: RoomAccountPage = app
        .call(
            Call::post(&paths::room_account(api_room_id(parent.id)))
                .token(&session)
                .json(&json!({ "account": "max-1" })),
        )
        .await
        .read_as();
    assert_eq!(pinned.own.as_deref(), Some("max-1"));
    assert_eq!(pinned.current.mode, AccountMode::Pinned);
    assert!(pinned.current.own);
    assert_eq!(pinned.current.account_id.as_deref(), Some("max-1"));
    assert_eq!(pinned.current.label, "Max 1");
    assert_eq!(pinned.current.used_5h, Some(65.0));

    // Chat recorded an event line.
    let history: ChatPage = app
        .call(
            Call::get(paths::HISTORY)
                .query(&format!("room={}", parent.id.get()))
                .token(&session),
        )
        .await
        .read_as();
    assert!(
        history
            .chat
            .iter()
            .any(|line| line.event && line.text == "Now using account Max 1 in this room."),
        "expected room account event line in {:?}",
        history.chat
    );

    // Child room inherits parent's Max 1 account while reporting own: None.
    let inherited: RoomAccountPage = app
        .call(Call::get(&paths::room_account(api_room_id(child.id))).token(&session))
        .await
        .read_as();
    assert_eq!(inherited.own, None);
    assert_eq!(inherited.current.account_id.as_deref(), Some("max-1"));
    assert!(!inherited.current.own);

    // Unknown or wrong-scope account -> 400.
    assert_eq!(
        app.call(
            Call::post(&paths::room_account(api_room_id(parent.id)))
                .token(&session)
                .json(&json!({ "account": "does-not-exist" })),
        )
        .await
        .status,
        400
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_account(api_room_id(parent.id)))
                .token(&session)
                .json(&json!({ "account": "team-only" })),
        )
        .await
        .status,
        400
    );

    // Clear parent room back to default (`account: null`).
    let cleared: RoomAccountPage = app
        .call(
            Call::post(&paths::room_account(api_room_id(parent.id)))
                .token(&session)
                .json(&json!({ "account": null })),
        )
        .await
        .read_as();
    assert_eq!(cleared.own, None);
    assert_eq!(cleared.current.mode, AccountMode::Auto);
    assert_eq!(cleared.current.label, "Auto · Max 2");

    // Child follows parent back to Auto.
    let child_after: RoomAccountPage = app
        .call(Call::get(&paths::room_account(api_room_id(child.id))).token(&session))
        .await
        .read_as();
    assert_eq!(child_after.current.account_id.as_deref(), Some("max-2"));
}

#[tokio::test]
pub(crate) async fn gemini_room_accounts_show_clean_provider_status_without_usage_bars() {
    let app = switch_app(stub_cli(), &[("max-1", "/accounts/max-1")]).await;
    let session = app.sign_in().await;
    let db = Database::connect(&app.url).await.unwrap();
    let room = db.rooms().create("Design", app.clock_now()).await.unwrap();

    // Switch room model to Gemini Neon.
    let model_res = app
        .call(Call::post(paths::EMBER_MODEL).token(&session).json(&json!({
            "room": room.id.get(),
            "choice": {
                "provider": "gemini",
                "model": "gemini-pro-orchestrator-neon"
            }
        })))
        .await;
    assert_eq!(model_res.status, 200, "{}", model_res.text);

    let page: RoomAccountPage = app
        .call(Call::get(&paths::room_account(api_room_id(room.id))).token(&session))
        .await
        .read_as();
    assert_eq!(page.provider, "gemini");
    assert!(!page.selectable);
    assert_eq!(page.default_mode, AccountMode::ProviderManaged);
    assert_eq!(page.accounts, []);
    assert_eq!(page.current.used_5h, None);
    assert_eq!(page.current.used_7d, None);
    let info = page.provider_info.as_ref().unwrap();
    assert_eq!(info.kind, "gemini");
    assert_eq!(info.label, "Google AI Ultra");
    assert_eq!(info.auth_mode.as_deref(), Some("CLI session"));
    assert_eq!(info.status, ProviderStatus::Connected);
    assert!(!info.supports_usage);

    // State matches zero fake quota bars.
    let state: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", room.id.get()))
                .token(&session),
        )
        .await
        .read_as();
    let badge = state.room_account.unwrap();
    assert_eq!(badge.provider, "gemini");
    assert_eq!(badge.used_5h, None);
    assert_eq!(badge.used_7d, None);

    // Pinning a Claude account on a Gemini room is refused cleanly.
    assert_eq!(
        app.call(
            Call::post(&paths::room_account(api_room_id(room.id)))
                .token(&session)
                .json(&json!({ "account": "max-1" })),
        )
        .await
        .status,
        400
    );
}

#[tokio::test]
pub(crate) async fn claude_auto_picks_highest_headroom_and_overlays_pool_limits() {
    let cli = FakeCli::new(|launch, line| {
        if !is_user(line) {
            return Vec::new();
        }
        if launch_account(launch) == "max-2" {
            vec![
                init("s-2"),
                rejected(1_900_000_000),
                error_result("You've hit your limit · resets 5pm"),
            ]
        } else {
            vec![init("s-1"), result("Answered cleanly")]
        }
    });
    let app = switch_app(
        Arc::clone(&cli),
        &[("max-1", "/accounts/max-1"), ("max-2", "/accounts/max-2")],
    )
    .await;
    app.runners.on(&[("box", "Workstation", "tok-box")]);
    app.state.runners().heard("box");

    let db = Database::connect(&app.url).await.unwrap();
    let now = app.clock_now();
    // `max-1` is 94% used (only 6% left), while `max-2` has 85% left -> Auto should pick `max-2` first.
    db.usage()
        .replace(
            "box",
            &[
                make_account("box", "max-1", "Max 1", 94.0, 20.0, now),
                make_account("box", "max-2", "Max 2", 15.0, 10.0, now),
            ],
            now,
        )
        .await
        .unwrap();

    let session = app.sign_in().await;
    let reply = app
        .call(
            Call::post(paths::TALK)
                .token(&session)
                .json(&json!({ "text": "Check quota headroom" })),
        )
        .await;
    assert_eq!(reply.status, 200);
    app.settle().await;

    let launches = cli.launches();
    assert!(launches.len() >= 2);
    assert_eq!(
        launch_account(&launches[0]),
        "max-2",
        "Auto mode should try the account with the most headroom first"
    );
    assert_eq!(
        launch_account(&launches[1]),
        "max-1",
        "Failover should move to max-1 once max-2 hits a rate limit"
    );

    // Live pool limit on `max-2` is overlaid onto `State.roomAccount` and `GET /api/rooms/1/account`.
    let page: RoomAccountPage = app
        .call(Call::get(&paths::room_account(api_room_id(RoomId::MAIN))).token(&session))
        .await
        .read_as();
    let max2 = page.accounts.iter().find(|a| a.id == "max-2").unwrap();
    assert!(max2.limited_until.is_some());
    assert!(max2.limited_why.is_some());
}

#[tokio::test]
pub(crate) async fn hut_turns_forward_claude_account_and_omit_for_gemini() {
    let app = switch_app(
        stub_cli(),
        &[("max-1", "/accounts/max-1"), ("max-2", "/accounts/max-2")],
    )
    .await;
    app.runners.on(&[("box", "Workstation", "tok-box")]);
    app.state.runners().heard("box");

    let db = Database::connect(&app.url).await.unwrap();
    let now = app.clock_now();
    db.usage()
        .replace(
            "box",
            &[
                make_account("box", "max-1", "Max 1", 25.0, 20.0, now),
                make_account("box", "max-2", "Max 2", 10.0, 10.0, now),
            ],
            now,
        )
        .await
        .unwrap();

    let room = db.rooms().create("Hut Room", now).await.unwrap();
    let session = app.sign_in().await;

    // Pin target to Workstation and account to max-2.
    assert_eq!(
        app.call(
            Call::post(&paths::room_target(api_room_id(room.id)))
                .token(&session)
                .json(&json!({
                    "target": {
                        "machine": "box",
                        "cwd": "~/work",
                        "worktree": false
                    }
                })),
        )
        .await
        .status,
        200
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_account(api_room_id(room.id)))
                .token(&session)
                .json(&json!({ "account": "max-2" })),
        )
        .await
        .status,
        200
    );

    // Script runner SSE stream so HutAssistant finishes cleanly.
    app.runners
        .answer("box", "/sessions", json!({ "id": "rs-1", "turn": "t-1" }));
    app.runners.live(&[
        "event: step\n",
        "data: {\"kind\":\"text\",\"text\":\"On it.\"}\n\n",
        "event: done\n",
        "data: {\"turn\":\"t-1\",\"status\":\"done\",\"text\":\"On it.\"}\n\n",
    ]);

    assert_eq!(
        app.call(
            Call::post(paths::TALK)
                .token(&session)
                .json(&json!({ "room": room.id.get(), "text": "Run on max-2" })),
        )
        .await
        .status,
        200
    );
    app.settle().await;

    let first_sessions = app.runners.requests_to("/sessions");
    let open_claude = first_sessions
        .iter()
        .find(|r| r.machine == "box" && r.verb == "POST" && r.path == "/sessions")
        .expect("expected POST /sessions on hut");
    assert_eq!(
        open_claude.body.as_ref().unwrap()["account"],
        json!("max-2")
    );
    let prior_count = first_sessions.len();

    // Switch same hut room to Gemini Neon and expire previous hut session id so a new /sessions call happens.
    assert_eq!(
        app.call(Call::post(paths::EMBER_MODEL).token(&session).json(&json!({
            "room": room.id.get(),
            "choice": {
                "provider": "gemini",
                "model": "gemini-pro-orchestrator-neon"
            }
        })),)
            .await
            .status,
        200
    );
    app.runners
        .answer("box", "/sessions", json!({ "id": "rs-2", "turn": "t-2" }));
    app.runners.refuse("box", "/sessions/rs-1/send", "gone");
    app.runners.live(&[
        "event: done\n",
        "data: {\"turn\":\"t-2\",\"status\":\"done\",\"text\":\"Gemini ok.\"}\n\n",
    ]);

    assert_eq!(
        app.call(
            Call::post(paths::TALK)
                .token(&session)
                .json(&json!({ "room": room.id.get(), "text": "Now Gemini" })),
        )
        .await
        .status,
        200
    );
    app.settle().await;

    let open_gemini = app
        .runners
        .requests_to("/sessions")
        .into_iter()
        .skip(prior_count)
        .find(|r| r.machine == "box" && r.verb == "POST" && r.path == "/sessions")
        .expect("expected new POST /sessions for Gemini on hut");
    let body = open_gemini.body.unwrap();
    assert_eq!(body["model"], json!("gemini-pro-orchestrator-neon"));
    assert!(
        body.get("account").is_none(),
        "Gemini ACP turns on huts must NEVER pass an account field: {body}"
    );
}
