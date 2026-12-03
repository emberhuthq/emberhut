//! A room's chat: the messages in a virtualised list that sticks to the bottom, the assistant's
//! live step while it works, the ask card over the composer, and the composer. Files dropped
//! anywhere on it attach to the composer. The composer keeps each room's draft, and takes words
//! put in from elsewhere (the starters of an empty chat among them).

pub(crate) mod ask;
pub(crate) mod attachments;
mod composer;
#[cfg(test)]
mod composer_tests;
mod dictation;
mod drop;
mod empty;
mod focus;
mod footer;
mod header;
mod hut_offline;
mod jump;
pub(in crate::ui) mod node_details;
mod pacer;
mod paste;
mod paused;
mod pinned_bar;
mod plan_dock;
mod queued_tray;
pub(super) mod reading;
mod replying;
mod row;
mod runtime_capsule;
pub(in crate::ui) mod runtime_popover;
pub(crate) mod selection;
mod streaming;
mod target_picker;
mod thread_bar;
mod working;

use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::rc::Rc;
use std::time::{Duration, Instant};

use emberhut_api::chat::FileKind;
use emberhut_api::ids::{MessageId, RoomId};
use gpui_kit::Focusable as _;
use gpui_kit::component::input::{Escape, InputEvent, TextareaState};
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, Bounds, Div, ElementId, Entity, ListAlignment,
    ListState, Pixels, Task, Window, div, list, px,
};
use jiff::ZonedDateTime;

use super::message;
use super::palette::{Pal, pal};
use crate::dictation::Dictation;
use crate::prose::parsed::ParsedCache;
use crate::prose::streaming::StreamingParsed;
use crate::store::Store;
use crate::store::approvals::shown::visible;
use crate::store::composer::placeholder;
use crate::ui::a11y;

/// Registers keybindings owned by the chat composer, runtime popover, and quote selection.
pub(crate) fn bind_keys(cx: &mut App) {
    composer::bind_keys(cx);
    runtime_popover::bind_keys(cx);
    selection::bind_keys(cx);
}

/// The most lines the field grows to before it scrolls.
const FIELD_LINES: usize = 6;

