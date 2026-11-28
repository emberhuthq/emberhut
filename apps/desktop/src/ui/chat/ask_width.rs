//! The ask card as the chat narrows, on GPUI's headless test platform: with more asks and many
//! in other rooms, the top line stays inside the card and keeps the task's words; in a narrow
//! chat the other rooms' count moves to a line of its own. Option cards with long English,
//! Arabic or mixed words keep every part inside the card, and one mostly in Arabic reads from
//! the right.

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{Bounds, Pixels, TestAppContext, VisualTestContext, Window, px, size};
use serde_json::json;

use super::ask::{ASK_ELSEWHERE, ASK_EYEBROW, ASK_HIDE, ASK_TOP, option_part};
use super::tests::open_chat_over;
use crate::backend::fake::FakeBackend;
use crate::fixtures::{issue, room, state};
use emberhut_api::ids::RoomId;

/// A task in project 2 waiting on the user with a question, asked at `asked`.
fn ask(id: i64, asked: &str) -> serde_json::Value {
    let task = issue(
        id,
        "waiting",
        json!({"pid": 2, "title": "A task whose title is long enough to need the whole line",
            "decision": {"question": format!("Question {id}?"), "options": ["Yes", "No"],
                "asked": asked}}),
    );
    serde_json::to_value(task).unwrap()
}

/// Where the element with `selector` was drawn.
fn bounds(selector: &'static str, cx: &mut VisualTestContext) -> Bounds<Pixels> {
    cx.debug_bounds(selector)
        .unwrap_or_else(|| panic!("{selector} was drawn"))
}

#[gpui_kit::test]
fn the_top_line_stays_inside_a_narrow_card(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "rooms": [room(1, json!({})), room(2, json!({})), room(3, json!({"needs": 52}))],
                "issues": [ask(10, "2026-11-25T08:00:00Z"), ask(11, "2026-11-25T09:00:00Z"),
                    ask(12, "2026-11-25T10:00:00Z")],
            })),
            cx,
        );
        store.switch_room(RoomId::new(2), cx);
    });
    let mut eyebrow_widths = Vec::new();
    for (width, inline) in [(900., true), (420., false), (360., false)] {
        cx.simulate_resize(size(px(width), px(800.)));
        cx.run_until_parked();
        cx.update(Window::render_frame);
        cx.update(Window::render_frame);
        let top = bounds(ASK_TOP, &mut cx);
        let elsewhere = bounds(ASK_ELSEWHERE, &mut cx);
        let hide = bounds(ASK_HIDE, &mut cx);
        eyebrow_widths.push(bounds(ASK_EYEBROW, &mut cx).size.width);
        assert!(
            top.right() <= px(width),
            "{width}: the line fits the chat: {top:?}"
        );
        assert!(
            hide.right() <= top.right(),
            "{width}: Hide stays on the line: {hide:?} in {top:?}"
        );
        if inline {
            assert!(
                elsewhere.top() >= top.top() && elsewhere.right() <= hide.left(),
                "{width}: the count sits on the line, before Hide: {elsewhere:?}, {hide:?}"
            );
        } else {
            assert!(
                elsewhere.top() >= top.bottom() && elsewhere.right() <= px(width),
                "{width}: the count has a line of its own: {elsewhere:?} under {top:?}"
            );
        }
    }
    assert!(
        eyebrow_widths
            .windows(2)
            .all(|pair| (pair[0] - pair[1]).abs() < px(1.)),
        "the task's words are whole at every width: {eyebrow_widths:?}"
    );
}

/// Long English, Arabic and mixed words for the option cards.
const ENGLISH: &str = "Write the whole script first, then run it through every check before \
                       anything is posted anywhere at all";
const ARABIC: &str = "نكتب النص كاملاً أولاً، ثم نمرره على كل الفحوصات قبل أن ننشر أي شيء";
const MIXED: &str = "النسخة القصيرة مع Full script كما هي، ثم مراجعة سريعة قبل النشر";

#[gpui_kit::test]
fn option_cards_keep_their_words_inside_in_a_narrow_chat(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let long_answer = "Go with the whole script and every check on it first";
    let cards = state(json!({
        "rooms": [room(1, json!({}))],
        "issues": [issue(6, "waiting", json!({"decision": {"question": "Which version first?",
            "options": [long_answer, "Arabic", "Mixed"], "recommend": 1,
            "choices": [
                {"label": long_answer, "title": format!("The long one: {ENGLISH}"),
                    "summary": ENGLISH, "badge": "3 / 3",
                    "fields": [{"k": "The time it takes before the first version is out", "v": ENGLISH}]},
                {"label": "Arabic", "title": "النسخة الكاملة مع كل المراحل والفحوصات قبل النشر",
                    "summary": ARABIC, "badge": "٢ / ٣", "why": ARABIC,
                    "fields": [{"k": "الوقت", "v": ARABIC}]},
                {"label": "Mixed", "title": "الخطة البديلة: Plan B كاملة", "summary": MIXED,
                    "fields": [{"k": "الكلفة", "v": MIXED}]}],
            "asked": "2026-11-25T08:00:00Z"}}))],
    }));
    store.update(&mut cx, |store, cx| store.take_state_for_tests(cards, cx));
    let width = 360.;
    cx.simulate_resize(size(px(width), px(1400.)));
    cx.run_until_parked();
    cx.update(Window::render_frame);
    cx.update(Window::render_frame);

    let part = |cx: &mut VisualTestContext, name: &str, index: usize| {
        let leaked: &'static str = option_part(name, index).leak();
        cx.debug_bounds(leaked)
    };
    for index in 0..3 {
        let card = part(&mut cx, "card", index).unwrap_or_else(|| panic!("card {index} is drawn"));
        assert!(
            card.left() >= px(0.) && card.right() <= px(width),
            "card {index} stays inside the chat: {card:?}"
        );
        for name in [
            "title", "badge", "summary", "key-0", "value-0", "why", "pick",
        ] {
            let Some(drawn) = part(&mut cx, name, index) else {
                continue;
            };
            assert!(
                drawn.left() >= card.left() - px(0.5) && drawn.right() <= card.right() + px(0.5),
                "card {index}'s {name} stays inside it: {drawn:?} in {card:?}"
            );
        }
    }
    // A card that reads from the right starts its rows there: its badge left of its title, a
    // fact's name right of its value, its answer at the right edge.
    for index in [1, 2] {
        let card = part(&mut cx, "card", index).unwrap();
        let title = part(&mut cx, "title", index).unwrap();
        let key = part(&mut cx, "key-0", index).unwrap();
        let value = part(&mut cx, "value-0", index).unwrap();
        let pick = part(&mut cx, "pick", index).unwrap();
        if let Some(badge) = part(&mut cx, "badge", index) {
            assert!(
                badge.right() <= title.left(),
                "card {index}'s badge is left of its title: {badge:?}, {title:?}"
            );
        }
        assert!(
            key.left() >= value.right(),
            "card {index}'s fact names itself on the right: {key:?}, {value:?}"
        );
        assert!(
            pick.right() >= card.right() - px(14.),
            "card {index}'s answer sits at its right edge: {pick:?} in {card:?}"
        );
    }
}
