//! The chat's foot: the message sent from here until the chat has it (a failed one sent again
//! with a click), the assistant's step while it works, the ask card, the message being replied
//! to, and the composer.

use gpui_kit::TestSupportExt as _;
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{Div, Entity, div, px, relative};
use jiff::ZonedDateTime;

use super::ChatView;
use super::attachments;
use crate::store::{PendingMessage, Store};
use crate::ui::palette::Pal;
use crate::ui::quote::{self, Surface};

impl ChatView {
    pub(super) fn footer(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let column = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .w_full()
            .min_w_0()
            .max_w(px(880.))
            .px(px(24.))
            .pb(px(16.))
            .pt(px(6.))
            .children(self.plan_dock_area(p, cx))
            .children(self.ask_area(p, cx))
            .children(self.queued_tray(p, cx))
            .children(self.replying_chip(p, cx))
            .child(self.composer(p, cx));
        div().w_full().flex().justify_center().child(column)
    }

    fn plan_dock_area(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Option<Div> {
        let store = self.store.read(cx);
        let plan = store
            .live_turn()
            .map(|t| t.plan.as_slice())
            .or_else(|| store.live().map(|l| l.plan.as_slice()))
            .filter(|items| !items.is_empty())?;
        let still = crate::motion::reduced(cx);
        Some(super::plan_dock::view(
            plan,
            self.plan_dock,
            still,
            p,
            cx,
            cx.listener(|this, _, _, cx| {
                this.plan_dock = this.plan_dock.toggled();
                cx.notify();
            }),
        ))
    }
}

/// The message sent from here, until the chat has it, with the message it replies to, its
/// files and how it is going; a failed one's note is a button that sends it again (`entity` is
/// `store`'s). `now` is the chat's clock this frame.
pub(super) fn pending_bubble(
    pending: &PendingMessage,
    now: &ZonedDateTime,
    store: &Store,
    entity: &Entity<Store>,
    p: &Pal,
) -> Div {
    let files = pending.files.iter().map(|file| {
        div()
            .flex()
            .items_center()
            .gap(px(5.))
            .px(px(9.))
            .py(px(4.))
            .rounded(px(10.))
            .bg(p.card)
            .text_size(px(12.))
            .text_color(p.muted)
            .child(Icon::new(attachments::file_icon(&file.name)).size(px(13.)))
            .child(file.name.clone())
    });
    div()
        .flex()
        .flex_col()
        .items_end()
        .gap(px(3.))
        .children(pending.reply.as_ref().map(|quoted| {
            div()
                .max_w(px(300.))
                .child(quote::view(quoted, Surface::Plain, now, store, p))
        }))
        .when(!pending.text.is_empty(), |d| {
            d.child(
                div()
                    .max_w(relative(0.72))
                    .px(px(13.))
                    .py(px(8.))
                    .rounded(px(17.))
                    .bg(p.queued)
                    .text_color(p.on_queued)
                    .text_size(px(14.))
                    .child(pending.text.clone()),
            )
        })
        .child(
            div()
                .flex()
                .flex_wrap()
                .justify_end()
                .gap(px(6.))
                .children(files),
        )
        .children(if pending.failed() {
            let store = entity.clone();
            Some(
                div().child(
                    div()
                        .id("send-again")
                        .cursor_pointer()
                        .text_size(px(11.5))
                        .text_color(p.danger)
                        .hover(Styled::underline)
                        .child(pending.resend_label())
                        .on_click(move |_, _, cx| store.update(cx, Store::resend))
                        // Seen by the headless tests (a no-op outside them).
                        .test_support(),
                ),
            )
        } else {
            // One the server took without a turn has no note line.
            pending
                .note()
                .map(|note| div().text_size(px(11.5)).text_color(p.muted).child(note))
        })
}

#[cfg(test)]
mod tests {
    use gpui_kit::base::input::Paste;
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{ClipboardItem, Image, ImageFormat, TestAppContext};

    use super::super::tests::open_chat;
    use super::*;
    use crate::backend::fake::Call;

