//! Step 4, the extras: "Your ember is lit", what it is now in small pills, Say hello, and a row
//! of lit boxes for what can come now or later (its name and look, the user's world, another
//! hut, sharing). A box opens its extra in the hub's place, and the extra comes back here once
//! done; another hut opens its sheet over the hub.

use emberhut_api::ids::RoomId;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Context, Div, ElementId, Hsla, Role, SharedString, TestSupportExt as _, div, img,
    px, relative,
};

use super::SetupView;
use super::ember;
use super::parts::{art, card, chip, foot, headline, quiet_chip, title};
use crate::assets::face;
use crate::store::setup::{BRIGHTEST, SetupStep};
use crate::ui::palette::Pal;

/// The line at the hub's foot.
pub(crate) const HUB_FOOT: &str = "Every box stays in Settings, so nothing here is now-or-never.";

/// The ember's width beside the headline.
const EMBER: f32 = 60.;
/// A box's picture tile, and the picture on it.
const TILE: f32 = 132.;
/// See [`TILE`].
const PICTURE: (f32, f32) = (198., 105.6);

impl SetupView {
    /// The hub: the ember lit, what it is now, Say hello, the extras' boxes, and what waits.
    pub(super) fn hub(&self, p: &Pal, reduced: bool, cx: &Context<'_, Self>) -> impl IntoElement {
        let read = self.store.read(cx);
        let name = read.setup_name();
        let summary = read.setup_summary();
        let facts = read.setup_facts();
        let waiting = read.setup_waiting();
        let hello = self.store.clone();
        let say_hello = Button::new("setup-say-hello")
            .primary()
            .large()
            .label("Say hello")
            .on_click(move |_, _, cx| {
                hello.update(cx, |store, cx| {
                    store.finish_setup(cx);
                    store.switch_room(RoomId::MAIN, cx);
                });
            });
        let head = div()
            .w_full()
            .flex()
            .items_center()
            .gap(px(18.))
            .child(
                div()
                    .flex_none()
                    .child(ember::picture(BRIGHTEST, EMBER, p, reduced)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex()
                            .child(headline(&format!("{name} is"), "lit", "", 28., p)),
                    )
                    .child(
                        div()
                            .id("setup-summary")
                            .role(Role::Status)
                            .aria_label(SharedString::from(summary))
                            .flex()
                            .flex_wrap()
                            .items_center()
                            .gap(px(8.))
                            .children(facts.into_iter().map(|fact| chip(fact, p.success, true)))
                            .child(
                                div()
                                    .ml(px(4.))
                                    .text_size(px(12.5))
                                    .text_color(p.faint)
                                    .child("Everything below is optional, now or later."),
                            )
                            .test_support(),
                    ),
            )
            .child(say_hello);
        let boxes = self.hub_boxes(p, cx);
        div()
            .id("setup-lit")
            .w_full()
            .max_w(px(1136.))
            .flex()
            .flex_col()
            .gap(px(26.))
            .px(px(40.))
            .pt(px(40.))
            .child(head)
            .child(boxes)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(6.))
                    .pt(px(10.))
                    .pb(px(22.))
                    .children(waiting.map(|waiting| foot(waiting, p)))
                    .child(foot(HUB_FOOT, p)),
            )
            .test_support()
    }

    /// The hub's row of boxes, one for each extra.
    fn hub_boxes(&self, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let read = self.store.read(cx);
        let name = read.setup_name();
        let (connected, of) = read.setup_world_count();
        let signed_in = read.is_signed_in();
        let tint = read.theme().page().choice.ember_tint.clone();
        let named = read.setup().is_done(SetupStep::Yours);
        div()
            .w_full()
            .flex()
            .gap(px(14.))
            .child(self.extra_box(
                "setup-extra-yours",
                Picture::Look(tint),
                "Name and look",
                if named {
                    chip(name.clone(), p.success, false)
                } else {
                    quiet_chip(name.clone(), p)
                },
                "Call it what you like; pick its glow.",
                Some(SetupStep::Yours),
                true,
                p,
            ))
            .child(self.extra_box(
                "setup-extra-world",
                Picture::Layers(&WORLD),
                "Your world",
                if connected > 0 {
                    chip(format!("{connected} of {of}"), p.success, false)
                } else {
                    quiet_chip(format!("{connected} of {of}"), p)
                },
                "Mail, calendar, Slack and your browser.",
                Some(SetupStep::World),
                true,
                p,
            ))
            .child(self.extra_box(
                "setup-extra-hut",
                Picture::Layers(&HUT),
                "Another hut",
                quiet_chip("Always on", p),
                if cfg!(target_os = "macos") {
                    "An always-on one keeps it working while your Mac sleeps."
                } else {
                    "An always-on one keeps it working while this computer sleeps."
                },
                None,
                signed_in,
                p,
            ))
            .child(self.extra_box(
                "setup-extra-share",
                Picture::Layers(&SHARE),
                "Share it",
                quiet_chip("Preview", p),
                "Let someone talk to it in Slack.",
                Some(SetupStep::Share),
                true,
                p,
            ))
    }

    /// One extra's box: its picture, its name and pill, and its line; opens `step` (or, with
    /// none, another hut's sheet) when it `can`.
    #[expect(
        clippy::too_many_arguments,
        reason = "a box's parts, each said once by the hub that draws it"
    )]
    fn extra_box(
        &self,
        id: &'static str,
        picture: Picture,
        name: &'static str,
        pill: Div,
        words: &'static str,
        step: Option<SetupStep>,
        can: bool,
        p: &Pal,
    ) -> impl IntoElement {
        let store = self.store.clone();
        card(ElementId::Name(id.into()), false, p)
            .flex_1()
            .min_w_0()
            .p(px(12.))
            .gap(px(8.))
            .role(Role::Button)
            .aria_label(SharedString::from(format!("{name}, {words}")))
            .when(!can, |d| d.opacity(0.5))
            .when(can, |d| {
                d.cursor_pointer()
                    .hover(|d| d.border_color(p.raised_edge))
                    .on_click(move |_, _, cx| {
                        store.update(cx, |store, cx| match step {
                            Some(step) => store.open_setup(Some(step), cx),
                            None => store.open_add_hut(cx),
                        });
                    })
            })
            .child(picture.draw(p))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .mt(px(4.))
                    .child(title(name, 14., p.text))
                    .child(pill),
            )
            .child(
                div()
                    .text_size(px(12.5))
                    .line_height(relative(1.45))
                    .text_color(p.faint)
                    .child(words),
            )
            .test_support()
    }

    /// An extra open from the hub: its headline, its body, and Back to the hub.
    pub(super) fn extra(
        &mut self,
        step: SetupStep,
        p: &Pal,
        window: &mut gpui_kit::Window,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let (before, word, after) = step.headline();
        let body: AnyElement = match step {
            SetupStep::Yours => self.yours(p, window, cx).into_any_element(),
            SetupStep::World => self.world(p, cx).into_any_element(),
            _ => super::steps::share(&self.store, p).into_any_element(),
        };
        div()
            .flex()
            .flex_col()
            .items_center()
            .child(super::parts::heading((before, word, after), step.line(), p))
            .child(
                div()
                    .id(ElementId::Name(
                        format!("setup-step-{}", step.index() + 1).into(),
                    ))
                    .w_full()
                    .max_w(px(760.))
                    .mt(px(28.))
                    .mb(px(22.))
                    .p(px(24.))
                    .rounded(px(16.))
                    .border_1()
                    .border_color(p.outline)
                    .bg(super::parts::card_fill(p))
                    .child(body)
                    .test_support(),
            )
    }
}

