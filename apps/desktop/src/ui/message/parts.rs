//! A message's bubble put together: its words (read once, [`Parsed`]) with its menu, the
//! message it replies to, its Reply button (shown while the pointer is over the message, by
//! the row's hover style alone, so moving the pointer redraws nothing else), its pictures and
//! its chips, each side's way.

use std::rc::Rc;

use emberhut_api::chat::ChatMessage;
use emberhut_api::ids::MessageId;
use emberhut_api::node::{RollupMeta, RollupTrigger};
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Div, ElementId, Entity, FontWeight, MouseButton, Pixels, Point, Role,
    SharedString, Stateful, Window, div, px, relative,
};
use jiff::ZonedDateTime;

use super::picture::picture;
use super::threads::{self, OnOpenThread};
use super::trace::{self, OnToggleTrace};
use super::video::video;
use super::{file_chip, is_video, shown_files, shows_as_picture};
use crate::prose::parsed::Parsed;
use crate::store::Store;
use crate::store::traces::TraceState;
use crate::ui::a11y::Accessible as _;
use crate::ui::chat::ChatView;
use crate::ui::message_menu::{
    self, MessageActions, OnBranch, OnPin, OnQuoteSelection, OnReply, SelectedExcerpt,
};
use crate::ui::palette::Pal;
use crate::ui::prose::{self, Place};
use crate::ui::quote::{self, Surface};
use crate::ui::refs;

/// What the chat view knows of a message's row beyond the message: its text as read, whether
/// it is lit (a quote of it was just clicked), where its text goes, and what Reply and a click
/// on its quote do.
#[derive(Clone)]
pub(crate) struct RowState {
    /// Its text, read once.
    pub(crate) parsed: Rc<Parsed>,
    /// It was just jumped to.
    pub(crate) lit: bool,
    /// Where its text goes.
    pub(crate) place: Place,
    /// The chat's clock this frame, for the time in a quote.
    pub(crate) now: ZonedDateTime,
    /// Reply to it.
    pub(crate) on_reply: OnReply,
    /// Pin or unpin it.
    pub(crate) on_pin: OnPin,
    /// A click on its quote: go to the message quoted.
    pub(crate) on_jump: OnJump,
    /// Whether this answer's inline tool trace is expanded.
    pub(crate) trace_open: bool,
    /// Cached trace payload (loading / loaded / failed) for this answer.
    pub(crate) trace_state: Option<TraceState>,
    /// Toggles expanding or collapsing this answer's inline tool trace.
    pub(crate) on_toggle_trace: OnToggleTrace,
    /// Opens an anchored task thread by its room id.
    pub(crate) on_open_thread: OnOpenThread,
    /// Branches this message into a task thread.
    pub(crate) on_branch: OnBranch,
    /// Records the start of a left-button text selection inside this bubble.
    pub(crate) on_selection_down: OnSelectionDown,
    /// Reads the highlighted excerpt belonging to this message when opening its context menu.
    pub(crate) selected_excerpt: SelectedExcerpt,
    /// Quotes the highlighted excerpt inside this message.
    pub(crate) on_quote_selection: OnQuoteSelection,
    /// Whether this message is currently waiting in the room's queue.
    pub(crate) queued: bool,
}

/// Records the start of a left-button pointer drag inside one message bubble.
pub(crate) type OnSelectionDown = Rc<dyn Fn(Point<Pixels>, &mut App)>;

/// What a click on a quote does: go to the message it quotes.
pub(crate) type OnJump = Rc<dyn Fn(MessageId, &mut Window, &mut App)>;

/// A message's parts, built once and laid out by its side.
struct Parts {
    /// Its words in their bubble (with its menu), if it has any.
    words: Option<AnyElement>,
    /// The message it replies to, when it isn't inside the bubble.
    quote: Option<AnyElement>,
    actions: AnyElement,
    pictures: Vec<AnyElement>,
    chips: Vec<AnyElement>,
    /// Collapsible inline trace under an answer.
    trace: Option<AnyElement>,
    /// Anchored task threads under the message.
    threads: Option<AnyElement>,
    /// The tint while it is lit.
    lit: gpui_kit::Hsla,
}

/// The hover group of message `id`'s row.
fn group(id: MessageId) -> SharedString {
    SharedString::from(format!("message-row-{id}"))
}

