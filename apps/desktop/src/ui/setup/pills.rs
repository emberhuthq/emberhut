//! The pills over the setup: its four stages (Hut, Model, Reach, Extras) joined by short lines,
//! the open one lit in the accent, the ones behind with a check. A stage behind opens again
//! from its pill.

use gpui_kit::assets::IconName;
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Context, Div, ElementId, Entity, FontWeight, Role, TestSupportExt as _, div, px,
};

use super::SetupView;
use super::parts::wash;
use crate::store::Store;
use crate::store::setup::{Stage, StepState};
use crate::ui::a11y;
use crate::ui::palette::Pal;

/// How a pill stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pill {
    /// The stage open now.
    Open,
    /// Done.
    Done,
    /// Not reached yet, or put off.
    Ahead,
}

impl SetupView {
    /// The pills, the open stage's lit.
    pub(super) fn pills(&self, p: &Pal, cx: &Context<'_, Self>) -> impl IntoElement {
        let setup = self.store.read(cx).setup();
        let open = Stage::of(setup.open());
        let mut row: Vec<AnyElement> = Vec::new();
        for (at, stage) in Stage::ALL.into_iter().enumerate() {
            if at > 0 {
                row.push(div().w(px(22.)).h(px(1.)).bg(p.outline).into_any_element());
            }
            let state = if stage == open {
                Pill::Open
            } else if stage
                .step()
                .is_some_and(|step| matches!(setup.state(step), StepState::Done(_)))
            {
                Pill::Done
            } else {
                Pill::Ahead
            };
            let can = stage != open && setup.can_open(stage);
            row.push(pill(&self.store, stage, at + 1, state, can, p).into_any_element());
        }
        div()
            .id("setup-pills")
            .role(Role::List)
            .aria_label("The setup's stages")
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .gap(px(6.))
            .children(row)
            .test_support()
    }
}

/// One stage's pill: its number (a check once done) and its name; a button when it `can` open.
fn pill(
    store: &Entity<Store>,
    stage: Stage,
    number: usize,
    standing: Pill,
    can: bool,
    p: &Pal,
) -> impl IntoElement {
    let mark = div()
        .size(px(18.))
        .flex_none()
        .rounded_full()
        .flex()
        .items_center()
        .justify_center()
        .text_size(px(10.5))
        .font_weight(FontWeight::BOLD);
    let mark: Div = match standing {
        Pill::Open => mark
            .bg(p.accent)
            .text_color(p.on_accent)
            .child(number.to_string()),
        Pill::Done => mark.bg(p.success.opacity(0.13)).child(
            Icon::new(IconName::Check)
                .size(px(11.))
                .text_color(p.success),
        ),
        Pill::Ahead => mark
            .bg(p.track)
            .text_color(p.faint)
            .child(number.to_string()),
    };
    let store = store.clone();
    div()
        .id(ElementId::Name(
            format!("setup-pill-{}", stage.name().to_lowercase()).into(),
        ))
        .role(Role::ListItem)
        .aria_label(a11y::line(&[
            stage.name(),
            match standing {
                Pill::Open => "now",
                Pill::Done => "done",
                Pill::Ahead => "",
            },
        ]))
        .flex()
        .items_center()
        .gap(px(7.))
        .h(px(30.))
        .pl(px(8.))
        .pr(px(13.))
        .rounded_full()
        .border_1()
        .text_size(px(12.5))
        .font_weight(FontWeight::SEMIBOLD)
        .map(|d| match standing {
            Pill::Open => d.border_color(p.accent).bg(wash(p)).text_color(p.text),
            Pill::Done => d.border_color(p.outline).text_color(p.muted),
            Pill::Ahead => d.border_color(p.outline).text_color(p.faint),
        })
        .when(can, |d| {
            d.cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .on_click(move |_, _, cx| {
                    store.update(cx, |store, cx| store.open_setup(stage.step(), cx));
                })
        })
        .child(mark)
        .child(stage.name())
        .test_support()
}
