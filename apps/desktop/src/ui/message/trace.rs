//! Collapsible inline tool trace rendered underneath an assistant's answer when its turn
//! recorded tool/thinking/subagent steps (`ChatMessage.trace` + lazy `GET /api/messages/{id}/trace`).

use std::rc::Rc;
use std::time::Duration;

use emberhut_api::ids::MessageId;
use emberhut_api::live::{LiveStep, LiveStepStatus, StepDetail, TouchedFile};
use emberhut_api::trace::{MessageTrace, TraceSummary};
use gpui_kit::TestSupportExt as _;
use gpui_kit::component::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, Div, ElementId, FontWeight, Stateful, Window,
    div, px, relative,
};

use crate::store::traces::TraceState;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::widgets::icon;

/// Type alias for toggling a message's trace card.
pub(crate) type OnToggleTrace = Rc<dyn Fn(&mut Window, &mut App)>;

const MAX_DIFF_LINES: usize = 80;
const MAX_OUTPUT_LINES: usize = 24;

/// Classifies one line of a unified diff for syntax coloring.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DiffLineKind {
    Add,
    Remove,
    Meta,
    Context,
}

#[must_use]
pub(crate) fn classify_diff_line(line: &str) -> DiffLineKind {
    if line.starts_with("+++") || line.starts_with("---") || line.starts_with("@@") {
        DiffLineKind::Meta
    } else if line.starts_with('+') {
        DiffLineKind::Add
    } else if line.starts_with('-') {
        DiffLineKind::Remove
    } else {
        DiffLineKind::Context
    }
}

/// Renders the collapsed toggle bar (`▸ N steps · M files changed +X −Y · K commands`) and,
/// when `open`, the expanded trace card fetched for `id`.
pub(crate) fn section(
    id: MessageId,
    summary: TraceSummary,
    open: bool,
    still: bool,
    state: Option<&TraceState>,
    on_toggle: OnToggleTrace,
    p: &Pal,
) -> Div {
    let summary_text = summary.line();
    let toggle = div()
        .id(ElementId::Name(format!("trace-toggle-{id}").into()))
        .debug_selector(move || format!("trace-toggle-{id}"))
        .button_named(format!(
            "{summary_text}, {}",
            if open {
                "collapse trace"
            } else {
                "expand trace"
            }
        ))
        .flex()
        .items_center()
        .gap(px(5.))
        .max_w_full()
        .min_w_0()
        .px(px(8.))
        .py(px(3.))
        .rounded(px(8.))
        .cursor_pointer()
        .text_size(px(12.))
        .text_color(p.muted)
        .hover(|d| d.bg(p.hover))
        .child(div().flex_none().flex().items_center().child(icon(
            if open {
                IconName::ChevronDown
            } else {
                IconName::ChevronRight
            },
            p.faint,
            11.,
        )))
        .child(div().min_w_0().truncate().child(summary_text))
        .on_click(move |_, window, cx| on_toggle(window, cx))
        .test_support();

    div()
        .flex()
        .flex_col()
        .items_start()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .max_w(relative(0.86))
        .child(toggle)
        .when(open, |d| d.child(expanded_card(id, state, still, p)))
}