/// A message: the user's as a bubble on the right, the assistant's on the left, each with the
/// message it replies to on top, its menu on a right-click and its Reply button beside it;
/// pictures and chips under it.
pub(crate) fn bubble(
    message: &ChatMessage,
    row: &RowState,
    store: &Entity<Store>,
    p: &Pal,
    cx: &Context<'_, ChatView>,
) -> Div {
    let parts = parts(message, row, store, p, cx);
    let can_pin = !message.event;
    let rollup_header = message.rollup.as_ref().map(|meta| rollup_badge(meta, p));
    let pin_badge = (message.pinned && can_pin).then(|| pinned_badge(message.id, p));
    let column = div()
        .debug_selector(|| format!("message-{}", message.id))
        .group(group(message.id))
        .flex()
        .flex_col()
        .gap(px(if message.mine { 4. } else { 6. }))
        .w_full()
        .min_w_0()
        .rounded(px(12.))
        .bg(parts.lit)
        .children(parts.quote);
    let line = div().flex().items_center().gap(px(6.)).w_full();
    if message.mine {
        let col = column.items_end().children(pin_badge);
        let col = if let Some(words) = parts.words {
            col.child(line.justify_end().child(parts.actions).child(words))
        } else {
            col.child(line.justify_end().child(parts.actions))
        };
        col.children(parts.pictures)
            .when(!parts.chips.is_empty(), |d| {
                d.child(
                    div()
                        .debug_selector(|| format!("chips-{}", message.id))
                        .flex()
                        .flex_wrap()
                        .justify_end()
                        .gap(px(6.))
                        .children(parts.chips),
                )
            })
            .when(row.queued, |d| d.child(queued_badge(message.id, p)))
            .children(parts.threads)
    } else {
        let col = column
            .items_start()
            .children(rollup_header)
            .children(pin_badge);
        let col = if let Some(words) = parts.words {
            col.child(line.child(words).child(parts.actions))
        } else {
            col.child(line.child(parts.actions))
        };
        col.children(parts.pictures)
            .when(!parts.chips.is_empty(), |d| {
                d.child(
                    div()
                        .debug_selector(|| format!("chips-{}", message.id))
                        .flex()
                        .flex_wrap()
                        .gap(px(6.))
                        .max_w(relative(0.82))
                        .children(parts.chips),
                )
            })
            .children(parts.trace)
            .when(row.queued, |d| d.child(queued_badge(message.id, p)))
            .children(parts.threads)
    }
}

