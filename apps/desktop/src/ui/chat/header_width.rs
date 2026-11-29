//! The bar over the chat, on GPUI's headless test platform: as the chat narrows, with a long
//! room name, the model's chip and asks waiting, everything on it stays inside the chat; Main's
//! is named as the user named the ember; the chip opens the room's picker, which chooses the
//! room's model.

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    Bounds, ElementId, Entity, Pixels, TestAppContext, VisualTestContext, Window, px, size,
};
use serde_json::{Value, json};

use super::header::{HEADER, ROOM_NEEDS, TITLE};
use super::model_chip::MODEL_CHIP;
use super::tests::open_chat_over;
use crate::backend::Error;
use crate::backend::fake::settings::sample_models;
use crate::backend::fake::{Call, FakeBackend};
use crate::fixtures::{message_at, room, state};
use crate::store::Store;
use emberhut_api::ember_model::{EmberModelChange, ModelChoice, Provider};
use emberhut_api::ids::RoomId;

/// Where the element with `selector` was drawn.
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
        let chip = cx.update(|window, _| window.find(MODEL_CHIP).bounds());
        assert!(bar.right() <= px(width), "{width}: the bar fits: {bar:?}");
        assert!(
            chip.right() <= needs.left() && chip.size.width > px(0.),
            "{width}: the model's chip is whole, before the needs button: {chip:?}"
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

/// The state's `emberModel`: `model` (`label`), the room's own or the default, able to answer
/// or not.
fn badge(model: &str, label: &str, own: bool, available: bool) -> Value {
    let provider = if model.starts_with("gemini") {
        "gemini"
    } else {
        "claude"
    };
    json!({ "provider": provider, "model": model, "label": label, "own": own,
        "available": available })
}

/// Room 2 open over a state whose `emberModel` is `model`, with the models fetched.
fn open_room_two(
    backend: FakeBackend,
    model: &Value,
    cx: &mut TestAppContext,
) -> (
    std::sync::Arc<FakeBackend>,
    Entity<Store>,
    VisualTestContext,
) {
    let (backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({ "name": "Release run" }))],
                "emberModel": model,
            })),
            cx,
        );
    });
    cx.run_until_parked();
    (backend, store, cx)
}

/// The chip as a screen reader hears it.
fn chip(cx: &mut VisualTestContext) -> String {
    cx.update(|window, cx| {
        window.render_frame(cx);
        window
            .find(MODEL_CHIP)
            .label()
            .unwrap_or_default()
            .to_owned()
    })
}

