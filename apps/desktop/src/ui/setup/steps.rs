//! The extras' bodies that keep their own controls: "Show it your world" (a tile for each
//! connection) and "Share your ember", with the words the first step's pairing form shows.

use gpui_kit::assets::IconName;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::{Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Div, ElementId, Entity, FontWeight, Role, SharedString, TestSupportExt as _, div,
    px,
};

use super::SetupView;
use crate::store::Store;
use crate::store::settings::chrome::ChromeSheet;
use crate::store::setup::{Tile, TileState, WAITING};
use crate::ui::a11y;
use crate::ui::palette::Pal;
use crate::ui::settings::parts::tag;

/// The line over the pairing form on the first step, for an ember on another computer. It
/// names where a code comes from in the app on that computer (Settings › Devices).
pub(crate) const FIND_HINT: &str = "On the computer your ember lives on, open Emberhut and \
    choose Settings › Devices › Pair another device, then type the code here.";

/// The title over that form.
pub(crate) const FIND_TITLE: &str = "Find your ember";

/// The step "Share your ember" shows: where sharing is, as the app has it today.
pub(crate) const SHARE_LINE: &str =
    "Let someone else talk to it in Slack: early preview, in Settings › Sharing.";

/// The line under the world's tiles.
pub(crate) const WHATSAPP_NEXT: &str = "WhatsApp is coming next.";

/// What to do on the always-on computer, over the pairing form.
pub(crate) const ALWAYS_ON_HOW: &str = "On that hut, run Emberhut's server, then \
     emberhut-server pair: type the code it prints here.";

impl SetupView {
    /// Step 4: a tile for each connection, WhatsApp next, and Later (Continue once one is
    /// connected).
    pub(super) fn world(&self, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let read = self.store.read(cx);
        let paired = !read.chrome_profiles().is_empty();
        let states: Vec<(Tile, TileState)> = Tile::ALL
            .into_iter()
            .map(|tile| (tile, read.setup().tile(tile, paired)))
            .collect();
        let any = states
            .iter()
            .any(|(_, state)| *state == TileState::Connected);
        let tiles: Vec<AnyElement> = states
            .into_iter()
            .map(|(tile, state)| world_tile(&self.store, tile, state, p).into_any_element())
            .collect();
        let store = self.store.clone();
        let next = Button::new("setup-world-next")
            .outline()
            .label(if any { "Continue" } else { "Later" })
            .on_click(move |_, _, cx| store.update(cx, Store::world_done));
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(div().flex().flex_wrap().gap(px(10.)).children(tiles))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(10.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(
                                Icon::new(IconName::MessageCircle)
                                    .size(px(15.))
                                    .text_color(p.muted),
                            )
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .text_color(p.muted)
                                    .child(WHATSAPP_NEXT),
                            ),
                    )
                    .child(next),
            )
    }
}

/// A connection's tile: its name and what it does, and Connect, Connected, or where it waits.
/// Chrome's Connect opens the Chrome profiles' sheet for a new profile; the others have nothing
/// to connect from here yet, so theirs says where they wait.
fn world_tile(store: &Entity<Store>, tile: Tile, state: TileState, p: &Pal) -> impl IntoElement {
    let glyph = match tile {
        Tile::Calendar => IconName::Calendar,
        Tile::Gmail => IconName::Mail,
        Tile::Slack => IconName::Hash,
        Tile::Chrome => IconName::Globe,
    };
    let action: AnyElement = match state {
        TileState::Connected => tag("Connected", p.success).into_any_element(),
        TileState::Failing => tag("Needs a look", p.warn).into_any_element(),
        TileState::Waiting => div().into_any_element(),
        TileState::Open => {
            let store = store.clone();
            Button::new(ElementId::Name(
                format!("setup-connect-{}", tile.name()).into(),
            ))
            .outline()
            .small()
            .label("Connect")
            .on_click(move |_, _, cx| {
                store.update(cx, |store, cx| match tile {
                    Tile::Chrome => store.show_chrome_sheet(Some(ChromeSheet::Add), cx),
                    _ => store.ask_tile(tile, cx),
                });
            })
            .into_any_element()
        }
    };
    let line: SharedString = if state == TileState::Waiting {
        WAITING.into()
    } else {
        tile.line().into()
    };
    div()
        .id(ElementId::Name(
            format!("setup-tile-{}", tile.name()).into(),
        ))
        .role(Role::Group)
        .aria_label(a11y::line(&[tile.name(), &line]))
        .w(px(268.))
        .flex()
        .items_center()
        .gap(px(12.))
        .px(px(14.))
        .py(px(12.))
        .rounded(px(12.))
        .border_1()
        .border_color(p.border)
        .bg(p.surface)
        .child(Icon::new(glyph).size(px(20.)).text_color(p.muted))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .gap(px(2.))
                .child(
                    div()
                        .text_size(px(14.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(tile.name()),
                )
                .child(div().text_size(px(12.5)).text_color(p.muted).child(line)),
        )
        .child(action)
        .test_support()
}

/// "Share your ember": where sharing is, and Done (back to the hub).
pub(super) fn share(store: &Entity<Store>, p: &Pal) -> Div {
    let store = store.clone();
    div()
        .flex()
        .flex_col()
        .gap(px(12.))
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(12.))
                .px(px(16.))
                .py(px(12.))
                .rounded(px(12.))
                .border_1()
                .border_color(p.border)
                .bg(p.surface)
                .child(Icon::new(IconName::Users).size(px(18.)).text_color(p.muted))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(px(13.5))
                        .child(SHARE_LINE),
                )
                .child(tag("Early preview", p.muted)),
        )
        .child(
            div().flex().child(
                Button::new("setup-share-done")
                    .primary()
                    .label("Done")
                    .on_click(move |_, _, cx| store.update(cx, Store::finish_setup)),
            ),
        )
}
