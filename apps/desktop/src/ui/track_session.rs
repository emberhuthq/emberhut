//! "Track as task" modal sheet: promotes an untracked direct runner session into an anchored
//! task thread in a chosen room without restarting the session.

use emberhut_api::ids::{RoomId, SessionId};
use emberhut_api::task_thread::TrackSessionRequest;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::component::menu::PopupMenuItem;
use gpui_kit::prelude::*;
use gpui_kit::{
    Action, App, ClickEvent, Div, ElementId, Entity, EventEmitter, FocusHandle, FontWeight, Role,
    Stateful, Window, div, px,
};

use super::a11y::Accessible as _;
use super::palette::{Pal, pal};
use super::tasks::marks::glyph;
use super::window::MainWindow;
use crate::store::Store;
use crate::store::sessions::words::short_title;

const WIDTH: f32 = 500.;
const TOP: f32 = 70.;

/// Label shown on buttons, links, and context menu items for "Track as task".
pub(crate) const LABEL: &str = "Track as task\u{2026}";

/// Opens the room picker to promote untracked `session` into an anchored task thread.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = tasks, no_json)]
pub(crate) struct TrackSession {
    /// Runner session id.
    pub(crate) session: SessionId,
    /// Current session title used as default task title.
    pub(crate) title: String,
}

/// Outcome emitted by [`TrackSessionView`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TrackEvent {
    /// Dismissed without promoting.
    Close,
    /// Session was promoted into `room`.
    Tracked(RoomId),
}

/// Modal card listing eligible rooms for anchoring a promoted runner session.
pub(crate) struct TrackSessionView {
    store: Entity<Store>,
    session: SessionId,
    title: Entity<InputState>,
    focus: FocusHandle,
    busy: bool,
    problem: Option<String>,
}

impl EventEmitter<TrackEvent> for TrackSessionView {}

impl TrackSessionView {
    /// Builds the room picker modal for `action`.
    pub(crate) fn new(
        store: Entity<Store>,
        action: &TrackSession,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let initial = short_title(&action.title).to_owned();
        let title = cx.new(|cx| {
            let mut input = InputState::new(window, cx).placeholder("Task title");
            input.set_value(initial, window, cx);
            input
        });
        title.update(cx, |input, cx| input.focus(window, cx));
        let first_room = store
            .read(cx)
            .track_target_rooms()
            .first()
            .map_or(RoomId::MAIN, |(id, _)| *id);
        cx.subscribe_in(&title, window, move |this, _, event: &InputEvent, _, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.pick(first_room, cx);
            }
        })
        .detach();
        Self {
            store,
            session: action.session.clone(),
            title,
            focus: cx.focus_handle(),
            busy: false,
            problem: None,
        }
    }

    fn pick(&mut self, room: RoomId, cx: &mut Context<'_, Self>) {
        if self.busy {
            return;
        }
        let custom = self.title.read(cx).value().trim().to_owned();
        let request = TrackSessionRequest {
            room,
            title: (!custom.is_empty()).then_some(custom),
        };
        self.busy = true;
        self.problem = None;
        let session = self.session.clone();
        let task = self
            .store
            .update(cx, |store, cx| store.track_session(session, request, cx));
        cx.spawn(async move |this, cx| {
            let result = task.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                match result {
                    Ok(reply) => cx.emit(TrackEvent::Tracked(reply.room)),
                    Err(problem) => this.problem = Some(problem),
                }
                cx.notify();
            })
            .inspect_err(|error| log::debug!("track picker closed: {error}"))
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn rooms_list(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let rooms = self.store.read(cx).track_target_rooms();
        let mut list = div().flex().flex_col().gap(px(4.));
        for (room_id, name) in rooms {
            list = list.child(
                div()
                    .id(ElementId::Name(format!("track-room-{room_id}").into()))
                    .button_named(format!("Anchor in {name}"))
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(12.))
                    .py(px(8.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(p.border)
                    .cursor_pointer()
                    .hover(|d| d.bg(p.hover))
                    .child(div().text_size(px(13.5)).child(name))
                    .child(glyph(IconName::ChevronRight, p.faint, 13.))
                    .on_click(cx.listener(move |this, _, _, cx| this.pick(room_id, cx)))
                    .test_support(),
            );
        }
        list
    }
}

impl Render for TrackSessionView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        div()
            .absolute()
            .inset_0()
            .flex()
            .justify_center()
            .bg(gpui_kit::black().opacity(0.12))
            .occlude()
            .on_mouse_down(
                gpui_kit::MouseButton::Left,
                cx.listener(|_, _, _, cx| cx.emit(TrackEvent::Close)),
            )
            .child(
                div()
                    .id("track-session-dialog")
                    .read_as(Role::Dialog, "Track session as task")
                    .track_focus(&self.focus)
                    .key_context("TrackSession")
                    .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                        cx.stop_propagation();
                        cx.emit(TrackEvent::Close);
                    }))
                    .mt(px(TOP))
                    .w(px(WIDTH))
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .p(px(16.))
                    .rounded(px(16.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface_raised)
                    .shadow_lg()
                    .occlude()
                    .on_mouse_down(gpui_kit::MouseButton::Left, |_, _, cx| {
                        cx.stop_propagation();
                    })
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .text_size(px(15.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child("Track session as task"),
                            )
                            .child(
                                Button::new("track-close")
                                    .label("Cancel")
                                    .small()
                                    .ghost()
                                    .on_click(cx.listener(|_, _, _, cx| {
                                        cx.emit(TrackEvent::Close);
                                    })),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(4.))
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .text_color(p.muted)
                                    .child("Task title"),
                            )
                            .child(Input::new(&self.title)),
                    )
                    .when_some(self.problem.clone(), |d, problem| {
                        d.child(
                            div()
                                .id("track-session-problem")
                                .announced(problem.clone())
                                .text_size(px(12.))
                                .text_color(p.danger)
                                .child(problem),
                        )
                    })
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(6.))
                            .child(
                                div()
                                    .text_size(px(12.))
                                    .text_color(p.muted)
                                    .child("Pick room to anchor thread"),
                            )
                            .child(self.rooms_list(&p, cx)),
                    ),
            )
    }
}

