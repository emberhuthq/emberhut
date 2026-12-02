//! The chat's bar: the room's name and colour (Main's: the ember's name, cut with "…" and said
//! in full on hover when long), the assistant's status line, how many things need the user in
//! this room, and (while the sidebar is hidden) in all of them, lit while the window's column
//! shows Needs you. An agent's room is marked as one, with who the agent works for beside the
//! status (Off while it is disabled), and its pending approvals open the agent's own list. The
//! room's execution target, model, and active account status live in a single runtime capsule
//! ([`super::runtime_capsule`]) that opens the runtime popover ([`super::runtime_popover`]).

use emberhut_api::agents::AgentRow;
use emberhut_api::task_thread::ThreadMeta;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{Icon, IconName};
use gpui_kit::prelude::*;
use gpui_kit::{Context, Div, FontWeight, SharedString, Stateful, Window, div, px};

use super::runtime_capsule::runtime_capsule;
use super::{ChatView, reading};
use crate::store::approvals::shown::visible;
use crate::store::approvals::words::{agent_caption, approvals_count};
use crate::store::settings::ember_name::is_long;
use crate::store::{Page, lookup};
use crate::ui::a11y::Accessible as _;
use crate::ui::column::{self, OpenTaskDetails};
use crate::ui::palette::{Pal, room_color};
use crate::ui::widgets::{dot, icon, pill};

/// The chat's width under which the bar's buttons show their icons alone, in pixels.
const COMPACT_BELOW: f32 = 520.;

/// The bar over the chat, for tests to find.
pub(super) const HEADER: &str = "chat-header";

/// The room's name over the chat, for tests to find.
pub(super) const TITLE: &str = "chat-title";

/// The room's "N need you" button, for tests to find.
pub(super) const ROOM_NEEDS: &str = "room-needs";

