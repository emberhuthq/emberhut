//! "Set up your ember": the first-run setup, in the window's place while the gate says so
//! ([`crate::store::gate::Gate::Setup`]). Pills along the top name its four stages (Hut, Model,
//! Reach, Extras); under them the open stage, centred: a headline and a row of big pictured
//! cards to choose from, then its buttons. After Reach comes the hub of extras: "Your ember is
//! lit", Say hello, and boxes for its name and look, the user's world, another hut and
//! sharing.
//!
//! The steps reuse what the app has: the pairing form (another computer's code), the provider
//! picker (the model's keys), the pairing code and its QR code (Reach) and the Chrome profiles'
//! sheet (Your world). Its data is the store's ([`crate::store::setup`]). The hut's card has
//! Change when the app keeps Emberhut here lit: a sheet with how.

pub(crate) mod banner;
mod ember;
mod hub;
mod hut;
mod keep;
mod parts;
mod pills;
mod plans;
mod reach;
mod steps;
#[cfg(test)]
mod tests;
mod yours;

use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, Entity, FocusHandle, ScrollHandle, Window, div, px};

use self::steps::FIND_HINT;

use super::ember::credentials::CredentialsView;
use super::ember::look::{LookPicker, LookVariant};
use super::pairing::PairingForm;
use super::palette::{Pal, pal};
use super::qr::PairingQr;
use super::settings::ChromePane;
use crate::motion;
use crate::store::Store;
use crate::store::setup::{SUGGESTED_NAME, SetupStep};
use gpui_kit::component::input::{InputEvent, InputState};

/// The setup's view.
pub(crate) struct SetupView {
    store: Entity<Store>,
    /// "Light it": the provider picker, as the step shows it.
    credentials: Entity<CredentialsView>,
    /// "Find your ember": the pairing form for an ember on another computer.
    find: Entity<PairingForm>,
    /// The Chrome profiles' sheets, over the setup while one is open.
    chrome: Entity<ChromePane>,
    /// The phone's pairing code as a QR code.
    qr: PairingQr,
    scroll: ScrollHandle,
    /// The keep-lit sheet's focus, and whether it took it since the sheet opened.
    keep_focus: (FocusHandle, bool),
    /// The model: which plan's box is picked.
    pick: plans::Pick,
    /// The model: which way with a key is unfolded.
    fold: Option<plans::Fold>,
    /// "Make it yours": the name's field.
    name: Entity<InputState>,
    /// "Make it yours": Your ember's look picker, in its setup variant.
    look: Entity<LookPicker>,
    /// "Add a hut"'s sheet's focus.
    hut_focus: FocusHandle,
}

impl SetupView {
    /// The setup over `store`.
    pub(crate) fn new(
        store: Entity<Store>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        let lit = store.clone();
        let credentials = cx.new(|cx| {
            CredentialsView::new(
                store.clone(),
                move |_, cx| lit.update(cx, Store::setup_lit),
                window,
                cx,
            )
            .in_setup()
        });
        let find = cx.new(|cx| PairingForm::new(store.clone(), window, cx).hint(FIND_HINT));
        let named = store.read(cx).setup_name();
        let name = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(SUGGESTED_NAME)
                .default_value(named)
        });
        cx.subscribe(&name, |this, field, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                let typed = field.read(cx).value().to_string();
                this.store
                    .update(cx, |store, cx| store.name_ember(&typed, cx));
            }
        })
        .detach();
        let chrome = cx.new(|cx| ChromePane::new(store.clone(), window, cx).sheets_only());
        let look = cx.new(|cx| LookPicker::new(store.clone(), LookVariant::Setup, cx));
        Self {
            store,
            credentials,
            find,
            chrome,
            qr: PairingQr::default(),
            scroll: ScrollHandle::new(),
            keep_focus: (cx.focus_handle(), false),
            pick: plans::Pick::default(),
            fold: None,
            name,
            look,
            hut_focus: cx.focus_handle(),
        }
    }

    /// The keep-lit sheet while it shows, taking the focus once as it opens.
    fn keep_sheet(
        &mut self,
        p: &Pal,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Option<Div> {
        let shows = self.store.read(cx).setup().shows_keep_sheet();
        let (focus, focused) = &mut self.keep_focus;
        if !shows {
            *focused = false;
            return None;
        }
        if !*focused {
            *focused = true;
            window.focus(focus, cx);
        }
        Some(keep::keep_sheet(&self.store, focus, p, cx))
    }
}

impl SetupView {
    /// The open stage's page: the step (or the hub), and the bar along its bottom.
    fn page(
        &mut self,
        open: Option<SetupStep>,
        p: &Pal,
        reduced: bool,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> (AnyElement, Option<Div>) {
        let back = || {
            let store = self.store.clone();
            Button::new("setup-back")
                .ghost()
                .label("Back")
                .on_click(move |_, _, cx| store.update(cx, Store::setup_back))
                .into_any_element()
        };
        let later = |label: &'static str| {
            let store = self.store.clone();
            Button::new("setup-later")
                .ghost()
                .label(label)
                .on_click(move |_, _, cx| store.update(cx, Store::setup_later))
        };
        match open {
            None => (self.hub(p, reduced, cx).into_any_element(), None),
            Some(SetupStep::Home) => (self.hut(p, cx).into_any_element(), None),
            Some(SetupStep::Light) => {
                let action = self.model_action(cx);
                let bar = parts::bottom_bar(
                    vec![back()],
                    std::iter::once(later("Later").tooltip(plans::UNLIT).into_any_element())
                        .chain(action)
                        .collect(),
                    p,
                );
                (self.model(p, cx).into_any_element(), Some(bar))
            }
            Some(SetupStep::Reach) => {
                let store = self.store.clone();
                let bar = parts::bottom_bar(
                    vec![back()],
                    vec![
                        later("Skip for now").into_any_element(),
                        Button::new("setup-reach-continue")
                            .primary()
                            .label("Continue")
                            .on_click(move |_, _, cx| store.update(cx, Store::reach_continue))
                            .into_any_element(),
                    ],
                    p,
                );
                (self.reach(p, window, cx).into_any_element(), Some(bar))
            }
            Some(step) => {
                let bar = parts::bottom_bar(vec![back()], Vec::new(), p);
                (
                    self.extra(step, p, window, cx).into_any_element(),
                    Some(bar),
                )
            }
        }
    }
}

impl Render for SetupView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        let reduced = motion::reduced(cx);
        let open = self.store.read(cx).setup().open();
        let sheet = self.store.read(cx).chrome().sheet().is_some();
        let pills = self.pills(&p, cx).into_any_element();
        let (page, bar) = self.page(open, &p, reduced, window, cx);
        let keep_sheet = self.keep_sheet(&p, window, cx);
        div()
            .id("setup")
            .size_full()
            .relative()
            .flex()
            .flex_col()
            .bg(p.background)
            .text_color(p.text)
            .child(div().flex_none().pt(px(22.)).pb(px(8.)).child(pills))
            .child(
                div()
                    .id("setup-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.scroll)
                    .child(
                        div()
                            .w_full()
                            .min_h_full()
                            .flex()
                            .flex_col()
                            .items_center()
                            .justify_center()
                            .py(px(24.))
                            .child(page),
                    ),
            )
            .children(bar)
            .when(sheet, |d| {
                d.child(div().absolute().inset_0().child(self.chrome.clone()))
            })
            .children(keep_sheet)
            .children(crate::ui::add_hut::add_hut_sheet(
                &self.store,
                &self.hut_focus,
                &p,
                cx,
            ))
    }
}
