//! `taskStop`: the owner stops a task's worker from its page; its session ends, its run closes
//! and the task goes back to the assistant's to do. Starting a task the owner just answered
//! hands its worker the answer, in one run.

use opensecond_core::task::ask::OptionIn;
use opensecond_core::task::{Status, Who};
use opensecond_server::services::tasks::AskInput;
use serde_json::json;

use crate::common::Call;
use crate::fake_cli::{FakeCli, init, is_user};
use crate::worker_common::{answering_cli, assistant_task, until_ended, worker_app};

#[tokio::test]
async fn task_stop_stops_the_task_s_worker() {
    // A worker that never answers: it runs until it is stopped.
    let cli = FakeCli::new(|_, line| {
        if is_user(line) {
            vec![init("s-1")]
        } else {
            Vec::new()
        }
    });
    let app = worker_app(&cli).await;
    let task = assistant_task(&app, "a long job", false).await;
    app.state.tasks().start_worker(task).await.unwrap();
    assert!(app.state.workers().is_running(task));
    assert_eq!(
        app.state.tasks().status_of(task).await.unwrap(),
        Some(Status::Working)
    );

    let session = app.sign_in().await;
    for body in [
        json!({ "taskStop": "x" }),
        json!({ "taskStop": task.get() }),
    ] {
        let answer = app
            .call(Call::post("/api/settings").token(&session).json(&body))
            .await;
        assert_eq!(answer.status, 200, "{}", answer.text);
    }
    until_ended(&app, task).await;
    assert_eq!(cli.stopped(), [0]);
    assert_eq!(
        app.state.tasks().status_of(task).await.unwrap(),
        Some(Status::Todo)
    );
    let detail = app.state.tasks().detail(task).await.unwrap().unwrap();
    assert_eq!(
        detail.runs.as_ref().unwrap()[0].outcome.as_deref(),
        Some("stopped"),
        "{:?}",
        detail.runs
    );

    let missing = app
        .call(
            Call::post("/api/settings")
                .token(&session)
                .json(&json!({ "taskStop": 999 })),
        )
        .await;
    assert_eq!(missing.status, 400, "no such task: {}", missing.text);
}

#[tokio::test]
async fn starting_a_task_the_owner_just_answered_hands_its_worker_the_answer_in_one_run() {
    let cli = answering_cli("Pushed it and finished.");
    let app = worker_app(&cli).await;
    let task = assistant_task(&app, "the blog redesign", false).await;
    // The worker asked the owner and stopped; the owner answers on the card, and the task waits
    // for its worker to carry on with the answer.
    app.state
        .tasks()
        .ask(
            task,
            AskInput {
                question: "Which accent colour?".to_owned(),
                options: vec![
                    OptionIn::Plain("Saffron".to_owned()),
                    OptionIn::Plain("Lapis".to_owned()),
                ],
                action: Some("Pick the accent".to_owned()),
                ..AskInput::default()
            },
            Who::Worker,
        )
        .await
        .unwrap();
    app.state.tasks().decide(task, "Saffron").await.unwrap();

    // The owner taps Start now before the workers' next look: that start carries the answer.
    app.state.tasks().start_worker(task).await.unwrap();
    until_ended(&app, task).await;
    let said = cli.said();
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(
        said[0].contains("The person answered \"Which accent colour?\""),
        "{}",
        said[0]
    );

    // Nothing is left queued, so no second run carries the same answer again.
    app.state.workers().tick().await.unwrap();
    until_ended(&app, task).await;
    assert_eq!(cli.said().len(), 1, "one run, with the answer");
    let history = app.state.tasks().history_of(task).await.unwrap();
    assert!(
        history
            .iter()
            .any(|h| h.text == "Picked up again with the owner's answer"),
        "{history:?}"
    );
    assert!(
        !history.iter().any(|h| h.text == "A worker started on it"),
        "{history:?}"
    );
}
