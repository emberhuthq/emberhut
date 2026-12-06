//! The tasks' model (`/api/tasks-model`): none by default (each runner's own), a choice among the
//! ember's models and Gemini Neon, the session's or its task's model first, a Gemini default
//! only on a runner that has an ACP agent, and flat tool schemas on the runner sessions'
//! endpoint for an ACP agent.
#![expect(clippy::unwrap_used, reason = "a test: a failure here fails it")]

use emberhut_api::ember_model::Provider;
use emberhut_api::mcp::RpcResponse;
use emberhut_api::paths;
use emberhut_api::tasks_model::TasksModel;
use emberhut_core::task::{Owner, TaskChange, Who};
use emberhut_db::NewTask;
use emberhut_server::app::Dependencies;
use emberhut_server::config::AuthMode;
use serde_json::{Value, json};

use crate::common::{Call, TestApp, text};

const BUILD: &str = "token-of-build";
const NEON: &str = "gemini-pro-orchestrator-neon";

async fn app() -> TestApp {
    let app = TestApp::with_dependencies(AuthMode::Enforce, |dependencies, _| Dependencies {
        task_plans: true,
        ..dependencies
    })
    .await;
    app.runners.on(&[("build", "Build box", BUILD)]);
    app.runners.answer(
        "build",
        "/sessions",
        json!({ "id": "r-5", "turn": "r-5:1", "cwd": "/work/app" }),
    );
    app
}

/// The build runner's `/info`, with an ACP agent or without.
fn info(app: &TestApp, acp: bool) {
    app.runners.answer(
        "build",
        "/info",
        json!({ "machine": "build", "engines": [{ "kind": "claude", "available": true },
                { "kind": "acp", "available": acp, "models": [] }] }),
    );
}

/// The model the newest session opened on the build runner asked for.
fn opened_model(app: &TestApp) -> Value {
    let opened = app.runners.requests_to("/sessions");
    opened.last().unwrap().body.clone().unwrap()["model"].clone()
}

async fn start(app: &TestApp, arguments: Value) -> String {
    text(&app.call_tool("thread_start", arguments).await).to_owned()
}

#[tokio::test]
pub(crate) async fn the_tasks_model_is_each_runners_own_until_one_is_chosen() {
    let app = app().await;
    let session = app.sign_in().await;
    let read: TasksModel = app
        .call(Call::get(paths::TASKS_MODEL).token(&session))
        .await
        .read_as();
    assert_eq!(read.default, None);
    assert_eq!(read.label, "Each runner's default");
    assert!(
        read.options
            .iter()
            .any(|o| o.provider == Provider::Gemini && o.model == NEON && o.label == "Gemini Neon"),
        "{:?}",
        read.options
    );
    let refused = app
        .call(
            Call::post(paths::TASKS_MODEL)
                .token(&session)
                .json(&json!({ "choice": { "provider": "gemini", "model": "gemini-nothing" } })),
        )
        .await;
    assert_eq!(refused.status, 400, "{}", refused.text);
    let set: TasksModel = app
        .call(
            Call::post(paths::TASKS_MODEL)
                .token(&session)
                .json(&json!({ "choice": { "provider": "gemini", "model": NEON } })),
        )
        .await
        .read_as();
    assert_eq!(set.default.as_ref().map(|c| c.model.as_str()), Some(NEON));
    assert_eq!(set.label, "Gemini Neon");
    let back: TasksModel = app
        .call(
            Call::post(paths::TASKS_MODEL)
                .token(&session)
                .json(&json!({ "choice": null })),
        )
        .await
        .read_as();
    assert_eq!(back.default, None);
}

