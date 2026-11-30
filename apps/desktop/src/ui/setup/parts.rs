//! The setup's shared parts: the big cards its steps are rows of, their pictures (one-colour
//! layers tinted by the palette and stacked, so they follow the theme in dark and light), the
//! small pills and lines on them, the headline and the bar of buttons along the bottom.

use gpui_kit::assets::IconName;
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, BoxShadow, Div, ElementId, FontWeight, Hsla, SharedString, Stateful, div, px,
    relative, svg,
};

use crate::ui::palette::Pal;

/// A card's fill: lifted off the page in dark, the page's brightest paper in light.
pub(super) fn card_fill(p: &Pal) -> Hsla {
    if p.dark { p.surface_raised } else { p.surface }
}

/// The fill of a card's picture: the page itself, set into the card.
pub(super) fn tile_fill(p: &Pal) -> Hsla {
    p.background
}

/// The accent's wash: a chosen card's ring and a pill's fill.
pub(super) fn wash(p: &Pal) -> Hsla {
    p.accent.opacity(if p.dark { 0.10 } else { 0.07 })
}

/// A card's soft drop shadow.
fn lift(p: &Pal) -> Vec<BoxShadow> {
    vec![
        BoxShadow::new(
            px(0.),
            px(8.),
            gpui_kit::black().opacity(if p.dark { 0.28 } else { 0.06 }),
        )
        .blur_radius(px(24.)),
    ]
}

/// A card, chosen (`on`: the accent's edge and a ring of its wash) or not.
pub(super) fn card(id: impl Into<ElementId>, on: bool, p: &Pal) -> Stateful<Div> {
    let mut shadows = lift(p);
    if on {
        shadows.insert(
            0,
            BoxShadow::new(
                px(0.),
                px(0.),
                wash(p).opacity(if p.dark { 0.22 } else { 0.14 }),
            )
            .spread_radius(px(3.)),
        );
    }
    div()
        .id(id)
        .relative()
        .flex()
        .flex_col()
        .rounded(px(16.))
        .border_1()
        .border_color(if on { p.accent } else { p.outline })
        .bg(card_fill(p))
        .shadow(shadows)
}

/// A card for something coming, not a choice yet: no fill, no shadow.
pub(super) fn soon_card(id: impl Into<ElementId>, p: &Pal) -> Stateful<Div> {
    div()
        .id(id)
        .relative()
        .flex()
        .flex_col()
        .rounded(px(16.))
        .border_1()
        .border_color(p.outline)
}

/// A card's picture: its `layers` (an asset and its colour, bottom first) drawn `w` by `h`,
/// on the card's tile `height` tall; lit by the accent's wash when its card is `on`, and with
/// no tile, only an edge, when it is `soon`.
pub(super) fn art(
    layers: &[(&'static str, Hsla)],
    (w, h): (f32, f32),
    height: f32,
    on: bool,
    soon: bool,
    p: &Pal,
) -> Div {
    let picture = div()
        .relative()
        .w(px(w))
        .h(px(h))
        .children(layers.iter().map(|(path, color)| {
            svg()
                .absolute()
                .top_0()
                .left_0()
                .w(px(w))
                .h(px(h))
                .path(*path)
                .text_color(*color)
        }));
    let tile = div()
        .relative()
        .h(px(height))
        .w_full()
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .overflow_hidden()
        .rounded(px(11.));
    let tile = if soon {
        tile.border_1().border_color(p.outline)
    } else {
        tile.bg(tile_fill(p))
    };
    tile.when(on, |d| d.child(div().absolute().inset_0().bg(wash(p))))
        .child(picture)
}

/// The mark in a choice card's corner: a check once chosen, an empty ring before.
pub(super) fn choice_mark(on: bool, p: &Pal) -> Div {
    let mark = div()
        .absolute()
        .top(px(12.))
        .right(px(12.))
        .size(px(22.))
        .rounded_full()
        .flex()
        .items_center()
        .justify_center();
    if on {
        mark.bg(p.accent).child(
            Icon::new(IconName::Check)
                .size(px(13.))
                .text_color(p.on_accent),
        )
    } else {
        mark.border_2().border_color(p.raised_edge)
    }
}

/// A small rounded pill: `text` in `color` on its own wash, with a dot before it when `dot`.
pub(super) fn chip(text: impl Into<SharedString>, color: Hsla, dot: bool) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(px(6.))
        .h(px(22.))
        .px(px(9.))
        .rounded_full()
        .bg(color.opacity(0.13))
        .text_color(color)
        .text_size(px(11.5))
        .font_weight(FontWeight::SEMIBOLD)
        .when(dot, |d| {
            d.child(div().size(px(6.)).rounded_full().bg(color))
        })
        .child(text.into())
}

/// A quiet pill: something coming, or a count.
pub(super) fn quiet_chip(text: impl Into<SharedString>, p: &Pal) -> Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .h(px(22.))
        .px(px(9.))
        .rounded_full()
        .bg(p.track)
        .text_color(p.faint)
        .text_size(px(11.5))
        .font_weight(FontWeight::SEMIBOLD)
        .child(text.into())
}

