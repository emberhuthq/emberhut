//! Node details drawer/overlay for viewing and editing the open room or task thread's
//! distilled node card (`<= 1 500` chars) and managing sideways links (`depends_on`, `informs`,
//! `relates_to`).

use emberhut_api::ids::RoomId;
use emberhut_api::node::{CARD_MAX_CHARS, LinkDirection, LinkKind, NodeLink};
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::{Disableable as _, Icon};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Div, ElementId, Entity, EventEmitter, FocusHandle, Focusable, FontWeight,
    Role, Window, div, px,
};

use crate::store::Store;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::{Pal, pal};

const WIDTH: f32 = 520.;

/// Emitted when the node details dialog should close.
pub(super) enum NodeDetailsEvent {
    Close,
}

/// Node details panel for viewing and editing the node card and sideways links.
///
/// Renders either as a docked panel inside [`crate::ui::column`] when constructed via
/// [`Self::docked`], or as a modal dialog overlay when constructed via [`Self::new`].
pub(crate) struct NodeDetailsView {
    store: Entity<Store>,
    room: RoomId,
    docked: bool,
    pub(super) card_input: Entity<TextareaState>,
    link_note: Entity<InputState>,
    selected_target: Option<RoomId>,
    selected_kind: LinkKind,
    seeded_summary: Option<String>,
    focus: FocusHandle,
}

impl EventEmitter<NodeDetailsEvent> for NodeDetailsView {}

impl NodeDetailsView {
    pub(crate) fn new(
        store: &Entity<Store>,
        room: RoomId,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        Self::build(store, room, false, window, cx)
    }

    /// Creates a docked side-column panel that stays synchronized with `store.room()`.
    pub(crate) fn docked(
        store: &Entity<Store>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let room = store.read(cx).room();
        Self::build(store, room, true, window, cx)
    }

