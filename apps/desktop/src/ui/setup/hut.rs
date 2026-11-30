//! Step 1, the hut: where the ember lives, as a row of three big pictured cards (this computer,
//! an always-on hut, a hut in the cloud that is coming), then Continue. Another hut leads into
//! the pairing form with its code; Emberhut here is started and paired with.

use gpui_kit::assets::IconName;
use gpui_kit::component::Disableable as _;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::spinner::Spinner;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Context, Div, Entity, FontWeight, Hsla, Role, TestSupportExt as _, div, img, px,
};

use super::SetupView;
use super::parts::{
    art, card, chip, choice_mark, foot, heading, line, meta, quiet_chip, rule, soon_card, title,
};
use super::steps::{ALWAYS_ON_HOW, FIND_TITLE};
use crate::assets::face;
use crate::store::Store;
use crate::store::setup::{Here, HomeChoice, SetupStep};
use crate::ui::a11y;
use crate::ui::palette::Pal;
use crate::ui::settings::parts::note;

/// The line at the foot of the first step.
pub(crate) const FOOTER: &str = "Thinks with Claude, Gemini, any API key or a local Ollama \
    model. Runs on your own machine. Open source, no account with us.";

/// A hut card's width, at most.
const CARD: f32 = 316.;
/// Its picture's tile, and the picture on it.
const TILE: f32 = 176.;
/// See [`TILE`].
const PICTURE: (f32, f32) = (270., 148.5);

/// "Here" on the first step, named for this computer.
fn here_title() -> &'static str {
    if cfg!(target_os = "macos") {
        "This Mac"
    } else {
        "This computer"
    }
}

/// When a hut here rests.
fn here_rests() -> &'static str {
    if cfg!(target_os = "macos") {
        "Rests when your Mac sleeps"
    } else {
        "Rests when this computer sleeps"
    }
}

impl SetupView {
    /// Step 1: the three huts, how it goes, the pairing form for another hut, and Continue.
    pub(super) fn hut(&self, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let read = self.store.read(cx);
        let setup = read.setup();
        let choice = setup.choice();
        let here = setup.here().clone();
        let busy = matches!(here, Here::Starting | Here::Pairing);
        let done = setup.is_done(SetupStep::Home);
        let keeps = done && setup.keep().is_some();
        let tint = read.theme().page().choice.ember_tint.clone();
        let joined = read.on_cloud_waitlist();
        let status: Option<AnyElement> = match &here {
            Here::Idle => None,
            Here::Starting => Some(working(p, "Starting your hut…").into_any_element()),
            Here::Pairing => Some(working(p, "Pairing this app with it…").into_any_element()),
            Here::TypeCode => Some(
                note(
                    p,
                    "Emberhut already runs here. Type a pairing code from it.",
                )
                .text_size(px(13.))
                .into_any_element(),
            ),
            Here::Failed(why) => Some(
                div()
                    .id("setup-home-problem")
                    .role(Role::Status)
                    .aria_label(why.clone())
                    .max_w(px(640.))
                    .text_center()
                    .text_size(px(13.))
                    .text_color(p.warn)
                    .child(why.clone())
                    .test_support()
                    .into_any_element(),
            ),
        };
        let shows_form = setup.shows_elsewhere() || here == Here::TypeCode;
        let store = self.store.clone();
        let continue_button = Button::new("setup-continue")
            .primary()
            .large()
            .label("Continue")
            .loading(busy)
            .disabled(busy)
            .on_click(move |_, _, cx| store.update(cx, Store::continue_home));
        div()
            .flex()
            .flex_col()
            .items_center()
            .child(heading(
                SetupStep::Home.headline(),
                SetupStep::Home.line(),
                p,
            ))
            .child(
                div()
                    .id("setup-home-choices")
                    .role(Role::RadioGroup)
                    .aria_label("Your ember's hut")
                    .w_full()
                    .flex()
                    .justify_center()
                    .gap(px(18.))
                    .px(px(32.))
                    .mt(px(32.))
                    .child(here_card(&self.store, choice, &tint, keeps, p))
                    .child(always_on_card(&self.store, choice, p))
                    .child(cloud_card(&self.store, joined, p)),
            )
            .children(status.map(|status| div().pt(px(18.)).child(status)))
            .when(shows_form, |d| {
                d.child(
                    div()
                        .id("setup-find")
                        .w_full()
                        .max_w(px(560.))
                        .flex()
                        .flex_col()
                        .gap(px(8.))
                        .pt(px(22.))
                        .px(px(32.))
                        .child(title(FIND_TITLE, 15., p.text))
                        .child(note(p, ALWAYS_ON_HOW).text_size(px(12.5)))
                        .child(self.find.clone())
                        .test_support(),
                )
            })
            .when(here != Here::TypeCode, |d| {
                d.child(div().pt(px(30.)).child(continue_button))
            })
            .child(div().pt(px(30.)).pb(px(22.)).child(foot(FOOTER, p)))
    }
}

/// A hut card's frame: its picture, its title (and a pill), its line, then its own lines under
/// a rule; `on` when chosen.
#[expect(
    clippy::too_many_arguments,
    reason = "a card's parts, each said once by the card that draws it"
)]
fn hut_card(
    frame: gpui_kit::Stateful<Div>,
    picture: Div,
    name: &'static str,
    name_color: Hsla,
    pill: Option<Div>,
    words: &'static str,
    lines: Vec<AnyElement>,
    p: &Pal,
) -> gpui_kit::Stateful<Div> {
    frame
        .flex_1()
        .min_w(px(220.))
        .max_w(px(CARD))
        .p(px(12.))
        .child(picture)
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .px(px(8.))
                .pt(px(16.))
                .pb(px(4.))
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .items_center()
                        .gap(px(8.))
                        .child(title(name, 16., name_color))
                        .children(pill),
                )
                .child(line(words, p)),
        )
        .child(div().px(px(8.)).py(px(10.)).child(rule(p)))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(7.))
                .px(px(8.))
                .pb(px(4.))
                .children(lines),
        )
}

