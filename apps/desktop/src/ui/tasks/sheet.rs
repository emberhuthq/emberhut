//! The Save view sheet over the Tasks list: the view's name, Pin among the views, a sentence
//! saying what it shows, and that it is synced to the user's other devices. Renaming a saved
//! view opens it with the name alone.

use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::Input;
use gpui_kit::component::switch::Switch;
use gpui_kit::prelude::*;
use gpui_kit::{Div, FontWeight, div, px};

use super::TasksView;
use super::marks::glyph;
use crate::store::tasks::filter::describe;
use crate::store::tasks::views::ViewSheet;
use crate::ui::palette::Pal;

impl TasksView {
    /// The sheet for `sheet`.
    pub(super) fn view_sheet(&self, sheet: &ViewSheet, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let store = self.store.read(cx);
        let saving = *sheet == ViewSheet::Save;
        let title = if saving { "Save view" } else { "Rename view" };
        let mut card = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .mx(px(8.))
            .mt(px(10.))
            .p(px(14.))
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .child(
                div()
                    .text_size(px(13.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(title),
            )
            .child(Input::new(&self.view_name));
        if saving {
            let counts = store
                .tasks()
                .query()
                .answer()
                .map_or_default(|answer| answer.facets.clone());
            let shows = describe(&store.task_filter(), &counts, store.state());
            card = card
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.))
                        .child(
                            div()
                                .text_size(px(10.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(p.muted)
                                .child("SHOWS"),
                        )
                        .child(div().text_size(px(12.5)).child(shows)),
                )
                .child(self.pin_panel(p, cx));
        }
        card.child(
            div()
                .flex()
                .gap(px(6.))
                .justify_end()
                .child(
                    Button::new("view-sheet-cancel")
                        .label("Cancel")
                        .small()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store
                                .update(cx, |store, cx| store.open_view_sheet(None, cx));
                        })),
                )
                .child(
                    Button::new("view-sheet-save")
                        .label(if saving { "Save" } else { "Rename" })
                        .small()
                        .primary()
                        .on_click(cx.listener(|this, _, _, cx| this.finish_sheet(cx))),
                ),
        )
    }

    /// Pin among the views, and that the view is synced.
    fn pin_panel(&self, p: &Pal, cx: &Context<'_, Self>) -> Div {
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .p(px(10.))
            .rounded(px(8.))
            .bg(p.surface)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(glyph(IconName::Pin, p.muted, 13.))
                    .child(div().text_size(px(12.5)).child("Pin among the views"))
                    .child(div().flex_1())
                    .child(
                        Switch::new("view-pin")
                            .checked(self.sheet_pinned)
                            .small()
                            .on_click(cx.listener(|this, on: &bool, _, cx| {
                                this.sheet_pinned = *on;
                                cx.notify();
                            })),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .child(glyph(IconName::MonitorSmartphone, p.muted, 13.))
                    .child("Synced to your other devices"),
            )
    }

    /// Save (or Rename) with the name typed.
    pub(super) fn finish_sheet(&mut self, cx: &mut Context<'_, Self>) {
        let name = self.view_name.read(cx).value().to_string();
        let pinned = self.sheet_pinned;
        self.store.update(cx, |store, cx| {
            match store.tasks().sheet().cloned() {
                Some(ViewSheet::Save) => store.save_task_view(&name, pinned, cx),
                Some(ViewSheet::Rename(id)) => store.rename_task_view(&id, &name, cx),
                None => false,
            };
        });
    }
}
