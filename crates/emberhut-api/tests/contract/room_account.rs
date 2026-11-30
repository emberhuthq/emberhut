//! `GET /api/rooms/{id}/account` and `POST /api/rooms/{id}/account` wire contract.

use emberhut_api::room_account::{AccountMode, ProviderStatus, RoomAccountChange, RoomAccountPage};

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_a_claude_room_account_page() {
    let page: RoomAccountPage = assert_round_trip("room_account.json");
    assert_eq!(page.provider, "claude");
    assert_eq!(page.own.as_deref(), Some("max-2"));
    assert_eq!(page.default_mode, AccountMode::Auto);
    assert!(page.selectable);
    assert_eq!(page.accounts.len(), 2);
    assert!(page.accounts[0].best);
    assert_eq!(page.current.used_5h, Some(58.0));
    assert_eq!(page.current.used_7d, Some(41.0));
}

#[test]
fn reads_a_gemini_acp_room_account_page_without_usage_meters() {
    let page: RoomAccountPage = assert_round_trip("room_account_gemini.json");
    assert_eq!(page.provider, "gemini");
    assert_eq!(page.own, None);
    assert_eq!(page.default_mode, AccountMode::ProviderManaged);
    assert!(!page.selectable);
    assert_eq!(page.accounts, []);
    assert!(page.current.used_5h.is_none());
    assert!(page.current.used_7d.is_none());
    let info = page.provider_info.as_ref().unwrap();
    assert_eq!(info.status, ProviderStatus::Connected);
    assert!(!info.supports_usage);
}

#[test]
fn tolerates_unknown_fields() {
    let mut body = fixture("room_account.json");
    with_unknown_fields(&mut body);
    let page: RoomAccountPage = from_value(body);
    assert_eq!(page.accounts.len(), 2);
}

#[test]
fn a_change_writes_account_or_null() {
    let pin = RoomAccountChange {
        account: Some("max-2".to_owned()),
    };
    assert_eq!(
        serde_json::to_value(&pin).unwrap(),
        serde_json::json!({ "account": "max-2" })
    );
    let clear = RoomAccountChange { account: None };
    assert_eq!(
        serde_json::to_value(&clear).unwrap(),
        serde_json::json!({ "account": null })
    );
}