    fn build(
        store: &Entity<Store>,
        room: RoomId,
        docked: bool,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let initial_card = store
            .read(cx)
            .node_card()
            .map_or_default(|c| c.summary.clone());
        let seeded_summary = (!initial_card.is_empty()).then(|| initial_card.clone());
        let first_target = store.read(cx).link_targets().first().map(|(id, _)| *id);
        let card_input = cx.new(|cx| {
            let mut state = TextareaState::new(window, cx).auto_grow(3, 8).placeholder(
                "Distill goal, current state, key decisions, and promised interfaces...",
            );
            state.set_value(initial_card, window, cx);
            state
        });
        let link_note = cx.new(|cx| InputState::new(window, cx).placeholder("Optional link note"));
        cx.observe_in(store, window, |this, store, window, cx| {
            if this.docked {
                let active_room = store.read(cx).room();
                if active_room != this.room {
                    this.room = active_room;
                    let summary = store
                        .read(cx)
                        .node_card()
                        .map_or_default(|c| c.summary.clone());
                    this.seeded_summary = (!summary.is_empty()).then(|| summary.clone());
                    this.selected_target = store.read(cx).link_targets().first().map(|(id, _)| *id);
                    this.card_input.update(cx, |input, cx| {
                        input.set_value(summary, window, cx);
                    });
                    cx.notify();
                    return;
                }
            }
            let latest = store.read(cx).node_card().map(|c| c.summary.clone());
            if this.seeded_summary.is_none()
                && let Some(summary) = latest
                && this.card_input.read(cx).value().is_empty()
            {
                this.seeded_summary = Some(summary.clone());
                this.card_input.update(cx, |input, cx| {
                    input.set_value(summary, window, cx);
                });
            }
            cx.notify();
        })
        .detach();
        cx.subscribe_in(&card_input, window, |_, _, event: &InputEvent, _, cx| {
            if let InputEvent::Change = event {
                cx.notify();
            }
        })
        .detach();
        cx.subscribe_in(&link_note, window, |this, _, event: &InputEvent, _, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.add_link(cx);
            }
        })
        .detach();
        Self {
            store: store.clone(),
            room,
            docked,
            card_input,
            link_note,
            selected_target: first_target,
            selected_kind: LinkKind::DependsOn,
            seeded_summary,
            focus: cx.focus_handle(),
        }
    }

    fn save_card(&mut self, cx: &mut Context<'_, Self>) {
        let summary = self.card_input.read(cx).value().to_string();
        self.store.update(cx, |store, cx| {
            store.save_node_card(&summary, cx);
        });
    }

    fn add_link(&mut self, cx: &mut Context<'_, Self>) {
        let Some(to) = self.selected_target else {
            return;
        };
        let kind = self.selected_kind.clone();
        let note = Some(self.link_note.read(cx).value().to_string());
        self.store.update(cx, |store, cx| {
            store.add_node_link(to, kind, note, cx);
        });
    }

    fn card_section(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let value = self.card_input.read(cx).value().to_string();
        let char_len = value.chars().count();
        let trimmed_empty = value.trim().is_empty();
        let over_limit = char_len > CARD_MAX_CHARS;
        let busy = self.store.read(cx).node_busy();
        let counter_color = if over_limit { p.danger } else { p.muted };

        let counter = format!("{char_len} / {CARD_MAX_CHARS}");
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(12.5))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Node card"),
                    )
                    .child(
                        div()
                            .id("node-card-counter")
                            .read_as(Role::Status, counter.clone())
                            .text_size(px(11.5))
                            .text_color(counter_color)
                            .child(counter)
                            .test_support(),
                    ),
            )
            .child(Textarea::new(&self.card_input))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(11.))
                            .text_color(p.faint)
                            .child("Shared across ancestors and sideways links."),
                    )
                    .child(
                        Button::new("node-card-save")
                            .small()
                            .primary()
                            .label(if busy { "Saving\u{2026}" } else { "Save card" })
                            .disabled(busy || trimmed_empty || over_limit)
                            .on_click(cx.listener(|this, _, _, cx| this.save_card(cx))),
                    ),
            )
    }

    fn links_section(&mut self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let (links, targets, busy) = {
            let store = self.store.read(cx);
            (
                store.node_links().to_vec(),
                store.link_targets(),
                store.node_busy(),
            )
        };
        if self.selected_target.is_none() {
            self.selected_target = targets.first().map(|(id, _)| *id);
        }
        let link_rows: Vec<AnyElement> = links
            .iter()
            .map(|link| Self::link_row(link, busy, p, cx))
            .collect();
        let target_chips: Vec<AnyElement> = targets
            .iter()
            .take(8)
            .map(|(id, name)| {
                let target_id = *id;
                let selected = self.selected_target == Some(target_id);
                div()
                    .id(("link-target", u64::try_from(target_id.get()).unwrap_or(0)))
                    .px(px(8.))
                    .py(px(3.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(if selected { p.accent } else { p.border })
                    .bg(if selected { p.accent_soft } else { p.card })
                    .text_size(px(11.5))
                    .text_color(if selected { p.accent } else { p.text })
                    .cursor_pointer()
                    .child(name.clone())
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.selected_target = Some(target_id);
                        cx.notify();
                    }))
                    .test_support()
                    .into_any_element()
            })
            .collect();

        let kinds = [
            ("link-kind-depends", "Depends on", LinkKind::DependsOn),
            ("link-kind-informs", "Informs", LinkKind::Informs),
            ("link-kind-relates", "Relates to", LinkKind::RelatesTo),
        ];
        let kind_buttons: Vec<AnyElement> = kinds
            .into_iter()
            .map(|(id, label, kind)| {
                let selected = self.selected_kind == kind;
                div()
                    .id(id)
                    .px(px(8.))
                    .py(px(3.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(if selected { p.accent } else { p.border })
                    .bg(if selected { p.accent_soft } else { p.card })
                    .text_size(px(11.5))
                    .text_color(if selected { p.accent } else { p.muted })
                    .cursor_pointer()
                    .child(label)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.selected_kind = kind.clone();
                        cx.notify();
                    }))
                    .test_support()
                    .into_any_element()
            })
            .collect();

        div()
            .flex()
            .flex_col()
            .gap(px(10.))
            .pt(px(12.))
            .border_t_1()
            .border_color(p.border)
            .child(
                div()
                    .text_size(px(12.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("Sideways links"),
            )
            .when(link_rows.is_empty(), |d| {
                d.child(
                    div()
                        .text_size(px(12.))
                        .text_color(p.faint)
                        .child("No sideways links yet."),
                )
            })
            .children(link_rows)
            .when(!target_chips.is_empty(), |d| {
                d.child(self.add_link_form(target_chips, kind_buttons, busy, p, cx))
            })
    }

    fn add_link_form(
        &self,
        target_chips: Vec<AnyElement>,
        kind_buttons: Vec<AnyElement>,
        busy: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .pt(px(8.))
            .border_t_1()
            .border_color(p.border)
            .child(
                div()
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .child("Add link"),
            )
            .child(div().flex().flex_wrap().gap(px(6.)).children(target_chips))
            .child(div().flex().flex_wrap().gap(px(6.)).children(kind_buttons))
            .child(Input::new(&self.link_note))
            .child(
                div().flex().justify_end().child(
                    Button::new("node-link-add")
                        .small()
                        .primary()
                        .label("Link node")
                        .disabled(busy || self.selected_target.is_none())
                        .on_click(cx.listener(|this, _, _, cx| this.add_link(cx))),
                ),
            )
    }

    fn link_row(link: &NodeLink, busy: bool, p: &Pal, cx: &mut Context<'_, Self>) -> AnyElement {
        let link_id = link.id;
        let peer = link.peer;
        let kind_label = link_kind_label(&link.kind, &link.direction);
        let note = link
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(10.))
            .py(px(6.))
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .child(
                div()
                    .px(px(6.))
                    .py(px(2.))
                    .rounded(px(6.))
                    .bg(p.accent_soft)
                    .text_size(px(11.))
                    .text_color(p.accent)
                    .child(kind_label),
            )
            .child(
                div()
                    .id(ElementId::Name(format!("link-open-{link_id}").into()))
                    .button_named(link.peer_name.clone())
                    .flex_1()
                    .min_w_0()
                    .cursor_pointer()
                    .hover(|d| d.bg(p.hover))
                    .rounded(px(6.))
                    .px(px(4.))
                    .py(px(2.))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.5))
                            .font_weight(FontWeight::MEDIUM)
                            .child(link.peer_name.clone()),
                    )
                    .when_some(note, |d, note| {
                        d.child(
                            div()
                                .truncate()
                                .text_size(px(11.))
                                .text_color(p.muted)
                                .child(note),
                        )
                    })
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.store
                            .update(cx, |store, cx| store.switch_room(peer, cx));
                        cx.emit(NodeDetailsEvent::Close);
                    }))
                    .test_support(),
            )
            .child(
                Button::new(ElementId::Name(format!("link-drop-{link_id}").into()))
                    .xsmall()
                    .ghost()
                    .disabled(busy)
                    .icon(Icon::new(AssetIcon::X).size(px(12.)))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.store
                            .update(cx, |store, cx| store.drop_node_link(link_id, cx));
                    })),
            )
            .into_any_element()
    }
}

