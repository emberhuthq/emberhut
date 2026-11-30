//! Step 3, reach: how the phone reaches the hut, as three tall cards side by side, numbered in
//! the order the phone tries them (home Wi-Fi, Tailscale, the opt-in Emberhut Relay), each with
//! what it is good and less good at; then the phone's pairing code as a QR code. Tailscale's
//! card says whether the hut is on a tailnet (and its address there), or how to set it up.

use gpui_kit::assets::IconName;
use gpui_kit::component::button::Button;
use gpui_kit::component::spinner::Spinner;
use gpui_kit::component::switch::Switch;
use gpui_kit::component::{Disableable as _, Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Context, Div, FontWeight, ImageSource, Role, SharedString, TestSupportExt as _,
    Window, div, img, px, relative,
};

use super::SetupView;
use super::parts::{
    art, card, chip, heading, line, meta, meta_marked, number, quiet_chip, soon_card, title,
};
use crate::store::Store;
use crate::store::devices::NewCode;
use crate::store::setup::{SetupStep, StepState, Tailnet, Ways};
use crate::ui::palette::Pal;

/// What the QR code's card says under it.
pub(crate) const REACH_LINES: [&str; 2] = [
    "Point your phone's camera at the code.",
    "Works once, for ten minutes.",
];

/// The line under the ways in: nothing is open to the internet.
pub(crate) const REASSURANCE: &str =
    "Only your own devices can reach your hut, at home or away. Nothing is open to the internet.";

/// Where Tailscale is set up from.
pub(crate) const TAILSCALE_DOWNLOAD: &str = "https://tailscale.com/download";

/// A way's card width, at most.
const WAY: f32 = 262.;
/// Its picture's tile, and the picture on it.
const TILE: f32 = 96.;
/// See [`TILE`].
const PICTURE: (f32, f32) = (220., 92.4);

impl SetupView {
    /// Step 3: the three ways in, the QR code's card, and the line saying nothing is open.
    pub(super) fn reach(
        &mut self,
        p: &Pal,
        window: &Window,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement {
        let ways = self.store.read(cx).reach_ways();
        let qr = self.qr_card(&ways, p, window, cx);
        div()
            .id("setup-reach")
            .flex()
            .flex_col()
            .items_center()
            .child(heading(
                SetupStep::Reach.headline(),
                SetupStep::Reach.line(),
                p,
            ))
            .child(
                div()
                    .w_full()
                    .flex()
                    .justify_center()
                    .items_stretch()
                    .gap(px(14.))
                    .px(px(32.))
                    .mt(px(28.))
                    .child(wifi_card(ways.wifi, p))
                    .child(tailscale_card(&ways.tailnet, p))
                    .child(relay_card(p))
                    .child(qr),
            )
            .child(
                div()
                    .id("setup-reach-safe")
                    .role(Role::Note)
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .pt(px(20.))
                    .pb(px(22.))
                    .px(px(32.))
                    .text_size(px(12.5))
                    .text_color(p.muted)
                    .child(
                        Icon::new(IconName::Shield)
                            .size(px(14.))
                            .text_color(p.success),
                    )
                    .child(REASSURANCE)
                    .test_support(),
            )
    }

    /// The pairing code's card: its QR code (or the code, or why not), what to do with it, and
    /// the ways in it carries.
    fn qr_card(
        &mut self,
        ways: &Ways,
        p: &Pal,
        window: &Window,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement {
        let code = self.store.read(cx).new_code().cloned();
        let paired = match self.store.read(cx).setup().state(SetupStep::Reach) {
            StepState::Done(line) => line.strip_suffix(" can reach it.").map(str::to_owned),
            _ => None,
        };
        let qr = self.qr.of(code.as_ref(), window.scale_factor(), cx);
        let picture = match (&code, qr) {
            (_, Some(qr)) => div()
                .id("setup-qr")
                .rounded(px(12.))
                .overflow_hidden()
                .child(img(ImageSource::Render(qr.picture)).size(px(qr.side)))
                .test_support()
                .into_any_element(),
            (Some(NewCode::Made(code)), None) => div()
                .id("setup-code")
                .py(px(30.))
                .text_size(px(22.))
                .font_weight(FontWeight::BOLD)
                .child(code.code.clone())
                .test_support()
                .into_any_element(),
            (Some(NewCode::Making), None) => div()
                .py(px(60.))
                .child(Spinner::new().color(p.muted))
                .into_any_element(),
            (None, None) => {
                let again = self.store.clone();
                div()
                    .py(px(56.))
                    .child(
                        Button::new("setup-code-again")
                            .small()
                            .label("Try again")
                            .on_click(move |_, _, cx| again.update(cx, Store::make_pairing_code)),
                    )
                    .into_any_element()
            }
        };
        let mut carried: Vec<AnyElement> = Vec::new();
        if ways.wifi == Some(true) {
            carried.push(chip("Wi-Fi", p.success, true).into_any_element());
        }
        if matches!(ways.tailnet, Tailnet::Detected(_)) {
            carried.push(chip("Tailscale", p.success, true).into_any_element());
        }
        if let Some(phone) = paired {
            carried = vec![chip(format!("{phone} is paired"), p.success, true).into_any_element()];
        } else if carried.is_empty() && ways.wifi.is_some() {
            carried.push(quiet_chip("No way in yet", p).into_any_element());
        }
        div()
            .id("setup-qr-card")
            .flex_1()
            .min_w(px(210.))
            .max_w(px(250.))
            .flex()
            .flex_col()
            .items_center()
            .gap(px(12.))
            .p(px(16.))
            .rounded(px(16.))
            .border_1()
            .border_color(p.outline)
            .bg(p.surface)
            .child(div().w_full().child(title("Pair your phone", 15., p.text)))
            .child(picture)
            .child(
                div()
                    .text_center()
                    .text_size(px(12.5))
                    .line_height(relative(1.45))
                    .text_color(p.muted)
                    .child(REACH_LINES.join(" ")),
            )
            .child(div().flex_1())
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .justify_center()
                    .gap(px(6.))
                    .children(carried),
            )
            .test_support()
    }
}

/// A way's card: its picture, its number and name (and what stands beside them), then its body.
fn way_card(
    frame: gpui_kit::Stateful<Div>,
    picture: Div,
    head: Div,
    body: Vec<AnyElement>,
) -> gpui_kit::Stateful<Div> {
    frame
        .flex_1()
        .min_w(px(200.))
        .max_w(px(WAY))
        .p(px(12.))
        .gap(px(10.))
        .child(picture)
        .child(
            head.flex()
                .items_center()
                .gap(px(8.))
                .px(px(4.))
                .min_h(px(24.)),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(10.))
                .px(px(4.))
                .children(body),
        )
}

