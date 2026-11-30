//! Pinned task bar shown at the top of a Slack-style task thread: live plan progress bar,
//! tickable plan checklist steps, changed-file / artifact chips, and an inline Stop button while
//! its worker or runner session runs.

use emberhut_api::ids::TaskId;
use emberhut_api::task_plan::StepState;
use emberhut_api::task_thread::ThreadMeta;
use emberhut_api::tasks::Artifact;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{Div, ElementId, FontWeight, Stateful, div, px};

use super::ChatView;
use crate::config::ServerUrl;
use crate::store::Store;
use crate::store::files::RemoteFile;
use crate::store::tasks::pages::PageStatus;
use crate::store::tasks::plan::{self, Item};
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::tasks::marks::glyph;
use crate::ui::tasks::plan_marks;
use crate::ui::viewer::OpenInViewer;

/// Whether the pinned plan checklist in a task thread bar is expanded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PlanFold {
    Open,
    Closed,
}

impl PlanFold {
    pub(super) fn is_open(self) -> bool {
        self == Self::Open
    }

    pub(super) fn toggled(self) -> Self {
        match self {
            Self::Open => Self::Closed,
            Self::Closed => Self::Open,
        }
    }
}

impl ChatView {
    /// Pinned plan + artifacts + stop strip over a task thread (`None` in ordinary rooms).
    pub(super) fn thread_bar(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Option<Div> {
        let meta = self.store.read(cx).thread_meta()?.clone();
        Some(self.build_thread_bar(&meta, p, cx))
    }

    fn build_thread_bar(&self, meta: &ThreadMeta, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let (summary_text, bar, steps, files) = {
            let store = self.store.read(cx);
            let page = match store.tasks().page_status(meta.task) {
                PageStatus::Ready(page) => Some(page),
                _ => None,
            };
            let task = store.task_of(meta.task).or_else(|| page.map(|p| &p.task));
            let full_plan = page.and_then(|page| page.plan.as_ref());
            let summary = full_plan
                .map(|plan| &plan.summary)
                .or_else(|| task.and_then(|t| t.plan.as_ref()));
            let artifacts: &[Artifact] = task.map_or(&[], |t| t.artifacts.as_slice());

            let summary_text = full_plan.map_or_else(
                || {
                    summary.map_or_else(
                        || "Plan loading\u{2026}".to_owned(),
                        |s| format!("{} of {} done", s.done.min(s.total), s.total),
                    )
                },
                plan::summary_line,
            );
            let bar = full_plan
                .and_then(plan::bar_of_plan)
                .or_else(|| summary.and_then(|s| plan::bar_of_summary(s, false)));
            let steps = self
                .thread_plan
                .is_open()
                .then_some(full_plan)
                .flatten()
                .filter(|plan| !plan.steps.is_empty())
                .map(|plan| render_steps(plan, p));
            let files = (!artifacts.is_empty()).then(|| render_artifacts(artifacts, p));
            (summary_text, bar, steps, files)
        };

        let header = thread_bar_header(
            meta.task,
            meta.running,
            self.thread_plan.is_open(),
            &summary_text,
            p,
            cx,
        );

        div()
            .debug_selector(|| format!("thread-bar-{}", meta.room))
            .flex()
            .flex_col()
            .gap(px(6.))
            .px(px(20.))
            .py(px(8.))
            .border_b_1()
            .border_color(p.border)
            .bg(p.card)
            .child(header)
            .children(bar.map(|b| plan_marks::bar(p, &b, 4.)))
            .children(steps)
            .children(files)
    }
}

fn thread_bar_header(
    task: TaskId,
    running: bool,
    open: bool,
    summary_text: &str,
    p: &Pal,
    cx: &mut Context<'_, ChatView>,
) -> Div {
    let mut row = div().flex().items_center().gap(px(8.)).child(
        div()
            .id(ElementId::Name(format!("thread-plan-toggle-{task}").into()))
            .button_named(if open {
                "Collapse plan steps"
            } else {
                "Expand plan steps"
            })
            .flex()
            .items_center()
            .gap(px(6.))
            .flex_1()
            .min_w_0()
            .cursor_pointer()
            .child(glyph(
                if open {
                    IconName::ChevronDown
                } else {
                    IconName::ChevronRight
                },
                p.muted,
                12.,
            ))
            .child(
                div()
                    .truncate()
                    .text_size(px(12.5))
                    .font_weight(FontWeight::MEDIUM)
                    .child(summary_text.to_owned()),
            )
            .on_click(cx.listener(|this, _, _, cx| {
                this.thread_plan = this.thread_plan.toggled();
                cx.notify();
            })),
    );
    if running {
        row = row.child(
            Button::new("thread-stop")
                .label("Stop")
                .xsmall()
                .danger()
                .tooltip("Stop the current turn")
                .on_click(cx.listener(|this, _, _, cx| {
                    this.store.update(cx, Store::interrupt);
                })),
        );
    }
    row
}

fn render_steps(plan: &emberhut_api::task_plan::Plan, p: &Pal) -> Div {
    let items = plan::checklist(plan, true, true);
    let mut list = div().flex().flex_col().gap(px(3.)).pt(px(2.));
    for item in items {
        let Item::Step(row) = item else {
            continue;
        };
        let step = row.step;
        let color = match step.state {
            StepState::Done => p.muted,
            StepState::Skipped => p.faint,
            StepState::Blocked => p.danger,
            _ => p.text,
        };
        list = list.child(
            div()
                .flex()
                .items_center()
                .gap(px(7.))
                .when(row.nested, |d| d.pl(px(18.)))
                .child(step_tick(
                    p,
                    &step.state,
                    if row.nested { 13. } else { 15. },
                ))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(12.5))
                        .text_color(color)
                        .when(step.state == StepState::Skipped, Styled::line_through)
                        .when(row.current && step.state == StepState::Doing, |d| {
                            d.font_weight(FontWeight::SEMIBOLD)
                        })
                        .child(step.title.clone()),
                ),
        );
    }
    list
}

