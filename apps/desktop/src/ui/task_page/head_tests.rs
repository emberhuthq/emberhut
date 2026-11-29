//! A busy task's page, in a real window on GPUI's headless test platform: a plan of dozens of
//! steps and hundreds of turns and notes. It opens at the top with the head (title, state, Now
//! and the session at work) pinned over it and the plan right under it, the head stays where
//! it is while the page scrolls under it and when the reply field takes the keyboard, and
//! another task opens at the top again.

use std::sync::Arc;

use emberhut_api::ids::TaskId;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    AppContext as _, Bounds, Modifiers, Pixels, ScrollDelta, ScrollEvent, TestAppContext,
    VisualTestContext, Window, point, px, size,
};
use serde_json::{Value, json};

use super::{HEAD, PLAN, REPLY};
use crate::backend::fake::FakeBackend;
use crate::fixtures::{issue, state, task_page};
use crate::store::Store;
use crate::ui::palette::Pal;
use crate::ui::window::{self, MainWindow};

/// The busy task, and a quiet one.
const BUSY: i64 = 7;
const QUIET: i64 = 8;

/// The window's height.
const HEIGHT: f32 = 800.;

/// Where `name` was drawn in the last frame.
fn bounds(cx: &mut VisualTestContext, name: &'static str) -> Bounds<Pixels> {
    cx.debug_bounds(name)
        .unwrap_or_else(|| panic!("{name} was drawn"))
}

fn step(id: u32, parent: Option<u32>, state: &str) -> Value {
    json!({"id": id, "parent": parent, "title": format!("Step {id}"), "state": state,
        "updated": "2026-11-28T08:00:00Z"})
}

fn session(id: usize) -> Value {
    json!({"id": format!("r-{id}"), "machine": "pc", "title": format!("Session {id}"),
        "project": "", "status": if id == 0 { "running" } else { "idle" },
        "updatedAt": "2026-11-28T08:00:00Z", "place": "PC", "doing": null, "account": null,
        "accountName": null, "ask": null, "last": null, "direct": true, "model": null,
        "tasks": [BUSY]})
}

/// 300 turns over six sessions (the newest still running), 600 notes between them, and a plan
/// of 62 steps, 58 of them under one.
fn busy_page() -> Value {
    let mut steps = vec![
        step(1, None, "done"),
        step(2, None, "done"),
        step(3, None, "doing"),
    ];
    steps.extend((100..130).map(|id| step(id, Some(3), "done")));
    steps.push(step(130, Some(3), "doing"));
    steps.extend((131..158).map(|id| step(id, Some(3), "todo")));
    steps.push(step(4, None, "todo"));
    let minute = |n: usize| format!("2026-11-28T{:02}:{:02}:00Z", n / 60, n % 60);
    let runs: Vec<Value> = (0..300_usize)
        .rev()
        .map(|n| {
            json!({"id": n + 1, "kind": "thread", "machine": "pc",
                "thread": format!("r-{}", n % 6), "title": null,
                "asked": format!("Turn {n}'s ask"), "answer": format!("Turn {n}'s answer."),
                "status": null, "requested": null, "started": minute(n * 2),
                "ended": if n == 299 { Value::Null } else { json!(minute(n * 2 + 1)) },
                "outcome": "completed", "live": n == 299})
        })
        .collect();
    let history: Vec<Value> = (0..600_usize)
        .map(|n| json!({"at": minute(n), "who": "assistant", "text": format!("Note {n}")}))
        .collect();
    json!({
        "status": "working",
        "owner": "assistant",
        "runs": runs,
        "sessions": (0..6).map(session).collect::<Vec<_>>(),
        "history": history,
        "fullPlan": {"steps": steps, "summary": {"done": 32, "total": 60,
            "current": {"id": 130, "title": "Step 130", "state": "doing"}}},
    })
}

/// A scroll wheel over the page, under the head.
fn scroll_page(cx: &mut VisualTestContext, dy: f32) {
    let head = bounds(cx, HEAD);
    cx.simulate_event(ScrollEvent {
        position: point(head.center().x, head.bottom() + px(200.)),
        delta: ScrollDelta::Pixels(point(px(0.), px(dy))),
        ..ScrollEvent::default()
    });
    cx.run_until_parked();
    cx.update(Window::render_frame);
}

#[gpui_kit::test]
fn a_busy_task_opens_at_the_top_with_its_head_pinned(cx: &mut TestAppContext) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        cx.set_global(Pal::new(&crate::theme::built_in(), true));
        window::bind_keys(cx);
    });
    let backend = FakeBackend::new([]);
    backend.put_task(task_page(BUSY, busy_page()));
    backend.put_task(task_page(QUIET, json!({})));
    let store = cx.new(|_| Store::for_tests(Arc::new(backend)));
    let (view, cx) = cx.add_window_view(|window, cx| {
        MainWindow::new(
            store.clone(),
            crate::ui::report::ReportSize::default(),
            window,
            cx,
        )
    });
    cx.simulate_resize(size(px(1100.), px(HEIGHT)));
    store.update(cx, |store, cx| {
        let state = state(json!({
            "ui": {"hideProjects": true, "hideGoals": true, "taskPlans": true},
            "issues": [issue(BUSY, "working", json!({"owner": "assistant"})),
                       issue(QUIET, "todo", json!({}))],
        }));
        store.take_state_for_tests(state, cx);
    });
    let open = |cx: &mut VisualTestContext, task: i64| {
        view.update_in(cx, |main, window, cx| {
            main.open_task(TaskId::new(task), window, cx);
        });
        cx.run_until_parked();
        cx.update(Window::render_frame);
    };
    open(cx, BUSY);

    let head = bounds(cx, HEAD);
    let plan = bounds(cx, PLAN);
    assert!(
        head.top() < px(80.) && head.bottom() < px(HEIGHT / 2.),
        "the head is at the top of the page, and short: {head:?}"
    );
    assert!(
        plan.top() >= head.bottom() && plan.top() < head.bottom() + px(40.),
        "the page opens at the top: the plan right under the head, {plan:?} under {head:?}"
    );

    scroll_page(cx, -3000.);
    assert_eq!(
        bounds(cx, HEAD),
        head,
        "the head stays while the page scrolls"
    );
    assert!(
        cx.debug_bounds(PLAN)
            .is_none_or(|moved| moved.top() < plan.top()),
        "the page scrolled under it"
    );

    // Back up to the reply field, and into it: the head stays.
    scroll_page(cx, 3000.);
    let reply = bounds(cx, REPLY);
    cx.simulate_click(reply.center(), Modifiers::default());
    cx.run_until_parked();
    cx.update(Window::render_frame);
    assert_eq!(
        bounds(cx, HEAD),
        head,
        "the head stays with the reply in focus"
    );

    // Scrolled down, another task opens at its top, and so does this one again.
    scroll_page(cx, -3000.);
    open(cx, QUIET);
    open(cx, BUSY);
    assert_eq!(bounds(cx, PLAN), plan, "opened again at the top");
}
