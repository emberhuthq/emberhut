//! Text-selection quoting inside a chat room: tracks which message a pointer selection starts
//! in, shows a floating `"Quote"` pill near the highlighted text, provides `"Quote selection"`
//! on the message context menu, and handles `Cmd+Shift+Q` (`Ctrl+Shift+Q` on Linux/Windows).

use std::rc::Rc;

use emberhut_api::ids::MessageId;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::base::{ElementExt as _, TextSelection};
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Bounds, Div, FontWeight, KeyBinding, ListOffset, MouseButton, MouseDownEvent,
    MouseUpEvent, Pixels, Point, Window, div, px,
};

use super::ChatView;
use crate::store::replying::normalize_quote_excerpt;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;

gpui_kit::actions!(chat, [QuoteSelection]);

#[cfg(target_os = "macos")]
const QUOTE_KEY: &str = "cmd-shift-q";
#[cfg(not(target_os = "macos"))]
const QUOTE_KEY: &str = "ctrl-shift-q";

const PILL_WIDTH: f32 = 82.;
const PILL_HEIGHT: f32 = 28.;
const HEADER_CLEARANCE: f32 = 52.;
const FOOTER_CLEARANCE: f32 = 96.;
const EDGE_MARGIN: f32 = 12.;

/// Registers the keyboard shortcut (`Cmd+Shift+Q` on macOS, `Ctrl+Shift+Q` elsewhere) for
/// quoting the active selection.
pub(super) fn bind_keys(cx: &mut App) {
    cx.bind_keys([KeyBinding::new(QUOTE_KEY, QuoteSelection, None)]);
}

/// Which message bubble initiated the current pointer selection, and where it started.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct SelectionAnchor {
    pub(super) message_id: MessageId,
    pub(super) down_at: Point<Pixels>,
}

/// A finalized non-empty selection inside a quotable message, ready for the floating pill.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct ActiveQuoteSelection {
    pub(super) message_id: MessageId,
    pub(super) text: String,
    pub(super) down_at: Point<Pixels>,
    pub(super) up_at: Point<Pixels>,
    pub(super) scroll_top: ListOffset,
}

/// Computes [`ChatView`]-local `(left, top)` coordinates for the floating `"Quote"` pill from
/// window-space selection endpoints `(down_at, up_at)` clamped inside `chat_bounds`.
#[must_use]
pub(super) fn pill_position(
    chat_bounds: Bounds<Pixels>,
    down_at: Point<Pixels>,
    up_at: Point<Pixels>,
) -> Point<Pixels> {
    let width = f32::from(chat_bounds.size.width);
    let height = f32::from(chat_bounds.size.height);
    let local_down_x = f32::from(down_at.x - chat_bounds.origin.x);
    let local_down_y = f32::from(down_at.y - chat_bounds.origin.y);
    let local_up_x = f32::from(up_at.x - chat_bounds.origin.x);
    let local_up_y = f32::from(up_at.y - chat_bounds.origin.y);

    let center_x = f32::midpoint(local_down_x, local_up_x);
    let max_x = if width > 0. {
        (width - PILL_WIDTH - EDGE_MARGIN).max(EDGE_MARGIN)
    } else {
        center_x.max(EDGE_MARGIN)
    };
    let x = (center_x - PILL_WIDTH / 2.).clamp(EDGE_MARGIN, max_x);

    let top_y = local_down_y.min(local_up_y);
    let bottom_y = local_down_y.max(local_up_y);
    let above = top_y - PILL_HEIGHT - 8.;
    let preferred_y = if above >= HEADER_CLEARANCE {
        above
    } else {
        bottom_y + 8.
    };
    let max_y = if height > 0. {
        (height - FOOTER_CLEARANCE).max(HEADER_CLEARANCE)
    } else {
        preferred_y.max(HEADER_CLEARANCE)
    };
    let y = preferred_y.clamp(HEADER_CLEARANCE, max_y);

    Point::new(px(x), px(y))
}

impl ChatView {
    /// Drops any tracked selection anchor and floating quote pill.
    pub(super) fn clear_selection_state(&mut self) {
        self.selection_anchor = None;
        self.active_selection = None;
    }

