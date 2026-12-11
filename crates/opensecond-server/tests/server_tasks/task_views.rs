//! The Tasks list's filters and views over HTTP: a filter's tasks with each value's count,
//! typed words offered as a filter, and saved views kept for every device.

use opensecond_api::state::State;
use opensecond_api::task_filter::{ParsedFilter, TaskQueryAnswer, TaskView, TaskViews};
use opensecond_core::task::{Owner, TaskChange, Who};
use opensecond_db::NewTask;
use serde_json::json;

use crate::common::{Call, TestApp};

fn new(title: &str) -> NewTask {
    NewTask {
        title: title.to_owned(),
        ..NewTask::default()
    }
}

#[tokio::test]
pub(crate) async fn a_filter_keeps_its_tasks_with_counts_and_reads_typed_words() {
    let app = TestApp::new().await;
    let session = app.sign_in().await;
    let tasks = app.state.tasks();
    let asks = tasks
        .create(
            NewTask {
                owner: Some(Owner::Assistant),
                ..new("Pick the tulips")
            },
            Who::Assistant,
        )
        .await
        .unwrap();
    tasks
        .update(
            asks.id,
            TaskChange {
                action: Some(Some("Pick one".to_owned())),
                ..TaskChange::default()
            },
            Who::Assistant,
            None,
        )
        .await
        .unwrap();
    tasks
        .create(new("Water the beds"), Who::Person)
        .await
        .unwrap();

    let query =
        |body: serde_json::Value| Call::post("/api/tasks/query").token(&session).json(&body);
    let all: TaskQueryAnswer = app.call(query(json!({}))).await.read_as();
    assert_eq!(all.total, 2);
    let state = all
        .facets
        .iter()
        .find(|f| f.facet.as_str() == "state")
        .unwrap();
    let count = |value: &str| {
        state
            .values
            .iter()
            .find(|v| v.value == value)
            .map(|v| v.count)
    };
    assert_eq!(
        (count("needs_you"), count("not_started")),
        (Some(1), Some(1))
    );
    assert!(
        all.tasks.iter().all(|t| t.section.is_some()),
        "each task has its section"
    );

    let mine: TaskQueryAnswer = app
        .call(query(json!({
            "filter": { "facets": [{ "facet": "owner", "values": ["mine"] }] },
            "sort": "updated"
        })))
        .await
        .read_as();
    assert_eq!(
        mine.tasks
            .iter()
            .map(|t| t.title.as_str())
            .collect::<Vec<_>>(),
        ["Water the beds"]
    );
    assert_eq!(
        app.call(query(json!({ "limit": "many" }))).await.status,
        400
    );
    assert_eq!(
        app.call(Call::post("/api/tasks/query").json(&json!({})))
            .await
            .status,
        401
    );

    let state: State = app
        .call(Call::get("/api/state").token(&session))
        .await
        .read_as();
    let needs = state.needs.unwrap();
    assert_eq!(needs.total, needs.tasks + needs.sessions + needs.approvals);
    assert!(
        state
            .task_views
            .iter()
            .any(|v| v.id == "mine" && v.count == 1)
    );
}

#[tokio::test]
pub(crate) async fn typed_words_are_offered_as_a_filter() {
    let app = TestApp::new().await;
    let session = app.sign_in().await;
    let parse =
        |body: serde_json::Value| Call::post("/api/tasks/parse").token(&session).json(&body);
    let parsed: ParsedFilter = app
        .call(parse(json!({ "text": "mine waiting on me tulips" })))
        .await
        .read_as();
    assert_eq!(
        parsed.source.as_str(),
        "keywords",
        "no model: known words only"
    );
    assert_eq!(
        parsed
            .chips
            .iter()
            .map(|c| c.facet.as_str().to_owned())
            .collect::<Vec<_>>(),
        ["owner", "state"]
    );
    assert_eq!(parsed.rest, "tulips");
    assert_eq!(
        app.call(parse(json!({ "text": "x".repeat(501) })))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::post("/api/tasks/parse").json(&json!({ "text": "mine" })))
            .await
            .status,
        401
    );
}

#[tokio::test]
pub(crate) async fn views_are_saved_changed_and_dropped_for_every_device() {
    let app = TestApp::new().await;
    let session = app.sign_in().await;
    let views = |call: Call| call.token(&session);
    let builtin: TaskViews = app
        .call(views(Call::get("/api/task-views")))
        .await
        .read_as();
    assert!(builtin.views.iter().all(|v| v.builtin));
    assert_eq!(builtin.views[0].id, "needs-today");
    assert_eq!(app.call(Call::get("/api/task-views")).await.status, 401);

    let body = json!({
        "name": "Blocked this week",
        "filter": { "facets": [{ "facet": "state", "values": ["blocked"] }] },
        "sort": "deadline",
        "pinned": true
    });
    let saved: TaskView = app
        .call(views(Call::post("/api/task-views")).json(&body))
        .await
        .read_as();
    assert!(!saved.builtin && saved.pinned);
    assert_eq!(
        saved
            .sort
            .as_ref()
            .map(opensecond_api::task_filter::TaskSort::as_str),
        Some("deadline")
    );
    assert_eq!(
        app.call(views(Call::post("/api/task-views")).json(&json!({ "name": "", "filter": {} })))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::post("/api/task-views").json(&body))
            .await
            .status,
        401
    );

    let path = format!("/api/task-views/{}", saved.id);
    let changed: TaskView = app
        .call(views(Call::patch(&path)).json(&json!({ "name": "Stuck ones", "pinned": false })))
        .await
        .read_as();
    assert_eq!(
        (changed.name.as_str(), changed.pinned),
        ("Stuck ones", false)
    );
    assert_eq!(
        app.call(views(Call::patch(&path)).json(&json!({ "name": "  " })))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::patch(&path).json(&json!({ "pinned": true })))
            .await
            .status,
        401
    );
    assert_eq!(
        app.call(views(Call::patch("/api/task-views/999")).json(&json!({ "pinned": true })))
            .await
            .status,
        404
    );
    let listed: TaskViews = app
        .call(views(Call::get("/api/task-views")))
        .await
        .read_as();
    assert_eq!(listed.views.last().unwrap().name, "Stuck ones");

    assert_eq!(app.call(Call::delete(&path)).await.status, 401);
    assert_eq!(app.call(views(Call::delete(&path))).await.status, 200);
    assert_eq!(app.call(views(Call::delete(&path))).await.status, 404);
}