/// The chat view.
pub(crate) struct ChatView {
    store: Entity<Store>,
    list: ListState,
    input: Entity<TextareaState>,
    /// What the list holds: the room, how many messages, the first and last ids.
    shown: Shown,
    /// Event runs opened by a click, by their first message.
    open_events: HashSet<MessageId>,
    /// Message tool traces expanded by the user.
    open_traces: HashSet<MessageId>,
    /// Last trace cache revision observed, to remeasure expanded rows when fetches land.
    traces_seen: u64,
    /// Ordered queued message ids last synced for remeasuring queued bubble indicators.
    queued_ids: Vec<MessageId>,
    /// Whether the pinned plan steps list in a task thread is expanded.
    thread_plan: thread_bar::PlanFold,
    /// Whether the Chronicle Spine detail drawer (thinking notes + grouped steps) is open.
    trail: working::Trail,
    /// Whether the Chronicle Spine stays auto-folded or was pinned open after streaming started.
    trail_pin: TrailPin,
    /// Turn id most recently synced for per-turn auto-fold tracking.
    last_turn_id: Option<u64>,
    /// Whether the bottom-docked live checklist is expanded.
    plan_dock: plan_dock::PlanDockFold,
    /// Live subagent card ids whose recent step list is expanded.
    open_subagents: HashSet<String>,
    /// Frame-paced streaming text reveal state.
    pacer: pacer::TextPacer,
    /// Incremental markdown cache for streaming reply text.
    streaming_prose: StreamingParsed,
    /// Newly appended non-handed-off messages eligible for a one-shot entrance fade.
    animated_rows: HashMap<MessageId, Instant>,
    /// Last measured key of the streaming row `(visible_len, trail_open, steps_sig, subagents_sig, thinking_len, has_working)`.
    last_streaming_measure: (usize, bool, usize, usize, usize, bool),
    /// 1-second timer keeping the elapsed timer ticking when Reduce Motion pauses animations.
    elapsed_tick: Option<Task<()>>,
    /// The pictures, by message and path, that had come when their rows were last measured.
    /// The list keeps the heights of the rows it measured out of sight (above or below the
    /// view), so a row whose picture comes is measured again, at the picture's size.
    sized: HashSet<(MessageId, String)>,
    /// The store's count of pictures come when [`Self::sized`] was last brought up to date;
    /// `None` to look again whatever it says.
    pictures_seen: Option<u64>,
    /// The clock for this frame's time stamps (read once a frame, not once a row).
    now: ZonedDateTime,
    /// Files are being dragged over the chat.
    dropping: bool,
    /// The composer holds more than blanks.
    has_text: bool,
    /// Where the user was reading in each room left.
    places: reading::Places,
    /// Whether new messages came below while the user reads further up.
    new_below: reading::NewBelow,
    /// Whether the sidebar is hidden: the bar then counts what needs the user.
    sidebar_hidden: bool,
    /// The room whose draft the field holds.
    composing_in: RoomId,
    /// The field's prompt as last set.
    prompt: String,
    /// Dictation into the field.
    dictation: Dictation,
    /// The messages of the room as they were read, each read again only when its text changes.
    parsed: ParsedCache,
    /// The messages shown whole, as plain text ("Show all").
    whole: HashSet<MessageId>,
    /// What the ask card and Main's line show, worked out when the store changes.
    ask: ask::AskArea,
    /// The message just jumped to from a quote of it, lit for a moment.
    lit: Option<MessageId>,
    /// The quote whose Copy was just pressed (its message and its place among its quotes).
    copied: Option<(MessageId, usize)>,
    /// A jump to a quoted message that waits for earlier pages.
    jump: Option<jump::Jump>,
    /// How wide an answer's text may be this frame, in pixels (from the list's last width: the
    /// list can't be asked while it lays its rows out).
    text_width: f32,
    /// Open target picker overlay, when opened from the runtime popover or offline banner.
    target_picker: Option<Entity<target_picker::TargetPickerView>>,
    /// Unified room runtime popover (`Model`, `Account & usage`, `Target`).
    runtime_popover: Option<Entity<runtime_popover::RuntimePopoverView>>,
    /// Whether the pinned-messages drawer popover is currently open.
    pinned_popover: pinned_bar::PinnedPopover,
    /// Last pinned revision observed by this view, so rows remeasure when pins change.
    pinned_seen: u64,
    /// Open node details overlay (standalone `ChatView` fallback when no column is present).
    node_details: Option<Entity<node_details::NodeDetailsView>>,
    /// How node details open in this chat view (docked right column vs modal overlay).
    node_details_mode: NodeDetailsMode,
    /// Which message initiated the active pointer text selection, and where it pressed down.
    selection_anchor: Option<selection::SelectionAnchor>,
    /// Finalized non-empty text selection ready for the floating `"Quote"` pill.
    active_selection: Option<selection::ActiveQuoteSelection>,
    /// Latest window-space bounds of `ChatView` for positioning the floating `"Quote"` pill.
    chat_bounds: Rc<Cell<Bounds<Pixels>>>,
    /// The automation hooks' view of the chat.
    #[cfg(feature = "automation")]
    pub(crate) probe: crate::automation::ChatProbe,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NodeDetailsMode {
    Overlay,
    Docked,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum TrailPin {
    #[default]
    Auto,
    ManualDuringReply,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Shown {
    room: Option<RoomId>,
    count: usize,
    first: Option<MessageId>,
    last: Option<MessageId>,
    has_pending: bool,
    has_streaming: bool,
}

impl ChatView {
    /// The chat over `store`.
    pub(crate) fn new(
        store: Entity<Store>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        // The list follows the chat as it changes, not as it is drawn; the field follows the
        // room.
        cx.observe_in(&store, window, |this, _, window, cx| {
            this.sync(cx);
            this.follow_room(window, cx);
            this.continue_jump(cx);
            cx.notify();
        })
        .detach();
        let room = store.read(cx).room();
        let prompt = {
            let store = store.read(cx);
            placeholder(store.state(), room, store.ember_called())
        };
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, FIELD_LINES)
                .submit_on_enter(true)
                .placeholder(prompt.clone())
        });
        Self::subscribe_composer(&store, &input, window, cx);
        let mut view = Self {
            store,
            list: ListState::new(0, ListAlignment::Bottom, px(600.)),
            input,
            shown: Shown::default(),
            open_events: HashSet::new(),
            open_traces: HashSet::new(),
            traces_seen: 0,
            queued_ids: Vec::new(),
            thread_plan: thread_bar::PlanFold::Open,
            trail: working::Trail::Closed,
            trail_pin: TrailPin::Auto,
            last_turn_id: None,
            plan_dock: plan_dock::PlanDockFold::Closed,
            open_subagents: HashSet::new(),
            pacer: pacer::TextPacer::default(),
            streaming_prose: StreamingParsed::default(),
            animated_rows: HashMap::new(),
            last_streaming_measure: (0, false, 0, 0, 0, false),
            elapsed_tick: None,
            sized: HashSet::new(),
            pictures_seen: None,
            now: ZonedDateTime::now(),
            dropping: false,
            has_text: false,
            places: reading::Places::default(),
            new_below: reading::NewBelow::default(),
            sidebar_hidden: false,
            composing_in: room,
            prompt,
            dictation: Dictation::system(),
            parsed: ParsedCache::default(),
            whole: HashSet::new(),
            ask: ask::AskArea::default(),
            lit: None,
            copied: None,
            jump: None,
            text_width: row::TEXT_WIDTH_AT_FIRST,
            target_picker: None,
            runtime_popover: None,
            pinned_popover: pinned_bar::PinnedPopover::Closed,
            pinned_seen: 0,
            node_details: None,
            node_details_mode: NodeDetailsMode::Overlay,
            selection_anchor: None,
            active_selection: None,
            chat_bounds: Rc::new(Cell::new(Bounds::default())),
            #[cfg(feature = "automation")]
            probe: crate::automation::ChatProbe::default(),
        };
        view.sync(cx);
        view
    }