    /// Invalidates stale floating pills on scroll and wires pointer/action handlers for quoting
    /// selected message text.
    pub(super) fn with_selection_handlers(
        &mut self,
        container: Div,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        if self
            .active_selection
            .as_ref()
            .is_some_and(|sel| sel.scroll_top != self.list.logical_scroll_top())
        {
            self.active_selection = None;
        }
        let chat_bounds = Rc::clone(&self.chat_bounds);
        container
            .relative()
            .on_prepaint(move |bounds, _, _| chat_bounds.set(bounds))
            .on_action(cx.listener(|this, _: &QuoteSelection, window, cx| {
                this.quote_active_selection(window, cx);
            }))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.handle_chat_mouse_down(event.position, cx);
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, event: &MouseUpEvent, window, cx| {
                    this.finish_message_selection(event.position, window, cx);
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, event: &MouseUpEvent, window, cx| {
                    this.finish_message_selection(event.position, window, cx);
                }),
            )
    }

    /// Records the start of a left-button press inside message `message_id`.
    pub(super) fn begin_message_selection(
        &mut self,
        message_id: MessageId,
        down_at: Point<Pixels>,
        cx: &mut Context<'_, Self>,
    ) {
        self.selection_anchor = Some(SelectionAnchor {
            message_id,
            down_at,
        });
        if self.active_selection.take().is_some() {
            cx.notify();
        }
    }

    /// Clears stale selection state when a left press starts outside a quotable bubble.
    pub(super) fn handle_chat_mouse_down(
        &mut self,
        position: Point<Pixels>,
        cx: &mut Context<'_, Self>,
    ) {
        // Bubble mouse-down runs earlier in the same bubble phase and sets `selection_anchor` at
        // this exact coordinate; leave that fresh anchor intact.
        if self
            .selection_anchor
            .as_ref()
            .is_some_and(|anchor| anchor.down_at == position)
        {
            return;
        }
        let had_any = self.selection_anchor.is_some() || self.active_selection.is_some();
        self.clear_selection_state();
        if had_any {
            cx.notify();
        }
    }

    /// Inspects the window's finalized text selection after `MouseUp` and activates the floating
    /// quote pill when a non-empty excerpt inside a non-event message is highlighted.
    pub(super) fn finish_message_selection(
        &mut self,
        up_at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(anchor) = self.selection_anchor.clone() else {
            if self.active_selection.take().is_some() {
                cx.notify();
            }
            return;
        };
        let view = cx.entity().downgrade();
        window.defer(cx, move |window, cx| {
            let selected = TextSelection::selected_text(window, cx);
            if let Err(error) = view.update(cx, |this, cx| {
                let same_anchor = this
                    .selection_anchor
                    .as_ref()
                    .is_some_and(|cur| *cur == anchor);
                if !same_anchor {
                    return;
                }
                let quotable = {
                    let store = this.store.read(cx);
                    store
                        .chats()
                        .messages(store.room())
                        .iter()
                        .any(|message| message.id == anchor.message_id && !message.event)
                };
                let excerpt = quotable
                    .then(|| normalize_quote_excerpt(&selected))
                    .flatten();
                if let Some(text) = excerpt {
                    this.active_selection = Some(ActiveQuoteSelection {
                        message_id: anchor.message_id,
                        text,
                        down_at: anchor.down_at,
                        up_at,
                        scroll_top: this.list.logical_scroll_top(),
                    });
                } else {
                    this.selection_anchor = None;
                    this.active_selection = None;
                }
                cx.notify();
            }) {
                log::debug!("the chat is gone: {error}");
            }
        });
    }

    /// Sets the composer reply quote to `excerpt` from `message_id`, clears text selection, and
    /// focuses the composer.
    pub(crate) fn quote_message_excerpt(
        &mut self,
        message_id: MessageId,
        excerpt: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let applied = self.store.update(cx, |store, cx| {
            store.reply_with_quote(message_id, excerpt, cx)
        });
        if !applied {
            return false;
        }
        TextSelection::clear(window, cx);
        self.clear_selection_state();
        self.focus_composer(window, cx);
        cx.notify();
        true
    }

    /// Quotes the currently highlighted message excerpt (either already finalized or currently
    /// selected under the anchored message), clears the selection, and focuses the composer.
    pub(crate) fn quote_active_selection(
        &mut self,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        if let Some(active) = self.active_selection.clone() {
            return self.quote_message_excerpt(active.message_id, &active.text, window, cx);
        }
        let Some(anchor) = self.selection_anchor.clone() else {
            return false;
        };
        let selected = TextSelection::selected_text(window, cx);
        self.quote_message_excerpt(anchor.message_id, &selected, window, cx)
    }

    /// Excerpt currently highlighted inside `message_id`, if any.
    pub(super) fn selected_excerpt_for(
        &self,
        message_id: MessageId,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<String> {
        let quotable = {
            let store = self.store.read(cx);
            store
                .chats()
                .messages(store.room())
                .iter()
                .any(|message| message.id == message_id && !message.event)
        };
        if !quotable {
            return None;
        }
        if let Some(active) = &self.active_selection
            && active.message_id == message_id
        {
            return Some(active.text.clone());
        }
        if self
            .selection_anchor
            .as_ref()
            .is_some_and(|anchor| anchor.message_id == message_id)
        {
            return normalize_quote_excerpt(&TextSelection::selected_text(window, cx));
        }
        None
    }

    /// Floating `"Quote"` pill anchored near the active selection, when one is open.
    pub(super) fn quote_pill(&self, p: &Pal, cx: &Context<'_, Self>) -> Option<AnyElement> {
        let active = self.active_selection.as_ref()?;
        let pos = pill_position(self.chat_bounds.get(), active.down_at, active.up_at);
        Some(
            div()
                .id("quote-selection-pill")
                .test_support()
                .debug_selector(|| "quote-selection-pill".to_owned())
                .absolute()
                .left(pos.x)
                .top(pos.y)
                .flex()
                .items_center()
                .gap(px(5.))
                .px(px(10.))
                .py(px(5.))
                .rounded_full()
                .bg(p.surface_raised)
                .border_1()
                .border_color(p.border)
                .text_color(p.text)
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .shadow_md()
                .cursor_pointer()
                .button_named("Quote")
                .hover(|d| d.bg(p.hover))
                .keep_text_selection("quote-selection-pill")
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .on_click(cx.listener(|this, _, window, cx| {
                    this.quote_active_selection(window, cx);
                }))
                .child(
                    Icon::new(AssetIcon::Quote)
                        .size(px(12.))
                        .text_color(p.accent),
                )
                .child("Quote")
                .into_any_element(),
        )
    }
}

