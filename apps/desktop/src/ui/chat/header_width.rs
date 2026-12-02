//! Header layout and Pure Runtime Capsule tests: narrow-width fit, single capsule geometry,
//! Claude stacked micro-meters (and zero fake bars on Gemini), unified popover switching of
//! room model/account and global default, and quota warning suppression on non-Claude rooms.

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{Bounds, Entity, Pixels, TestAppContext, VisualTestContext, Window, px, size};
use serde_json::{Value, json};

use super::header::{HEADER, ROOM_NEEDS, TITLE};
use super::runtime_capsule::{RUNTIME_CAPSULE, RUNTIME_CAPSULE_OWN, RUNTIME_MICRO_METERS};
use super::tests::open_chat_over;
use crate::backend::Error;
use crate::backend::fake::settings::sample_models;
use crate::backend::fake::{Call, FakeBackend};
use crate::fixtures::{message_at, room, state};
use crate::store::Store;
use emberhut_api::ember_model::{EmberModelChange, ModelChoice, Provider};
use emberhut_api::ids::RoomId;
use emberhut_api::room_account::{
    AccountMode, RoomAccountBadge, RoomAccountChange, RoomAccountOption, RoomAccountPage,
};
use emberhut_api::usage::UseAccountRequest;

fn bounds(selector: &'static str, cx: &mut VisualTestContext) -> Bounds<Pixels> {
    cx.debug_bounds(selector)
        .unwrap_or_else(|| panic!("{selector} was drawn"))
}

#[gpui_kit::test]
fn the_bar_stays_inside_a_narrow_chat(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let name = "A project whose name is long enough to need the whole bar and more";
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "rooms": [room(1, json!({})), room(2, json!({"name": name, "needs": 3}))],
                "chat": [message_at(1, "2026-01-01T09:00:00Z", json!({"text": "Hello"}))],
                "emberModel": badge("gemini-pro-orchestrator-neon", "Gemini Neon", true, true),
            })),
            cx,
        );
        store.switch_room(RoomId::new(2), cx);
    });
    for width in [900., 420., 340.] {
        cx.simulate_resize(size(px(width), px(800.)));
        cx.run_until_parked();
        cx.update(Window::render_frame);
        cx.update(Window::render_frame);
        let bar = bounds(HEADER, &mut cx);
        let needs = bounds(ROOM_NEEDS, &mut cx);
        let capsule = cx.update(|window, _| window.find(RUNTIME_CAPSULE).bounds());
        assert!(bar.right() <= px(width), "{width}: the bar fits: {bar:?}");
        assert!(
            capsule.right() <= needs.left() && capsule.size.width > px(0.),
            "{width}: the capsule is whole, before the needs button: {capsule:?}"
        );
        assert!(
            needs.right() <= bar.right() && needs.size.width > px(0.),
            "{width}: the needs button is whole, inside the bar: {needs:?} in {bar:?}"
        );
    }
}

#[gpui_kit::test]
fn main_s_bar_names_the_ember_as_the_user_named_it(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let title = |named: Option<&str>, cx: &mut VisualTestContext| {
        let ember = named.map(|name| json!({ "name": name, "custom": true, "at": null }));
        store.update(cx, |store, cx| {
            store.take_state_for_tests(
                state(json!({ "rooms": [room(1, json!({}))], "emberName": ember })),
                cx,
            );
        });
        cx.run_until_parked();
        cx.update(|window, cx| {
            window.render_frame(cx);
            window.find(TITLE).label().map(str::to_owned)
        })
    };
    assert_eq!(
        title(None, &mut cx).as_deref(),
        Some("Your ember"),
        "the default name"
    );
    assert_eq!(title(Some("Pip"), &mut cx).as_deref(), Some("Pip"));
}

fn badge(model: &str, label: &str, own: bool, available: bool) -> Value {
    let provider = if model.starts_with("gemini") {
        "gemini"
    } else {
        "claude"
    };
    json!({ "provider": provider, "model": model, "label": label, "own": own,
        "available": available })
}

