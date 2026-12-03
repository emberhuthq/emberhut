//! Compact pinned-messages strip at the top of a room's chat, plus its expandable popover list
//! with quick jump and unpin controls.

use emberhut_api::chat::PinnedMessage;
use emberhut_api::ids::MessageId;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::{Icon, IconName};
use gpui_kit::prelude::*;
use gpui_kit::{Div, ElementId, FontWeight, MouseButton, div, px};
use jiff::{Timestamp, ZonedDateTime};

use super::ChatView;
use crate::prose::copy;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::widgets;

/// Width and max height of the pinned messages popover card.
const POPOVER_WIDTH: f32 = 380.;
const POPOVER_MAX_HEIGHT: f32 = 420.;

/// Whether the pinned-messages drawer popover is open.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum PinnedPopover {
    #[default]
    Closed,
    Open,
}

impl PinnedPopover {
    #[must_use]
    pub(super) fn is_open(self) -> bool {
        self == Self::Open
    }

    #[must_use]
    pub(super) fn toggled(self) -> Self {
        match self {
            Self::Closed => Self::Open,
            Self::Open => Self::Closed,
        }
    }
}

/// Formats `"{author} · HH:MM"` (or `"{author}"` if `at` is unparseable) in `now`'s time zone.
#[must_use]
pub(super) fn pinned_author_and_time(
    entry: &PinnedMessage,
    ember_name: &str,
    now: &ZonedDateTime,
) -> String {
    let who = if entry.mine { "You" } else { ember_name };
    let when = entry.at.as_str().parse::<Timestamp>().ok().map(|ts| {
        ts.to_zoned_datetime(now.time_zone().clone())
            .strftime("%H:%M")
            .to_string()
    });
    match when {
        Some(clock) => format!("{who} \u{00b7} {clock}"),
        None => who.to_owned(),
    }
}

/// One-line summary text for a pinned message, falling back to its attachment name when empty.
#[must_use]
pub(super) fn pinned_preview(entry: &PinnedMessage) -> String {
    let clean = copy::preview(&entry.text);
    let trimmed = clean.trim();
    if !trimmed.is_empty() {
        return trimmed.to_owned();
    }
    if let Some(file) = &entry.file {
        let name = file.name.trim();
        if !name.is_empty() {
            return name.to_owned();
        }
        return "Attachment".to_owned();
    }
    "Pinned message".to_owned()
}