    /// Pastes `item` into the focused composer.
    fn paste(
        cx: &mut TestAppContext,
        window: gpui_kit::WindowHandle<ChatView>,
        item: ClipboardItem,
    ) {
        cx.write_to_clipboard(item);
        window
            .update(cx, |view, window, cx| {
                view.input.update(cx, |input, cx| input.focus(window, cx));
            })
            .unwrap();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.dispatch_action(Box::new(Paste), cx);
        })
        .unwrap();
        cx.run_until_parked();
    }

    #[gpui_kit::test]
    fn the_working_line_counts_its_steps_and_a_click_opens_the_trail(cx: &mut TestAppContext) {
        let (_backend, store, window) = open_chat(cx);
        let found = |cx: &mut TestAppContext, id: gpui_kit::ElementId| {
            cx.update_window(window.into(), |_, window, cx| {
                window.render_frame(cx);
                window.try_find(id).is_some()
            })
            .unwrap()
        };
        let live = |steps: serde_json::Value| serde_json::json!({"live": {"text": "", "doing": "Reading main.rs", "steps": steps}});
        store.update(cx, |store, cx| {
            let one = serde_json::json!([
                {"id": "a", "kind": "tool", "label": "Reading main.rs", "status": "running"}
            ]);
            store.take_state_for_tests(crate::fixtures::state(live(one)), cx);
        });
        cx.run_until_parked();
        assert!(found(cx, "working-line".into()));
        assert!(
            !found(cx, "working-steps".into()),
            "one running step: just the line"
        );
        store.update(cx, |store, cx| {
            let three = serde_json::json!([
                {"id": "t", "kind": "thinking", "label": "Thinking…", "status": "done"},
                {"id": "b", "kind": "tool", "label": "Running: make", "status": "failed"},
                {"id": "a", "kind": "tool", "label": "Reading main.rs", "status": "running"}
            ]);
            store.take_state_for_tests(crate::fixtures::state(live(three)), cx);
        });
        cx.run_until_parked();
        assert!(found(cx, "working-steps".into()));
        assert!(
            !found(cx, ("working-step", 0usize).into()),
            "closed at first"
        );
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("working-steps", cx);
        })
        .unwrap();
        cx.run_until_parked();
        for at in 0..2usize {
            assert!(found(cx, ("working-step", at).into()), "step {at} shows");
        }
        assert!(
            !found(cx, ("working-step", 2usize).into()),
            "filler thinking step is filtered out of trail"
        );
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("working-steps", cx);
        })
        .unwrap();
        cx.run_until_parked();
        assert!(!found(cx, ("working-step", 0usize).into()), "closed again");
    }

    #[gpui_kit::test]
    fn v3_chronicle_spine_deduplicates_thinking_and_toggles_plan_dock_and_subagent(
        cx: &mut TestAppContext,
    ) {
        let (_backend, store, window) = open_chat(cx);
        let found = |cx: &mut TestAppContext, id: gpui_kit::ElementId| {
            cx.update_window(window.into(), |_, window, cx| {
                window.render_frame(cx);
                window.try_find(id).is_some()
            })
            .unwrap()
        };
        store.update(cx, |store, cx| {
            store.take_state_for_tests(
                crate::fixtures::state(serde_json::json!({
                    "live": {
                        "text": "",
                        "doing": "Thinking…",
                        "thinking": "Comparing stream reducers across mobile and desktop.",
                        "thinkingHeading": "Auditing live state",
                        "plan": [
                            {"id": "1", "title": "Update store", "status": "done"},
                            {"id": "2", "title": "Wire plan dock", "status": "in_progress", "activeLabel": "Wiring plan dock"}
                        ],
                        "subagents": [
                            {
                                "id": "sub-1",
                                "role": "Reviewer",
                                "model": "flash",
                                "status": "running",
                                "currentStep": "Checking footer.rs",
                                "toolCount": 2,
                                "recentSteps": ["Read mod.rs", "Read working.rs"]
                            }
                        ]
                    }
                })),
                cx,
            );
        });
        cx.run_until_parked();

        assert!(found(cx, "working-line".into()));
        assert!(found(cx, "working-steps".into()));
        assert!(
            !found(cx, "working-thinking".into()),
            "no separate duplicate thinking disclosure row under working-line"
        );
        assert!(found(cx, "live-plan-dock".into()));
        assert!(!found(cx, ("live-plan-item", 0usize).into()));
        assert!(found(cx, ("live-subagent", 0usize).into()));
        assert!(!found(cx, ("live-subagent-steps", 0usize).into()));

        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("working-steps", cx);
            window.click("live-plan-dock", cx);
            window.click(("live-subagent", 0usize), cx);
        })
        .unwrap();
        cx.run_until_parked();

        assert!(found(cx, "working-thinking-body".into()));
        assert!(found(cx, ("live-plan-item", 0usize).into()));
        assert!(found(cx, ("live-plan-item", 1usize).into()));
        assert!(found(cx, ("live-subagent-steps", 0usize).into()));
    }

    #[gpui_kit::test]
    fn a_pasted_picture_attaches_instead_of_pasting(cx: &mut TestAppContext) {
        let (backend, store, window) = open_chat(cx);
        let picture = Image::from_bytes(ImageFormat::Png, b"\x89PNG".to_vec());
        paste(cx, window, ClipboardItem::new_image(&picture));
        store.read_with(cx, |store, _| {
            let items = store.attachments().items();
            assert_eq!(items.len(), 1);
            assert!(items[0].name.starts_with("pasted-"), "{}", items[0].name);
        });
        assert!(matches!(backend.calls().as_slice(), [Call::Upload(_)]));
        window
            .update(cx, |view, _, cx| {
                assert_eq!(view.input.read(cx).value(), "");
            })
            .unwrap();
    }

    #[gpui_kit::test]
    fn pasted_text_goes_into_the_field(cx: &mut TestAppContext) {
        let (backend, store, window) = open_chat(cx);
        paste(cx, window, ClipboardItem::new_string("Hello there".into()));
        store.read_with(cx, |store, _| {
            assert!(store.attachments().items().is_empty());
        });
        assert_eq!(backend.calls(), []);
        window
            .update(cx, |view, _, cx| {
                assert_eq!(view.input.read(cx).value(), "Hello there");
            })
            .unwrap();
    }

    #[gpui_kit::test]
    fn send_waits_until_the_uploads_are_done(cx: &mut TestAppContext) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.pdf");
        std::fs::write(&path, b"pdf").unwrap();
        let (backend, store, window) = open_chat(cx);
        store.update(cx, |store, cx| store.attach_paths(&[path], cx));
        // Return, before the send button shows.
        window.update(cx, ChatView::send).unwrap();
        assert_eq!(backend.calls(), [], "still uploading: nothing sent");
        cx.run_until_parked();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("send", cx);
        })
        .unwrap();
        cx.run_until_parked();
        let talk = emberhut_api::talk::TalkRequest::text(emberhut_api::ids::RoomId::MAIN, "")
            .with_files(vec![crate::backend::fake::FakeBackend::stored("a.pdf")]);
        assert_eq!(backend.calls().last(), Some(&Call::Talk(talk)));
    }
}
