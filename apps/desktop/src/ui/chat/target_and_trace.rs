//! Desktop integration tests for ADR 0038 Phase 1: room target chip & picker, offline hut
//! banner, target-based model greying, and collapsible inline answer traces.

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{Bounds, ElementId, Pixels, TestAppContext, VisualTestContext, Window, px, size};
use serde_json::json;

use super::header::{HEADER, ROOM_NEEDS};
use super::model_chip::MODEL_CHIP;
use super::target_chip::TARGET_CHIP;
use super::tests::open_chat_over;
use crate::backend::fake::{Call, FakeBackend};
use crate::fixtures::{message_at, room, state};
use emberhut_api::ids::{MessageId, RoomId};
use emberhut_api::live::{LiveStep, LiveStepKind, LiveStepStatus, StepDetail, TouchedFile};
use emberhut_api::room_target::{
    PinnedTarget, RoomTarget, RoomTargetChange, RoomTargetPage, TargetBadge, TargetHut,
    UnavailableModel,
};
use emberhut_api::runner::new_session::{Folder, FolderList};
use emberhut_api::trace::{MessageTrace, TraceSummary};

fn bounds(selector: &'static str, cx: &mut VisualTestContext) -> Bounds<Pixels> {
    cx.debug_bounds(selector)
        .unwrap_or_else(|| panic!("{selector} was drawn"))
}

fn target_page(online: bool) -> RoomTargetPage {
    RoomTargetPage {
        room: RoomId::new(2),
        target: RoomTarget::Auto,
        current: TargetBadge::server(),
        pinnable: true,
        why: None,
        huts: vec![TargetHut {
            machine: "workstation".into(),
            label: "Workstation".to_owned(),
            online,
            acp: false,
        }],
        unavailable: vec![UnavailableModel {
            model: "claude-sonnet-5-5".to_owned(),
            why: "Not available on this target".to_owned(),
        }],
    }
}

#[gpui_kit::test]
fn narrow_header_fits_both_target_and_model_chips_at_340px(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({"name": "Very long room name that truncates", "needs": 3}))],
                "emberModel": { "provider": "claude", "model": "claude-opus-5-5", "label": "Claude Opus 5.5", "own": false, "available": true },
                "roomTarget": { "label": "Workstation · api", "machine": "workstation", "folder": "~/api", "online": true, "own": true },
            })),
            cx,
        );
    });
    for width in [900., 420., 340.] {
        cx.simulate_resize(size(px(width), px(800.)));
        cx.run_until_parked();
        cx.update(Window::render_frame);
        cx.update(Window::render_frame);
        let bar = bounds(HEADER, &mut cx);
        let needs = bounds(ROOM_NEEDS, &mut cx);
        let target = cx.update(|window, _| window.find(TARGET_CHIP).bounds());
        let model = cx.update(|window, _| window.find(MODEL_CHIP).bounds());
        assert!(bar.right() <= px(width), "{width}: bar fits");
        assert!(target.right() <= model.left() && target.size.width > px(0.));
        assert!(model.right() <= needs.left() && model.size.width > px(0.));
    }
}

