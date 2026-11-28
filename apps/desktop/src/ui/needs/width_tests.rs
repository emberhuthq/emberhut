//! Needs you's cards in a real window on GPUI's headless test platform, at the narrowest the
//! page is drawn: with long English and long Arabic project names, asks and answers, every
//! card, its answers, the sections' heads and Later's note stay inside the page, on the list
//! and on the board.

use std::sync::Arc;

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    AppContext as _, Bounds, Pixels, TestAppContext, VisualTestContext, Window, px, size,
};
use serde_json::{Value, json};

use super::LATER;
use super::card::part;
use crate::backend::fake::FakeBackend;
use crate::fixtures::{state, waiting};
use crate::store::needs_view::{Grouping, Layout};
use crate::store::{Page, Store};
use crate::ui::palette::Pal;
use crate::ui::window::{self, MainWindow};

/// The window's width: the page takes the chat's place.
const WIDTH: f32 = 560.;

const ENGLISH_PROJECT: &str =
    "The spring catalogue for every shop in the region, printed and online";
const ARABIC_PROJECT: &str = "كتالوج الربيع لكل المحلات في المنطقة، مطبوعاً وعلى الإنترنت";
const ENGLISH_ASK: &str = "Say yes to the new layout for the front page before the printer \
                           closes the run for the week";
const ARABIC_ASK: &str = "وافق على التصميم الجديد للصفحة الأولى قبل أن تغلق المطبعة الطلبات لهذا \
                          الأسبوع";

/// Where the element named `name` was drawn in the last frame, if it was.
fn bounds(cx: &mut VisualTestContext, name: String) -> Option<Bounds<Pixels>> {
    let leaked: &'static str = name.leak();
    cx.debug_bounds(leaked)
}

/// Whether `inner` lies across `outer`'s width, to half a point.
fn across(inner: Bounds<Pixels>, outer: Bounds<Pixels>) -> bool {
    let near = px(0.5);
    inner.left() >= outer.left() - near && inner.right() <= outer.right() + near
}

/// Project `id` named `name`.
fn project(id: i64, name: &str) -> Value {
    json!({"id": id, "name": name, "goal": null, "priority": 1, "kind": "deliverable",
        "deadline": null, "hard": false, "status": "active", "pausedUntil": null, "open": 1,
        "doneWeek": 0, "health": null, "next": null, "hoursLeft": 0.0})
}

/// Needs you over a state with long English and Arabic asks, at the narrowest width, laid out
/// as `layout`.
fn needs_page(
    layout: Layout,
    grouping: Grouping,
    cx: &mut TestAppContext,
) -> &mut VisualTestContext {
    cx.update(|cx| {
        gpui_kit::init(cx);
        cx.set_global(Pal::new(&crate::theme::built_in(), false));
        window::bind_keys(cx);
    });
    let backend = FakeBackend::new([]);
    let store = cx.new(|_| Store::for_tests(Arc::new(backend)));
    let (view, cx) = cx.add_window_view(|window, cx| {
        MainWindow::new(
            store.clone(),
            crate::ui::report::ReportSize::default(),
            window,
            cx,
        )
    });
    cx.simulate_resize(size(px(WIDTH), px(2400.)));
    let now = jiff::Timestamp::now().to_string();
    let rows = [
        waiting(
            1,
            json!({"pid": 2, "title": ENGLISH_PROJECT, "need": "approve", "action": ENGLISH_ASK,
                "options": ["Yes, print the new layout this week", "No, keep the old layout"],
                "asked": now, "checked": now}),
        ),
        waiting(
            2,
            json!({"pid": 3, "title": ARABIC_PROJECT, "need": "approve", "action": ARABIC_ASK,
                "options": ["نعم، اطبع التصميم الجديد هذا الأسبوع", "لا، أبقِ التصميم القديم"],
                "asked": now, "checked": now}),
        ),
        waiting(
            3,
            json!({"pid": 2, "need": "approve", "action": ENGLISH_ASK, "decideBy": "2099-01-01",
                "asked": now, "checked": now}),
        ),
    ];
    store.update(cx, |store, cx| {
        let state = state(json!({
            "ui": {"hideProjects": false, "hideGoals": false},
            "projects": [project(2, ENGLISH_PROJECT), project(3, ARABIC_PROJECT)],
            "working": rows,
        }));
        store.take_state_for_tests(state, cx);
        store.set_needs_layout(layout, cx);
        store.set_needs_grouping(grouping, cx);
    });
    view.update_in(cx, |main, window, cx| main.open(Page::Needs, window, cx));
    cx.run_until_parked();
    cx.update(Window::render_frame);
    cx
}

#[gpui_kit::test]
fn the_list_keeps_long_asks_and_names_inside_at_the_narrowest(cx: &mut TestAppContext) {
    let cx = needs_page(Layout::List, Grouping::Project, cx);
    let page = px(WIDTH);
    for name in [ENGLISH_PROJECT, ARABIC_PROJECT] {
        let head = bounds(cx, format!("needs-section-{name}"))
            .unwrap_or_else(|| panic!("{name}'s section is drawn"));
        let words = bounds(cx, format!("needs-name-{name}")).unwrap();
        let count = bounds(cx, format!("needs-count-{name}")).unwrap();
        assert!(
            head.right() <= page,
            "{name}'s head fits the page: {head:?}"
        );
        assert!(
            words.right() <= count.left() && count.right() <= head.right() + px(0.5),
            "{name}'s name leaves its count on the line: {words:?}, {count:?} in {head:?}"
        );
    }
    let later = bounds(cx, format!("{LATER}-words")).expect("Later is drawn");
    assert!(
        later.right() <= page,
        "Later's note fits the page: {later:?}"
    );
    for row in [waiting(1, json!({})), waiting(2, json!({}))] {
        let card = bounds(cx, part("card", &row)).unwrap_or_else(|| panic!("{} is drawn", row.id));
        assert!(
            card.right() <= page,
            "{}'s card fits the page: {card:?}",
            row.id
        );
        for name in ["answers", "first", "second"] {
            let drawn = bounds(cx, part(name, &row))
                .unwrap_or_else(|| panic!("{}'s {name} is drawn", row.id));
            assert!(
                across(drawn, card),
                "{}'s {name} stays inside its card: {drawn:?} in {card:?}",
                row.id
            );
        }
    }
}

#[gpui_kit::test]
fn the_board_keeps_long_project_names_inside_its_cards(cx: &mut TestAppContext) {
    // In columns by when, each card names its project.
    let cx = needs_page(Layout::Board, Grouping::When, cx);
    for row in [waiting(1, json!({})), waiting(2, json!({}))] {
        let card =
            bounds(cx, part("board", &row)).unwrap_or_else(|| panic!("{}'s card is drawn", row.id));
        let project = bounds(cx, part("project", &row))
            .unwrap_or_else(|| panic!("{}'s project is named", row.id));
        assert!(
            across(project, card),
            "{}'s project stays inside its card: {project:?} in {card:?}",
            row.id
        );
    }
}