fn expanded_card(id: MessageId, state: Option<&TraceState>, still: bool, p: &Pal) -> AnyElement {
    let card = div()
        .id(ElementId::Name(format!("trace-body-{id}").into()))
        .debug_selector(move || format!("trace-body-{id}"))
        .flex()
        .flex_col()
        .gap(px(8.))
        .w_full()
        .min_w_0()
        .max_w_full()
        .overflow_hidden()
        .p(px(12.))
        .rounded(px(12.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .text_size(px(12.));

    let populated = match state {
        None | Some(TraceState::Loading) => card.child(
            div()
                .w_full()
                .min_w_0()
                .overflow_hidden()
                .text_color(p.muted)
                .child("Loading step details…"),
        ),
        Some(TraceState::Failed(msg)) => card.child(
            div()
                .w_full()
                .min_w_0()
                .overflow_hidden()
                .text_color(p.danger)
                .child(msg.clone()),
        ),
        Some(TraceState::Loaded(trace)) => trace_rows(id, card, trace, p),
    };
    let card = populated.test_support();
    if still {
        card.into_any_element()
    } else {
        card.with_animation(
            ElementId::Name(format!("trace-open-{id}").into()),
            Animation::new(Duration::from_millis(180)),
            Styled::opacity,
        )
        .into_any_element()
    }
}

fn trace_rows(id: MessageId, card: Stateful<Div>, trace: &MessageTrace, p: &Pal) -> Stateful<Div> {
    card.children(
        trace
            .steps
            .iter()
            .enumerate()
            .map(|(step_ix, step)| step_row(id, step_ix, step, p)),
    )
    .when(trace.cut, |d| {
        let note = if let Some(session) = &trace.session {
            format!(
                "Some details were trimmed to fit. Full transcript stays on the hut ({session})."
            )
        } else {
            "Some details were trimmed to fit.".to_owned()
        };
        d.child(
            div()
                .w_full()
                .min_w_0()
                .overflow_hidden()
                .text_size(px(11.))
                .text_color(p.faint)
                .child(note),
        )
    })
}

fn step_row(id: MessageId, step_ix: usize, step: &LiveStep, p: &Pal) -> Div {
    let mark = match step.status {
        LiveStepStatus::Done => icon(IconName::Check, p.success, 11.).into_any_element(),
        LiveStepStatus::Failed => div()
            .text_size(px(11.))
            .font_weight(FontWeight::BOLD)
            .text_color(p.danger)
            .child("!")
            .into_any_element(),
        _ => div()
            .size(px(6.))
            .rounded_full()
            .bg(p.accent)
            .into_any_element(),
    };

    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .w_full()
        .min_w_0()
        .child(
            div()
                .flex()
                .items_start()
                .w_full()
                .min_w_0()
                .gap(px(6.))
                .child(
                    div()
                        .w(px(12.))
                        .h(px(16.))
                        .flex_none()
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(mark),
                )
                .child(
                    div()
                        .debug_selector(move || format!("trace-{id}-step-{step_ix}-label"))
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .text_color(p.text)
                        .font_weight(FontWeight::MEDIUM)
                        .child(step.label.clone()),
                ),
        )
        .when_some(step.detail.as_ref(), |d, detail| {
            d.child(step_detail_view(id, step_ix, detail, p))
        })
}

fn step_detail_view(id: MessageId, step_ix: usize, detail: &StepDetail, p: &Pal) -> Div {
    let mut box_div = div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .pl(px(18.))
        .w_full()
        .min_w_0();
    if let Some(cmd) = &detail.command {
        box_div = box_div.child(command_row(id, step_ix, cmd, detail.exit, p));
    }
    if !detail.files.is_empty() {
        box_div = box_div.children(
            detail
                .files
                .iter()
                .enumerate()
                .map(|(file_ix, file)| file_row(id, step_ix, file_ix, file, p)),
        );
    }
    if let Some(diff) = &detail.diff
        && !diff.trim().is_empty()
    {
        box_div = box_div.child(diff_block(id, step_ix, diff, p));
    }
    if let Some(output) = &detail.output
        && !output.trim().is_empty()
    {
        box_div = box_div.child(output_block(id, step_ix, output, p));
    }
    box_div
}

fn command_row(id: MessageId, step_ix: usize, cmd: &str, exit: Option<i32>, p: &Pal) -> Div {
    div()
        .flex()
        .items_center()
        .flex_wrap()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .child(
            div()
                .debug_selector(move || format!("trace-{id}-step-{step_ix}-cmd"))
                .min_w_0()
                .max_w_full()
                .overflow_hidden()
                .px(px(6.))
                .py(px(2.))
                .rounded(px(6.))
                .bg(p.surface)
                .font_family("monospace")
                .text_size(px(11.))
                .text_color(p.muted)
                .child(format!("$ {cmd}")),
        )
        .when_some(exit, |d, code| {
            let color = if code == 0 { p.success } else { p.danger };
            d.child(
                div()
                    .debug_selector(move || format!("trace-{id}-step-{step_ix}-exit"))
                    .flex_none()
                    .whitespace_nowrap()
                    .px(px(5.))
                    .py(px(1.))
                    .rounded(px(6.))
                    .border_1()
                    .border_color(color)
                    .text_size(px(10.5))
                    .text_color(color)
                    .child(format!("exit {code}")),
            )
        })
}

fn file_row(id: MessageId, step_ix: usize, file_ix: usize, file: &TouchedFile, p: &Pal) -> Div {
    let stats = if file.edited && (file.added > 0 || file.removed > 0) {
        format!("(+{} \u{2212}{})", file.added, file.removed)
    } else if file.edited {
        "(edited)".to_owned()
    } else {
        "(read)".to_owned()
    };
    div()
        .flex()
        .items_center()
        .gap(px(4.))
        .w_full()
        .min_w_0()
        .overflow_hidden()
        .text_size(px(11.5))
        .child(
            div()
                .debug_selector(move || format!("trace-{id}-step-{step_ix}-file-{file_ix}"))
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis_middle()
                .font_family("monospace")
                .text_color(p.muted)
                .child(file.path.clone()),
        )
        .child(
            div()
                .debug_selector(move || format!("trace-{id}-step-{step_ix}-file-stats-{file_ix}"))
                .flex_none()
                .whitespace_nowrap()
                .text_color(p.faint)
                .child(stats),
        )
}

fn diff_block(id: MessageId, step_ix: usize, diff: &str, p: &Pal) -> Div {
    let lines: Vec<&str> = diff.lines().take(MAX_DIFF_LINES).collect();
    let more = diff.lines().count() > MAX_DIFF_LINES;
    div()
        .debug_selector(move || format!("trace-{id}-step-{step_ix}-diff"))
        .flex()
        .flex_col()
        .w_full()
        .min_w_0()
        .max_w_full()
        .overflow_hidden()
        .p(px(6.))
        .rounded(px(8.))
        .bg(p.surface)
        .font_family("monospace")
        .text_size(px(11.))
        .children(lines.into_iter().map(|line| {
            let color = match classify_diff_line(line) {
                DiffLineKind::Add => p.success,
                DiffLineKind::Remove => p.danger,
                DiffLineKind::Meta => p.info,
                DiffLineKind::Context => p.muted,
            };
            div()
                .w_full()
                .min_w_0()
                .overflow_hidden()
                .text_color(color)
                .child(line.to_owned())
        }))
        .when(more, |d| {
            d.child(
                div()
                    .w_full()
                    .min_w_0()
                    .text_color(p.faint)
                    .child("… diff truncated …"),
            )
        })
}

fn output_block(id: MessageId, step_ix: usize, output: &str, p: &Pal) -> Div {
    let lines: Vec<&str> = output.lines().take(MAX_OUTPUT_LINES).collect();
    let trimmed = lines.join("\n");
    div()
        .debug_selector(move || format!("trace-{id}-step-{step_ix}-output"))
        .w_full()
        .min_w_0()
        .max_w_full()
        .overflow_hidden()
        .p(px(6.))
        .rounded(px(8.))
        .bg(p.surface)
        .font_family("monospace")
        .text_size(px(11.))
        .text_color(p.muted)
        .child(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_unified_diff_lines() {
        assert_eq!(classify_diff_line("+++ b/src/lib.rs"), DiffLineKind::Meta);
        assert_eq!(classify_diff_line("--- a/src/lib.rs"), DiffLineKind::Meta);
        assert_eq!(classify_diff_line("@@ -1,3 +1,4 @@"), DiffLineKind::Meta);
        assert_eq!(classify_diff_line("+let x = 1;"), DiffLineKind::Add);
        assert_eq!(classify_diff_line("-let x = 0;"), DiffLineKind::Remove);
        assert_eq!(classify_diff_line(" fn main() {}"), DiffLineKind::Context);
    }
}