#[gpui_kit::test]
fn target_picker_pins_hut_with_recent_folder_and_worktree_and_greys_models(
    cx: &mut TestAppContext,
) {
    let backend = FakeBackend::new([]);
    backend
        .replies
        .set_room_target_page(RoomId::new(2), target_page(true));
    backend.sessions.push_folders(Ok(FolderList {
        recent: vec![Folder {
            path: "~/api".to_owned(),
            name: None,
            git: Some(true),
            used: None,
        }],
        ..FolderList::default()
    }));
    let (backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({"name": "API"}))],
                "emberModel": { "provider": "claude", "model": "claude-opus-5-5", "label": "Claude Opus 5.5", "own": false, "available": true },
                "roomTarget": { "label": "Server", "online": true, "own": false },
            })),
            cx,
        );
    });
    cx.run_until_parked();

    // Model picker disables models reported in RoomTargetPage.unavailable.
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(MODEL_CHIP, cx);
    });
    cx.update(|window, cx| {
        window.render_frame(cx);
        let menu = window.within("popup-menu");
        let items: Vec<(Option<String>, bool)> = (0_usize..10)
            .filter_map(|ix| menu.try_find(ElementId::from(ix)))
            .map(|item| {
                (
                    item.label().map(str::to_owned),
                    item.checked() == Some(true),
                )
            })
            .collect();
        assert_eq!(
            items.iter().filter(|(label, _)| label.is_none()).count(),
            2,
            "separator + why line under Sonnet"
        );
        window.within("popup-menu").click(3_usize, cx);
    });
    cx.run_until_parked();
    assert!(
        !backend
            .calls()
            .iter()
            .any(|c| matches!(c, Call::SetEmberModel(_))),
        "target-unavailable model cannot be chosen"
    );

    // Open target picker, pick Workstation + ~/api recent folder + worktree -> Pin here.
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(TARGET_CHIP, cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(("target-hut", 0_usize), cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click(("target-folder", 0_usize), cx);
        window.click("target-worktree", cx);
        window.render_frame(cx);
        window.click("target-save", cx);
    });
    cx.run_until_parked();
    assert_eq!(
        backend.calls().last(),
        Some(&Call::SetRoomTarget(
            RoomId::new(2),
            RoomTargetChange {
                target: Some(RoomTarget::Pinned(PinnedTarget {
                    machine: "workstation".into(),
                    cwd: "~/api".to_owned(),
                    worktree: true,
                })),
                server_once: false,
            }
        ))
    );
    assert_eq!(
        store.read_with(&cx, |store, _| store
            .room_target_badge()
            .map(|b| (b.label, b.own))),
        Some(("Workstation · api".to_owned(), true))
    );
}

#[gpui_kit::test]
fn offline_hut_banner_offers_server_once_and_change_target(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    backend
        .replies
        .set_room_target_page(RoomId::new(2), target_page(false));
    let (backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({"name": "API"}))],
                "roomTarget": {
                    "label": "Workstation · api",
                    "machine": "workstation",
                    "folder": "~/api",
                    "online": false,
                    "own": true,
                    "waiting": true
                },
            })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("hut-offline-banner").is_some());
        window.click("hut-change-target", cx);
        window.render_frame(cx);
        assert!(window.try_find("target-picker").is_some());
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("target-picker-close", cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("target-picker").is_none());
        window.click("hut-server-once", cx);
    });
    cx.run_until_parked();
    assert_eq!(
        backend.calls().last(),
        Some(&Call::SetRoomTarget(
            RoomId::new(2),
            RoomTargetChange {
                target: None,
                server_once: true,
            }
        ))
    );
}

#[gpui_kit::test]
fn server_and_online_hut_never_show_offline_banner_or_warning_when_waiting(
    cx: &mut TestAppContext,
) {
    let backend = FakeBackend::new([]);
    let (_backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    store.update(&mut cx, |store, cx| {
        store.switch_room(RoomId::new(2), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({"name": "API"}))],
                "roomTarget": {
                    "label": "Server",
                    "online": true,
                    "own": false,
                    "waiting": true
                },
            })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("hut-offline-banner").is_none());
        assert_eq!(
            window.find(TARGET_CHIP).label(),
            Some("Server runs turns here, automatically chosen")
        );
    });

    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "room": 2,
                "rooms": [room(1, json!({})), room(2, json!({"name": "API"}))],
                "roomTarget": {
                    "label": "Workstation · api",
                    "machine": "workstation",
                    "folder": "~/api",
                    "online": true,
                    "own": true,
                    "waiting": true
                },
            })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("hut-offline-banner").is_none());
        assert_eq!(
            window.find(TARGET_CHIP).label(),
            Some("Workstation · api runs this room's turns, its own choice")
        );
    });
}