impl ChatView {
    /// The bar over the chat.
    pub(super) fn header(&self, p: &Pal, window: &Window, cx: &mut Context<'_, Self>) -> Div {
        let compact = self.is_compact_header(window);
        let chips = self.room_chips(compact, p, cx);
        let details_open =
            column::shows(Page::NodeDetails, window, cx) || self.node_details.is_some();
        if let Some(meta) = self.store.read(cx).thread_meta().cloned() {
            return self.thread_header(&meta, chips, details_open, compact, p, cx);
        }
        let needs_open = column::shows(Page::Needs, window, cx);
        let store = self.store.read(cx);
        let room = store
            .state()
            .and_then(|state| state.rooms.iter().find(|room| room.id == store.room()));
        let agent = store.agent_of_room(store.room()).cloned();
        let waiting = agent
            .as_ref()
            .map_or(0, |agent| store.waiting_on_you(&agent.id));
        let name = match &agent {
            Some(agent) => visible(&agent.name).into_owned(),
            None => room
                .filter(|room| !room.is_main())
                .map_or_else(|| store.ember_name().to_owned(), |room| room.name.clone()),
        };
        let color = room.filter(|room| !room.is_main()).map(|room| {
            room_color(
                store
                    .state()
                    .and_then(|state| lookup::goal_rank(state, room.goal)),
                p,
            )
        });
        let (status_text, status_color) = status_line(store, agent.as_ref(), p);
        let needs = room.map_or(0, |room| room.needs);
        let all_needs = store.needs_count();
        let (has_card, links_count) = (store.node_card().is_some(), store.node_links().len());
        div()
            .debug_selector(|| HEADER.to_owned())
            .flex()
            .items_center()
            .gap(px(if compact { 5. } else { 8. }))
            .h(px(52.))
            .px(px(if compact { 12. } else { 20. }))
            .border_b_1()
            .border_color(p.border)
            .when_some(color, |d, color| {
                d.child(div().flex_none().child(dot(color, 9.)))
            })
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(title(name, agent.as_ref(), p))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(11.5))
                            .text_color(status_color)
                            .child(status_text),
                    ),
            )
            .child(chips)
            .when_some(agent, |d, agent| {
                d.child(approvals_button(&agent, waiting, p).on_click(cx.listener(
                    move |this, _, window, cx| {
                        let key = this
                            .store
                            .update(cx, |store, _| store.agent_key(agent.id.clone()));
                        column::open(Page::Approvals(Some(key)), window, cx);
                    },
                )))
            })
            .child(
                node_details_button(has_card, links_count, details_open, compact, p)
                    .on_click(cx.listener(|this, _, window, cx| this.open_node_details(window, cx)))
                    .test_support(),
            )
            .child(div().flex_none().child(crate::ui::diary::note_button(p)))
            .child(crate::ui::spotlight::search_button(p, compact))
            .when(self.sidebar_hidden, |d| {
                d.child(
                    reading::needs_counter(all_needs, needs_open, p)
                        .flex_none()
                        .on_click(
                            cx.listener(|_, _, window, cx| column::toggle(Page::Needs, window, cx)),
                        ),
                )
            })
            .when(needs > 0, |d| {
                d.child(room_needs_button(needs, compact, p).on_click(cx.listener(
                    |_, _, window, cx| {
                        column::open(Page::Needs, window, cx);
                    },
                )))
            })
    }

    fn is_compact_header(&self, window: &Window) -> bool {
        let laid_out = f32::from(self.list.viewport_bounds().size.width);
        let width = if laid_out > 0. {
            laid_out
        } else {
            f32::from(window.viewport_size().width)
        };
        width > 0. && width < COMPACT_BELOW
    }

    fn thread_header(
        &self,
        meta: &ThreadMeta,
        chips: Div,
        details_open: bool,
        compact: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let store = self.store.read(cx);
        let room_title = store
            .state()
            .and_then(|s| s.rooms.iter().find(|r| r.id == meta.room))
            .map(|r| r.name.clone())
            .filter(|name| !name.trim().is_empty());
        let task_title = store
            .task_of(meta.task)
            .map(|issue| issue.title.clone())
            .or(room_title)
            .unwrap_or_else(|| "Task thread".to_owned());
        let key = store.task_key(meta.task);
        let heading = format!("{key} \u{00b7} {task_title}");
        let subtitle = if let Some(preview) = &meta.anchor_preview {
            format!("In {} \u{00b7} \u{201c}{preview}\u{201d}", meta.parent_name)
        } else {
            format!("In {}", meta.parent_name)
        };
        let has_card = store.node_card().is_some();
        let links_count = store.node_links().len();
        let parent = meta.parent;
        let task = meta.task;
        div()
            .debug_selector(|| HEADER.to_owned())
            .flex()
            .items_center()
            .gap(px(8.))
            .h(px(52.))
            .px(px(16.))
            .border_b_1()
            .border_color(p.border)
            .child(
                Button::new("thread-back")
                    .label(if compact {
                        "\u{2190}".to_owned()
                    } else {
                        format!("\u{2190} {}", meta.parent_name)
                    })
                    .xsmall()
                    .ghost()
                    .tooltip(format!("Back to {}", meta.parent_name))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.store
                            .update(cx, |store, cx| store.switch_room(parent, cx));
                    })),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(title(heading, None, p))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(11.5))
                            .text_color(if meta.running { p.warn } else { p.muted })
                            .child(subtitle),
                    ),
            )
            .child(chips)
            .child(
                node_details_button(has_card, links_count, details_open, compact, p)
                    .on_click(cx.listener(|this, _, window, cx| this.open_node_details(window, cx)))
                    .test_support(),
            )
            .child(
                Button::new("thread-task-details")
                    .label("Details")
                    .xsmall()
                    .ghost()
                    .tooltip("Open full task page in side column")
                    .on_click(move |_, window, cx| {
                        window.dispatch_action(Box::new(OpenTaskDetails { task }), cx);
                    }),
            )
    }

    fn room_chips(&self, compact: bool, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let open = self.runtime_popover.is_some();
        let capsule = runtime_capsule(
            &self.store,
            open,
            compact,
            p,
            cx,
            cx.listener(|this, _, window, cx| this.toggle_runtime_popover(window, cx)),
        );
        div().flex().items_center().children(capsule)
    }
}