    fn subscribe_composer(
        store: &Entity<Store>,
        input: &Entity<TextareaState>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        cx.subscribe_in(
            input,
            window,
            |this, input, event: &InputEvent, window, cx| match event {
                // Return and Cmd-Return send; Shift-Return has started a new line.
                InputEvent::PressEnter { shift: false, .. } => this.send(window, cx),
                // The send button shows once there is text, and goes again without it: a
                // redraw then, not on every key. A field emptied drops a dictation.
                InputEvent::Change => {
                    let has_text = !input.read(cx).value().trim().is_empty();
                    if input.read(cx).value().is_empty() {
                        this.discard_dictation(cx);
                    }
                    if has_text != this.has_text {
                        this.has_text = has_text;
                        cx.notify();
                    }
                }
                _ => {}
            },
        )
        .detach();
        // Back to the front: the newest, even if the user was reading above.
        cx.observe_window_activation(window, |this, window, cx| {
            if window.is_window_active() {
                this.scroll_to_newest(cx);
            }
        })
        .detach();
        // Talk about a task starts the composer with the task named: taken once, here.
        cx.observe_in(store, window, |this, store, window, cx| {
            if let Some(start) = store.update(cx, |store, _| store.take_composer_start()) {
                this.input
                    .update(cx, |input, cx| input.set_value(start, window, cx));
                let focus = this.input.read(cx).focus_handle(cx);
                window.focus(&focus, cx);
            }
        })
        .detach();
        // A chat that goes away with words in its field isn't being written in any more.
        let view_id = cx.entity_id();
        cx.on_release(move |this: &mut Self, cx| {
            super::update_bar::note_writing(&this.store, view_id, false, cx);
        })
        .detach();
    }

    /// Sends what the composer holds (Enter, or the send button), and empties it; nothing
    /// happens while an upload runs or there is nothing to send.
    fn send(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let text = self.input.read(cx).value().to_string();
        if self.store.update(cx, |store, cx| store.talk(&text, cx)) {
            self.input
                .update(cx, |input, cx| input.set_value("", window, cx));
            self.has_text = false;
            self.discard_dictation(cx);
            self.scroll_to_newest(cx);
        }
    }

    /// Gives the keyboard focus to the composer.
    pub(crate) fn focus_composer(&self, window: &mut Window, cx: &mut App) {
        self.input.update(cx, |input, cx| input.focus(window, cx));
    }

    /// Whether the composer has the keyboard focus.
    pub(crate) fn composer_focused(&self, window: &Window, cx: &App) -> bool {
        use gpui_kit::Focusable as _;

        self.input.read(cx).focus_handle(cx).is_focused(window)
    }

    /// The sidebar was shown or hidden.
    pub(crate) fn set_sidebar_hidden(&mut self, hidden: bool, cx: &mut Context<'_, Self>) {
        self.sidebar_hidden = hidden;
        cx.notify();
    }

    /// Configures this chat view to toggle node details in the window's docked column.
    pub(crate) fn with_docked_node_details(mut self) -> Self {
        self.node_details_mode = NodeDetailsMode::Docked;
        self
    }

    /// Toggles the room runtime popover (Model, Account & usage, Target).
    pub(crate) fn toggle_runtime_popover(
        &mut self,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        if self.runtime_popover.is_some() {
            self.runtime_popover = None;
            cx.notify();
            return;
        }
        let room = self.store.read(cx).room();
        let store = self.store.clone();
        let popover =
            cx.new(|cx| runtime_popover::RuntimePopoverView::new(&store, room, window, cx));
        cx.subscribe_in(
            &popover,
            window,
            |this, _, event: &runtime_popover::RuntimePopoverEvent, window, cx| match event {
                runtime_popover::RuntimePopoverEvent::Close => {
                    this.runtime_popover = None;
                    cx.notify();
                }
                runtime_popover::RuntimePopoverEvent::OpenTargetPicker => {
                    this.runtime_popover = None;
                    this.open_target_picker(window, cx);
                }
            },
        )
        .detach();
        let focus = popover.read(cx).focus_handle(cx);
        window.focus(&focus, cx);
        self.runtime_popover = Some(popover);
        cx.notify();
    }

    /// Opens the room target picker overlay for the current room.
    pub(super) fn open_target_picker(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let room = self.store.read(cx).room();
        let store = self.store.clone();
        let picker = cx.new(|cx| target_picker::TargetPickerView::new(&store, room, window, cx));
        cx.subscribe_in(
            &picker,
            window,
            |this, _, _: &target_picker::TargetPickerEvent, _, cx| {
                this.target_picker = None;
                cx.notify();
            },
        )
        .detach();
        let focus = picker.read(cx).focus_handle(cx);
        window.focus(&focus, cx);
        self.target_picker = Some(picker);
        cx.notify();
    }

    /// Toggles the node card & sideways-links details panel (docked column when in
    /// `MainWindow`, or modal overlay fallback in standalone `ChatView`).
    pub(super) fn open_node_details(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.node_details_mode == NodeDetailsMode::Docked {
            crate::ui::column::toggle(crate::store::Page::NodeDetails, window, cx);
            return;
        }
        let room = self.store.read(cx).room();
        let store = self.store.clone();
        let details = cx.new(|cx| node_details::NodeDetailsView::new(&store, room, window, cx));
        cx.subscribe_in(
            &details,
            window,
            |this, _, _: &node_details::NodeDetailsEvent, _, cx| {
                this.node_details = None;
                cx.notify();
            },
        )
        .detach();
        let focus = details.read(cx).focus_handle(cx);
        window.focus(&focus, cx);
        self.node_details = Some(details);
        cx.notify();
    }

    /// Scrolls to the newest message (after sending, back to the front, the pill).
    fn scroll_to_newest(&mut self, cx: &mut Context<'_, Self>) {
        self.list.scroll_to_end();
        self.new_below.seen();
        cx.notify();
    }

    /// Scrolls the list by `by` pixels (negative: up).
    #[cfg(feature = "automation")]
    pub(crate) fn scroll(&mut self, by: f32) {
        self.list.scroll_by(px(by));
    }

