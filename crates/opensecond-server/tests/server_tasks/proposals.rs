//! `propose_task` and the proposal routes: a proposal rides on the reply of its turn, in the
//! state's `chat` and in `GET /api/history`; Start branches that reply into the assistant's own
//! task thread once, however often it is tapped; Not now sets it aside; neither asks anything
//! of the person.
#![expect(
    clippy::too_many_lines,
    reason = "walks one proposal's whole life and every documented status"
)]

use opensecond_api::chat::ChatPage;
use opensecond_api::ids::ProposalId;
use opensecond_api::paths;
use opensecond_api::proposals::{ProposalKind, ProposalReply, ProposalState};
use opensecond_api::state::State;
use opensecond_core::RoomId;
use opensecond_core::task::{Owner, TaskId};
use opensecond_db::Database;
use serde_json::json;

use crate::common::{Call, TestApp, text};

fn main_room() -> opensecond_api::ids::RoomId {
    opensecond_api::ids::RoomId::new(RoomId::MAIN.get())
}

#[tokio::test]
pub(crate) async fn proposals_ride_on_the_reply_and_start_once() {
    let app = TestApp::new().await;
    let db = Database::connect(&app.url).await.unwrap();

    // The assistant proposes during its turn: a task, a routine, one more, and no fourth.
    for (title, kind) in [
        ("Tidy the release notes", "task"),
        ("Weekly dependency check", "routine"),
        ("Draft the changelog", "task"),
    ] {
        let proposed = app
            .call_tool(
                "propose_task",
                json!({
                    "title": title,
                    "summary": "Group the fixes and cut the repeats.",
                    "scope": "docs only",
                    "eta": "about an hour",
                    "kind": kind,
                }),
            )
            .await;
        assert_ne!(proposed.is_error, Some(true), "{}", text(&proposed));
        assert!(
            text(&proposed).starts_with("Proposed \""),
            "{}",
            text(&proposed)
        );
    }
    let fourth = app
        .call_tool(
            "propose_task",
            json!({ "title": "One more", "summary": "Too many." }),
        )
        .await;
    assert_eq!(fourth.is_error, Some(true));
    let odd = app
        .call_tool(
            "propose_task",
            json!({ "title": "Odd", "summary": "Odd kind.", "kind": "errand" }),
        )
        .await;
    assert_eq!(odd.is_error, Some(true));

    app.assistant.answers(&[], Some("I can take these on."));
    app.state
        .talk()
        .talk(
            RoomId::MAIN,
            "What's left before the release?".to_owned(),
            None,
        )
        .await
        .unwrap();
    app.settle().await;

    let chat = app.state.state().state(RoomId::MAIN).await.unwrap().chat;
    let reply = chat.last().unwrap();
    assert_eq!(reply.text, "I can take these on.");
    assert_eq!(reply.proposals.len(), 3);
    let first = &reply.proposals[0];
    assert_eq!(first.title, "Tidy the release notes");
    assert_eq!(first.kind, ProposalKind::Task);
    assert_eq!(first.scope.as_deref(), Some("docs only"));
    assert_eq!(first.state, ProposalState::Proposed);
    assert_eq!(reply.proposals[1].kind, ProposalKind::Routine);
    let (task_card, routine_card) = (first.id, reply.proposals[1].id);
    let tasks_before = db.tasks().open().await.unwrap().len();

    // 401 without a device.
    for path in [
        paths::room_proposal_start(main_room(), task_card),
        paths::room_proposal_dismiss(main_room(), task_card),
    ] {
        assert_eq!(app.call(Call::post(&path)).await.status, 401, "{path}");
    }
    let session = app.sign_in().await;

    // 400 on ids that can't be; 404 on a proposal of another room, or none.
    for path in [
        "/api/rooms/0/proposals/1/start".to_owned(),
        "/api/rooms/1/proposals/0/dismiss".to_owned(),
    ] {
        assert_eq!(
            app.call(Call::post(&path).token(&session)).await.status,
            400,
            "{path}"
        );
    }
    let elsewhere = db.rooms().create("Atlas", app.clock_now()).await.unwrap();
    let atlas = opensecond_api::ids::RoomId::new(elsewhere.id.get());
    for path in [
        paths::room_proposal_start(atlas, task_card),
        paths::room_proposal_dismiss(atlas, task_card),
        paths::room_proposal_start(main_room(), ProposalId::new(9_999)),
        paths::room_proposal_dismiss(main_room(), ProposalId::new(9_999)),
    ] {
        assert_eq!(
            app.call(Call::post(&path).token(&session)).await.status,
            404,
            "{path}"
        );
    }

    // Start: one task thread, the assistant's own, asking nothing of the person; a second tap
    // answers the same.
    let started = app
        .call(Call::post(&paths::room_proposal_start(main_room(), task_card)).token(&session))
        .await;
    assert_eq!(started.status, 200, "{}", started.text);
    let started: ProposalReply = started.read_as();
    assert!(started.ok);
    assert_eq!(started.proposal.state, ProposalState::Started);
    let task_id = started.proposal.task_id.unwrap();
    let thread_room = started.proposal.thread_room.unwrap();
    assert!(started.proposal.task_key.is_some());
    let again: ProposalReply = app
        .call(Call::post(&paths::room_proposal_start(main_room(), task_card)).token(&session))
        .await
        .read_as();
    assert_eq!(again.proposal, started.proposal);
    assert_eq!(db.tasks().open().await.unwrap().len(), tasks_before + 1);
    let task = db
        .tasks()
        .get(TaskId::new(task_id.get()))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(task.title, "Tidy the release notes");
    assert_eq!(task.owner, Owner::Assistant);
    assert_eq!(task.action, None);
    assert!(task.body.as_deref().unwrap().contains("Scope: docs only"));
    let thread = db
        .rooms()
        .get(RoomId::new(thread_room.get()))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(thread.task, Some(task.id));

    // Not now: set aside; a started one stays started.
    let dismissed: ProposalReply = app
        .call(Call::post(&paths::room_proposal_dismiss(main_room(), routine_card)).token(&session))
        .await
        .read_as();
    assert_eq!(dismissed.proposal.state, ProposalState::Dismissed);
    assert_eq!(dismissed.proposal.task_id, None);
    let kept: ProposalReply = app
        .call(Call::post(&paths::room_proposal_dismiss(main_room(), task_card)).token(&session))
        .await
        .read_as();
    assert_eq!(kept.proposal.state, ProposalState::Started);
    assert_eq!(db.tasks().open().await.unwrap().len(), tasks_before + 1);
    assert!(
        db.tasks().asking().await.unwrap().is_empty(),
        "nothing under Needs you"
    );

    // The chat shows where each one is, in the state and in history alike.
    let state: State = app
        .call(Call::get(paths::STATE).token(&session))
        .await
        .read_as();
    let history: ChatPage = app
        .call(Call::get(paths::HISTORY).query("room=1").token(&session))
        .await
        .read_as();
    for chat in [state.chat, history.chat] {
        let line = chat.iter().find(|m| !m.proposals.is_empty()).unwrap();
        let states: Vec<&ProposalState> = line.proposals.iter().map(|p| &p.state).collect();
        assert_eq!(
            states,
            [
                &ProposalState::Started,
                &ProposalState::Dismissed,
                &ProposalState::Proposed
            ]
        );
        assert_eq!(line.proposals[0].thread_room, Some(thread_room));
        assert!(
            chat.iter()
                .filter(|m| m.mine)
                .all(|m| m.proposals.is_empty())
        );
    }
}