fn sample_trace(msg_id: MessageId) -> MessageTrace {
    MessageTrace {
        message: msg_id,
        summary: TraceSummary {
            steps: 2,
            files: 1,
            added: 2,
            removed: 1,
            commands: 1,
        },
        steps: vec![
            LiveStep {
                id: "s1".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Editing src/lib.rs".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    files: vec![TouchedFile {
                        path: "src/lib.rs".to_owned(),
                        edited: true,
                        added: 2,
                        removed: 1,
                    }],
                    diff: Some("@@ -1 +1,2 @@\n-old\n+new\n+more".to_owned()),
                    ..StepDetail::default()
                }),
            },
            LiveStep {
                id: "s2".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Running cargo test".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    command: Some("cargo test".to_owned()),
                    exit: Some(0),
                    output: Some("test result: ok".to_owned()),
                    ..StepDetail::default()
                }),
            },
        ],
        cut: false,
        session: Some("sess-demo-1".to_owned()),
    }
}

#[gpui_kit::test]
fn inline_trace_is_collapsed_by_default_and_fetches_on_expand(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let msg_id = MessageId::new(11);
    backend
        .replies
        .set_message_trace(msg_id, Ok(sample_trace(msg_id)));
    let (backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let answer = message_at(
        11,
        "2026-11-30T08:00:00Z",
        json!({
            "text": "Patched and verified.",
            "trace": { "steps": 2, "files": 1, "added": 2, "removed": 1, "commands": 1 }
        }),
    );
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({ "rooms": [room(1, json!({}))], "chat": [answer] })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("trace-toggle-11").is_some());
        assert!(window.try_find("trace-body-11").is_none());
    });
    assert!(
        !backend
            .calls()
            .iter()
            .any(|c| matches!(c, Call::MessageTrace(_))),
        "trace is not fetched until expanded"
    );

    // Click to expand: triggers fetch once and shows trace-body-11.
    cx.update(|window, cx| window.click("trace-toggle-11", cx));
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("trace-body-11").is_some());
    });
    assert_eq!(
        backend
            .calls()
            .iter()
            .filter(|c| matches!(c, Call::MessageTrace(id) if *id == msg_id))
            .count(),
        1
    );

    // Click to collapse again; re-expanding uses cache without a second fetch.
    cx.update(|window, cx| {
        window.click("trace-toggle-11", cx);
        window.render_frame(cx);
        assert!(window.try_find("trace-body-11").is_none());
        window.click("trace-toggle-11", cx);
        window.render_frame(cx);
        assert!(window.try_find("trace-body-11").is_some());
    });
    cx.run_until_parked();
    assert_eq!(
        backend
            .calls()
            .iter()
            .filter(|c| matches!(c, Call::MessageTrace(id) if *id == msg_id))
            .count(),
        1
    );
}