    /// Keeps the list in step with the room's chat: its rows ([`Self::sync_rows`]) and their
    /// pictures ([`Self::sync_pictures`]).
    fn sync(&mut self, cx: &mut Context<'_, Self>) {
        self.sync_rows(cx);
        self.sync_pictures(cx);
        self.sync_traces(cx);
        self.sync_pins(cx);
        self.sync_queued(cx);
        self.ask = ask::AskArea::of(self.store.read(cx));
    }

    fn sync_pins(&mut self, cx: &mut Context<'_, Self>) {
        let (revision, empty) = {
            let store = self.store.read(cx);
            (store.pinned_revision(), store.pinned().is_empty())
        };
        if empty {
            self.pinned_popover = pinned_bar::PinnedPopover::Closed;
        }
        if revision != self.pinned_seen {
            self.pinned_seen = revision;
            self.list.remeasure();
        }
    }

    fn sync_queued(&mut self, cx: &mut Context<'_, Self>) {
        let next: Vec<MessageId> = self
            .store
            .read(cx)
            .queued()
            .iter()
            .map(|item| item.id)
            .collect();
        if next != self.queued_ids {
            self.queued_ids = next;
            self.list.remeasure();
        }
    }

    fn sync_traces(&mut self, cx: &mut Context<'_, Self>) {
        let rev = self.store.read(cx).traces_revision();
        if rev != self.traces_seen {
            self.traces_seen = rev;
            if !self.open_traces.is_empty() {
                self.list.remeasure();
            }
        }
    }

    /// Messages appended splice in at the end (the list stays at the bottom if it was),
    /// earlier ones at the top; anything else starts over at the bottom, every row measured
    /// afresh. Row 0 is the "Show earlier" row; optional pending and live-streaming rows follow
    /// the persisted messages.
    fn sync_rows(&mut self, cx: &mut Context<'_, Self>) {
        let was = self.shown;
        let (now, mine, new_ids) = {
            let store = self.store.read(cx);
            let room = store.room();
            let messages = store.chats().messages(room);
            let has_pending = store.pending().is_some();
            let has_streaming = store.live_turn().is_some() || composer::is_working(store);
            let now = Shown {
                room: Some(room),
                count: messages.len(),
                first: messages.first().map(|m| m.id),
                last: messages.last().map(|m| m.id),
                has_pending,
                has_streaming,
            };
            let mine = messages.last().is_some_and(|message| message.mine);
            let new_ids: Vec<MessageId> = if now.room == was.room
                && was.count > 0
                && now.count > was.count
                && now.first == was.first
            {
                messages[was.count..].iter().map(|m| m.id).collect()
            } else {
                Vec::new()
            };
            (now, mine, new_ids)
        };
        if now == was {
            return;
        }
        let total = 1 + now.count + usize::from(now.has_pending) + usize::from(now.has_streaming);
        let old_tail = usize::from(was.has_pending) + usize::from(was.has_streaming);
        let new_tail = usize::from(now.has_pending) + usize::from(now.has_streaming);

        if now.room != was.room {
            self.places.switch(was.room, now.room, total, &self.list);
            self.new_below.seen();
            self.clear_selection_state();
            self.target_picker = None;
            self.pinned_popover = pinned_bar::PinnedPopover::Closed;
            self.pacer.reset();
            self.streaming_prose.reset();
            self.trail = working::Trail::Closed;
            self.trail_pin = TrailPin::Auto;
            self.last_turn_id = None;
            self.plan_dock = plan_dock::PlanDockFold::Closed;
            self.open_subagents.clear();
            self.animated_rows.clear();
            self.last_streaming_measure = (0, false, 0, 0, 0, false);
            self.elapsed_tick = None;
        } else if now.count > was.count && was.count > 0 && now.last == was.last {
            self.list.splice(1..1, now.count - was.count);
            if old_tail != new_tail {
                let tail_at = 1 + now.count;
                self.list.splice(tail_at..tail_at + old_tail, new_tail);
            }
        } else if now.count >= was.count && (now.first == was.first || was.count == 0) {
            if !new_ids.is_empty() {
                let handed_off = self.store.update(cx, |s, _| s.take_handed_off());
                if !crate::motion::reduced(cx) {
                    let entered_at = Instant::now();
                    for id in new_ids {
                        if Some(id) != handed_off {
                            self.animated_rows.insert(id, entered_at);
                        }
                    }
                }
                self.new_below.added(self.list.is_scrolled_to_end(), mine);
            }
            let splice_at = 1 + was.count;
            self.list.splice(
                splice_at..splice_at + old_tail,
                (now.count - was.count) + new_tail,
            );
        } else {
            self.list.reset(total);
            self.list.scroll_to_end();
            self.sized.clear();
            self.pictures_seen = None;
        }
        if !now.has_streaming {
            self.pacer.reset();
            self.streaming_prose.reset();
            self.trail = working::Trail::Closed;
            self.trail_pin = TrailPin::Auto;
            self.last_turn_id = None;
            self.plan_dock = plan_dock::PlanDockFold::Closed;
            self.open_subagents.clear();
            self.last_streaming_measure = (0, false, 0, 0, 0, false);
            self.elapsed_tick = None;
        }
        self.forget_parsed(cx);
        self.shown = now;
    }

