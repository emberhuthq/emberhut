//! Chronicle Spine for a live turn: one calm header (Living Ember Mark, deduplicated status or
//! thinking heading, elapsed timer, and a single disclosure pill), adaptive subagent branch
//! cards, and an expandable spine containing thinking notes and purposeful grouped work rows.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use emberhut_api::live::{
    LiveActivityGroup, LiveGroupKind, LiveStep, LiveStepKind, LiveStepStatus, LiveSubagent,
    LiveSubagentStatus, StepDetail, TouchedFile,
};
use emberhut_api::time::Timestamp;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, ClickEvent, Div, FontWeight, Window, div, px,
};

use crate::ui::a11y::{self, Accessible as _};
use crate::ui::palette::Pal;
use crate::ui::sessions::spark;
use crate::ui::tasks::marks::glyph;

/// Whether the Chronicle Spine's detail drawer is open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Trail {
    /// Only the header (and any active subagent cards).
    Closed,
    /// The spine drawer below the header with thinking notes and grouped work steps.
    Open,
}

impl Trail {
    /// Returns the toggled state.
    pub(super) const fn toggled(self) -> Self {
        match self {
            Self::Closed => Self::Open,
            Self::Open => Self::Closed,
        }
    }
}

/// Callback invoked when the user toggles a live subagent card by its call id.
pub(super) type ToggleSubagent = Rc<dyn Fn(&str, &mut Window, &mut App)>;

