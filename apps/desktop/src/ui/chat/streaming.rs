//! In-list streaming turn slot: Claude Code-style working header, collapsible live thinking
//! excerpt, and the progressively revealed assistant reply bubble.

use std::rc::Rc;
use std::time::Duration;

use emberhut_api::ids::MessageId;
use gpui_kit::TestSupportExt as _;
use gpui_kit::component::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, ClickEvent, Div, Entity, Window, div, px,
    relative,
};

use super::working;
use crate::prose::parsed::Parsed;
use crate::store::Store;
use crate::ui::palette::Pal;
use crate::ui::prose::{self, Place};
use crate::ui::widgets::icon;

/// Inputs needed to render the in-list live turn row.
pub(super) struct StreamingSlot<'a> {
    pub(super) working: Option<working::Working>,
    pub(super) trail: working::Trail,
    pub(super) thinking: &'a str,
    pub(super) thinking_heading: Option<&'a str>,
    pub(super) thinking_open: bool,
    pub(super) parsed: Option<&'a Rc<Parsed>>,
    pub(super) text_width: f32,
    pub(super) active_cursor: bool,
    pub(super) still: bool,
}

/// Renders the live turn row inside the chat list (working header, thinking excerpt, live bubble).
pub(super) fn view(
    slot: StreamingSlot<'_>,
    store: &Entity<Store>,
    p: &Pal,
    cx: &App,
    on_toggle_trail: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_toggle_thinking: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let mut column = div()
        .flex()
        .flex_col()
        .gap(px(8.))
        .w_full()
        .min_w_0()
        .max_w(px(880.))
        .px(px(28.))
        .py(px(6.));

    if let Some(work) = slot.working {
        column = column.child(working::view(
            work,
            slot.trail,
            slot.still,
            p,
            cx,
            on_toggle_trail,
        ));
    }

    if !slot.thinking.is_empty() {
        column = column.child(thinking_section(
            slot.thinking,
            slot.thinking_heading,
            slot.thinking_open,
            slot.still,
            p,
            on_toggle_thinking,
        ));
    }

    if let Some(parsed) = slot.parsed {
        let place = Place {
            message: MessageId::new(0),
            width: slot.text_width,
            copied: None,
            on_copy: Rc::new(|_, _, _| {}),
            whole: false,
            on_show_all: Rc::new(|_, _| {}),
        };
        let bubble = div()
            .id("streaming-bubble")
            .flex()
            .flex_col()
            .min_w_0()
            .gap(px(6.))
            .rounded(px(17.))
            .text_size(px(14.))
            .max_w(relative(0.82))
            .px(px(14.))
            .py(px(9.))
            .bg(p.theirs)
            .line_height(px(21.))
            .child(prose::answer(parsed, &place, store, p, cx))
            .when(slot.active_cursor && !slot.still, |d| {
                d.child(div().flex().items_center().pt(px(2.)).child(cursor_dot(p)))
            })
            .test_support();
        let row = div().w_full().min_w_0().flex().items_start().child(bubble);
        column = column.child(if slot.still {
            row.into_any_element()
        } else {
            row.with_animation(
                "streaming-bubble-enter",
                Animation::new(Duration::from_millis(160)),
                |el, t| el.opacity(0.4 + 0.6 * t),
            )
            .into_any_element()
        });
    }

    div().w_full().flex().justify_center().child(column)
}

fn thinking_section(
    thinking: &str,
    heading: Option<&str>,
    open: bool,
    still: bool,
    p: &Pal,
    on_toggle: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let title = heading.unwrap_or("Thinking");
    let header = div()
        .id("working-thinking")
        .flex()
        .items_center()
        .w_full()
        .min_w_0()
        .gap(px(5.))
        .px(px(4.))
        .cursor_pointer()
        .text_size(px(12.))
        .text_color(p.faint)
        .hover(|d| d.text_color(p.muted))
        .child(div().flex_none().child(icon(
            if open {
                IconName::ChevronDown
            } else {
                IconName::ChevronRight
            },
            p.faint,
            11.,
        )))
        .child(div().min_w_0().truncate().child(title.to_owned()))
        .on_click(on_toggle)
        .test_support();

    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .w_full()
        .min_w_0()
        .child(header)
        .when(open, |d| {
            let excerpt = div()
                .id("working-thinking-body")
                .min_w_0()
                .overflow_hidden()
                .ml(px(8.))
                .pl(px(10.))
                .pr(px(8.))
                .py(px(6.))
                .border_l_2()
                .border_color(p.border)
                .text_size(px(12.5))
                .line_height(px(18.))
                .text_color(p.muted)
                .max_w(relative(0.82))
                .child(thinking.to_owned())
                .test_support();
            if still {
                d.child(excerpt)
            } else {
                d.child(excerpt.with_animation(
                    "thinking-excerpt-open",
                    Animation::new(Duration::from_millis(160)),
                    Styled::opacity,
                ))
            }
        })
}

fn cursor_dot(p: &Pal) -> AnyElement {
    div()
        .size(px(6.))
        .rounded_full()
        .bg(p.accent)
        .with_animation(
            "streaming-cursor-dot",
            Animation::new(Duration::from_millis(900)).repeat(),
            |dot, t| {
                let wave = (t * std::f32::consts::TAU).sin().mul_add(0.5, 0.5);
                dot.opacity(wave.mul_add(0.65, 0.35))
            },
        )
        .into_any_element()
}
