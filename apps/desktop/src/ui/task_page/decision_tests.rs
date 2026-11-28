//! A decision's option cards on a task's page, in a real window on GPUI's headless test
//! platform, at the narrowest the page is drawn: every line of a card (its title, the pick's
//! reason, its summary, what picking it starts) stays inside the card, whether it is long
//! English, long Arabic or the two mixed, and no card runs past the page.

use std::sync::Arc;

use emberhut_api::ids::TaskId;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    AppContext as _, Bounds, Pixels, TestAppContext, VisualTestContext, Window, px, size,
};
use serde_json::json;

use super::decision::card_part;
use crate::backend::fake::FakeBackend;
use crate::fixtures::{state, task_page};
use crate::store::Store;
use crate::ui::palette::Pal;
use crate::ui::window::{self, MainWindow};

/// The task whose page is open.
const TASK: i64 = 9;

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

/// A long English sentence, a long Arabic one, and the two mixed.
const ENGLISH: &str = "Write the whole script first, then run it through the voice pipeline \
                       with every check on, then a pass for timing before anything is posted";
const ARABIC: &str = "نكتب النص كاملاً أولاً، ثم نمرره على مراحل الصوت كلها مع كل الفحوصات، \
                      ثم نراجع التوقيت قبل أن ننشر أي شيء على الإطلاق";
const MIXED_EN: &str = "Matched «تمام يا عمي» in every round; works the same in every region \
                        and keeps the voice the listeners already know from before";
const MIXED_AR: &str = "النسخة القصيرة مع Full script و voice pipeline كما هي، \
                        ثم مراجعة سريعة للتوقيت قبل النشر";

#[gpui_kit::test]
fn option_cards_keep_every_line_inside_at_the_narrowest(cx: &mut TestAppContext) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        cx.set_global(Pal::new(&crate::theme::built_in(), false));
        window::bind_keys(cx);
    });
    let backend = FakeBackend::new([]);
    backend.put_task(task_page(
        TASK,
        json!({
            "status": "waiting",
            "decision": {
                "question": "Which version goes out first?",
                "options": [],
                "recommend": 1,
                "choices": [
                    {"label": "English", "title": format!("The long one: {ENGLISH}"),
                     "summary": ENGLISH, "then": ENGLISH, "badge": "3 / 3",
                     "fields": [{"k": "Why", "v": ENGLISH}]},
                    {"label": "Arabic", "title": "#1 «النسخة الكاملة مع كل المراحل»",
                     "summary": format!("{ARABIC}\n{ARABIC}"), "why": MIXED_EN,
                     "then": MIXED_AR, "badge": "٢٫٧٥ / ٣",
                     "fields": [{"k": "الفكرة", "v": ARABIC}]},
                    {"label": "Mixed", "title": "Plan B: الخطة البديلة كاملة مع كل شيء",
                     "summary": format!("{MIXED_EN}\n{MIXED_AR}"), "then": MIXED_EN},
                ]
            }
        }),
    ));
    let store = cx.new(|_| Store::for_tests(Arc::new(backend)));
    let (view, cx) = cx.add_window_view(|window, cx| {
        MainWindow::new(
            store.clone(),
            crate::ui::report::ReportSize::default(),
            window,
            cx,
        )
    });
    // So narrow that the page takes the chat's place at its narrowest width.
    cx.simulate_resize(size(px(560.), px(3200.)));
    store.update(cx, |store, cx| {
        store.take_state_for_tests(state(json!({})), cx);
    });
    view.update_in(cx, |main, window, cx| {
        main.open_task(TaskId::new(TASK), window, cx);
    });
    cx.run_until_parked();
    cx.update(Window::render_frame);

    let window_right = px(560.);
    for index in 0..3 {
        let card =
            bounds(cx, card_part("card", index)).unwrap_or_else(|| panic!("card {index} is drawn"));
        assert!(
            card.right() <= window_right + px(0.5),
            "card {index} stays inside the window: {card:?}"
        );
        for part in ["title", "why", "summary", "then"] {
            let Some(drawn) = bounds(cx, card_part(part, index)) else {
                assert!(
                    part == "why" && index != 1,
                    "card {index}'s {part} is drawn"
                );
                continue;
            };
            assert!(
                across(drawn, card),
                "card {index}'s {part} stays inside it: {drawn:?} in {card:?}"
            );
        }
    }
}