/// All live-turn Chronicle Spine inputs rendered inside the streaming slot.
pub(super) struct Working {
    /// Current raw status line (`doing`), if any.
    pub(super) line: String,
    /// Monotonic sequence bumped when `doing` changes, for smooth crossfade keys.
    pub(super) doing_seq: u64,
    /// Whether the Chronicle Spine detail drawer is expanded.
    pub(super) trail: Trail,
    /// Formatted elapsed duration (`12s`, `1m 04s`), if started.
    pub(super) elapsed: Option<String>,
    /// Accessible announcement for the header status.
    pub(super) spoken: String,
    /// Raw live steps (oldest first).
    pub(super) steps: Vec<LiveStep>,
    /// Server-grouped work activity summaries (empty when connected to legacy streams).
    pub(super) groups: Vec<LiveActivityGroup>,
    /// Active and completed subagents in this turn.
    pub(super) subagents: Vec<LiveSubagent>,
    /// Masked thinking summary text.
    pub(super) thinking: String,
    /// Extracted thinking heading, if any.
    pub(super) thinking_heading: Option<String>,
    /// Current clock timestamp for subagent elapsed durations.
    pub(super) now: jiff::Timestamp,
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

/// Filters out legacy filler `Thinking` rows so the trail stays purposeful.
#[must_use]
pub(super) fn visible_steps(steps: &[LiveStep]) -> Vec<&LiveStep> {
    steps
        .iter()
        .filter(|step| step.kind != LiveStepKind::Thinking)
        .collect()
}

fn is_generic_status(text: &str) -> bool {
    matches!(
        text.trim(),
        "Thinking" | "Thinking…" | "Thinking..." | "Working" | "Working…" | "Working..."
    )
}

/// Chooses the single Chronicle Spine header label, preferring a concrete thinking heading over
/// generic `"Thinking…"` / `"Working…"` placeholders so there is never duplicate chrome.
#[must_use]
pub(super) fn chronicle_header_label(
    doing: Option<&str>,
    thinking_heading: Option<&str>,
    fallback: &str,
) -> String {
    let doing = doing.map(str::trim).filter(|s| !s.is_empty());
    let heading = thinking_heading.map(str::trim).filter(|s| !s.is_empty());
    match (doing, heading) {
        (Some(d), Some(h)) if is_generic_status(d) => h.to_owned(),
        (Some(d), _) => d.to_owned(),
        (None, Some(h)) => h.to_owned(),
        (None, None) => fallback.to_owned(),
    }
}

/// Uses server-provided `groups` when non-empty, else folds consecutive foldable reads/edits/
/// searches/web from `steps` while keeping distinct tool/command steps separate.
#[must_use]
pub(super) fn resolve_groups(
    groups: &[LiveActivityGroup],
    steps: &[LiveStep],
) -> Vec<LiveActivityGroup> {
    if !groups.is_empty() {
        return groups.to_vec();
    }
    let clean = visible_steps(steps);
    let mut out = Vec::new();
    let mut run: Vec<&LiveStep> = Vec::new();
    let mut run_kind: Option<LiveGroupKind> = None;

    for step in clean {
        let kind = classify_step(step);
        let foldable = matches!(
            kind,
            LiveGroupKind::Read | LiveGroupKind::Search | LiveGroupKind::Edit | LiveGroupKind::Web
        );
        if foldable && run_kind.as_ref() == Some(&kind) {
            run.push(step);
            continue;
        }
        flush_group(&mut run, &mut run_kind, &mut out);
        if foldable {
            run_kind = Some(kind);
            run.push(step);
        } else {
            out.push(build_group(kind, &[step]));
        }
    }
    flush_group(&mut run, &mut run_kind, &mut out);
    out
}

fn flush_group(
    run: &mut Vec<&LiveStep>,
    kind_slot: &mut Option<LiveGroupKind>,
    out: &mut Vec<LiveActivityGroup>,
) {
    if let Some(kind) = kind_slot.take()
        && !run.is_empty()
    {
        out.push(build_group(kind, run));
    }
    run.clear();
}

fn classify_step(step: &LiveStep) -> LiveGroupKind {
    match step.kind {
        LiveStepKind::Subagent => LiveGroupKind::Subagent,
        LiveStepKind::System | LiveStepKind::Thinking => LiveGroupKind::System,
        _ => classify_tool_step(step),
    }
}

fn classify_tool_step(step: &LiveStep) -> LiveGroupKind {
    let label = step.label.as_str();
    if let Some(detail) = step.detail.as_ref() {
        if detail.files.iter().any(|f| f.edited) {
            return LiveGroupKind::Edit;
        }
        if detail.command.is_some() {
            return LiveGroupKind::Run;
        }
    }
    if label.starts_with("Editing ") || label == "Editing a file" {
        return LiveGroupKind::Edit;
    }
    if label.starts_with("Running: ") {
        return LiveGroupKind::Run;
    }
    if label.starts_with("Searching the web")
        || label == "Reading a web page"
        || label == "Using the browser"
    {
        return LiveGroupKind::Web;
    }
    if label.starts_with("Searching for ")
        || label.starts_with("Finding ")
        || label.starts_with("Looking in ")
    {
        return LiveGroupKind::Search;
    }
    let has_files = step
        .detail
        .as_ref()
        .is_some_and(|detail| !detail.files.is_empty());
    if has_files || label.starts_with("Reading ") {
        return LiveGroupKind::Read;
    }
    LiveGroupKind::Tool
}

fn build_group(kind: LiveGroupKind, steps: &[&LiveStep]) -> LiveActivityGroup {
    let status = if steps.iter().any(|s| s.status == LiveStepStatus::Running) {
        LiveStepStatus::Running
    } else if steps.iter().any(|s| s.status == LiveStepStatus::Failed) {
        LiveStepStatus::Failed
    } else {
        LiveStepStatus::Done
    };
    let mut files: Vec<TouchedFile> = Vec::new();
    for step in steps {
        if let Some(detail) = &step.detail {
            for touched in &detail.files {
                if let Some(existing) = files.iter_mut().find(|f| f.path == touched.path) {
                    existing.edited |= touched.edited;
                    existing.added = existing.added.saturating_add(touched.added);
                    existing.removed = existing.removed.saturating_add(touched.removed);
                } else {
                    files.push(touched.clone());
                }
            }
        }
    }
    let summary = summarize_group(&kind, steps, &files, status == LiveStepStatus::Running);
    #[expect(
        clippy::cast_possible_truncation,
        reason = "group step count is bounded by MAX_STEPS"
    )]
    let count = steps.len() as u32;
    LiveActivityGroup {
        id: format!(
            "grp-{kind}-{}",
            steps.first().map_or("0", |s| s.id.as_str())
        ),
        kind,
        summary,
        status,
        count,
        step_ids: steps.iter().map(|s| s.id.clone()).collect(),
        files,
    }
}