/// The open picker's items, top to bottom: each one's label and whether it is checked (the
/// separator and a line of why have no label).
fn picker(cx: &mut VisualTestContext) -> Vec<(Option<String>, bool)> {
    cx.update(|window, cx| {
        window.render_frame(cx);
        let menu = window.within("popup-menu");
        (0_usize..12)
            .filter_map(|ix| menu.try_find(ElementId::from(ix)))
            .map(|item| {
                (
                    item.label().map(str::to_owned),
                    item.checked() == Some(true),
                )
            })
            .collect()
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
fn the_chip_shows_the_rooms_model_and_its_picker_chooses_one(cx: &mut TestAppContext) {
    let default = badge("claude-opus-5-5", "Claude Opus 5.5", false, true);
    let (backend, store, mut cx) = open_room_two(FakeBackend::new([]), &default, cx);
    assert!(
        backend.calls().contains(&Call::EmberModel),
        "the models are fetched once the state has one"
    );
    assert_eq!(
        chip(&mut cx),
        "Claude Opus 5.5 answers here, the default for every room"
    );
    cx.update(|window, cx| {
        assert!(window.try_find("room-model-own").is_none(), "no mark");
        window.click(MODEL_CHIP, cx);
    });
    let items = picker(&mut cx);
    let labels: Vec<&str> = items
        .iter()
        .filter_map(|(label, ..)| label.as_deref())
        .collect();
    assert_eq!(
        labels,
        [
            "Use default (Claude Opus 5.5)",
            "Claude Opus 5.5",
            "Claude Sonnet 5.5",
            "Gemini Neon"
        ]
    );
    assert!(items[0].1, "the default is the room's: checked");
    assert!(!items.iter().skip(1).any(|(_, checked)| *checked));
    cx.update(|window, cx| window.within("popup-menu").click(4_usize, cx));
    cx.run_until_parked();
    assert_eq!(
        backend.calls().last(),
        Some(&Call::SetEmberModel(EmberModelChange {
            room: Some(RoomId::new(2)),
            choice: Some(neon()),
        }))
    );
    assert_eq!(
        chip(&mut cx),
        "Gemini Neon answers in this room, its own choice",
        "shown at once"
    );
    cx.update(|window, _| {
        assert!(window.try_find("popup-menu").is_none(), "the picker closed");
        assert!(
            window.try_find("room-model-own").is_some(),
            "marked as the room's"
        );
    });
    assert_eq!(
        store.read_with(&cx, |store, _| store
            .ember_models_problem()
            .map(str::to_owned)),
        None
    );
}

#[gpui_kit::test]
fn use_default_puts_the_room_back_and_a_model_that_cant_answer_is_off(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let mut models = sample_models();
    for option in &mut models.options {
        if option.label != "Claude Opus 5.5" {
            option.available = false;
            option.why = Some("Its plan's limit was reached".to_owned());
        }
    }
    backend.replies.set_models(models);
    let own = badge("gemini-pro-orchestrator-neon", "Gemini Neon", true, false);
    let (backend, _store, mut cx) = open_room_two(backend, &own, cx);
    assert_eq!(
        chip(&mut cx),
        "Gemini Neon can't answer now: choose another model"
    );
    cx.update(|window, cx| window.click(MODEL_CHIP, cx));
    let items = picker(&mut cx);
    assert_eq!(
        items,
        [
            (Some("Use default (Claude Opus 5.5)".to_owned()), false),
            (None, false),
            (Some("Claude Opus 5.5".to_owned()), false),
            (Some("Claude Sonnet 5.5".to_owned()), false),
            (None, false),
            (Some("Gemini Neon".to_owned()), true),
            (None, false),
        ],
        "the room's own checked; why under each model that can't answer"
    );
    let sent = |backend: &FakeBackend| {
        backend
            .calls()
            .iter()
            .filter(|call| matches!(call, Call::SetEmberModel(_)))
            .count()
    };
    cx.update(|window, cx| window.within("popup-menu").click(3_usize, cx));
    cx.run_until_parked();
    assert_eq!(sent(&backend), 0, "Sonnet can't answer: not chosen");
    cx.update(|window, cx| window.within("popup-menu").click(0_usize, cx));
    cx.run_until_parked();
    assert_eq!(
        backend.calls().last(),
        Some(&Call::SetEmberModel(EmberModelChange {
            room: Some(RoomId::new(2)),
            choice: None,
        }))
    );
    assert_eq!(
        chip(&mut cx),
        "Claude Opus 5.5 answers here, the default for every room"
    );
}

#[gpui_kit::test]
fn a_choice_the_server_refuses_goes_back_with_its_reason(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    backend.replies.push_model_change(Err(Error::Refused {
        status: Some(400),
        message: Some("That model isn't one of the options".to_owned()),
    }));
    let default = badge("claude-opus-5-5", "Claude Opus 5.5", false, true);
    let (_backend, store, mut cx) = open_room_two(backend, &default, cx);
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(MODEL_CHIP, cx);
    });
    picker(&mut cx);
    cx.update(|window, cx| window.within("popup-menu").click(4_usize, cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(&cx, |store, _| store
            .ember_models_problem()
            .map(str::to_owned)),
        Some("Not changed: That model isn't one of the options".to_owned())
    );
    assert_eq!(
        chip(&mut cx),
        "Claude Opus 5.5 answers here, the default for every room. Not changed: That model \
         isn't one of the options",
        "back to the room's, with why"
    );
}

/// The open room's status line, with `model` thinking in it and most of Claude's 5 hours used.
fn status_with(model: &Value, cx: &mut TestAppContext) -> String {
    let (_backend, store, mut cx) = open_room_two(FakeBackend::new([]), model, cx);
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({ "name": "Release run" }))],
                "emberModel": model,
                "account": { "used5h": 0.97, "used7d": 0.4 },
            })),
            cx,
        );
        store.status().text
    })
}

#[gpui_kit::test]
fn a_room_thinking_with_gemini_says_nothing_of_claudes_quota(cx: &mut TestAppContext) {
    let gemini = badge("gemini-pro-orchestrator-neon", "Gemini Neon", true, true);
    assert_eq!(status_with(&gemini, cx), "Watching");
    let opus = badge("claude-opus-5-5", "Opus 5.5", true, true);
    assert_eq!(status_with(&opus, cx), "Watching · 97% of 5-hour used");
}