fn overflow_trace(msg_id: MessageId) -> MessageTrace {
    let long_cmd = "gh release view v0.1.0-alpha.5 -R example/repo --json name,tagName,isDraft,isPrerelease,publishedAt,url,assets --jq '{name,tagName,isDraft,isPrerelease,publishedAt,url,asset_count:(.assets|length),dmg:([.assets[]|select(.name|endswith(\".dmg\"))])}'\necho \"--- HTTP CHECK ---\"\ncurl -sI https://example.com/releases/tag/v0.1.0-alpha.5 | head -n 5";
    let long_out = "{\"asset_count\":26,\"dmg\":{\"name\":\"ExampleApp-0.1.0-alpha.5-universal.dmg\",\"url\":\"https://example.com/releases/download/v0.1.0-alpha.5/ExampleApp-0.1.0-alpha.5-universal.dmg\",\"sha256\":\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\"}}";
    let long_diff = "@@ -1,2 +1,3 @@\n-old\n+const VERY_LONG_UNBROKEN_CONFIG_VALUE_FOR_DIFF_OVERFLOW_CHECK = \"https://example.com/releases/download/v0.1.0-alpha.5/ExampleApp-0.1.0-alpha.5-universal.dmg/very/deep/nested/resource/path/component\";";
    MessageTrace {
        message: msg_id,
        summary: TraceSummary {
            steps: 3,
            files: 2,
            added: 42,
            removed: 9,
            commands: 2,
        },
        steps: vec![
            LiveStep {
                id: "s0".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Checking packages/core/src/very_long_unbroken_module_identifier_for_trace_overflow_test.rs".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    command: Some(long_cmd.to_owned()),
                    exit: Some(0),
                    output: Some(long_out.to_owned()),
                    ..StepDetail::default()
                }),
            },
            LiveStep {
                id: "s1".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Inspecting changed files".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    files: vec![
                        TouchedFile {
                            path: "packages/desktop/src/ui/components/very/deeply/nested/trace/renderer_implementation.rs".to_owned(),
                            edited: true,
                            added: 42,
                            removed: 9,
                        },
                        TouchedFile {
                            path: "packages/mobile/src/features/chat/very/deeply/nested/TraceRowComponent.tsx".to_owned(),
                            edited: false,
                            added: 0,
                            removed: 0,
                        },
                    ],
                    diff: Some(long_diff.to_owned()),
                    ..StepDetail::default()
                }),
            },
            LiveStep {
                id: "s2".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Running unit tests".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    command: Some("cargo test".to_owned()),
                    exit: Some(0),
                    ..StepDetail::default()
                }),
            },
        ],
        cut: false,
        session: Some("sess-demo-2".to_owned()),
    }
}

fn leaked_bounds(selector: String, cx: &mut VisualTestContext) -> Bounds<Pixels> {
    let leaked: &'static str = selector.leak();
    cx.debug_bounds(leaked)
        .unwrap_or_else(|| panic!("{leaked} was drawn"))
}

fn assert_trace_parts_fit(cx: &mut VisualTestContext, card: Bounds<Pixels>, width: f32) {
    let selectors = [
        "trace-21-step-0-label",
        "trace-21-step-0-cmd",
        "trace-21-step-0-exit",
        "trace-21-step-0-output",
        "trace-21-step-1-label",
        "trace-21-step-1-file-0",
        "trace-21-step-1-file-stats-0",
        "trace-21-step-1-file-1",
        "trace-21-step-1-file-stats-1",
        "trace-21-step-1-diff",
        "trace-21-step-2-cmd",
        "trace-21-step-2-exit",
    ];
    for sel in selectors {
        let b = bounds(sel, cx);
        assert!(
            b.size.width > px(0.) && b.size.height > px(0.),
            "{width}: {sel} has non-zero bounds: {b:?}"
        );
        assert!(
            b.left() >= card.left() - px(0.5) && b.right() <= card.right() + px(0.5),
            "{width}: {sel} stays inside trace card: {b:?} in {card:?}"
        );
    }
    for exit_sel in ["trace-21-step-0-exit", "trace-21-step-2-exit"] {
        let badge = bounds(exit_sel, cx);
        assert!(
            badge.size.height < px(28.) && badge.size.width >= px(20.),
            "{width}: {exit_sel} stays intact: {badge:?}"
        );
    }
    for file_ix in [0_usize, 1] {
        let file = leaked_bounds(format!("trace-21-step-1-file-{file_ix}"), cx);
        let stats = leaked_bounds(format!("trace-21-step-1-file-stats-{file_ix}"), cx);
        assert!(
            file.right() <= stats.left() + px(0.5),
            "{width}: file {file_ix} ends left of stats: {file:?}, {stats:?}"
        );
    }
}