fn summarize_group(
    kind: &LiveGroupKind,
    steps: &[&LiveStep],
    files: &[TouchedFile],
    running: bool,
) -> String {
    if steps.len() == 1 {
        return steps[0].label.clone();
    }
    let units = if files.is_empty() {
        steps.len()
    } else {
        files.len()
    };
    match *kind {
        LiveGroupKind::Read => {
            let verb = if running { "Reading" } else { "Read" };
            let noun = if units == 1 { "file" } else { "files" };
            format!("{verb} {units} {noun}")
        }
        LiveGroupKind::Edit => {
            let verb = if running { "Editing" } else { "Edited" };
            let noun = if units == 1 { "file" } else { "files" };
            format!("{verb} {units} {noun}")
        }
        LiveGroupKind::Search => {
            let verb = if running {
                "Searching code"
            } else {
                "Searched code"
            };
            format!("{verb} ({} queries)", steps.len())
        }
        LiveGroupKind::Web => {
            let verb = if running { "Browsing" } else { "Checked" };
            format!("{verb} {} web sources", steps.len())
        }
        _ => steps.last().map_or_else(String::new, |s| s.label.clone()),
    }
}

/// Renders the Chronicle Spine header, subagent cards, and single unified detail drawer.
pub(super) fn view(
    working: Working,
    open_subagents: &HashSet<String>,
    still: bool,
    p: &Pal,
    cx: &App,
    toggle: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    on_toggle_subagent: &ToggleSubagent,
) -> Div {
    let Working {
        line,
        doing_seq,
        trail,
        elapsed,
        spoken,
        steps,
        groups,
        subagents,
        thinking,
        thinking_heading,
        now,
    } = working;
    let resolved = resolve_groups(&groups, &steps);
    let open = trail == Trail::Open;
    let toggle_label = trail_toggle_label(&resolved, &steps, &thinking, open);
    let can_open = toggle_label.is_some();

    let header = header_row(
        &line,
        doing_seq,
        elapsed,
        spoken,
        toggle_label,
        open,
        still,
        p,
        cx,
        toggle,
    );

    let mut root = div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .px(px(4.))
        .text_size(px(12.5))
        .text_color(p.muted)
        .child(header);

    if !subagents.is_empty() {
        root = root.child(subagent_cards(
            &subagents,
            open_subagents,
            still,
            now,
            p,
            cx,
            on_toggle_subagent,
        ));
    }

    if open && can_open {
        let drawer = spine_drawer(
            &line,
            &thinking,
            thinking_heading.as_deref(),
            &resolved,
            &steps,
            still,
            p,
        );
        root = root.child(if still {
            drawer.into_any_element()
        } else {
            drawer
                .with_animation(
                    "working-trail-open",
                    Animation::new(Duration::from_millis(160)),
                    Styled::opacity,
                )
                .into_any_element()
        });
    }

    root
}

