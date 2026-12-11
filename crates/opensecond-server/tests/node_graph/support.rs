use opensecond_api::paths;
use opensecond_api::state::State;
use opensecond_api::task_thread::BranchTaskReply;
use opensecond_core::RoomId;
use opensecond_core::message::{Author, NewMessage};
use opensecond_core::room::Room;
use opensecond_core::session::Session;
use opensecond_db::Database;
use serde_json::{Value, json};

use crate::common::{Call, TestApp};

pub(crate) fn api_room_id(room: RoomId) -> opensecond_api::ids::RoomId {
    opensecond_api::ids::RoomId::new(room.get())
}

pub(crate) async fn create_room(app: &TestApp, name: &str) -> Room {
    let db = Database::connect(&app.url).await.unwrap();
    db.rooms().create(name, app.clock_now()).await.unwrap()
}

pub(crate) async fn append_user_message(
    app: &TestApp,
    room: RoomId,
    text: &str,
) -> opensecond_api::ids::MessageId {
    let db = Database::connect(&app.url).await.unwrap();
    let stored = db
        .messages()
        .append(
            NewMessage {
                room,
                author: Author::User,
                text: text.to_owned(),
                reply_to: None,
            },
            app.clock_now(),
        )
        .await
        .unwrap();
    opensecond_api::ids::MessageId::new(stored.id.get())
}

pub(crate) async fn branch_thread(
    app: &TestApp,
    session: &Session,
    parent: RoomId,
    anchor_text: &str,
    title: &str,
    start: bool,
) -> BranchTaskReply {
    let anchor = append_user_message(app, parent, anchor_text).await;
    app.call(
        Call::post(&paths::message_branch(anchor))
            .token(session)
            .json(&json!({ "title": title, "start": start })),
    )
    .await
    .read_as()
}

pub(crate) async fn api_state(app: &TestApp, session: &Session, room: RoomId) -> State {
    app.call(
        Call::get(paths::STATE)
            .query(&format!("room={}", room.get()))
            .token(session),
    )
    .await
    .read_as()
}

pub(crate) async fn mcp_tool_names(app: &TestApp, endpoint: &str, token: &str) -> Vec<String> {
    let res = app
        .call(
            Call::post(endpoint)
                .header("authorization", &format!("Bearer {token}"))
                .header("accept", "application/json, text/event-stream")
                .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} })),
        )
        .await;
    assert_eq!(res.status, 200, "{}", res.text);
    let rpc: opensecond_api::mcp::RpcResponse = res.read_as();
    rpc.result.unwrap()["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_owned))
        .collect()
}