/// A card's small line with its icon before it, both in `color`.
pub(super) fn meta(icon: IconName, text: impl Into<SharedString>, color: Hsla) -> Div {
    meta_marked(icon, color, text, color)
}

/// A card's small line, its icon in `mark` and its words in `color`.
pub(super) fn meta_marked(
    icon: IconName,
    mark: Hsla,
    text: impl Into<SharedString>,
    color: Hsla,
) -> Div {
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .text_size(px(12.5))
        .text_color(color)
        .child(Icon::new(icon).size(px(14.)).flex_none().text_color(mark))
        .child(div().min_w_0().child(text.into()))
}

/// The thin line across a card.
pub(super) fn rule(p: &Pal) -> Div {
    div().h(px(1.)).w_full().flex_none().bg(p.outline)
}

/// A card's title, `size` points.
pub(super) fn title(text: impl Into<SharedString>, size: f32, color: Hsla) -> Div {
    div()
        .text_size(px(size))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(color)
        .child(text.into())
}

/// The line under a card's title.
pub(super) fn line(text: impl Into<SharedString>, p: &Pal) -> Div {
    div()
        .text_size(px(13.))
        .line_height(relative(1.45))
        .text_color(p.muted)
        .child(text.into())
}

/// A way's number, in its small round.
pub(super) fn number(n: usize, p: &Pal) -> Div {
    div()
        .size(px(18.))
        .flex_none()
        .rounded_full()
        .flex()
        .items_center()
        .justify_center()
        .bg(p.track)
        .text_color(p.muted)
        .text_size(px(10.5))
        .font_weight(FontWeight::BOLD)
        .child(n.to_string())
}

/// A headline: `before`, the ember's `word` in the accent and slanted, then `after`.
pub(super) fn headline(before: &str, word: &str, after: &str, size: f32, p: &Pal) -> Div {
    let words = |text: &str| SharedString::from(text.trim().to_owned());
    div()
        .flex()
        .flex_wrap()
        .justify_center()
        .items_end()
        .gap(px(size * 0.24))
        .text_size(px(size))
        .line_height(relative(1.12))
        .font_weight(FontWeight::MEDIUM)
        .text_color(p.text)
        .when(!before.trim().is_empty(), |d| d.child(words(before)))
        .child(div().italic().text_color(p.accent).child(words(word)))
        .when(!after.trim().is_empty(), |d| d.child(words(after)))
}

/// A step's top: its headline and the line under it, centred.
pub(super) fn heading(
    (before, word, after): (&str, &str, &str),
    lead: &'static str,
    p: &Pal,
) -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .gap(px(10.))
        .px(px(32.))
        .text_center()
        .child(headline(before, word, after, 32., p))
        .child(
            div()
                .max_w(px(620.))
                .text_size(px(15.))
                .line_height(relative(1.5))
                .text_color(p.muted)
                .child(lead),
        )
}

/// The bar along the bottom: `start` on the left, `end` on the right.
pub(super) fn bottom_bar(start: Vec<AnyElement>, end: Vec<AnyElement>, p: &Pal) -> Div {
    div()
        .w_full()
        .flex_none()
        .flex()
        .items_center()
        .gap(px(16.))
        .px(px(40.))
        .py(px(14.))
        .border_t_1()
        .border_color(p.border)
        .children(start)
        .child(div().flex_1())
        .children(end)
}

/// The quiet line at a step's foot.
pub(super) fn foot(text: impl Into<SharedString>, p: &Pal) -> Div {
    div()
        .px(px(32.))
        .text_center()
        .text_size(px(12.5))
        .text_color(p.faint)
        .child(text.into())
}
