//! `OpenAPI` coverage tests for ADR 0038 Phase 3 routes: node card and sideways link endpoints.
#![expect(
    clippy::too_many_lines,
    reason = "exercises 200/400/401/404 status codes explicitly"
)]

use opensecond_api::node::{
    DropNodeLinkReply, LinkKind, NodeCard, NodeCardResponse, NodeLinksResponse, SetNodeLinkReply,
};
use opensecond_api::paths;
use opensecond_core::RoomId;
use opensecond_db::Database;
use serde_json::json;

use crate::common::{Call, TestApp};

#[tokio::test]
pub(crate) async fn node_routes_cover_card_and_link_statuses() {
    let app = TestApp::new().await;
    let db = Database::connect(&app.url).await.unwrap();
    let other = db.rooms().create("Atlas", app.clock_now()).await.unwrap();
    let main_id = opensecond_api::ids::RoomId::new(RoomId::MAIN.get());
    let other_id = opensecond_api::ids::RoomId::new(other.id.get());
    let missing_id = opensecond_api::ids::RoomId::new(999_999);

    // 401 when unauthenticated.
    assert_eq!(
        app.call(Call::get(&paths::room_card(main_id))).await.status,
        401
    );
    assert_eq!(
        app.call(Call::put(&paths::room_card(main_id)).json(&json!({ "summary": "Hello" })))
            .await
            .status,
        401
    );
    assert_eq!(
        app.call(Call::get(&paths::room_links(main_id)))
            .await
            .status,
        401
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_links(main_id))
                .json(&json!({ "to": other.id.get(), "kind": "relates_to" })),
        )
        .await
        .status,
        401
    );
    assert_eq!(
        app.call(Call::delete(&paths::room_link(main_id, 1)))
            .await
            .status,
        401
    );

    let session = app.sign_in().await;

    // 400 and 404 on GET / PUT card.
    assert_eq!(
        app.call(Call::get("/api/rooms/0/card").token(&session))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::get(&paths::room_card(missing_id)).token(&session))
            .await
            .status,
        404
    );
    assert_eq!(
        app.call(
            Call::put("/api/rooms/0/card")
                .token(&session)
                .json(&json!({ "summary": "Hello" })),
        )
        .await
        .status,
        400
    );
    assert_eq!(
        app.call(
            Call::put(&paths::room_card(missing_id))
                .token(&session)
                .json(&json!({ "summary": "Hello" })),
        )
        .await
        .status,
        404
    );

    // 200 on PUT and GET card.
    let saved_answer = app
        .call(
            Call::put(&paths::room_card(main_id))
                .token(&session)
                .json(&json!({ "summary": "Main status summary" })),
        )
        .await;
    assert_eq!(saved_answer.status, 200);
    let saved: NodeCard = saved_answer.read_as();
    assert_eq!(saved.summary, "Main status summary");

    let card_answer = app
        .call(Call::get(&paths::room_card(main_id)).token(&session))
        .await;
    assert_eq!(card_answer.status, 200);
    let card_resp: NodeCardResponse = card_answer.read_as();
    assert_eq!(
        card_resp.card.map(|card| card.summary),
        Some("Main status summary".to_owned())
    );

    // 400 and 404 on GET / POST links.
    assert_eq!(
        app.call(Call::get("/api/rooms/0/links").token(&session))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::get(&paths::room_links(missing_id)).token(&session))
            .await
            .status,
        404
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_links(main_id))
                .token(&session)
                .json(&json!({ "to": main_id.get(), "kind": "relates_to" })),
        )
        .await
        .status,
        400
    );
    assert_eq!(
        app.call(
            Call::post(&paths::room_links(main_id))
                .token(&session)
                .json(&json!({ "to": missing_id.get(), "kind": "relates_to" })),
        )
        .await
        .status,
        404
    );

    // 200 on POST and GET links.
    let link_answer = app
        .call(
            Call::post(&paths::room_links(main_id))
                .token(&session)
                .json(&json!({
                    "to": other_id.get(),
                    "kind": "depends_on",
                    "note": "Needs API spec"
                })),
        )
        .await;
    assert_eq!(link_answer.status, 200);
    let created: SetNodeLinkReply = link_answer.read_as();
    assert!(created.ok);
    assert_eq!(created.link.kind, LinkKind::DependsOn);

    let list_answer = app
        .call(Call::get(&paths::room_links(main_id)).token(&session))
        .await;
    assert_eq!(list_answer.status, 200);
    let links_resp: NodeLinksResponse = list_answer.read_as();
    assert_eq!(links_resp.links.len(), 1);

    // 400, 404, and 200 on DELETE link.
    assert_eq!(
        app.call(Call::delete("/api/rooms/0/links/1").token(&session))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(Call::delete(&paths::room_link(main_id, 999_999)).token(&session))
            .await
            .status,
        404
    );
    let drop_answer = app
        .call(Call::delete(&paths::room_link(main_id, created.link.id)).token(&session))
        .await;
    assert_eq!(drop_answer.status, 200);
    let dropped: DropNodeLinkReply = drop_answer.read_as();
    assert!(dropped.ok);
}
