//! The assistant's step while it works, under the chat: one calm line (a spinner and the step),
//! with `· 3 steps` beside it once the turn has a trail; a click on that opens the trail under
//! the line, a muted step a row (✓ done, a pulsing dot while it runs, ! failed), and closes it.

use std::time::Duration;

use emberhut_api::live::{LiveStep, LiveStepStatus, StepDetail};
use emberhut_api::time::Timestamp;
use gpui_kit::TestSupportExt as _;
use gpui_kit::component::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{Animation, AnimationExt as _, AnyElement, App, ClickEvent, Div, Window, div, px};

use crate::ui::a11y::{self, Accessible as _};
use crate::ui::palette::Pal;
use crate::ui::sessions::spark;
use crate::ui::widgets::icon;

/// Whether the working line's trail is open: closed until a click opens it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Trail {
    /// Only the line, and the count beside it.
    Closed,
    /// The trail under the line.
    Open,
}

impl Trail {
    /// The other way.
    pub(super) const fn toggled(self) -> Self {
        match self {
            Self::Closed => Self::Open,
            Self::Open => Self::Closed,
        }
    }
}

/// What the working line shows: its step, what a screen reader hears, and the turn's trail.
pub(super) struct Working {
    /// The step, one line.
    pub(super) line: String,
    /// Monotonic sequence bumped when `line` changes, for smooth crossfade keys.
    pub(super) doing_seq: u64,
    /// Formatted elapsed duration for the running turn (`12s`, `1m 04s`), if started.
    pub(super) elapsed: Option<String>,
    /// What a screen reader hears.
    pub(super) spoken: String,
    /// The turn's steps so far, oldest first.
    pub(super) steps: Vec<LiveStep>,
}

/// Formats elapsed seconds from `started_at` to `now` (`12s`, `1m 04s`).
pub(super) fn format_elapsed(
    started_at: Option<&Timestamp>,
    now: jiff::Timestamp,
) -> Option<String> {
    let started: jiff::Timestamp = started_at?.as_str().parse().ok()?;
    let secs = now.as_second().saturating_sub(started.as_second()).max(0);
    if secs < 60 {
        Some(format!("{secs}s"))
    } else {
        Some(format!("{}m {:02}s", secs / 60, secs % 60))
    }
}

/// The working line, and its trail under it when `trail` is open; `toggle` opens or closes it.
/// `still`: Reduce motion is on.
pub(super) fn view(
    working: Working,
    trail: Trail,
    still: bool,
    p: &Pal,
    cx: &App,
    toggle: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let Working {
        line,
        doing_seq,
        elapsed,
        spoken,
        steps,
    } = working;
    let count = trail_count(&steps);
    let open = trail == Trail::Open;
    let label_el: AnyElement = if still {
        div().min_w_0().truncate().child(line).into_any_element()
    } else {
        div()
            .id(("working-label", doing_seq))
            .min_w_0()
            .truncate()
            .child(spark::shimmer(("working-shimmer", doing_seq), line, cx))
            .with_animation(
                ("working-label-fade", doing_seq),
                Animation::new(Duration::from_millis(160)),
                |el, t| el.opacity(0.35 + 0.65 * t),
            )
            .into_any_element()
    };
    let row = div()
        .flex()
        .items_center()
        .gap(px(8.))
        .w_full()
        .min_w_0()
        .child(spark::spark(p.accent, 14., cx))
        .child(
            div()
                .id("working-line")
                .announced(spoken)
                .min_w_0()
                .truncate()
                .child(label_el)
                // Seen by the headless tests (a no-op outside them).
                .test_support(),
        )
        .children(elapsed.map(|elapsed| {
            div()
                .flex_none()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(elapsed)
        }))
        .children(count.map(|count| {
            div()
                .id("working-steps")
                .button_named(a11y::trail_toggle(count, open))
                .flex_none()
                .flex()
                .items_center()
                .gap(px(2.))
                .cursor_pointer()
                .text_color(p.faint)
                .hover(|d| d.text_color(p.muted))
                .child(format!("· {}", steps_word(count)))
                .child(icon(
                    if open {
                        IconName::ChevronDown
                    } else {
                        IconName::ChevronRight
                    },
                    p.faint,
                    11.,
                ))
                .on_click(toggle)
                .test_support()
        }));
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .w_full()
        .min_w_0()
        .px(px(4.))
        .text_size(px(12.5))
        .text_color(p.muted)
        .child(row)
        .when(open && count.is_some(), |d| {
            let trail = trail_view(&steps, still, p);
            if still {
                d.child(trail)
            } else {
                d.child(trail.with_animation(
                    "working-trail-open",
                    Animation::new(Duration::from_millis(160)),
                    Styled::opacity,
                ))
            }
        })
}

/// How many steps the line counts, once the turn has one that ended (a single running step is
/// the line itself).
fn trail_count(steps: &[LiveStep]) -> Option<usize> {
    steps
        .iter()
        .any(|step| step.status != LiveStepStatus::Running)
        .then_some(steps.len())
}

/// "1 step", "3 steps".
fn steps_word(count: usize) -> String {
    if count == 1 {
        "1 step".to_owned()
    } else {
        format!("{count} steps")
    }
}