#[tokio::test]
pub(crate) async fn a_session_opens_on_its_own_its_tasks_or_the_default_model() {
    let app = app().await;
    let session = app.sign_in().await;
    // No default: the runner's own.
    start(
        &app,
        json!({ "title": "One", "message": "Go.", "cwd": "/work/app" }),
    )
    .await;
    assert_eq!(opened_model(&app), Value::Null);

    // Gemini Neon by default, on a runner with an ACP agent.
    app.call(
        Call::post(paths::TASKS_MODEL)
            .token(&session)
            .json(&json!({ "choice": { "provider": "gemini", "model": NEON } })),
    )
    .await;
    info(&app, true);
    start(
        &app,
        json!({ "title": "Two", "message": "Go.", "cwd": "/work/app" }),
    )
    .await;
    assert_eq!(opened_model(&app), NEON);

    // On a runner without one, the default gives way to the runner's own; asked for, it's refused.
    info(&app, false);
    start(
        &app,
        json!({ "title": "Three", "message": "Go.", "cwd": "/work/app" }),
    )
    .await;
    assert_eq!(opened_model(&app), Value::Null);
    let before = app.runners.requests_to("/sessions").len();
    let refused = start(
        &app,
        json!({ "title": "Four", "message": "Go.", "cwd": "/work/app", "model": "gemini-4-neon" }),
    )
    .await;
    assert!(
        refused.starts_with("Not started: gemini-4-neon runs on an ACP agent"),
        "{refused}"
    );
    assert_eq!(app.runners.requests_to("/sessions").len(), before);

    // A task's own model goes before the default.
    let task = app
        .state
        .tasks()
        .create(
            NewTask {
                title: "Five".to_owned(),
                owner: Some(Owner::Assistant),
                ..NewTask::default()
            },
            Who::Assistant,
        )
        .await
        .unwrap()
        .id;
    app.state
        .tasks()
        .update(
            task,
            TaskChange {
                model: Some(Some("claude-sonnet-5-5".to_owned())),
                ..TaskChange::default()
            },
            Who::Person,
            None,
        )
        .await
        .unwrap();
    start(
        &app,
        json!({ "task_id": task.get(), "title": "Five", "message": "Go.", "cwd": "/work/app" }),
    )
    .await;
    assert_eq!(opened_model(&app), "claude-sonnet-5-5");
}

#[tokio::test]
pub(crate) async fn the_runner_sessions_endpoint_gives_flat_schemas_when_asked() {
    let app = app().await;
    let list = app
        .call(Call::get("/api/runner/mcp").header("authorization", &format!("Bearer {BUILD}")))
        .await
        .json();
    let token = list["mcpServers"][emberhut_api::mcp::SERVER_NAME]["headers"]["Authorization"]
        .as_str()
        .unwrap()
        .to_owned();
    let tools = |flat: bool| {
        let mut call = Call::post(paths::MCP_RUNNER)
            .header("authorization", &token)
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
        if flat {
            call = call.header("x-emberhut-schemas", "flat");
        }
        call
    };
    let full: RpcResponse = app.call(tools(false)).await.read_as();
    let flat: RpcResponse = app.call(tools(true)).await.read_as();
    let names = |r: &RpcResponse| -> Vec<String> {
        r.result.as_ref().unwrap()["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_owned())
            .collect()
    };
    for tool in ["plan_read", "plan_set", "task"] {
        assert!(names(&flat).iter().any(|n| n == tool), "{:?}", names(&flat));
    }
    let schemas = flat.result.unwrap().to_string();
    assert!(
        !schemas.contains("\"$ref\"") && !schemas.contains("\"anyOf\""),
        "{schemas}"
    );
    assert!(full.result.unwrap().to_string().len() >= schemas.len());
}

#[tokio::test]
pub(crate) async fn the_tasks_model_needs_a_session_and_a_body_in_bounds() {
    let app = TestApp::new().await;
    assert_eq!(app.call(Call::get(paths::TASKS_MODEL)).await.status, 401);
    let answer = app
        .call(Call::post(paths::TASKS_MODEL).json(&json!({ "choice": null })))
        .await;
    assert_eq!(answer.status, 401);
    let session = app.sign_in().await;
    let huge = json!({ "choice": { "provider": "gemini", "model": "x".repeat(3 * 1024 * 1024) } })
        .to_string();
    let too_large = app
        .call(Call::post(paths::TASKS_MODEL).token(&session).raw(&huge))
        .await;
    assert_eq!(too_large.status, 413);
    let garbled = app
        .call(
            Call::post(paths::TASKS_MODEL)
                .token(&session)
                .json(&json!({ "choice": 3 })),
        )
        .await;
    assert_eq!(garbled.status, 400);
}