/// A box's picture: layers from the setup's pictures, or the ember's look (its face and the
/// other tints' faces beside it).
enum Picture {
    /// Layers, bottom first, and the colour each is drawn in (by the palette).
    Layers(&'static [(&'static str, Ink)]),
    /// The look: the face in this tint, and the others.
    Look(String),
}

/// A layer's colour, named for the palette's token it takes.
#[derive(Clone, Copy)]
enum Ink {
    /// The muted text.
    Muted,
    /// The faint text.
    Faint,
    /// The accent.
    Accent,
    /// The accent's soft fill.
    AccentSoft,
    /// The success colour.
    Success,
}

impl Ink {
    /// Its colour in `p`.
    fn of(self, p: &Pal) -> Hsla {
        match self {
            Self::Muted => p.muted,
            Self::Faint => p.faint,
            Self::Accent => p.accent,
            Self::AccentSoft => p.accent_soft,
            Self::Success => p.success,
        }
    }
}

/// Your world: a lit point with mail, a calendar, the web and a page around it.
const WORLD: [(&str, Ink); 3] = [
    ("setup/world-accent.svg", Ink::Accent),
    ("setup/world-ink2.svg", Ink::Faint),
    ("setup/world-ink.svg", Ink::Muted),
];

/// Another hut: this computer, a link, and an always-on pair of servers.
const HUT: [(&str, Ink); 4] = [
    ("setup/hut-ink.svg", Ink::Muted),
    ("setup/hut-success.svg", Ink::Success),
    ("setup/hut-accent.svg", Ink::Accent),
    ("setup/hut-ink2.svg", Ink::Faint),
];

/// Share it: two speech bubbles, the reply in the accent.
const SHARE: [(&str, Ink); 3] = [
    ("setup/share-ink.svg", Ink::Muted),
    ("setup/share-soft.svg", Ink::AccentSoft),
    ("setup/share-accent.svg", Ink::Accent),
];

/// The tints shown beside the face on the look's box.
const OTHER_TINTS: [&str; 3] = ["amber", "coral", "blue"];

impl Picture {
    /// The picture on its tile.
    fn draw(self, p: &Pal) -> Div {
        match self {
            Self::Layers(layers) => {
                let layers: Vec<(&'static str, Hsla)> = layers
                    .iter()
                    .map(|(path, ink)| (*path, ink.of(p)))
                    .collect();
                art(&layers, PICTURE, TILE, false, false, p)
            }
            Self::Look(tint) => {
                art(&[], (0., 0.), TILE, false, false, p).child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .child(img(face(&tint)).size(px(62.)))
                        .children(OTHER_TINTS.iter().filter(|other| **other != tint).map(
                            |other| {
                                div()
                                    .size(px(26.))
                                    .rounded_full()
                                    .child(img(face(other)).size_full())
                            },
                        )),
                )
            }
        }
    }
}