fn step_tick(p: &Pal, state: &StepState, size: f32) -> Div {
    let ring = div()
        .size(px(size))
        .flex_none()
        .rounded_full()
        .flex()
        .items_center()
        .justify_center();
    match state {
        StepState::Done => ring
            .bg(p.success)
            .child(glyph(IconName::Check, p.surface, size * 0.62)),
        StepState::Doing => ring
            .border_2()
            .border_color(p.warn)
            .child(div().size(px(size * 0.42)).rounded_full().bg(p.warn)),
        StepState::Blocked => ring
            .border_2()
            .border_color(p.danger)
            .text_size(px(size * 0.6))
            .font_weight(FontWeight::EXTRA_BOLD)
            .text_color(p.danger)
            .child("!"),
        StepState::Skipped => ring
            .border_1()
            .border_dashed()
            .border_color(p.faint)
            .child(glyph(IconName::Minus, p.faint, size * 0.6)),
        _ => ring.border_1().border_color(p.muted),
    }
}

fn render_artifacts(artifacts: &[Artifact], p: &Pal) -> Div {
    let chips: Vec<Stateful<Div>> = artifacts
        .iter()
        .enumerate()
        .take(6)
        .map(|(i, artifact)| {
            let can_open = ServerUrl::is_path(&artifact.url);
            let file = RemoteFile::new(artifact.url.clone(), artifact.name.clone());
            div()
                .id(ElementId::Name(format!("thread-artifact-{i}").into()))
                .flex()
                .items_center()
                .gap(px(4.))
                .px(px(8.))
                .py(px(3.))
                .rounded(px(6.))
                .border_1()
                .border_color(p.border)
                .bg(p.surface)
                .text_size(px(11.5))
                .text_color(if can_open { p.accent } else { p.muted })
                .when(can_open, |d| {
                    d.cursor_pointer()
                        .hover(|d| d.bg(p.hover))
                        .on_click(move |_, window, cx| {
                            window
                                .dispatch_action(Box::new(OpenInViewer { file: file.clone() }), cx);
                        })
                })
                .child(glyph(IconName::File, p.muted, 11.))
                .child(artifact.name.clone())
        })
        .collect();
    div().flex().flex_wrap().gap(px(6.)).children(chips)
}