#[expect(
    clippy::too_many_arguments,
    reason = "renders the single Chronicle Spine header row from precomputed labels and callbacks"
)]
fn header_row(
    line: &str,
    doing_seq: u64,
    elapsed: Option<String>,
    spoken: String,
    toggle_label: Option<(String, String)>,
    open: bool,
    still: bool,
    p: &Pal,
    cx: &App,
    toggle: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let label_el: AnyElement = if still {
        div()
            .min_w_0()
            .truncate()
            .child(line.to_owned())
            .into_any_element()
    } else {
        div()
            .id(("working-label", doing_seq))
            .min_w_0()
            .truncate()
            .child(spark::shimmer(
                ("working-shimmer", doing_seq),
                line.to_owned(),
                cx,
            ))
            .with_animation(
                ("working-label-fade", doing_seq),
                Animation::new(Duration::from_millis(160)),
                |el, t| el.opacity(0.35 + 0.65 * t),
            )
            .into_any_element()
    };

    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .w_full()
        .min_w_0()
        .child(spark::spark(p.accent, 15., cx))
        .child(
            div()
                .id("working-line")
                .announced(spoken)
                .min_w_0()
                .truncate()
                .child(label_el)
                .test_support(),
        )
        .children(elapsed.map(|elapsed| {
            div()
                .flex_none()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(elapsed)
        }))
        .children(toggle_label.map(|(word, a11y_label)| {
            div()
                .id("working-steps")
                .button_named(a11y_label)
                .flex_none()
                .flex()
                .items_center()
                .gap(px(2.))
                .cursor_pointer()
                .text_color(p.faint)
                .hover(|d| d.text_color(p.muted))
                .child(format!("· {word}"))
                .child(glyph(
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
        }))
}

fn trail_toggle_label(
    resolved: &[LiveActivityGroup],
    steps: &[LiveStep],
    thinking: &str,
    open: bool,
) -> Option<(String, String)> {
    let clean_count = visible_steps(steps).len();
    if let Some(n) = trail_count(resolved, steps, clean_count) {
        return Some((steps_word(n), a11y::trail_toggle(n, open)));
    }
    if !thinking.trim().is_empty() {
        return Some((
            "Notes".to_owned(),
            if open {
                "Thinking notes, hide them".to_owned()
            } else {
                "Thinking notes, show them".to_owned()
            },
        ));
    }
    None
}

fn trail_count(
    groups: &[LiveActivityGroup],
    steps: &[LiveStep],
    clean_count: usize,
) -> Option<usize> {
    if groups.is_empty() {
        return None;
    }
    let any_ended = groups.iter().any(|g| g.status != LiveStepStatus::Running)
        || steps
            .iter()
            .filter(|s| s.kind != LiveStepKind::Thinking)
            .any(|s| s.status != LiveStepStatus::Running);
    if !any_ended && groups.len() <= 1 {
        return None;
    }
    let grouped_total: usize = groups.iter().map(|g| g.count as usize).sum();
    Some(clean_count.max(grouped_total).max(groups.len()))
}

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
        return Some(format_touched_files(&detail.files));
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

fn format_touched_files(files: &[TouchedFile]) -> String {
    let mut parts: Vec<String> = files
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
    if files.len() > 2 {
        parts.push(format!("+{} more", files.len() - 2));
    }
    parts.join(", ")
}

fn group_subline(
    group: &LiveActivityGroup,
    steps_by_id: &HashMap<&str, &LiveStep>,
) -> Option<String> {
    if !group.files.is_empty() {
        return Some(format_touched_files(&group.files));
    }
    group
        .step_ids
        .iter()
        .filter_map(|id| steps_by_id.get(id.as_str()))
        .find_map(|step| step.detail.as_ref().and_then(step_subline))
}

fn spine_drawer(
    header_line: &str,
    thinking: &str,
    thinking_heading: Option<&str>,
    groups: &[LiveActivityGroup],
    steps: &[LiveStep],
    still: bool,
    p: &Pal,
) -> Div {
    let steps_by_id: HashMap<&str, &LiveStep> = steps.iter().map(|s| (s.id.as_str(), s)).collect();
    let trimmed_thinking = thinking.trim();
    let distinct_heading = thinking_heading
        .map(str::trim)
        .filter(|h| !h.is_empty() && *h != header_line.trim());

    div()
        .flex()
        .flex_col()
        .gap(px(5.))
        .w_full()
        .min_w_0()
        .ml(px(7.))
        .pl(px(14.))
        .border_l_2()
        .border_color(p.border)
        .text_size(px(12.))
        .when(!trimmed_thinking.is_empty(), |d| {
            d.child(
                div()
                    .id("working-thinking-body")
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .w_full()
                    .min_w_0()
                    .px(px(8.))
                    .py(px(6.))
                    .rounded(px(8.))
                    .bg(p.surface_raised)
                    .text_color(p.muted)
                    .line_height(px(17.))
                    .when_some(distinct_heading, |inner, h| {
                        inner.child(
                            div()
                                .min_w_0()
                                .truncate()
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(p.text)
                                .child(h.to_owned()),
                        )
                    })
                    .child(
                        div()
                            .w_full()
                            .min_w_0()
                            .overflow_hidden()
                            .child(trimmed_thinking.to_owned()),
                    )
                    .test_support(),
            )
        })
        .children(
            groups
                .iter()
                .enumerate()
                .map(|(at, group)| group_row(at, group, &steps_by_id, still, p)),
        )
}

fn group_row(
    at: usize,
    group: &LiveActivityGroup,
    steps_by_id: &HashMap<&str, &LiveStep>,
    still: bool,
    p: &Pal,
) -> impl IntoElement {
    let (mark, color) = match group.status {
        LiveStepStatus::Done => (done_mark(p), p.faint),
        LiveStepStatus::Failed => (failed_mark(p), p.muted),
        _ => (running_mark(at, still, p), p.muted),
    };
    let subline = group_subline(group, steps_by_id);
    let a11y_label = a11y::live_activity(&group.summary, &group.status);
    div()
        .id(("working-step", at))
        .read_as(gpui_kit::Role::ListItem, a11y_label)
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
                .child(div().min_w_0().truncate().child(group.summary.clone()))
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
}

fn subagent_cards(
    subagents: &[LiveSubagent],
    open_subagents: &HashSet<String>,
    still: bool,
    now: jiff::Timestamp,
    p: &Pal,
    cx: &App,
    on_toggle_subagent: &ToggleSubagent,
) -> Div {
    div()
        .flex()
        .flex_wrap()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .pl(px(22.))
        .children(subagents.iter().enumerate().map(|(at, sub)| {
            subagent_card(
                at,
                sub,
                open_subagents.contains(&sub.id),
                still,
                now,
                p,
                cx,
                Rc::clone(on_toggle_subagent),
            )
        }))
}

#[expect(
    clippy::too_many_arguments,
    reason = "builds a single adaptive subagent card with shared palette and toggle callback"
)]
fn subagent_card(
    at: usize,
    sub: &LiveSubagent,
    open: bool,
    still: bool,
    now: jiff::Timestamp,
    p: &Pal,
    cx: &App,
    on_toggle_subagent: ToggleSubagent,
) -> impl IntoElement {
    let sub_id = sub.id.clone();
    let meta = subagent_meta_row(sub, open, p);

    div()
        .id(("live-subagent", at))
        .flex()
        .flex_col()
        .flex_1()
        .min_w(px(210.))
        .max_w_full()
        .gap(px(4.))
        .px(px(10.))
        .py(px(7.))
        .rounded(px(10.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .when(!sub.recent_steps.is_empty(), |d| {
            d.cursor_pointer().on_click(move |_, window, cx| {
                on_toggle_subagent(&sub_id, window, cx);
            })
        })
        .child(subagent_header_row(sub, still, now, p, cx))
        .children(meta)
        .when(open && !sub.recent_steps.is_empty(), |d| {
            d.child(subagent_recent_steps_view(at, &sub.recent_steps, p))
        })
        .test_support()
}

fn subagent_header_row(
    sub: &LiveSubagent,
    still: bool,
    now: jiff::Timestamp,
    p: &Pal,
    cx: &App,
) -> Div {
    let mark: AnyElement = match sub.status {
        LiveSubagentStatus::Done => glyph(IconName::CircleCheck, p.success, 12.).into_any_element(),
        LiveSubagentStatus::Failed => failed_mark(p),
        _ if still => glyph(IconName::CircleDot, p.accent, 12.).into_any_element(),
        _ => spark::spark(p.accent, 12., cx).into_any_element(),
    };
    let end_time = sub
        .finished_at
        .as_ref()
        .and_then(|s| s.as_str().parse::<jiff::Timestamp>().ok())
        .unwrap_or(now);
    let elapsed = format_elapsed(sub.started_at.as_ref(), end_time);

    div()
        .flex()
        .items_center()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .child(div().flex_none().child(mark))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.text)
                .child(sub.role.clone()),
        )
        .when_some(sub.model.clone(), |d, model| {
            d.child(
                div()
                    .flex_none()
                    .px(px(5.))
                    .py(px(1.))
                    .rounded(px(6.))
                    .bg(p.surface_raised)
                    .text_size(px(10.5))
                    .text_color(p.faint)
                    .child(model),
            )
        })
        .when_some(elapsed, |d, t| {
            d.child(
                div()
                    .flex_none()
                    .text_size(px(11.))
                    .text_color(p.faint)
                    .child(t),
            )
        })
}