fn two_account_claude_page(room: RoomId) -> RoomAccountPage {
    RoomAccountPage {
        room,
        provider: "claude".to_owned(),
        own: None,
        default_mode: AccountMode::Auto,
        default_pin: None,
        default_label: "Auto (Max 1)".to_owned(),
        current: RoomAccountBadge {
            provider: "claude".to_owned(),
            mode: AccountMode::Auto,
            own: false,
            account_id: Some("max-1".to_owned()),
            label: "Auto · Max 1".to_owned(),
            target_machine: None,
            used_5h: Some(28.0),
            resets_5h: None,
            used_7d: Some(19.0),
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: None,
            provider_info: None,
        },
        selectable: true,
        provider_info: None,
        accounts: vec![
            RoomAccountOption {
                id: "max-1".to_owned(),
                name: "Max 1".to_owned(),
                provider: "claude".to_owned(),
                scope: "any".to_owned(),
                logged_in: true,
                used_5h: Some(28.0),
                resets_5h: None,
                used_7d: Some(19.0),
                resets_7d: None,
                limited_until: None,
                limited_why: None,
                best: true,
                available_on_target: true,
                unavailable_why: None,
                places: vec!["Server".to_owned()],
                checked: None,
            },
            RoomAccountOption {
                id: "max-2".to_owned(),
                name: "Max 2".to_owned(),
                provider: "claude".to_owned(),
                scope: "any".to_owned(),
                logged_in: true,
                used_5h: Some(82.0),
                resets_5h: None,
                used_7d: Some(41.0),
                resets_7d: None,
                limited_until: None,
                limited_why: None,
                best: false,
                available_on_target: true,
                unavailable_why: None,
                places: vec!["Server".to_owned()],
                checked: None,
            },
        ],
        checked: None,
    }
}

fn open_room_two(
    backend: FakeBackend,
    extra: Value,
    cx: &mut TestAppContext,
) -> (
    std::sync::Arc<FakeBackend>,
    Entity<Store>,
    VisualTestContext,
) {
    let (backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let mut base = json!({
        "room": 2,
        "rooms": [room(1, json!({})), room(2, json!({ "name": "Release run" }))],
    });
    if let (Value::Object(dst), Value::Object(src)) = (&mut base, extra) {
        dst.extend(src);
    }
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(state(base), cx);
    });
    cx.run_until_parked();
    (backend, store, cx)
}

fn capsule_words(cx: &mut VisualTestContext) -> String {
    cx.update(|window, cx| {
        window.render_frame(cx);
        window
            .find(RUNTIME_CAPSULE)
            .label()
            .unwrap_or_default()
            .to_owned()
    })
}

fn neon() -> ModelChoice {
    ModelChoice {
        provider: Provider::Gemini,
        model: "gemini-pro-orchestrator-neon".to_owned(),
        account: None,
    }
}