/// This computer: the laptop with the ember on its screen, recommended.
fn here_card(
    store: &Entity<Store>,
    choice: HomeChoice,
    tint: &str,
    keeps: bool,
    p: &Pal,
) -> impl IntoElement {
    let on = choice == HomeChoice::Here;
    let picture = art(
        &[
            ("setup/mac-ink2.svg", p.faint),
            ("setup/mac-screen.svg", p.background),
            ("setup/mac-accent.svg", p.accent),
            ("setup/mac-ink.svg", p.muted),
        ],
        PICTURE,
        TILE,
        on,
        false,
        p,
    )
    // The ember on the laptop's screen (at 100, 49 of the 200 by 110 drawing).
    .child(
        div()
            .absolute()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .child(
                img(face(tint))
                    .size(px(32.))
                    .mt(px(-(110. / 2. - 49.) * PICTURE.0 / 200.)),
            ),
    );
    let mut lines = vec![
        meta(IconName::Moon, here_rests(), p.muted).into_any_element(),
        meta(IconName::Check, "Nothing else to run", p.muted).into_any_element(),
    ];
    if keeps {
        lines.push(
            div()
                .flex()
                .items_center()
                .gap(px(4.))
                .child(meta(
                    IconName::Sun,
                    "Stays lit while the window is closed",
                    p.muted,
                ))
                .child(super::keep::change_button(store))
                .into_any_element(),
        );
    }
    let store = store.clone();
    hut_card(
        card("setup-home-here", on, p),
        picture,
        here_title(),
        p.text,
        Some(chip("Recommended", p.accent, false)),
        "Ready in about two minutes.",
        lines,
        p,
    )
    .role(Role::RadioButton)
    .aria_label(a11y::line(&[
        here_title(),
        "Recommended",
        "Ready in about two minutes.",
    ]))
    .aria_selected(on)
    .cursor_pointer()
    .on_click(move |_, _, cx| store.update(cx, |store, cx| store.choose_home(HomeChoice::Here, cx)))
    .child(choice_mark(on, p))
    .test_support()
}

/// An always-on hut: a small server under a day-and-night arc.
fn always_on_card(store: &Entity<Store>, choice: HomeChoice, p: &Pal) -> impl IntoElement {
    let on = choice == HomeChoice::Elsewhere;
    let picture = art(
        &[
            ("setup/server-ink2.svg", p.faint),
            ("setup/server-success.svg", p.success),
            ("setup/server-ink.svg", p.muted),
        ],
        PICTURE,
        TILE,
        on,
        false,
        p,
    );
    let store = store.clone();
    let words = "A PC, home server or VPS you own.";
    hut_card(
        card("setup-home-elsewhere", on, p),
        picture,
        "An always-on hut",
        p.text,
        None,
        words,
        vec![
            meta(IconName::Sun, "Keeps working day and night", p.success).into_any_element(),
            meta(IconName::KeyRound, "Joins with a one-time code", p.muted).into_any_element(),
        ],
        p,
    )
    .role(Role::RadioButton)
    .aria_label(a11y::line(&["An always-on hut", words]))
    .aria_selected(on)
    .cursor_pointer()
    .on_click(move |_, _, cx| {
        store.update(cx, |store, cx| store.choose_home(HomeChoice::Elsewhere, cx));
    })
    .child(choice_mark(on, p))
    .test_support()
}

/// A hut in the cloud: coming, not a choice yet. "Tell me when it's ready" puts the person on
/// the waitlist (kept on their server), and then says so.
fn cloud_card(store: &Entity<Store>, joined: bool, p: &Pal) -> impl IntoElement {
    let picture = art(
        &[("setup/cloud-ink2.svg", p.faint)],
        PICTURE,
        TILE,
        false,
        true,
        p,
    );
    let action: AnyElement = if joined {
        div()
            .id("setup-cloud-joined")
            .role(Role::Status)
            .child(meta(IconName::CircleCheck, "You're on the list", p.success))
            .test_support()
            .into_any_element()
    } else {
        let store = store.clone();
        div()
            .id("setup-cloud-notify")
            .role(Role::Button)
            .aria_label("Tell me when it's ready")
            .cursor_pointer()
            .font_weight(FontWeight::SEMIBOLD)
            .child(meta(IconName::Bell, "Tell me when it's ready", p.text))
            .on_click(move |_, _, cx| store.update(cx, Store::join_cloud_waitlist))
            .test_support()
            .into_any_element()
    };
    hut_card(
        soon_card("setup-home-cloud", p),
        picture,
        "A hut in the cloud",
        p.muted,
        Some(quiet_chip("Coming soon", p)),
        "Always on. We run it for you.",
        vec![
            action,
            meta(IconName::Check, "Nothing to set up", p.faint).into_any_element(),
        ],
        p,
    )
    .role(Role::Group)
    .aria_label("A hut in the cloud, coming soon")
    .test_support()
}

/// A line with a spinner: something under way.
fn working(p: &Pal, text: &'static str) -> Div {
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .child(Spinner::new().small().color(p.muted))
        .child(div().text_size(px(13.)).text_color(p.muted).child(text))
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_first_steps_words_keep_the_machinery_out() {
        for line in [super::FOOTER, super::here_rests(), super::here_title()] {
            let lower = line.to_lowercase();
            for hidden in ["server", "runner", "route", "token", "terminal"] {
                assert!(!lower.contains(hidden), "{line:?} says {hidden:?}");
            }
        }
    }
}