fn node_details_button(
    has_card: bool,
    links_count: usize,
    active: bool,
    compact: bool,
    p: &Pal,
) -> Stateful<Div> {
    let label = if compact {
        if links_count > 0 {
            links_count.to_string()
        } else {
            String::new()
        }
    } else if links_count > 0 {
        format!("Card · {links_count}")
    } else {
        "Card".to_owned()
    };
    div()
        .id("room-node-details")
        .button_named("Node card and links")
        .hint("View and edit this node's card and sideways links")
        .cursor_pointer()
        .flex_none()
        .h(px(28.))
        .flex()
        .items_center()
        .gap(px(5.))
        .px(px(if compact { 6. } else { 9. }))
        .rounded(px(8.))
        .border_1()
        .border_color(if active {
            p.accent.opacity(0.55)
        } else {
            p.border
        })
        .when(active, |d| d.bg(p.accent_soft))
        .when(!active && (has_card || links_count > 0), |d| d.bg(p.card))
        .hover(|d| d.bg(p.hover))
        .text_size(px(12.))
        .text_color(if active {
            p.accent
        } else if has_card || links_count > 0 {
            p.text
        } else {
            p.muted
        })
        .child(
            Icon::new(AssetIcon::Layers)
                .size(px(13.))
                .text_color(if active || has_card {
                    p.accent
                } else {
                    p.muted
                }),
        )
        .when(!label.is_empty(), |d| d.child(label))
}

/// The room's button with how many of its asks wait on the user: "3 need you", or the count
/// alone when `compact` (its accessible name keeps the words).
fn room_needs_button(needs: u32, compact: bool, p: &Pal) -> Stateful<Div> {
    div()
        .id("room-needs")
        .debug_selector(|| ROOM_NEEDS.to_owned())
        .button_named(format!("{needs} need you"))
        .cursor_pointer()
        .flex_none()
        .flex()
        .items_center()
        .gap(px(5.))
        .px(px(9.))
        .py(px(4.))
        .rounded(px(12.))
        .bg(p.accent_soft)
        .text_color(p.accent)
        .text_size(px(12.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(icon(IconName::Inbox, p.accent, 13.))
        .child(if compact {
            needs.to_string()
        } else {
            format!("{needs} need you")
        })
}

/// The room's name, on one line ending in "…" when it doesn't fit, said in full on hover when it
/// is long; an agent's marked as one, its icon dimmed while the agent is disabled.
fn title(name: String, agent: Option<&AgentRow>, p: &Pal) -> Div {
    let full = is_long(&name).then(|| SharedString::from(name.clone()));
    div()
        .flex()
        .items_center()
        .min_w_0()
        .gap(px(6.))
        .font_weight(FontWeight::SEMIBOLD)
        .text_size(px(14.))
        .when_some(agent, |d, agent| {
            d.child(
                Icon::new(AssetIcon::Bot)
                    .size(px(14.))
                    .text_color(if agent.enabled { p.accent } else { p.faint }),
            )
        })
        .child(
            div()
                .id(TITLE)
                .min_w_0()
                .truncate()
                .aria_label(name.clone())
                .child(name)
                .when_some(full, |d, full| {
                    d.tooltip(move |window, cx| Tooltip::new(full.clone()).build(window, cx))
                })
                .test_support(),
        )
        .when(agent.is_some(), |d| {
            d.child(pill("Agent", p.accent_soft, p.accent))
        })
}

/// The button with how many of an agent's requests wait on the user (`Approvals` with none),
/// which opens the agent's whole list (what waits on others too).
fn approvals_button(agent: &AgentRow, waiting: usize, p: &Pal) -> Stateful<Div> {
    let label = approvals_count(waiting);
    div()
        .id("agent-approvals")
        .flex_none()
        .button_named(format!("{}'s approvals: {label}", visible(&agent.name)))
        .hint("Opens this agent's pending approval requests")
        .cursor_pointer()
        .flex()
        .items_center()
        .gap(px(5.))
        .px(px(9.))
        .py(px(4.))
        .mr(px(6.))
        .rounded(px(12.))
        .when(waiting > 0, |d| d.bg(p.accent_soft).text_color(p.accent))
        .when(waiting == 0, |d| d.text_color(p.muted))
        .hover(|d| d.bg(p.hover))
        .text_size(px(12.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(
            Icon::new(AssetIcon::BadgeCheck)
                .size(px(13.))
                .text_color(if waiting > 0 { p.accent } else { p.muted }),
        )
        .child(label)
}

fn status_line(
    store: &crate::store::Store,
    agent: Option<&AgentRow>,
    p: &Pal,
) -> (String, gpui_kit::Hsla) {
    let status = store.status();
    match agent {
        Some(agent) if !agent.enabled => (agent_caption(agent, &status.text), p.faint),
        Some(agent) => (
            agent_caption(agent, &status.text),
            reading::status_color(status.tone, p),
        ),
        None => (status.text, reading::status_color(status.tone, p)),
    }
}