#[cfg(test)]
mod tests {
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{TestAppContext, size};
    use serde_json::json;

    use super::super::tests::open_chat;
    use super::*;
    use crate::fixtures::{message_at, state};
    use crate::store::Store;

    #[test]
    fn pill_position_centers_flips_and_clamps_within_chat_bounds() {
        let bounds = Bounds::new(Point::new(px(100.), px(40.)), size(px(500.), px(600.)));

        // Centered above the selection when there is vertical clearance below the header.
        let above = pill_position(
            bounds,
            Point::new(px(300.), px(260.)),
            Point::new(px(360.), px(280.)),
        );
        assert_eq!(above, Point::new(px(189.), px(184.)));

        // Flips below the selection when placing above would overlap the header.
        let near_top = pill_position(
            bounds,
            Point::new(px(105.), px(95.)),
            Point::new(px(110.), px(105.)),
        );
        assert_eq!(near_top, Point::new(px(12.), px(73.)));

        // Clamps to right and bottom bounds.
        let bottom_right = pill_position(
            bounds,
            Point::new(px(595.), px(620.)),
            Point::new(px(600.), px(630.)),
        );
        assert_eq!(bottom_right, Point::new(px(406.), px(504.)));
    }

    #[gpui_kit::test]
    fn clicking_quote_pill_and_shortcut_quote_selection_and_focus_composer(
        cx: &mut TestAppContext,
    ) {
        let (_backend, store, window) = open_chat(cx);
        store.update(cx, |store, cx| {
            store.take_state_for_tests(
                state(json!({
                    "chat": [
                        message_at(10, "2026-11-25T08:00:00Z", json!({
                            "mine": false,
                            "text": "Intro text.\nTarget excerpt to quote."
                        })),
                        message_at(11, "2026-11-25T08:01:00Z", json!({
                            "event": true,
                            "text": "System event line"
                        }))
                    ]
                })),
                cx,
            );
        });
        cx.run_until_parked();

        // Clicking the rendered floating "Quote" pill quotes the active excerpt and focuses the composer.
        cx.update_window(window.into(), |_, window, cx| window.render_frame(cx))
            .unwrap();
        window
            .update(cx, |view, _, cx| {
                view.chat_bounds
                    .set(Bounds::new(Point::default(), size(px(800.), px(600.))));
                view.active_selection = Some(ActiveQuoteSelection {
                    message_id: MessageId::new(10),
                    text: "Target excerpt".to_owned(),
                    down_at: Point::new(px(120.), px(220.)),
                    up_at: Point::new(px(240.), px(220.)),
                    scroll_top: view.list.logical_scroll_top(),
                });
                cx.notify();
            })
            .unwrap();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("quote-selection-pill", cx);
        })
        .unwrap();
        cx.run_until_parked();

        store.read_with(cx, |store, _| {
            let reply = store.replying().unwrap();
            assert_eq!(reply.id, MessageId::new(10));
            assert_eq!(reply.text, "Target excerpt");
            assert!(reply.quoted);
        });
        window
            .update(cx, |view, window, cx| {
                assert!(view.active_selection.is_none());
                assert!(view.composer_focused(window, cx));
            })
            .unwrap();

        // Dispatching QuoteSelection shortcut (Cmd+Shift+Q / Ctrl+Shift+Q) also quotes and clears.
        store.update(cx, Store::stop_replying);
        window
            .update(cx, |view, _, cx| {
                view.active_selection = Some(ActiveQuoteSelection {
                    message_id: MessageId::new(10),
                    text: "Shortcut phrase".to_owned(),
                    down_at: Point::new(px(120.), px(220.)),
                    up_at: Point::new(px(200.), px(220.)),
                    scroll_top: view.list.logical_scroll_top(),
                });
                cx.notify();
            })
            .unwrap();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.dispatch_action(Box::new(QuoteSelection), cx);
        })
        .unwrap();
        cx.run_until_parked();

        store.read_with(cx, |store, _| {
            let reply = store.replying().unwrap();
            assert_eq!(reply.text, "Shortcut phrase");
            assert!(reply.quoted);
        });
        window
            .update(cx, |view, window, cx| {
                assert!(view.active_selection.is_none());
                assert!(!view.quote_message_excerpt(
                    MessageId::new(11),
                    "System event",
                    window,
                    cx
                ));
            })
            .unwrap();
    }
}