    /// Measures again the rows whose pictures have come since they were measured, keeping
    /// what is in view where it is. Nothing to do unless more pictures have come.
    fn sync_pictures(&mut self, cx: &mut Context<'_, Self>) {
        let store = self.store.read(cx);
        let arrived = store.pictures_come();
        if self.pictures_seen == Some(arrived) {
            return;
        }
        self.pictures_seen = Some(arrived);
        let mut rows = Vec::new();
        for (at, message) in store.chats().messages(store.room()).iter().enumerate() {
            let came: Vec<(MessageId, String)> = message
                .files
                .iter()
                .filter(|file| file.kind == FileKind::Image)
                .map(|file| (message.id, file.url.clone()))
                .filter(|key| !self.sized.contains(key) && store.picture(&key.1).is_some())
                .collect();
            if !came.is_empty() {
                self.sized.extend(came);
                rows.push(at + 1);
            }
        }
        for range in runs(&rows) {
            self.list.remeasure_items(range);
        }
    }

    fn render_item(&mut self, ix: usize, cx: &mut Context<'_, Self>) -> AnyElement {
        let p = pal(cx);
        if ix == 0 {
            return self.earlier_row(&p, cx).into_any_element();
        }
        let still = crate::motion::reduced(cx);
        let (count, has_pending, has_streaming) = {
            let store = self.store.read(cx);
            (
                store.chats().messages(store.room()).len(),
                store.pending().is_some(),
                store.live_turn().is_some() || composer::is_working(store),
            )
        };
        let at = ix - 1;
        if at < count {
            return self.render_persisted_row(at, still, &p, cx);
        }

        let tail_at = at - count;
        if has_pending && tail_at == 0 {
            let store = self.store.read(cx);
            if let Some(pending) = store.pending() {
                let bubble = footer::pending_bubble(pending, &self.now, store, &self.store, &p);
                let col = div()
                    .w_full()
                    .min_w_0()
                    .max_w(px(880.))
                    .px(px(28.))
                    .py(px(4.))
                    .child(bubble);
                return div()
                    .w_full()
                    .flex()
                    .justify_center()
                    .child(col)
                    .into_any_element();
            }
        }

        let streaming_tail = usize::from(has_pending);
        if has_streaming && tail_at == streaming_tail {
            return self.render_streaming_row(1 + count + streaming_tail, still, &p, cx);
        }

        div().into_any_element()
    }

    fn render_persisted_row(
        &mut self,
        at: usize,
        still: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let store = self.store.read(cx);
        let messages = store.chats().messages(store.room());
        let item = message::Item::at(messages, at, &self.now);
        match item {
            message::Item::Folded => div().h(px(0.)).into_any_element(),
            message::Item::Message { message, stamp } => {
                let id = message.id;
                let animate = !still && self.animated_rows.contains_key(&id);
                let row = self.row_state(message, cx);
                let body = message::bubble(message, &row, &self.store, p, cx).into_any_element();
                let rendered = message::row(stamp, body, p);
                if animate {
                    rendered
                        .with_animation(
                            ElementId::Name(format!("msg-enter-{id}").into()),
                            Animation::new(Duration::from_millis(200)),
                            |el, t| el.opacity(0.2 + 0.8 * t),
                        )
                        .into_any_element()
                } else {
                    rendered.into_any_element()
                }
            }
            message::Item::Events { run, stamp } => {
                let Some(first) = run.first().map(|m| m.id) else {
                    return div().into_any_element();
                };
                let open = self.open_events.contains(&first);
                let parsed = self.parsed(run);
                // The room's agent noticed them in its own room; the ember everywhere else.
                let noticer = store.agent_of_room(store.room()).map_or_else(
                    || store.ember_name().to_owned(),
                    |agent| visible(&agent.name).into_owned(),
                );
                let body = message::event_line(
                    &noticer,
                    run,
                    &parsed,
                    open,
                    p,
                    cx.listener(move |this, _, _, cx| {
                        if !this.open_events.remove(&first) {
                            this.open_events.insert(first);
                        }
                        this.list.remeasure();
                        cx.notify();
                    }),
                );
                message::row(stamp, body.into_any_element(), p).into_any_element()
            }
        }
    }