fn link_kind_label(kind: &LinkKind, direction: &LinkDirection) -> String {
    let dir = match direction {
        LinkDirection::Outgoing => "\u{2192}",
        LinkDirection::Incoming => "\u{2190}",
        LinkDirection::Mutual | _ => "\u{2194}",
    };
    let word = match kind {
        LinkKind::DependsOn => "depends_on",
        LinkKind::Informs => "informs",
        LinkKind::RelatesTo => "relates_to",
        other => other.as_str(),
    };
    format!("{word} {dir}")
}

impl Focusable for NodeDetailsView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl NodeDetailsView {
    fn close(&mut self, cx: &mut Context<'_, Self>) {
        self.store.update(cx, Store::clear_node_problem);
        cx.emit(NodeDetailsEvent::Close);
    }

    fn title_bar(title: &str, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        div()
            .flex()
            .items_center()
            .justify_between()
            .px(px(18.))
            .py(px(12.))
            .border_b_1()
            .border_color(p.border)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        Icon::new(AssetIcon::Layers)
                            .size(px(15.))
                            .text_color(p.accent),
                    )
                    .child(
                        div()
                            .text_size(px(14.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(format!("{title} · Node details")),
                    ),
            )
            .child(
                Button::new("node-details-close")
                    .xsmall()
                    .ghost()
                    .icon(Icon::new(AssetIcon::X).size(px(13.)))
                    .on_click(cx.listener(|this, _, _, cx| this.close(cx))),
            )
    }
}

impl Render for NodeDetailsView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        let problem = self.store.read(cx).node_problem().map(str::to_owned);
        let title = self.store.read(cx).room_name(self.room);

        if self.docked {
            return div()
                .id("node-details-docked")
                .track_focus(&self.focus)
                .size_full()
                .overflow_y_scroll()
                .flex()
                .flex_col()
                .gap(px(14.))
                .p(px(18.))
                .when_some(problem, |d, msg| {
                    d.child(
                        div()
                            .id("node-details-problem")
                            .text_size(px(12.))
                            .text_color(p.danger)
                            .child(msg)
                            .test_support(),
                    )
                })
                .child(self.card_section(&p, cx))
                .child(self.links_section(&p, cx))
                .test_support()
                .into_any_element();
        }

        div()
            .absolute()
            .inset_0()
            .flex()
            .justify_center()
            .items_start()
            .pt(px(56.))
            .bg(gpui_kit::black().opacity(0.14))
            .occlude()
            .on_mouse_down(
                gpui_kit::MouseButton::Left,
                cx.listener(|this, _, _, cx| this.close(cx)),
            )
            .child(
                div()
                    .id("node-details-dialog")
                    .read_as(Role::Dialog, "Node card and links")
                    .track_focus(&self.focus)
                    .capture_action(cx.listener(|this, _: &Escape, _, cx| {
                        cx.stop_propagation();
                        this.close(cx);
                    }))
                    .w(px(WIDTH))
                    .flex()
                    .flex_col()
                    .rounded(px(16.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface_raised)
                    .shadow_lg()
                    .occlude()
                    .on_mouse_down(gpui_kit::MouseButton::Left, |_, _, cx| {
                        cx.stop_propagation();
                    })
                    .child(Self::title_bar(&title, &p, cx))
                    .when_some(problem, |d, msg| {
                        d.child(
                            div()
                                .id("node-details-problem")
                                .px(px(18.))
                                .pt(px(10.))
                                .text_size(px(12.))
                                .text_color(p.danger)
                                .child(msg)
                                .test_support(),
                        )
                    })
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(14.))
                            .p(px(18.))
                            .child(self.card_section(&p, cx))
                            .child(self.links_section(&p, cx)),
                    )
                    .test_support(),
            )
            .into_any_element()
    }
}