/// What a way is good and less good at: a check or a cross, and its words.
fn pro(words: &'static str, p: &Pal) -> AnyElement {
    meta_marked(IconName::Check, p.success, words, p.muted).into_any_element()
}

/// See [`pro`].
fn con(words: &'static str, p: &Pal) -> AnyElement {
    meta(IconName::X, words, p.faint).into_any_element()
}

/// The thin line across a way's card, between what it is and its pros and cons.
fn way_rule(p: &Pal, dashed: bool) -> AnyElement {
    let rule = div().w_full().h(px(1.)).flex_none();
    if dashed {
        rule.border_t_1()
            .border_dashed()
            .border_color(p.outline)
            .into_any_element()
    } else {
        rule.bg(p.outline).into_any_element()
    }
}

/// 1, home Wi-Fi: available when the hut has an address on the home network.
fn wifi_card(wifi: Option<bool>, p: &Pal) -> impl IntoElement {
    let state: Option<Div> = match wifi {
        Some(true) => Some(chip("Available", p.success, true)),
        Some(false) => Some(quiet_chip("Not found", p)),
        None => None,
    };
    way_card(
        card("setup-way-wifi", false, p),
        art(
            &[
                ("setup/wifi-ink2.svg", p.faint),
                ("setup/wifi-ink.svg", p.muted),
                ("setup/wifi-accent.svg", p.accent),
            ],
            PICTURE,
            TILE,
            false,
            false,
            p,
        ),
        div()
            .child(number(1, p))
            .child(title("Home Wi-Fi", 15., p.text))
            .child(div().flex_1())
            .children(state),
        vec![
            line("On your own network, at home. Zero setup.", p).into_any_element(),
            way_rule(p, false),
            pro("Nothing to install", p),
            con("Only while you're home", p),
        ],
    )
    .role(Role::Group)
    .aria_label(SharedString::from(format!(
        "1, Home Wi-Fi{}",
        match wifi {
            Some(true) => ", available",
            Some(false) => ", not found",
            None => "",
        }
    )))
    .test_support()
}

