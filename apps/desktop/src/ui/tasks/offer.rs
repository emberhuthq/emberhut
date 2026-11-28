//! The card above the search's results when the words typed read as a filter: the chips the
//! words make (each with ✕), the words that stay a search, how they were read ("read by
//! ember" once the model answers, "keywords only" until then or without it), the words that
//! could mean more than one thing, and Apply · N tasks or Search the words. Nothing applies
//! without a click.

use emberhut_api::task_filter::ParseSource;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::spinner::Spinner;
use gpui_kit::prelude::*;
use gpui_kit::{Div, ElementId, FontWeight, div, px};

use super::TasksView;
use super::marks::glyph;
use crate::store::tasks::views::Offer;
use crate::ui::a11y::Accessible as _;
use crate::ui::controls::tab_stop;
use crate::ui::palette::Pal;

/// How the offer was read, in words.
fn source_note(offer: &Offer) -> &'static str {
    match (&offer.source, offer.reading) {
        (ParseSource::Model, _) => "read by ember",
        (_, true) => "keywords only · ember is reading…",
        _ => "keywords only",
    }
}

impl TasksView {
    /// The card for `offer`.
    pub(super) fn offer_card(&self, offer: &Offer, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let rest = offer.rest.trim();
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .mx(px(8.))
            .mt(px(8.))
            .p(px(12.))
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(glyph(IconName::Funnel, p.muted, 13.))
                    .child(
                        div()
                            .text_size(px(12.5))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.muted)
                            .child("Filter these words as"),
                    )
                    .child(div().flex_1())
                    .when(offer.reading, |d| {
                        d.child(Spinner::new().xsmall().color(p.faint))
                    })
                    .child(
                        div()
                            .text_size(px(11.5))
                            .text_color(p.faint)
                            .child(source_note(offer)),
                    ),
            )
            .child(self.offer_chips(offer, p))
            .when(!rest.is_empty(), |d| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .text_size(px(12.))
                        .text_color(p.muted)
                        .child(glyph(IconName::Search, p.muted, 12.))
                        .child(format!("“{rest}” stays a text search.")),
                )
            })
            .when(!offer.unsure.is_empty(), |d| {
                d.child(div().text_size(px(12.)).text_color(p.warn).child(format!(
                    "Not sure, kept as words: {}",
                    offer.unsure.join(", ")
                )))
            })
            .child(self.offer_buttons(offer, p, cx))
    }

    /// The offer's chips, each taken off by its ✕.
    fn offer_chips(&self, offer: &Offer, p: &Pal) -> Div {
        let mut chips = div().flex().flex_wrap().gap(px(6.));
        for (index, chip) in offer.chips.iter().enumerate() {
            let store = self.store.clone();
            let words = format!("{}: {}", chip.facet.label(), chip.label);
            chips = chips.child(tab_stop(
                div()
                    .id(ElementId::NamedInteger("offer-chip".into(), index as u64))
                    .border_1()
                    .border_color(p.border)
                    .button_named(format!("{words}, from “{}”. Remove", chip.from))
                    .flex()
                    .items_center()
                    .gap(px(5.))
                    .px(px(9.))
                    .py(px(3.))
                    .rounded(px(6.))
                    .bg(p.surface_raised)
                    .text_size(px(12.5))
                    .cursor_pointer()
                    .hover(|d| d.bg(p.hover))
                    .child(
                        div()
                            .text_color(p.muted)
                            .child(format!("{}:", chip.facet.label())),
                    )
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(chip.label.clone()),
                    )
                    .child(glyph(IconName::X, p.muted, 11.))
                    .on_click(move |_, _, cx| {
                        store.update(cx, |store, cx| store.remove_offer_chip(index, cx));
                    }),
                p,
            ));
        }
        chips
    }

    /// Apply · N tasks, Search the words.
    fn offer_buttons(&self, offer: &Offer, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let count = offer.count.map_or_else(
            || "Apply".to_owned(),
            |count| {
                format!(
                    "Apply · {count} {}",
                    if count == 1 { "task" } else { "tasks" }
                )
            },
        );
        let (apply_store, dismiss_store) = (self.store.clone(), self.store.clone());
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .child(
                Button::new("offer-apply")
                    .label(count)
                    .small()
                    .primary()
                    .on_click(cx.listener(move |this, _, window, cx| {
                        let applied = apply_store.update(cx, crate::store::Store::apply_task_offer);
                        if applied {
                            this.search
                                .update(cx, |input, cx| input.set_value("", window, cx));
                        }
                    })),
            )
            .child(
                Button::new("offer-words")
                    .label("Search the words")
                    .small()
                    .outline()
                    .on_click(move |_, _, cx| {
                        dismiss_store.update(cx, crate::store::Store::dismiss_task_offer);
                    }),
            )
            .child(div().flex_1())
            .child(
                div()
                    .text_size(px(11.))
                    .text_color(p.faint)
                    .child("Pills stay editable"),
            )
    }
}