    fn render_streaming_row(
        &self,
        streaming_ix: usize,
        still: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let (work, active_cursor) = {
            let store = self.store.read(cx);
            let name = store.ember_name();
            let live_turn = store.live_turn();
            let live = store.live();
            let raw_doing = live_turn
                .and_then(|t| t.doing.as_deref())
                .or_else(|| live.and_then(|l| l.doing.as_deref()));
            let thinking_heading = live_turn
                .and_then(|t| t.thinking_heading.clone())
                .or_else(|| live.and_then(|l| l.thinking_heading.clone()));
            let header_line = working::chronicle_header_label(
                raw_doing,
                thinking_heading.as_deref(),
                &format!("{name} is working…"),
            );
            let doing_seq = live_turn.map_or(1, |t| t.doing_seq);
            let steps = live_turn
                .map(|t| t.steps.clone())
                .or_else(|| live.map(|l| l.steps.clone()))
                .unwrap_or_default();
            let groups = live_turn
                .map(|t| t.groups.clone())
                .or_else(|| live.map(|l| l.groups.clone()))
                .unwrap_or_default();
            let subagents = live_turn
                .map(|t| t.subagents.clone())
                .or_else(|| live.map(|l| l.subagents.clone()))
                .unwrap_or_default();
            let thinking = live_turn
                .map(|t| t.thinking.clone())
                .or_else(|| live.and_then(|l| l.thinking.clone()))
                .unwrap_or_default();
            let started_at = live_turn
                .and_then(|t| t.started_at.as_ref())
                .or_else(|| live.and_then(|l| l.started_at.as_ref()));
            let elapsed = working::format_elapsed(started_at, self.now.timestamp());
            let spoken = a11y::working(name, Some(header_line.as_str()));
            let settling = live_turn.is_some_and(|t| t.settling_until.is_some());
            let work = (!settling).then(|| working::Working {
                line: header_line,
                doing_seq,
                trail: self.trail,
                elapsed,
                spoken,
                steps,
                groups,
                subagents,
                thinking,
                thinking_heading,
                now: self.now.timestamp(),
            });
            let active_cursor = !settling && !self.pacer.visible().is_empty();
            (work, active_cursor)
        };
        let view = cx.entity().downgrade();
        let on_toggle_subagent: working::ToggleSubagent =
            Rc::new(move |sub_id: &str, _window, cx| {
                drop(view.update(cx, |this, cx| {
                    if !this.open_subagents.remove(sub_id) {
                        this.open_subagents.insert(sub_id.to_owned());
                    }
                    if streaming_ix < this.list.item_count() {
                        this.list.remeasure_items(streaming_ix..streaming_ix + 1);
                    }
                    cx.notify();
                }));
            });
        streaming::view(
            streaming::StreamingSlot {
                working: work,
                open_subagents: &self.open_subagents,
                parsed: self.streaming_prose.current(),
                text_width: self.text_width,
                active_cursor,
                still,
            },
            &self.store,
            p,
            cx,
            cx.listener(move |this, _, _, cx| {
                this.trail = this.trail.toggled();
                if !this.pacer.visible().is_empty()
                    || this
                        .store
                        .read(cx)
                        .live_turn()
                        .is_some_and(|t| !t.text.is_empty())
                {
                    this.trail_pin = TrailPin::ManualDuringReply;
                }
                if streaming_ix < this.list.item_count() {
                    this.list.remeasure_items(streaming_ix..streaming_ix + 1);
                }
                cx.notify();
            }),
            &on_toggle_subagent,
        )
        .into_any_element()
    }

    fn earlier_row(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let store = self.store.read(cx);
        let room = store.room();
        let earlier = store.state().is_some_and(|state| state.earlier);
        let more = store.chats().has_earlier(room, earlier);
        let loading = store.chats().is_loading_earlier(room);
        div().flex().justify_center().py(px(10.)).when(more, |d| {
            d.child(
                div()
                    .id("earlier")
                    .cursor_pointer()
                    .px(px(10.))
                    .py(px(3.))
                    .rounded(px(10.))
                    .text_size(px(12.))
                    .text_color(p.muted)
                    .hover(|d| d.bg(p.hover))
                    .child(if loading {
                        "Loading…"
                    } else {
                        "Show earlier"
                    })
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.store.update(cx, Store::load_earlier);
                    })),
            )
        })
    }
    fn sync_streaming_render(
        &mut self,
        still: bool,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> (usize, bool, bool, RoomId) {
        let snap = streaming_measure_snapshot(self.store.read(cx), &self.open_subagents);
        if snap.has_streaming {
            if snap.turn_id != self.last_turn_id {
                self.last_turn_id = snap.turn_id;
                self.trail_pin = TrailPin::Auto;
            }
            if !snap.live_text.is_empty() && self.trail_pin == TrailPin::Auto {
                self.trail = working::Trail::Closed;
            }
            self.pacer.sync(snap.turn_id, &snap.live_text, still);
            self.pacer.tick(Instant::now(), still);
            let visible = self.pacer.visible();
            if visible.is_empty() {
                self.streaming_prose.reset();
            } else {
                self.streaming_prose.update(visible);
            }
            let measure_key = (
                visible.len(),
                self.trail == working::Trail::Open,
                snap.steps_sig,
                snap.subagents_sig,
                snap.thinking_len,
                snap.has_working,
            );
            if measure_key != self.last_streaming_measure {
                self.last_streaming_measure = measure_key;
                let at_end = self.list.is_scrolled_to_end() == Some(true);
                let streaming_ix = 1 + snap.count + usize::from(snap.has_pending);
                if streaming_ix < self.list.item_count() {
                    self.list.remeasure_items(streaming_ix..streaming_ix + 1);
                    if at_end {
                        self.list.scroll_to_end();
                    }
                }
            }
            if self.pacer.is_catching_up() && !still {
                window.request_animation_frame();
            }
        }
        self.sync_elapsed_tick(snap.has_streaming, still, cx);
        (snap.count, snap.has_pending, snap.has_streaming, snap.room)
    }

    fn sync_elapsed_tick(&mut self, has_streaming: bool, still: bool, cx: &mut Context<'_, Self>) {
        if !(has_streaming && still) {
            self.elapsed_tick = None;
            return;
        }
        if self.elapsed_tick.is_none() {
            self.elapsed_tick = Some(cx.spawn(async move |this, cx| {
                loop {
                    cx.background_executor().timer(Duration::from_secs(1)).await;
                    let keep = this
                        .update(cx, |this, cx| {
                            let store = this.store.read(cx);
                            let streaming =
                                store.live_turn().is_some() || composer::is_working(store);
                            if streaming && crate::motion::reduced(cx) {
                                cx.notify();
                                true
                            } else {
                                this.elapsed_tick = None;
                                false
                            }
                        })
                        .unwrap_or(false);
                    if !keep {
                        break;
                    }
                }
            }));
        }
    }
}