/// Where Tailscale stands on its card, and in words for the card's label.
fn tailnet_state(tailnet: &Tailnet, p: &Pal) -> (AnyElement, String) {
    let set_up = || {
        div()
            .id("setup-tailscale-get")
            .role(Role::Link)
            .aria_label("Set up Tailscale")
            .flex()
            .items_center()
            .gap(px(3.))
            .text_size(px(12.5))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(p.accent)
            .cursor_pointer()
            .child("Set up Tailscale")
            .child(Icon::new(IconName::ArrowUpRight).size(px(13.)))
            .on_click(|_, _, cx| cx.open_url(TAILSCALE_DOWNLOAD))
            .test_support()
    };
    match tailnet {
        Tailnet::Detected(host) => (
            div()
                .id("setup-tailscale-detected")
                .child(chip(
                    format!("Tailscale detected · {host}"),
                    p.success,
                    true,
                ))
                .test_support()
                .into_any_element(),
            format!("detected at {host}"),
        ),
        Tailnet::NotConnected => (
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(px(10.))
                .child(chip("Installed, not connected", p.warn, false))
                .child(set_up())
                .into_any_element(),
            "installed, not connected".to_owned(),
        ),
        Tailnet::NotInstalled => (
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .gap(px(10.))
                .child(quiet_chip("Not installed", p))
                .child(
                    Icon::new(IconName::ArrowRight)
                        .size(px(13.))
                        .text_color(p.faint),
                )
                .child(set_up())
                .into_any_element(),
            "not installed".to_owned(),
        ),
        Tailnet::Unknown => (quiet_chip("Looking…", p).into_any_element(), String::new()),
    }
}

/// 2, Tailscale: detected with the hut's address on the tailnet, or not, with how to set it up.
fn tailscale_card(tailnet: &Tailnet, p: &Pal) -> impl IntoElement {
    let (state, spoken) = tailnet_state(tailnet, p);
    way_card(
        card("setup-way-tailscale", false, p),
        art(
            &[
                ("setup/tailnet-ring.svg", p.success),
                ("setup/tailnet-ink.svg", p.muted),
                ("setup/tailnet-ink2.svg", p.faint),
                ("setup/tailnet-accent.svg", p.accent),
                ("setup/tailnet-cover.svg", p.background),
                ("setup/tailnet-shield.svg", p.success),
            ],
            PICTURE,
            TILE,
            false,
            false,
            p,
        ),
        div()
            .child(number(2, p))
            .child(title("Tailscale", 15., p.text))
            .child(
                div()
                    .text_size(px(12.5))
                    .text_color(p.faint)
                    .child("private VPN"),
            ),
        vec![
            state,
            div()
                .flex()
                .flex_col()
                .gap(px(2.))
                .child(
                    div()
                        .text_size(px(13.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(p.text)
                        .child("Zero internet exposure"),
                )
                .child(line("Only your own devices can reach your hut.", p))
                .into_any_element(),
            way_rule(p, false),
            pro("Works from anywhere", p),
            pro("Free for personal use", p),
        ],
    )
    .role(Role::Group)
    .aria_label(SharedString::from(format!("2, Tailscale, {spoken}")))
    .test_support()
}

/// 3, the Emberhut Relay: coming, opt-in, off.
fn relay_card(p: &Pal) -> impl IntoElement {
    way_card(
        soon_card("setup-way-relay", p),
        art(
            &[
                ("setup/relay-ink2.svg", p.faint),
                ("setup/relay-ink.svg", p.faint),
                ("setup/relay-accent.svg", p.accent.opacity(0.8)),
            ],
            PICTURE,
            TILE,
            false,
            true,
            p,
        ),
        div()
            .child(number(3, p))
            .child(title("Emberhut Relay", 15., p.muted))
            .child(div().flex_1())
            .child(quiet_chip("Soon", p)),
        vec![
            line("Works anywhere without a VPN, end-to-end encrypted.", p).into_any_element(),
            way_rule(p, true),
            div()
                .flex()
                .items_center()
                .gap(px(10.))
                .child(
                    Switch::new("setup-relay-switch")
                        .checked(false)
                        .small()
                        .disabled(true),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(px(12.5))
                        .line_height(relative(1.45))
                        .text_color(p.faint)
                        .child("Opt-in, off. Leave it off to stay Tailscale-only."),
                )
                .into_any_element(),
        ],
    )
    .role(Role::Group)
    .aria_label("3, Emberhut Relay, coming soon, opt-in, off")
    .test_support()
}