fn queued_badge(message_id: MessageId, p: &Pal) -> AnyElement {
    let badge_id = SharedString::from(format!("queued-badge-{message_id}"));
    div()
        .id(ElementId::Name(badge_id))
        .px(px(7.))
        .py(px(1.))
        .rounded(px(999.))
        .bg(p.hover)
        .text_size(px(11.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(p.muted)
        .child("Queued")
        .test_support()
        .into_any_element()
}

fn pinned_badge(message_id: MessageId, p: &Pal) -> AnyElement {
    div()
        .id(ElementId::Name(format!("pinned-badge-{message_id}").into()))
        .flex()
        .items_center()
        .gap(px(4.))
        .px(px(7.))
        .py(px(1.5))
        .rounded_full()
        .bg(p.accent.opacity(0.12))
        .text_size(px(10.5))
        .font_weight(FontWeight::MEDIUM)
        .text_color(p.accent)
        .child(Icon::new(AssetIcon::Pin).size(px(10.)).text_color(p.accent))
        .child("Pinned")
        .test_support()
        .into_any_element()
}

fn rollup_badge(meta: &RollupMeta, p: &Pal) -> AnyElement {
    let (label, fg, bg) = match &meta.trigger {
        RollupTrigger::Done => ("Thread update · Done", p.success, p.card),
        RollupTrigger::Blocked => ("Thread update · Blocked", p.danger, p.card),
        RollupTrigger::Ask => ("Thread update · Needs decision", p.warn, p.card),
        RollupTrigger::PlanStep => ("Thread update · Plan step", p.accent, p.accent_soft),
        _ => ("Thread update", p.muted, p.card),
    };
    div()
        .debug_selector(|| format!("rollup-badge-{}", meta.room.get()))
        .flex()
        .items_center()
        .gap(px(5.))
        .px(px(8.))
        .py(px(2.))
        .rounded(px(8.))
        .border_1()
        .border_color(p.border)
        .bg(bg)
        .text_size(px(11.))
        .text_color(fg)
        .child(Icon::new(AssetIcon::GitBranch).size(px(11.)).text_color(fg))
        .child(label)
        .into_any_element()
}

fn media_and_chips(
    message: &ChatMessage,
    store: &Entity<Store>,
    p: &Pal,
    cx: &Context<'_, ChatView>,
) -> (Vec<AnyElement>, Vec<AnyElement>) {
    let mut pictures = Vec::new();
    let mut chips = Vec::new();
    for (i, file) in shown_files(&message.files) {
        if is_video(file) {
            pictures.push(video(message, i, file, store, cx).into_any_element());
        } else if shows_as_picture(file) {
            pictures.push(picture(message, i, file, store, p, cx).into_any_element());
        } else {
            chips.push(file_chip(message, i, file, store, p, cx).into_any_element());
        }
    }
    let state = store.read(cx).state();
    for (i, reference) in message.refs.iter().enumerate() {
        chips.push(refs::chip(message, i, reference, store, p, state).into_any_element());
    }
    (pictures, chips)
}

fn parts(
    message: &ChatMessage,
    row: &RowState,
    store: &Entity<Store>,
    p: &Pal,
    cx: &Context<'_, ChatView>,
) -> Parts {
    let (pictures, chips) = media_and_chips(message, store, p, cx);
    let has_words = !row.parsed.text().is_empty();
    let quote = message.reply.as_ref().map(|quoted| {
        let (on_jump, id) = (Rc::clone(&row.on_jump), quoted.id);
        let surface = if message.mine && has_words {
            Surface::OnMine
        } else {
            Surface::Plain
        };
        div()
            .id(ElementId::Name(format!("quote-{}", message.id).into()))
            .role(Role::Button)
            .hint("Shows the message it replies to")
            .cursor_pointer()
            .max_w(px(300.))
            .child(quote::view(quoted, surface, &row.now, store.read(cx), p))
            .on_click(move |_, window, cx| on_jump(id, window, cx))
    });
    // The user's bubble holds its quote; anywhere else it sits on top.
    let (inside, quote) = if message.mine && has_words {
        (quote, None)
    } else {
        (None, quote)
    };
    let actions = message_actions(message, row);
    let words = has_words.then(|| words_part(message, row, store, inside, p, cx));
    Parts {
        words,
        quote: quote.map(IntoElement::into_any_element),
        actions: message_menu::action_strip(
            message.id,
            group(message.id),
            message.mine,
            p,
            &actions,
        )
        .into_any_element(),
        pictures,
        chips,
        trace: trace_part(message, row, p, crate::motion::reduced(cx)),
        threads: threads::list(&message.threads, message.mine, &row.on_open_thread, p)
            .map(IntoElement::into_any_element),
        lit: if row.lit {
            p.warn.opacity(0.22)
        } else {
            gpui_kit::transparent_black()
        },
    }
}

fn message_actions(message: &ChatMessage, row: &RowState) -> MessageActions {
    MessageActions {
        can_pin: !message.event,
        pinned: message.pinned,
        selected_excerpt: Rc::clone(&row.selected_excerpt),
        on_quote_selection: Rc::clone(&row.on_quote_selection),
        on_reply: Rc::clone(&row.on_reply),
        on_pin: Rc::clone(&row.on_pin),
        on_branch: Rc::clone(&row.on_branch),
    }
}

fn words_part(
    message: &ChatMessage,
    row: &RowState,
    store: &Entity<Store>,
    inside: Option<Stateful<Div>>,
    p: &Pal,
    cx: &Context<'_, ChatView>,
) -> AnyElement {
    let menu = message_menu::menu(
        Rc::clone(row.parsed.text()),
        message.mine,
        store,
        message_actions(message, row),
    );
    let on_selection_down = Rc::clone(&row.on_selection_down);
    let bubble = div()
        .id(ElementId::Name(format!("bubble-{}", message.id).into()))
        // Seen by the tests (a no-op in a normal build).
        .debug_selector(|| format!("bubble-{}", message.id))
        .when(!message.event, |d| {
            d.on_mouse_down(MouseButton::Left, move |event, _, cx| {
                on_selection_down(event.position, cx);
            })
        })
        .flex()
        .flex_col()
        .gap(px(6.))
        .rounded(px(17.))
        .text_size(px(14.));
    if message.mine {
        bubble
            .max_w(relative(0.72))
            .px(px(13.))
            .py(px(8.))
            .bg(p.mine)
            .text_color(p.on_mine)
            .line_height(px(20.))
            .children(inside)
            .child(prose::mine(&row.parsed, &row.place, store, p))
            .context_menu(menu)
            .into_any_element()
    } else {
        bubble
            .max_w(relative(0.82))
            .px(px(14.))
            .py(px(9.))
            .bg(p.theirs)
            .line_height(px(21.))
            .child(prose::answer(&row.parsed, &row.place, store, p, cx))
            .context_menu(menu)
            .into_any_element()
    }
}

fn trace_part(message: &ChatMessage, row: &RowState, p: &Pal, still: bool) -> Option<AnyElement> {
    (!message.mine)
        .then_some(message.trace)
        .flatten()
        .filter(|summary| !summary.is_empty())
        .map(|summary| {
            trace::section(
                message.id,
                summary,
                row.trace_open,
                still,
                row.trace_state.as_ref(),
                Rc::clone(&row.on_toggle_trace),
                p,
            )
            .into_any_element()
        })
}