impl Render for ChatView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        self.now = ZonedDateTime::now();
        super::update_bar::note_writing(&self.store, cx.entity_id(), self.has_text, cx);
        let laid_out = self.list.viewport_bounds().size.width;
        self.text_width = row::text_width(f32::from(laid_out));
        let p = pal(cx);
        let still = crate::motion::reduced(cx);
        self.animated_rows
            .retain(|_, at| at.elapsed() < Duration::from_millis(350));
        let (count, has_pending, has_streaming, room) =
            self.sync_streaming_render(still, window, cx);
        #[cfg(feature = "automation")]
        {
            self.probe.painted(room, count);
            if let Some(by) = self.probe.bench_frame() {
                self.list.scroll_by(px(by));
                window.request_animation_frame();
            }
        }
        #[cfg(not(feature = "automation"))]
        let _ = room;
        if self.new_below.shows() && self.list.is_scrolled_to_end() == Some(true) {
            self.new_below.seen();
        }
        let has_rows = count > 0 || has_pending || has_streaming;
        let body = if has_rows {
            list(
                self.list.clone(),
                cx.processor(|this, ix, _window, cx| this.render_item(ix, cx)),
            )
            .flex_1()
            .w_full()
            .into_any_element()
        } else {
            self.empty_body(&p, cx)
        };
        let chat = self
            .with_selection_handlers(div().size_full().flex().flex_col().bg(p.surface), cx)
            .on_action(cx.listener(
                |this, _: &runtime_popover::ToggleRuntimePopover, window, cx| {
                    this.toggle_runtime_popover(window, cx);
                },
            ))
            .capture_action(cx.listener(|this, _: &Escape, _, cx| {
                if this.pinned_popover.is_open() {
                    this.pinned_popover = pinned_bar::PinnedPopover::Closed;
                    cx.stop_propagation();
                    cx.notify();
                }
            }))
            .capture_key_down(cx.listener(|this, event: &gpui_kit::KeyDownEvent, _, cx| {
                if this.pinned_popover.is_open() && event.keystroke.key == "escape" {
                    this.pinned_popover = pinned_bar::PinnedPopover::Closed;
                    cx.stop_propagation();
                    cx.notify();
                }
            }))
            .child(self.header(&p, window, cx))
            .children(self.thread_bar(&p, cx))
            .children(self.pinned_bar(&p, cx))
            .children(super::fallback_bar::bar(&self.store, &p, cx))
            .children(super::setup::banner::bar(&self.store, &p, cx))
            .children(super::update_bar::bar(&self.store, &p, cx))
            .child(body)
            .children(has_rows.then(|| row::follow_width(self.list.clone(), laid_out)))
            .children(self.new_below.shows().then(|| {
                div().relative().child(
                    div()
                        .absolute()
                        .bottom(px(8.))
                        .left_0()
                        .right_0()
                        .flex()
                        .justify_center()
                        .child(
                            reading::pill(&p)
                                .on_click(cx.listener(|this, _, _, cx| this.scroll_to_newest(cx))),
                        ),
                )
            }))
            .children(reading::banners(&self.store, &p, cx))
            .children(hut_offline::banner(
                &self.store,
                &p,
                cx,
                cx.listener(|this, _, window, cx| this.open_target_picker(window, cx)),
            ))
            .children(paused::banner(&self.store, &p, cx))
            .child(self.footer(&p, cx))
            .children(self.quote_pill(&p, cx))
            .children(self.target_picker.clone())
            .children(self.runtime_popover.clone())
            .children(self.pinned_popover(&p, cx))
            .children(self.node_details.clone());
        self.drop_target(chat, &p, cx)
    }
}

/// `rows`, ascending, as runs of consecutive rows: `[1, 2, 3, 7]` is `1..4` and `7..8`.
fn runs(rows: &[usize]) -> Vec<Range<usize>> {
    let mut runs: Vec<Range<usize>> = Vec::new();
    for &row in rows {
        match runs.last_mut() {
            Some(run) if run.end == row => run.end = row + 1,
            _ => runs.push(row..row + 1),
        }
    }
    runs
}

struct StreamingMeasureSnapshot {
    count: usize,
    has_pending: bool,
    has_streaming: bool,
    turn_id: Option<u64>,
    live_text: String,
    thinking_len: usize,
    steps_sig: usize,
    subagents_sig: usize,
    has_working: bool,
    room: RoomId,
}

