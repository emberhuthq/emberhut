//! The waitlists (`GET /api/waitlist`, `PUT /api/waitlist/{list}`), kept on this server.

use opensecond_api::paths;
use opensecond_api::waitlist::{Waitlist, Waitlists};

use crate::common::{Call, TestApp};

#[tokio::test]
pub(crate) async fn joining_the_cloud_home_waitlist_is_kept_once_and_only_from_a_signed_in_device()
{
    let app = TestApp::new().await;
    let path = paths::WAITLIST.replace("{list}", "cloud-home");
    assert_eq!(app.call(Call::put(&path)).await.status, 401);
    assert_eq!(app.call(Call::get(paths::WAITLISTS)).await.status, 401);
    let session = app.sign_in().await;

    let lists: Waitlists = app
        .call(Call::get(paths::WAITLISTS).token(&session))
        .await
        .read_as();
    assert_eq!(lists.lists.len(), 1);
    assert_eq!(lists.lists[0].id, "cloud-home");
    assert!(!lists.lists[0].joined);
    assert_eq!(lists.lists[0].joined_at, None);

    let first: Waitlist = app.call(Call::put(&path).token(&session)).await.read_as();
    assert!(first.joined);
    assert!(first.joined_at.is_some());
    app.clock.advance(jiff::SignedDuration::from_mins(5));
    let again: Waitlist = app.call(Call::put(&path).token(&session)).await.read_as();
    assert_eq!(again.joined_at, first.joined_at, "the first time is kept");

    let lists: Waitlists = app
        .call(Call::get(paths::WAITLISTS).token(&session))
        .await
        .read_as();
    assert_eq!(lists.lists, [first]);

    let unknown = app
        .call(Call::put(&paths::WAITLIST.replace("{list}", "moon-base")).token(&session))
        .await;
    assert_eq!(unknown.status, 400);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&unknown.text).unwrap()["error"],
        "There is no such waitlist."
    );
}