impl ChatView {
    /// Hairline bar at the top of the chat when the room has pinned messages (`None` otherwise).
    pub(super) fn pinned_bar(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Option<Div> {
        let (newest, count, ember_name) = {
            let store = self.store.read(cx);
            let pinned = store.pinned();
            let newest = pinned.first()?.clone();
            (newest, pinned.len(), store.ember_name().to_owned())
        };
        let author = if newest.mine {
            "You".to_owned()
        } else {
            ember_name
        };
        let preview = pinned_preview(&newest);

        Some(
            div()
                .debug_selector(|| "pinned-bar".to_owned())
                .w_full()
                .border_b_1()
                .border_color(p.border)
                .bg(p.card)
                .px(px(20.))
                .py(px(7.))
                .flex()
                .items_center()
                .justify_between()
                .gap(px(10.))
                .child(Self::pinned_bar_jump(newest.id, &author, &preview, p, cx))
                .child(self.pinned_bar_toggle(count, p, cx)),
        )
    }

    fn pinned_bar_jump(
        newest_id: MessageId,
        author: &str,
        preview: &str,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement {
        div()
            .id("pinned-bar-jump")
            .flex_1()
            .min_w_0()
            .flex()
            .items_center()
            .gap(px(7.))
            .rounded(px(6.))
            .px(px(6.))
            .py(px(3.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .button_named(format!("Jump to pinned message from {author}: {preview}"))
            .child(Icon::new(AssetIcon::Pin).size(px(13.)).text_color(p.accent))
            .child(
                div()
                    .flex_none()
                    .text_size(px(12.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.text)
                    .child(format!("{author}:")),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(12.5))
                    .text_color(p.muted)
                    .child(preview.to_owned()),
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.pinned_popover = PinnedPopover::Closed;
                this.jump_to(newest_id, cx);
            }))
            .test_support()
    }

    fn pinned_bar_toggle(
        &self,
        count: usize,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement {
        let open = self.pinned_popover.is_open();
        let toggle_color = if open { p.accent } else { p.muted };
        div()
            .id("pinned-bar-toggle")
            .flex_none()
            .flex()
            .items_center()
            .gap(px(4.))
            .rounded(px(8.))
            .border_1()
            .border_color(if open { p.accent } else { p.border })
            .bg(if open { p.accent_soft } else { p.surface })
            .px(px(8.))
            .py(px(3.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .button_named(format!(
                "{count} pinned, {} list",
                if open { "collapse" } else { "expand" }
            ))
            .child(
                div()
                    .text_size(px(11.5))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(toggle_color)
                    .child(format!("{count} pinned")),
            )
            .child(widgets::icon(
                if open {
                    IconName::ChevronDown
                } else {
                    IconName::ChevronRight
                },
                toggle_color,
                12.,
            ))
            .on_click(cx.listener(|this, _, _, cx| {
                this.pinned_popover = this.pinned_popover.toggled();
                cx.notify();
            }))
            .test_support()
    }

    /// Popover listing every pinned message in the open room with Jump and Unpin controls.
    pub(super) fn pinned_popover(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Option<Div> {
        if !self.pinned_popover.is_open() {
            return None;
        }
        let (entries, ember_name) = {
            let store = self.store.read(cx);
            let pinned = store.pinned();
            if pinned.is_empty() {
                return None;
            }
            (pinned.to_vec(), store.ember_name().to_owned())
        };

        let header = Self::pinned_popover_header(entries.len(), p, cx);
        let mut list = div()
            .id("pinned-popover-list")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .flex()
            .flex_col()
            .gap(px(8.))
            .p(px(12.));

        for entry in entries {
            list = list.child(self.pinned_popover_card(&entry, &ember_name, p, cx));
        }

        let card = div()
            .w(px(POPOVER_WIDTH))
            .max_h(px(POPOVER_MAX_HEIGHT))
            .flex()
            .flex_col()
            .rounded(px(14.))
            .border_1()
            .border_color(p.border)
            .bg(p.surface_raised)
            .shadow_lg()
            .occlude()
            .on_mouse_down(MouseButton::Left, |_, _, cx| {
                cx.stop_propagation();
            })
            .child(header)
            .child(list);

        Some(
            div()
                .debug_selector(|| "pinned-popover".to_owned())
                .absolute()
                .inset_0()
                .flex()
                .justify_end()
                .items_start()
                .pt(px(86.))
                .pr(px(20.))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, _, _, cx| {
                        this.pinned_popover = PinnedPopover::Closed;
                        cx.notify();
                    }),
                )
                .child(card),
        )
    }

    fn pinned_popover_header(count: usize, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        div()
            .flex()
            .items_center()
            .justify_between()
            .px(px(14.))
            .py(px(10.))
            .border_b_1()
            .border_color(p.border)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(7.))
                    .child(Icon::new(AssetIcon::Pin).size(px(13.)).text_color(p.accent))
                    .child(
                        div()
                            .text_size(px(13.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.text)
                            .child(format!("Pinned messages ({count})")),
                    ),
            )
            .child(
                div()
                    .id("pinned-popover-close")
                    .size(px(24.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(|d| d.bg(p.hover))
                    .button_named("Close pinned messages")
                    .child(Icon::new(AssetIcon::X).size(px(14.)).text_color(p.muted))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.pinned_popover = PinnedPopover::Closed;
                        cx.notify();
                    }))
                    .test_support(),
            )
    }

    fn pinned_popover_card(
        &self,
        entry: &PinnedMessage,
        ember_name: &str,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let id = entry.id;
        let meta = pinned_author_and_time(entry, ember_name, &self.now);
        let preview = pinned_preview(entry);
        let attachment = entry
            .file
            .as_ref()
            .map(|file| {
                let trimmed = file.name.trim();
                if trimmed.is_empty() {
                    "Attachment".to_owned()
                } else {
                    trimmed.to_owned()
                }
            })
            .filter(|name| !preview.eq_ignore_ascii_case(name));

        div()
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .p(px(10.))
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        div()
                            .text_size(px(11.5))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.muted)
                            .child(meta),
                    )
                    .child(Self::pinned_popover_actions(id, p, cx)),
            )
            .child(
                div()
                    .id(ElementId::Name(format!("pinned-item-{id}").into()))
                    .cursor_pointer()
                    .rounded(px(6.))
                    .px(px(4.))
                    .py(px(2.))
                    .hover(|d| d.bg(p.hover))
                    .button_named(format!("Jump to pinned message: {preview}"))
                    .child(
                        div()
                            .text_size(px(12.5))
                            .line_height(px(17.))
                            .text_color(p.text)
                            .line_clamp(2)
                            .child(preview),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pinned_popover = PinnedPopover::Closed;
                        this.jump_to(id, cx);
                    }))
                    .test_support(),
            )
            .when_some(attachment, |d, name| {
                d.child(
                    div()
                        .text_size(px(11.))
                        .text_color(p.muted)
                        .truncate()
                        .child(format!("Attachment: {name}")),
                )
            })
    }

    fn pinned_popover_actions(id: MessageId, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        div()
            .flex()
            .items_center()
            .gap(px(6.))
            .child(
                div()
                    .id(ElementId::Name(format!("pinned-jump-{id}").into()))
                    .px(px(7.))
                    .py(px(2.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .bg(p.surface)
                    .border_1()
                    .border_color(p.border)
                    .hover(|d| d.bg(p.hover))
                    .text_size(px(11.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(p.text)
                    .button_named("Jump to pinned message")
                    .child("Jump")
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pinned_popover = PinnedPopover::Closed;
                        this.jump_to(id, cx);
                    }))
                    .test_support(),
            )
            .child(
                div()
                    .id(ElementId::Name(format!("pinned-unpin-{id}").into()))
                    .px(px(7.))
                    .py(px(2.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .bg(p.surface)
                    .border_1()
                    .border_color(p.border)
                    .hover(|d| d.bg(p.hover))
                    .text_size(px(11.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(p.muted)
                    .button_named("Unpin message")
                    .child("Unpin")
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.store.update(cx, |store, cx| {
                            store.unpin_message(id, cx);
                        });
                    }))
                    .test_support(),
            )
    }
}