fn subagent_meta_row(sub: &LiveSubagent, open: bool, p: &Pal) -> Option<Div> {
    let running = sub.status == LiveSubagentStatus::Running;
    let subtitle = if running {
        sub.current_step
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    } else {
        None
    };
    let tool_badge = (sub.tool_count > 0).then(|| {
        if sub.tool_count == 1 {
            "1 tool".to_owned()
        } else {
            format!("{} tools", sub.tool_count)
        }
    });
    if subtitle.is_none() && tool_badge.is_none() && sub.recent_steps.is_empty() {
        return None;
    }
    let fallback_status = if sub.status == LiveSubagentStatus::Done {
        "Done"
    } else if sub.status == LiveSubagentStatus::Failed {
        "Failed"
    } else {
        "Running"
    };
    Some(
        div()
            .flex()
            .items_center()
            .gap(px(6.))
            .w_full()
            .min_w_0()
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .child(subtitle.unwrap_or_else(|| fallback_status.to_owned())),
            )
            .when_some(tool_badge, |inner, badge| {
                inner.child(
                    div()
                        .flex_none()
                        .text_size(px(10.5))
                        .text_color(p.faint)
                        .child(badge),
                )
            })
            .when(!sub.recent_steps.is_empty(), |inner| {
                inner.child(glyph(
                    if open {
                        IconName::ChevronDown
                    } else {
                        IconName::ChevronRight
                    },
                    p.faint,
                    11.,
                ))
            }),
    )
}