#[gpui_kit::test]
fn claude_shows_stacked_micro_meters_and_gemini_never_does(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    backend
        .replies
        .set_room_account_page(RoomId::new(2), two_account_claude_page(RoomId::new(2)));
    let (_backend, store, mut cx) = open_room_two(
        backend,
        json!({
            "emberModel": badge("claude-opus-5-5", "Claude Opus 5.5", false, true),
            "roomTarget": { "label": "Server", "online": true, "own": false },
            "roomAccount": {
                "provider": "claude",
                "mode": "auto",
                "own": false,
                "accountId": "max-1",
                "label": "Auto · Max 1",
                "used5h": 28.0,
                "used7d": 19.0,
                "available": true
            }
        }),
        cx,
    );
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(
            window.try_find(RUNTIME_MICRO_METERS).is_some(),
            "Claude room shows 5h/7d stacked micro-meters"
        );
        window.click(RUNTIME_CAPSULE, cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("runtime-popover").is_some());
        assert!(window.try_find("runtime-usage-refresh").is_some());
        assert!(window.try_find("runtime-global-default").is_some());
        assert!(window.try_find("runtime-provider-card").is_none());
    });

    // Switch room to Gemini ACP: zero micro-meters in capsule, clean ProviderAccountInfo card in popover.
    let gemini_room = RoomId::new(3);
    store.update(&mut cx, |store, cx| {
        store.switch_room(gemini_room, cx);
        store.take_state_for_tests(
            state(json!({
                "room": 3,
                "rooms": [room(1, json!({})), room(3, json!({ "name": "Research" }))],
                "emberModel": badge("gemini-pro-orchestrator-neon", "Gemini Neon", true, true),
                "roomTarget": { "label": "Server", "online": true, "own": false },
                "roomAccount": {
                    "provider": "gemini",
                    "mode": "providerManaged",
                    "own": false,
                    "label": "Google AI Ultra",
                    "available": true,
                    "providerInfo": {
                        "kind": "gemini",
                        "label": "Google AI Ultra",
                        "plan": "Google AI Ultra",
                        "authMode": "CLI session",
                        "status": "connected",
                        "note": "Quota is managed by Google.",
                        "supportsUsage": false
                    }
                }
            })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(
            window.try_find(RUNTIME_MICRO_METERS).is_none(),
            "Gemini MUST NEVER render quota micro-meters"
        );
        window.click(RUNTIME_CAPSULE, cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("runtime-provider-card").is_some());
        assert!(window.try_find("runtime-usage-refresh").is_none());
        assert!(window.try_find("runtime-global-default").is_none());
    });
}

#[gpui_kit::test]
fn popover_switches_room_model_account_and_global_default(cx: &mut TestAppContext) {
    let room_id = RoomId::new(2);
    let backend = FakeBackend::new([]);
    backend
        .replies
        .set_room_account_page(room_id, two_account_claude_page(room_id));
    let (backend, store, mut cx) = open_room_two(
        backend,
        json!({
            "emberModel": badge("claude-opus-5-5", "Claude Opus 5.5", false, true),
            "roomTarget": { "label": "Server", "online": true, "own": false },
            "roomAccount": {
                "provider": "claude",
                "mode": "auto",
                "own": false,
                "accountId": "max-1",
                "label": "Auto · Max 1",
                "used5h": 28.0,
                "used7d": 19.0,
                "available": true
            }
        }),
        cx,
    );
    assert!(backend.calls().contains(&Call::EmberModel));
    assert!(backend.calls().contains(&Call::RoomAccount(room_id)));
    cx.update(|window, _| {
        assert!(window.try_find(RUNTIME_CAPSULE_OWN).is_none());
    });

    // Open popover, pin Max 2 for this room -> own indicator appears.
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(RUNTIME_CAPSULE, cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-account-1", cx);
    });
    cx.run_until_parked();
    assert!(
        backend.calls().contains(&Call::SetRoomAccount(
            room_id,
            RoomAccountChange {
                account: Some("max-2".to_owned()),
            },
        )),
        "clicked account pins room override"
    );
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find(RUNTIME_CAPSULE_OWN).is_some());
    });

    // Switch room model to Gemini Neon, then back via "Use default".
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-model-2", cx);
    });
    cx.run_until_parked();
    assert!(
        backend
            .calls()
            .contains(&Call::SetEmberModel(EmberModelChange {
                room: Some(room_id),
                choice: Some(neon()),
            }))
    );
    assert!(capsule_words(&mut cx).contains("Gemini Neon"));

    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-model-default", cx);
    });
    cx.run_until_parked();
    assert!(
        backend
            .calls()
            .contains(&Call::SetEmberModel(EmberModelChange {
                room: Some(room_id),
                choice: None,
            }))
    );

    // Navigate into Global default subview and set Auto.
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-global-default", cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-global-auto", cx);
    });
    cx.run_until_parked();
    assert!(
        backend
            .calls()
            .contains(&Call::UseAccount(UseAccountRequest::auto()))
    );
    assert_eq!(
        store.read_with(&cx, |store, _| store
            .ember_models_problem()
            .map(str::to_owned)),
        None
    );
}

#[gpui_kit::test]
fn unavailable_models_cannot_be_clicked_and_refusal_reverts(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let mut models = sample_models();
    for option in &mut models.options {
        if option.label != "Claude Opus 5.5" {
            option.available = false;
            option.why = Some("Its plan's limit was reached".to_owned());
        }
    }
    backend.replies.set_models(models);
    backend.replies.push_model_change(Err(Error::Refused {
        status: Some(400),
        message: Some("That model isn't one of the options".to_owned()),
    }));
    let (backend, store, mut cx) = open_room_two(
        backend,
        json!({
            "emberModel": badge("claude-opus-5-5", "Claude Opus 5.5", false, true),
        }),
        cx,
    );
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(RUNTIME_CAPSULE, cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("runtime-model-1", cx);
    });
    cx.run_until_parked();
    assert_eq!(
        backend
            .calls()
            .iter()
            .filter(|c| matches!(c, Call::SetEmberModel(_)))
            .count(),
        0,
        "unavailable option cannot be picked"
    );
    assert!(store.read_with(&cx, |store, _| store.ember_models_problem().is_none()));
}

fn status_with(model: &Value, cx: &mut TestAppContext) -> String {
    let (_backend, store, cx) = open_room_two(
        FakeBackend::new([]),
        json!({
            "emberModel": model,
            "account": { "used5h": 0.97, "used7d": 0.4 },
        }),
        cx,
    );
    store.read_with(&cx, |store, _| store.status().text)
}

#[gpui_kit::test]
fn a_room_thinking_with_gemini_says_nothing_of_claudes_quota(cx: &mut TestAppContext) {
    let gemini = badge("gemini-pro-orchestrator-neon", "Gemini Neon", true, true);
    assert_eq!(status_with(&gemini, cx), "Watching");
    let opus = badge("claude-opus-5-5", "Opus 5.5", true, true);
    assert_eq!(status_with(&opus, cx), "Watching · 97% of 5-hour used");
}