impl MainWindow {
    /// Opens the "Track as task" sheet over `self` for `action`.
    pub(super) fn open_track_picker(
        &mut self,
        action: &TrackSession,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let view = cx.new(|cx| TrackSessionView::new(self.store.clone(), action, window, cx));
        cx.subscribe_in(&view, window, |this, _, event, window, cx| {
            this.track_picker = None;
            if let TrackEvent::Tracked(room) = *event {
                this.open(crate::store::Page::Room(room), window, cx);
            } else {
                this.keep_focus(window, cx);
            }
            cx.notify();
        })
        .detach();
        self.track_picker = Some(view);
        cx.notify();
    }
}

fn dispatch(session: &SessionId, title: &str, window: &mut Window, cx: &mut App) {
    window.dispatch_action(
        Box::new(TrackSession {
            session: session.clone(),
            title: title.to_owned(),
        }),
        cx,
    );
}

/// Action button shown on a direct session's head.
pub(crate) fn button(id: impl Into<ElementId>, session: SessionId, title: String) -> Button {
    Button::new(id)
        .label(LABEL)
        .small()
        .ghost()
        .tooltip("Promote this session into an anchored task thread")
        .on_click(move |_: &ClickEvent, window, cx| dispatch(&session, &title, window, cx))
}

/// Inline action link shown beneath an untracked session row.
pub(crate) fn link(
    id: impl Into<ElementId>,
    session: SessionId,
    title: String,
    p: &Pal,
) -> Stateful<Div> {
    div()
        .id(id)
        .button_named(LABEL)
        .text_size(px(11.5))
        .text_color(p.accent)
        .cursor_pointer()
        .hover(Styled::underline)
        .child(LABEL)
        .on_click(move |_, window, cx| dispatch(&session, &title, window, cx))
}

/// Context menu item on an untracked direct session row.
pub(crate) fn menu_item(session: SessionId, title: String) -> PopupMenuItem {
    PopupMenuItem::new(LABEL).on_click(move |_, window, cx| dispatch(&session, &title, window, cx))
}