fn subagent_recent_steps_view(at: usize, recent_steps: &[String], p: &Pal) -> impl IntoElement {
    div()
        .id(("live-subagent-steps", at))
        .flex()
        .flex_col()
        .gap(px(2.))
        .pt(px(4.))
        .border_t_1()
        .border_color(p.border)
        .children(recent_steps.iter().map(|line| {
            div()
                .min_w_0()
                .truncate()
                .text_size(px(11.))
                .text_color(p.muted)
                .child(line.clone())
        }))
        .test_support()
}

fn done_mark(p: &Pal) -> AnyElement {
    glyph(IconName::Check, p.faint, 11.).into_any_element()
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
    use super::*;

    fn step(id: &str, kind: LiveStepKind, label: &str, status: LiveStepStatus) -> LiveStep {
        LiveStep {
            id: id.to_owned(),
            kind,
            label: label.to_owned(),
            status,
            detail: None,
        }
    }

    #[test]
    fn header_label_deduplicates_generic_thinking_when_heading_present() {
        assert_eq!(
            chronicle_header_label(Some("Thinking…"), Some("Checking ACP events"), "Fallback"),
            "Checking ACP events"
        );
        assert_eq!(
            chronicle_header_label(Some("Working…"), Some("Planning"), "Fallback"),
            "Planning"
        );
        assert_eq!(
            chronicle_header_label(Some("Reading main.rs"), Some("Planning"), "Fallback"),
            "Reading main.rs"
        );
        assert_eq!(chronicle_header_label(None, None, "Fallback"), "Fallback");
    }

    #[test]
    fn filters_filler_thinking_and_folds_reads_while_preserving_commands() {
        let steps = vec![
            step(
                "t0",
                LiveStepKind::Thinking,
                "Thinking…",
                LiveStepStatus::Done,
            ),
            step(
                "r1",
                LiveStepKind::Tool,
                "Reading a.rs",
                LiveStepStatus::Done,
            ),
            step(
                "r2",
                LiveStepKind::Tool,
                "Reading b.rs",
                LiveStepStatus::Done,
            ),
            step(
                "c1",
                LiveStepKind::Tool,
                "Running: cargo test",
                LiveStepStatus::Running,
            ),
        ];
        assert_eq!(visible_steps(&steps).len(), 3);
        let groups = resolve_groups(&[], &steps);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].summary, "Read 2 files");
        assert_eq!(groups[1].summary, "Running: cargo test");
    }

    #[test]
    fn the_count_shows_once_a_step_has_ended() {
        let one_running = vec![step(
            "a",
            LiveStepKind::Tool,
            "Reading main.rs",
            LiveStepStatus::Running,
        )];
        let one_groups = resolve_groups(&[], &one_running);
        assert_eq!(trail_count(&one_groups, &one_running, 1), None);

        let three = vec![
            step(
                "t",
                LiveStepKind::Thinking,
                "Thinking…",
                LiveStepStatus::Done,
            ),
            step(
                "b",
                LiveStepKind::Tool,
                "Running: make",
                LiveStepStatus::Failed,
            ),
            step(
                "a",
                LiveStepKind::Tool,
                "Reading main.rs",
                LiveStepStatus::Running,
            ),
        ];
        let three_groups = resolve_groups(&[], &three);
        assert_eq!(trail_count(&three_groups, &three, 2), Some(2));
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
                TouchedFile {
                    path: "src/main.rs".to_owned(),
                    edited: true,
                    added: 5,
                    removed: 2,
                },
                TouchedFile {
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