#[gpui_kit::test]
fn expanded_trace_wraps_long_unbroken_commands_and_keeps_all_parts_inside_card(
    cx: &mut TestAppContext,
) {
    let backend = FakeBackend::new([]);
    let msg_id = MessageId::new(21);
    backend
        .replies
        .set_message_trace(msg_id, Ok(overflow_trace(msg_id)));
    let (_backend, store, window) = open_chat_over(backend, cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let answer = message_at(
        21,
        "2026-11-30T08:00:00Z",
        json!({
            "text": "Verified release assets and file changes.",
            "trace": { "steps": 3, "files": 2, "added": 42, "removed": 9, "commands": 2 }
        }),
    );
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({ "rooms": [room(1, json!({}))], "chat": [answer] })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("trace-toggle-21", cx);
    });
    cx.run_until_parked();

    let mut cmd_height_900 = px(0.);
    let mut cmd_height_340 = px(0.);
    for width in [900., 600., 420., 340.] {
        cx.simulate_resize(size(px(width), px(2400.)));
        cx.run_until_parked();
        cx.update(Window::render_frame);
        cx.update(Window::render_frame);

        let toggle = bounds("trace-toggle-21", &mut cx);
        let card = bounds("trace-body-21", &mut cx);
        assert!(
            toggle.left() >= px(0.) && toggle.right() <= px(width),
            "{width}: toggle fits: {toggle:?}"
        );
        assert!(
            card.left() >= px(0.) && card.right() <= px(width),
            "{width}: card fits: {card:?}"
        );
        assert_trace_parts_fit(&mut cx, card, width);

        let long_cmd = bounds("trace-21-step-0-cmd", &mut cx);
        if (width - 900.).abs() < f32::EPSILON {
            cmd_height_900 = long_cmd.size.height;
            let short_cmd = bounds("trace-21-step-2-cmd", &mut cx);
            let short_exit = bounds("trace-21-step-2-exit", &mut cx);
            assert!(
                (short_exit.top() - short_cmd.top()).abs() < px(10.)
                    && short_cmd.right() <= short_exit.left(),
                "900: short command and exit badge share one row: {short_cmd:?}, {short_exit:?}"
            );
        } else if (width - 340.).abs() < f32::EPSILON {
            cmd_height_340 = long_cmd.size.height;
        }
    }
    assert!(
        cmd_height_340 > cmd_height_900,
        "long unbroken command wraps onto more lines as card narrows: 340={cmd_height_340:?} vs 900={cmd_height_900:?}"
    );
}

#[gpui_kit::test]
fn working_trail_keeps_long_unbroken_commands_inside_narrow_chat(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat_over(FakeBackend::new([]), cx);
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let long_cmd = "gh release view v0.1.0-alpha.5 -R example/repo --json name,tagName,isDraft,isPrerelease,publishedAt,url,assets --jq '{name,tagName,isDraft,isPrerelease,publishedAt,url,asset_count:(.assets|length)}'";
    let long_label = "Inspecting_very_long_unbroken_working_step_label_https://example.com/releases/download/v0.1.0-alpha.5/ExampleApp-0.1.0-alpha.5-universal.dmg";
    store.update(&mut cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "live": {
                    "text": "",
                    "doing": long_label,
                    "steps": [
                        {
                            "id": "s0",
                            "kind": "tool",
                            "label": "Verifying release",
                            "status": "done",
                            "detail": { "command": long_cmd, "exit": 0 }
                        },
                        {
                            "id": "s1",
                            "kind": "tool",
                            "label": long_label,
                            "status": "running"
                        }
                    ]
                }
            })),
            cx,
        );
    });
    cx.run_until_parked();
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("working-steps", cx);
    });
    cx.run_until_parked();

    for width in [900., 340.] {
        cx.simulate_resize(size(px(width), px(900.)));
        cx.run_until_parked();
        cx.update(Window::render_frame);
        cx.update(Window::render_frame);

        let step0 = cx.update(|window, _| window.find(("working-step", 0_usize)).bounds());
        let step1 = cx.update(|window, _| window.find(("working-step", 1_usize)).bounds());
        assert!(
            step0.right() <= px(width),
            "{width}: working-step 0 fits: {step0:?}"
        );
        assert!(
            step1.right() <= px(width),
            "{width}: working-step 1 fits: {step1:?}"
        );
    }
}