/// Short subline describing a live step's command or touched files, if any.
pub(super) fn step_subline(detail: &StepDetail) -> Option<String> {
    if let Some(cmd) = detail
        .command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(match detail.exit {
            Some(code) => format!("{cmd} (exit {code})"),
            None => cmd.to_owned(),
        });
    }
    if !detail.files.is_empty() {
        let mut parts: Vec<String> = detail
            .files
            .iter()
            .take(2)
            .map(|f| {
                if f.edited && (f.added > 0 || f.removed > 0) {
                    format!("{} +{} \u{2212}{}", f.path, f.added, f.removed)
                } else {
                    f.path.clone()
                }
            })
            .collect();
        if detail.files.len() > 2 {
            parts.push(format!("+{} more", detail.files.len() - 2));
        }
        return Some(parts.join(", "));
    }
    detail
        .output
        .as_deref()
        .and_then(|out| out.lines().map(str::trim).find(|l| !l.is_empty()))
        .map(|line| {
            let mut clipped: String = line.chars().take(80).collect();
            if line.chars().count() > 80 {
                clipped.push('…');
            }
            clipped
        })
}

/// The trail: a muted row per step, under the line.
fn trail_view(steps: &[LiveStep], still: bool, p: &Pal) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(3.))
        .w_full()
        .min_w_0()
        .pl(px(22.))
        .text_size(px(12.))
        .children(steps.iter().enumerate().map(|(at, step)| {
            let (mark, color) = match step.status {
                LiveStepStatus::Done => (done_mark(p), p.faint),
                LiveStepStatus::Failed => (failed_mark(p), p.muted),
                _ => (running_mark(at, still, p), p.muted),
            };
            let subline = step.detail.as_ref().and_then(step_subline);
            div()
                .id(("working-step", at))
                .read_as(gpui_kit::Role::ListItem, a11y::live_step(step))
                .flex()
                .items_start()
                .gap(px(7.))
                .w_full()
                .min_w_0()
                .text_color(color)
                .child(
                    div()
                        .w(px(12.))
                        .pt(px(3.))
                        .flex_none()
                        .flex()
                        .justify_center()
                        .child(mark),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .flex_1()
                        .min_w_0()
                        .overflow_hidden()
                        .child(div().min_w_0().truncate().child(step.label.clone()))
                        .when_some(subline, |d, sub| {
                            d.child(
                                div()
                                    .min_w_0()
                                    .truncate()
                                    .text_size(px(11.))
                                    .text_color(p.faint)
                                    .child(sub),
                            )
                        }),
                )
                .test_support()
        }))
}

fn done_mark(p: &Pal) -> AnyElement {
    icon(IconName::Check, p.faint, 11.).into_any_element()
}

fn failed_mark(p: &Pal) -> AnyElement {
    div()
        .text_size(px(11.))
        .text_color(p.danger)
        .child("!")
        .into_any_element()
}

/// A small dot in the ember's colour, gently pulsing (still under Reduce motion).
fn running_mark(at: usize, still: bool, p: &Pal) -> AnyElement {
    let dot = div().size(px(6.)).rounded_full().bg(p.accent);
    if still {
        return dot.into_any_element();
    }
    dot.with_animation(
        ("working-pulse", at),
        Animation::new(Duration::from_millis(1400)).repeat(),
        |dot, t| {
            let wave = (t * std::f32::consts::TAU).sin().mul_add(0.5, 0.5);
            dot.opacity(wave.mul_add(0.6, 0.4))
        },
    )
    .into_any_element()
}

#[cfg(test)]
mod tests {
    use emberhut_api::live::LiveStepKind;

    use super::*;

    fn step(status: LiveStepStatus) -> LiveStep {
        LiveStep {
            id: "a".to_owned(),
            kind: LiveStepKind::Tool,
            label: "Reading main.rs".to_owned(),
            status,
            detail: None,
        }
    }

    #[test]
    fn the_count_shows_once_a_step_has_ended() {
        assert_eq!(trail_count(&[]), None);
        assert_eq!(trail_count(&[step(LiveStepStatus::Running)]), None);
        assert_eq!(
            trail_count(&[step(LiveStepStatus::Done), step(LiveStepStatus::Running)]),
            Some(2)
        );
        assert_eq!(trail_count(&[step(LiveStepStatus::Failed)]), Some(1));
        assert_eq!(steps_word(1), "1 step");
        assert_eq!(steps_word(3), "3 steps");
    }

    #[test]
    fn step_subline_summarizes_commands_and_files() {
        let cmd = StepDetail {
            command: Some("cargo test -p emberhut-api".to_owned()),
            exit: Some(0),
            ..StepDetail::default()
        };
        assert_eq!(
            step_subline(&cmd).as_deref(),
            Some("cargo test -p emberhut-api (exit 0)")
        );

        let files = StepDetail {
            files: vec![
                emberhut_api::live::TouchedFile {
                    path: "src/main.rs".to_owned(),
                    edited: true,
                    added: 5,
                    removed: 2,
                },
                emberhut_api::live::TouchedFile {
                    path: "src/lib.rs".to_owned(),
                    edited: false,
                    added: 0,
                    removed: 0,
                },
            ],
            ..StepDetail::default()
        };
        assert_eq!(
            step_subline(&files).as_deref(),
            Some("src/main.rs +5 \u{2212}2, src/lib.rs")
        );
    }
}