fn streaming_measure_snapshot(
    store: &Store,
    open_subagents: &HashSet<String>,
) -> StreamingMeasureSnapshot {
    let room = store.room();
    let count = store.chats().messages(room).len();
    let has_pending = store.pending().is_some();
    let has_streaming = store.live_turn().is_some() || composer::is_working(store);
    let turn_id = store.live_turn().and_then(|t| t.turn);
    let live_text = store
        .live_turn()
        .map(|t| t.text.as_str())
        .or_else(|| store.live().map(|l| l.text.as_str()))
        .unwrap_or("")
        .to_owned();
    let thinking_len = store
        .live_turn()
        .map(|t| t.thinking.len())
        .or_else(|| {
            store
                .live()
                .and_then(|l| l.thinking.as_ref().map(String::len))
        })
        .unwrap_or(0);
    let steps_slice = store
        .live_turn()
        .map(|t| t.steps.as_slice())
        .or_else(|| store.live().map(|l| l.steps.as_slice()))
        .unwrap_or(&[]);
    let groups_slice = store
        .live_turn()
        .map(|t| t.groups.as_slice())
        .or_else(|| store.live().map(|l| l.groups.as_slice()))
        .unwrap_or(&[]);
    let subagents_slice = store
        .live_turn()
        .map(|t| t.subagents.as_slice())
        .or_else(|| store.live().map(|l| l.subagents.as_slice()))
        .unwrap_or(&[]);
    let steps_sig = steps_slice
        .iter()
        .fold(steps_slice.len(), |acc, s| {
            acc.wrapping_mul(31)
                .wrapping_add(s.label.len())
                .wrapping_add(usize::from(s.detail.is_some()))
                .wrapping_add(usize::from(
                    s.status != emberhut_api::live::LiveStepStatus::Running,
                ))
        })
        .wrapping_mul(31)
        .wrapping_add(groups_slice.len());
    let subagents_sig = subagents_slice
        .iter()
        .fold(subagents_slice.len(), |acc, sub| {
            acc.wrapping_mul(31)
                .wrapping_add(sub.id.len())
                .wrapping_add(sub.recent_steps.len())
                .wrapping_add(sub.tool_count as usize)
                .wrapping_add(usize::from(open_subagents.contains(&sub.id)))
                .wrapping_add(sub.current_step.as_deref().map_or(0, str::len))
        });
    let has_working = store.live_turn().is_none_or(|t| t.settling_until.is_none());
    StreamingMeasureSnapshot {
        count,
        has_pending,
        has_streaming,
        turn_id,
        live_text,
        thinking_len,
        steps_sig,
        subagents_sig,
        has_working,
        room,
    }
}

#[cfg(test)]
mod ask_width;
#[cfg(test)]
mod header_width;
#[cfg(test)]
mod node_graph_tests;
#[cfg(test)]
mod picture_layout;
#[cfg(test)]
mod pinned_tests;
#[cfg(test)]
mod reflow;
#[cfg(test)]
mod target_and_trace;
#[cfg(test)]
mod task_threads_tests;

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{TestAppContext, WindowHandle};

    use super::*;
    use emberhut_api::settings::SettingsAction;
    use emberhut_api::talk::TalkRequest;

    use crate::backend::fake::{Call, FakeBackend};
    use crate::ui::palette::Pal;

    /// A chat view over a fake backend, in a headless window.
    pub(super) fn open_chat(
        cx: &mut TestAppContext,
    ) -> (Arc<FakeBackend>, Entity<Store>, WindowHandle<ChatView>) {
        open_chat_over(FakeBackend::new([]), cx)
    }

    /// A chat view over `backend`, in a headless window.
    pub(super) fn open_chat_over(
        backend: FakeBackend,
        cx: &mut TestAppContext,
    ) -> (Arc<FakeBackend>, Entity<Store>, WindowHandle<ChatView>) {
        cx.update(|cx| {
            gpui_kit::init(cx);
            cx.set_global(Pal::new(&crate::theme::built_in(), false));
        });
        let backend = Arc::new(backend);
        let shared = Arc::clone(&backend) as Arc<dyn crate::backend::Backend>;
        let store = cx.new(|_| Store::for_tests(shared));
        let window = cx.add_window(|window, cx| {
            // The window's column, where the chat opens pages.
            crate::ui::column::Column::new(store.clone(), window, cx);
            ChatView::new(store.clone(), window, cx)
        });
        (backend, store, window)
    }

    #[test]
    fn rows_are_measured_again_in_runs() {
        assert_eq!(runs(&[]), Vec::<Range<usize>>::new());
        assert_eq!(runs(&[4, 6]), [4..5, 6..7]);
        assert_eq!(runs(&[1, 2, 3, 7, 9, 10]), [1..4, 7..8, 9..11]);
    }

    #[gpui_kit::test]
    fn resume_switches_a_paused_assistant_back_on(cx: &mut TestAppContext) {
        let (backend, store, window) = open_chat(cx);
        store.update(cx, |store, cx| store.set_on_duty(false, cx));
        cx.run_until_parked();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("resume", cx);
        })
        .unwrap();
        cx.run_until_parked();
        assert_eq!(
            backend.calls(),
            [
                Call::Settings(SettingsAction::SetOn(false)),
                Call::Settings(SettingsAction::SetOn(true))
            ]
        );
        assert!(store.read_with(cx, |store, _| store.is_on_duty()));
    }

    #[gpui_kit::test]
    fn the_send_button_sends_what_the_composer_holds(cx: &mut TestAppContext) {
        let (backend, _store, window) = open_chat(cx);
        window
            .update(cx, |view, window, cx| {
                view.input
                    .update(cx, |input, cx| input.set_value("Hello", window, cx));
            })
            .unwrap();
        cx.update_window(window.into(), |_, window, cx| {
            window.render_frame(cx);
            window.click("send", cx);
        })
        .unwrap();
        cx.run_until_parked();
        assert_eq!(
            backend.calls(),
            [Call::Talk(TalkRequest::text(RoomId::MAIN, "Hello"))]
        );
        window
            .update(cx, |view, _, cx| {
                assert_eq!(view.input.read(cx).value(), "");
            })
            .unwrap();
    }
}
