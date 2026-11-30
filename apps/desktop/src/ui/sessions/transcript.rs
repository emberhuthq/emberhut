//! A session's transcript as its page draws it. Calm, by default, the way Claude Code reads: the
//! agent's words first (markdown, a long answer folded until Show more), each run of tool work
//! between them one plain line (`Edited 4 files, ran the tests · 1 failed`) that opens to a line
//! per call, each opening to its output or diff, and the run's edits as one compact card under
//! it. Your messages sit right in their bubble, the ember's at the left under an accent rule, a
//! queued one dashed with Send now. Thinking shows only when asked for, a turn's ordinary end not
//! at all, and one live line at the end says what it is doing now (hover: how long, how many
//! tokens). With technical details on, every call shows on its own line with its glance, its
//! thinking, timers, tokens and turn ends, as before. Either way a question card's options
//! answer it while it waits. The words, messages and blocks can be selected and copied.

use emberhut_api::runner::steps::{Sender, SessionStep, StepKind};
use gpui_kit::assets::IconName;
use gpui_kit::base::SelectableText;
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, Div, ElementId, Entity, FontWeight, SharedString,
    Stateful, div, pulsating_between, px, relative,
};

use super::live;
use super::page::SessionPage;
use crate::store::sessions::fold::{self, CalmItem, EditCard, Group};
use crate::store::sessions::summary::Summary;
use crate::store::sessions::turns::{
    self, BLOCK_LINES, DIFF_LINES, Item, ToolCall, ToolIcon, is_long_block,
};
use crate::store::sessions::view::SessionView;
use crate::store::sessions::watch::SessionWatch;
use crate::store::sessions::words;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::controls::{tab_stop, tip};
use crate::ui::palette::Pal;
use crate::ui::reads;
use crate::ui::tasks::marks::glyph;
use crate::ui::widgets::dot;

/// How many lines a message to the session shows until Show more.
const MESSAGE_LINES: usize = 6;

/// A long answer: past this many characters or lines it folds.
const LONG_CHARS: usize = 1200;
const LONG_LINES: usize = 18;

/// How many changed lines a one-file edit card shows, and how many files a many-file one lists,
/// until the rest.
const CARD_LINES: usize = 3;
const CARD_FILES: usize = 3;

/// What a part of the transcript is drawn with.
pub(crate) struct Draw<'a> {
    pub(crate) page: &'a SessionPage,
    pub(crate) p: &'a Pal,
    pub(crate) cx: &'a Context<'a, SessionPage>,
    /// The part drawn is the transcript's last: opening it keeps the page following.
    pub(crate) tail: bool,
}

impl Draw<'_> {
    /// A fold's toggle: a click opens or folds part `key`.
    pub(super) fn toggle(
        &self,
        key: String,
    ) -> impl Fn(&gpui_kit::ClickEvent, &mut gpui_kit::Window, &mut gpui_kit::App) + 'static {
        let tail = self.tail;
        self.cx
            .listener(move |page, _, _, cx| page.toggle(&key, tail, cx))
    }

    /// Whether part `key` was opened (or, for a part open by itself, folded).
    pub(super) fn open(&self, key: &str) -> bool {
        self.page.is_open(key)
    }

    /// A link that opens or folds part `key`: `more` while folded, `less` once open.
    fn more(
        &self,
        key: String,
        open: bool,
        more: impl Into<SharedString>,
        less: &'static str,
    ) -> Stateful<Div> {
        let label: SharedString = if open { less.into() } else { more.into() };
        tab_stop(
            div()
                .id(ElementId::Name(format!("more-{key}").into()))
                .role(gpui_kit::Role::Button)
                .aria_expanded(open)
                .border_1()
                .rounded(px(4.))
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(self.p.accent)
                .cursor_pointer()
                .child(label)
                .on_click(self.toggle(key)),
            self.p,
        )
    }
}

/// The scroller's children, and the one a page opening lands on.
pub(crate) struct Body {
    /// The children, in order.
    pub(crate) children: Vec<AnyElement>,
    /// The newest of the agent's words (a page opening shows its top), if any.
    pub(crate) land: Option<usize>,
}

/// The scroller's children: the loading spinner, the note about older steps, the transcript
/// (calm, or with its technical details), the words being written and the live line.
pub(crate) fn body(
    page: &SessionPage,
    watch: &Entity<SessionWatch>,
    head: &Summary,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> Body {
    let view = watch.read(cx).view();
    let mut out = Body {
        children: Vec::new(),
        land: None,
    };
    if !view.is_loaded() {
        out.children.push(
            div()
                .flex()
                .justify_center()
                .pt(px(30.))
                .child(super::marks::spinner(p, "session-loading", 18., cx))
                .into_any_element(),
        );
    }
    if view.has_earlier() {
        out.children.push(
            div()
                .text_size(px(12.))
                .text_color(p.muted)
                .child("Older steps aren't shown here.")
                .into_any_element(),
        );
    }
    if page.details(cx) {
        detailed(page, view, head, p, cx, &mut out);
    } else {
        calm(page, view, head, p, cx, &mut out);
    }
    out
}

/// The running turn, and whether `turn` is it.
fn live_turn(view: &SessionView) -> Option<&emberhut_api::ids::TurnId> {
    view.head()
        .and_then(|h| h.turn.as_ref())
        .or_else(|| view.steps().last().and_then(|s| s.turn.as_ref()))
}

/// The answer the user sent to the question at `seq`: their next message after it.
fn answered(steps: &[SessionStep], seq: u64) -> Option<&str> {
    steps
        .iter()
        .find(|s| s.seq > seq && s.kind == StepKind::User && s.parent.is_none())
        .and_then(|s| s.text.as_deref())
}

/// The calm transcript: each turn's items as [`fold::calm_items`] reads them, then the words
/// being written and the one live line.
fn calm(
    page: &SessionPage,
    view: &SessionView,
    head: &Summary,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
    out: &mut Body,
) {
    let steps = view.steps();
    let now_turn = live_turn(view);
    let running_turn = view.head().and_then(|h| h.turn.as_ref());
    let asking = (head.status == "waiting")
        .then(|| turns::asking(steps))
        .flatten();
    let thinking = page.thinking(cx);
    let all = turns::turns(steps);
    let mut items: Vec<(CalmItem<'_>, bool)> = Vec::new();
    for turn in &all {
        let live = head.running && turn.id.is_some() && turn.id == now_turn;
        let queued = turns::is_queued(turn.id, running_turn, head.running);
        for item in fold::calm_items(&turn.steps, live) {
            if let CalmItem::Group(g) = &item
                && g.is_only_thought()
                && !thinking
            {
                continue;
            }
            items.push((item, queued));
        }
    }
    let typing = !view.typing().is_empty();
    let now = items.iter().rev().find_map(|(item, _)| match item {
        CalmItem::Group(g) if g.running => g.now.clone(),
        _ => None,
    });
    let count = items.len();
    for (i, (item, queued)) in items.iter().enumerate() {
        let draw = Draw {
            page,
            p,
            cx,
            tail: i + 1 == count && !typing && !head.running,
        };
        if matches!(item, CalmItem::Text(_)) {
            out.land = Some(out.children.len());
        }
        out.children.push(match item {
            CalmItem::Said(step) => said(&draw, step, *queued),
            CalmItem::Text(step) => long_text(&draw, step.seq, step.text.as_deref().unwrap_or("")),
            CalmItem::Group(g) => group_view(&draw, g, thinking),
            CalmItem::Question(step) => question(
                &draw,
                step,
                Some(step.seq) == asking,
                answered(steps, step.seq),
            ),
            CalmItem::Note(step) => calm_note(p, step),
        });
    }
    let helper = view.reference().agent.is_some();
    if thinking
        && head.running
        && !helper
        && let Some((text, since)) = view.thinking()
    {
        out.children.push(live::thinking(p, text, since, cx));
    }
    if typing {
        out.children.push(
            div()
                .px(px(2.))
                .child(crate::ui::prose::markdown_view(
                    "session-typing".into(),
                    view.typing(),
                    &page.store,
                ))
                .into_any_element(),
        );
    }
    if head.running {
        let words = if typing {
            "Writing".to_owned()
        } else if view.thinking().is_some() {
            "Thinking".to_owned()
        } else {
            now.unwrap_or_else(|| "Working".to_owned())
        };
        out.children.push(live_line(view, head, &words, p, cx));
    }
}

/// The transcript with its technical details, as it read before the calm view: turn by turn,
/// each call on its line, the running turn's newest with a glance, thoughts, turn ends.
fn detailed(
    page: &SessionPage,
    view: &SessionView,
    head: &Summary,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
    out: &mut Body,
) {
    let steps = view.steps();
    let now_turn = live_turn(view);
    let asking = (head.status == "waiting")
        .then(|| turns::asking(steps))
        .flatten();
    let all = turns::turns(steps);
    let count = all.len();
    for (i, turn) in all.iter().enumerate() {
        let draw = Draw {
            page,
            p,
            cx,
            tail: i + 1 == count,
        };
        let live = head.running && turn.id.is_some() && turn.id == now_turn;
        let queued = turns::is_queued(
            turn.id,
            view.head().and_then(|h| h.turn.as_ref()),
            head.running,
        );
        let items = turns::items(&turn.steps, None);
        if items
            .iter()
            .any(|item| matches!(item, Item::Said(s) if s.kind == StepKind::Text))
        {
            out.land = Some(out.children.len());
        }
        out.children
            .push(turn_view(&draw, steps, &items, live, queued, asking).into_any_element());
    }
    let helper = view.reference().agent.is_some();
    if head.running
        && !helper
        && let Some((text, since)) = view.thinking()
    {
        out.children.push(live::thinking(p, text, since, cx));
    }
    if !view.typing().is_empty() {
        out.children.push(
            div()
                .px(px(2.))
                .child(crate::ui::prose::markdown_view(
                    "session-typing".into(),
                    view.typing(),
                    &page.store,
                ))
                .into_any_element(),
        );
    }
}

/// One turn's items, with a divider under it.
fn turn_view(
    draw: &Draw<'_>,
    steps: &[SessionStep],
    items: &[Item<'_>],
    live: bool,
    queued: bool,
    asking: Option<u64>,
) -> Div {
    let last_todos = items
        .iter()
        .rev()
        .find(|item| matches!(item, Item::Todos(_)))
        .map(Item::seq);
    let last_tools = items
        .iter()
        .rev()
        .find(|item| matches!(item, Item::Tools(_)))
        .map(Item::seq);
    let mut turn = div()
        .flex()
        .flex_col()
        .gap(px(10.))
        .pb(px(10.))
        .border_b_1()
        .border_color(draw.p.border);
    for item in items {
        turn = turn.child(match item {
            Item::Said(step) if step.kind != StepKind::User => {
                long_text(draw, step.seq, step.text.as_deref().unwrap_or_default())
            }
            Item::Said(step) => said(draw, step, queued),
            Item::Tools(calls) if live && Some(item.seq()) == last_tools => {
                live::tools(draw, calls)
            }
            Item::Tools(calls) => folded(draw, calls),
            Item::Note(step) => note(draw.p, step),
            Item::Question(step) => question(
                draw,
                step,
                Some(step.seq) == asking,
                answered(steps, step.seq),
            ),
            Item::Todos(step) if !live && Some(step.seq) == last_todos => {
                super::todos::todo_list(draw, &step.seq.to_string(), &step.todos, false)
            }
            Item::Todos(_) => div().into_any_element(),
        });
    }
    turn
}

/// A message to the session: yours at the right in your bubble, the ember's at the left under
/// an accent rule, the runner's a small note. One that waits behind the running turn is dashed,
/// with Send now (which stops the turn, so it runs next).
fn said(draw: &Draw<'_>, step: &SessionStep, queued: bool) -> AnyElement {
    let p = draw.p;
    let text = words::brief(step.text.as_deref().unwrap_or_default());
    let files_only =
        !step.files.is_empty() && text == emberhut_api::runner::actions::FILES_ONLY_TEXT;
    if !matches!(step.by, Some(Sender::Person | Sender::Assistant)) {
        return runner_line(p, step, text);
    }
    let mine = step.by == Some(Sender::Person);
    let mut content = div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .child(who(p, step, mine));
    if !text.trim().is_empty() && !files_only {
        let key = format!("message-{}", step.seq);
        let lines: Vec<&str> = text.lines().collect();
        let long = lines.len() > MESSAGE_LINES;
        let open = draw.open(&key);
        let shown = if long && !open {
            lines[..MESSAGE_LINES].join("\n")
        } else {
            text.to_owned()
        };
        let from_right = reads::starts_right(&shown);
        content = content.child(
            div()
                .text_size(px(14.))
                .when(!mine, |d| d.text_color(p.muted))
                .when(from_right, Styled::text_right)
                .child(SelectableText::new(
                    ElementId::Name(format!("{key}-{open}").into()),
                    shown,
                )),
        );
        if long {
            content = content.child(draw.more(key, open, "Show more", "Show less"));
        }
    }
    if !step.files.is_empty() {
        content = content.child(files_row(p, step));
    }
    if queued {
        content = content.child(queued_line(draw, step.seq));
    }
    if !mine {
        return div()
            .pl(px(12.))
            .py(px(2.))
            .border_l_2()
            .border_color(p.accent)
            .child(content)
            .into_any_element();
    }
    // A short message sizes the bubble; a longer one wraps in most of the width.
    let long = text.chars().count() > 48 || text.contains('\n') || !step.files.is_empty();
    let bubble = div()
        .when(long, |d| d.w(relative(0.85)))
        .px(px(14.))
        .py(px(10.))
        .rounded(px(14.))
        .bg(p.accent_soft)
        .when(queued, |d| {
            d.bg(p.background)
                .border_1()
                .border_dashed()
                .border_color(p.accent)
        })
        .child(content);
    div()
        .flex()
        .justify_end()
        .pl(px(48.))
        .child(bubble)
        .into_any_element()
}

/// A message from the runner or the session itself: one small note line.
fn runner_line(p: &Pal, step: &SessionStep, text: &str) -> AnyElement {
    div()
        .flex()
        .items_center()
        .gap(px(6.))
        .text_size(px(12.))
        .text_color(p.muted)
        .child(glyph(IconName::Info, p.faint, 12.))
        .child(div().flex_1().min_w_0().truncate().child(format!(
            "{}: {}",
            words::sender(step.by.as_ref()),
            text.lines().next().unwrap_or_default()
        )))
        .into_any_element()
}

/// Who sent a message: `You` in the accent, or the ember's dot and `From Emberhut`.
fn who(p: &Pal, step: &SessionStep, mine: bool) -> Div {
    if mine {
        return div()
            .text_size(px(12.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(p.accent)
            .child("You");
    }
    div()
        .flex()
        .items_center()
        .gap(px(6.))
        .child(dot(p.accent, 9.))
        .child(
            div()
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .child(words::sender(step.by.as_ref())),
        )
}

/// The files sent with a message, each a chip with its name.
fn files_row(p: &Pal, step: &SessionStep) -> Div {
    let mut files = div().flex().flex_wrap().gap(px(6.));
    for file in &step.files {
        files = files.child(
            div()
                .flex()
                .items_center()
                .gap(px(4.))
                .px(px(6.))
                .py(px(2.))
                .rounded(px(6.))
                .border_1()
                .border_color(p.border)
                .text_size(px(11.5))
                .child(glyph(IconName::File, p.muted, 12.))
                .child(file.name.clone()),
        );
    }
    files
}

/// Under a message waiting behind the running turn: `Queued · runs after this turn`, and Send
/// now, which stops the turn so it runs next.
fn queued_line(draw: &Draw<'_>, seq: u64) -> Div {
    let p = draw.p;
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .text_size(px(12.))
        .text_color(p.muted)
        .child(glyph(IconName::Clock, p.muted, 11.))
        .child("Queued · runs after this turn")
        .child(
            div()
                .id(ElementId::Name(format!("send-now-{seq}").into()))
                .button_named("Send now: stop this turn so it runs next")
                .text_color(p.accent)
                .font_weight(FontWeight::MEDIUM)
                .cursor_pointer()
                .child("Send now")
                .on_click(draw.cx.listener(|page, _, _, cx| page.stop_turn(cx))),
        )
}

/// The model's words: markdown, a long answer folded to its first paragraphs until Show more.
fn long_text(draw: &Draw<'_>, seq: u64, text: &str) -> AnyElement {
    let key = format!("text-{seq}");
    let long = text.chars().count() > LONG_CHARS || text.lines().count() > LONG_LINES;
    let open = draw.open(&key);
    let shown = if long && !open {
        turns::folded_text(text)
    } else {
        text
    };
    div()
        .flex()
        // An answer that starts in Arabic reads from the right edge, as the chat's do.
        .when(reads::starts_right(shown), Styled::text_right)
        .flex_col()
        .gap(px(6.))
        .px(px(2.))
        .child(
            crate::ui::prose::markdown_view(
                ElementId::Name(format!("session-text-{seq}-{open}").into()),
                shown,
                &draw.page.store,
            )
            .selectable(true),
        )
        .when(long, |d| {
            d.child(draw.more(key, open, "Show more", "Show less"))
        })
        .into_any_element()
}

/// A turn that was stopped or failed, or the runner's own note, as one quiet line.
fn calm_note(p: &Pal, step: &SessionStep) -> AnyElement {
    if step.kind == StepKind::End {
        let said = match step.outcome.as_deref() {
            Some("interrupted" | "stopped" | "cancelled") => "Stopped".to_owned(),
            Some("failed" | "error") => "Failed".to_owned(),
            Some(other) => {
                let mut chars = other.chars();
                chars.next().map_or_else(String::new, |first| {
                    first.to_uppercase().chain(chars).collect()
                })
            }
            None => String::new(),
        };
        return div()
            .flex()
            .items_center()
            .gap(px(6.))
            .text_size(px(12.))
            .text_color(p.warn)
            .child(glyph(IconName::CircleStop, p.warn, 12.))
            .child(said)
            .into_any_element();
    }
    note(p, step)
}

/// A run of tool work as one line: a quiet bullet, its words, how many failed, a chevron. Open,
/// a line per call (and its thinking, when shown), each opening to its output or diff. Its
/// edits show under it as one card, open or not.
fn group_view(draw: &Draw<'_>, g: &Group<'_>, thinking: bool) -> AnyElement {
    let p = draw.p;
    let key = format!("group-{}", g.key);
    let open = draw.open(&key);
    let failed = (g.failed > 0).then(|| format!("{} failed", g.failed));
    let line = tab_stop(
        div()
            .id(ElementId::Name(key.clone().into()))
            .button_named(a11y::line(&[
                &g.label,
                failed.as_deref().unwrap_or_default(),
            ]))
            .aria_expanded(open)
            .aria_value(a11y::folded(open))
            .border_1()
            .rounded(px(6.))
            .flex()
            .items_center()
            .gap(px(8.))
            .py(px(1.))
            .cursor_pointer()
            .child(
                div()
                    .w(px(10.))
                    .flex()
                    .justify_center()
                    .child(dot(p.faint, 6.)),
            )
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_size(px(13.))
                    .text_color(p.muted)
                    .child(g.label.clone()),
            )
            .when_some(failed, |d, failed| {
                d.child(
                    div()
                        .flex_none()
                        .text_size(px(13.))
                        .text_color(p.danger)
                        .child(format!("· {failed}")),
                )
            })
            .child(div().flex_1())
            .child(glyph(
                if open {
                    IconName::ChevronDown
                } else {
                    IconName::ChevronRight
                },
                p.faint,
                11.,
            ))
            .on_click(draw.toggle(key)),
        p,
    );
    // A running group that has finished nothing yet has no line: the live line says what it's on.
    let mut column = div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .when(!g.label.is_empty(), |d| d.child(line));
    if open {
        let mut lines = div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .ml(px(4.))
            .pl(px(14.))
            .border_l_1()
            .border_color(p.border);
        let mut parts: Vec<(u64, AnyElement)> = g
            .calls
            .iter()
            .map(|call| (call.call.seq, call_row(draw, call)))
            .collect();
        if thinking {
            parts.extend(g.thoughts.iter().map(|t| (t.seq, thought(draw, t))));
        }
        parts.sort_by_key(|(seq, _)| *seq);
        for (_, part) in parts {
            lines = lines.child(part);
        }
        column = column.child(lines);
    }
    if !g.edits.is_empty() {
        column = column.child(edits_card(draw, g.key, &g.edits));
    }
    column.into_any_element()
}

/// One call of an opened group in plain words (`Read store.js`, `$ npm test`, `Edited view.ts
/// +3 −1`); open, its diff or output, and a helper's own steps.
fn call_row(draw: &Draw<'_>, call: &ToolCall<'_>) -> AnyElement {
    let p = draw.p;
    let step = call.call;
    let key = format!("call-{}", step.seq);
    let open = draw.open(&key);
    let failed = fold::call_failed(call);
    let words = fold::call_line(call);
    let command = words.starts_with("$ ");
    let row = div()
        .id(ElementId::Name(key.clone().into()))
        .button_named(a11y::line(&[&words, if failed { "failed" } else { "" }]))
        .aria_expanded(open)
        .aria_value(a11y::folded(open))
        .border_1()
        .rounded(px(6.))
        .flex()
        .items_center()
        .gap(px(7.))
        .cursor_pointer()
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .when(!open, Styled::truncate)
                .text_size(px(12.5))
                .text_color(if failed { p.danger } else { p.text })
                .when(command, |d| d.font_family("monospace").text_size(px(12.)))
                .child(words),
        )
        .when(call.result.is_none() && step.kind == StepKind::Tool, |d| {
            d.child(super::marks::spinner(
                p,
                ElementId::Name(format!("spin-{key}").into()),
                11.,
                draw.cx,
            ))
        })
        .when(failed, |d| d.child(glyph(IconName::CircleX, p.danger, 12.)))
        .child(glyph(
            if open {
                IconName::ChevronUp
            } else {
                IconName::ChevronDown
            },
            p.faint,
            10.,
        ))
        .on_click(draw.toggle(key.clone()));
    let mut column = div().flex().flex_col().gap(px(6.)).child(tab_stop(row, p));
    if open {
        if let Some(diff) = step.diff.as_deref().filter(|d| !d.trim().is_empty()) {
            column = column.child(diff_block(draw, &key, diff));
        }
        if let Some(result) = call.result
            && let Some(out) = result.text.as_deref().filter(|o| !o.trim().is_empty())
            && (step.diff.is_none() || result.failed())
        {
            let failed = result.failed();
            column = column.child(block(
                draw,
                &format!("{key}-output"),
                if failed { "Error" } else { "Output" },
                out,
                failed,
            ));
        }
        if !call.inside.is_empty() {
            column = column.child(helper_steps(draw, call, false));
        }
    }
    column.into_any_element()
}

/// The changed lines of a diff (`+ ` and `- `), and how many there are past `shown`.
fn changed_lines(diff: &str, shown: usize) -> (Vec<&str>, usize) {
    let changed: Vec<&str> = diff
        .lines()
        .filter(|line| line.starts_with("+ ") || line.starts_with("- "))
        .collect();
    let more = changed.len().saturating_sub(shown);
    (changed.into_iter().take(shown).collect(), more)
}

/// A count of lines added and removed: `+3 −1`, in green and red.
fn counts_view(p: &Pal, c: fold::Counts) -> Div {
    div()
        .flex()
        .gap(px(4.))
        .flex_none()
        .text_size(px(12.))
        .child(div().text_color(p.success).child(format!("+{}", c.add)))
        .child(
            div()
                .text_color(p.danger)
                .child(format!("\u{2212}{}", c.del)),
        )
}

/// A group's edits as one compact card. One file: its name and counts, its first changed
/// lines, then how many more (opening the whole diff). Many: `N files · +A −D`, a row per file
/// (the first three, then `+N more`), a row opening that file's diff under its name.
fn edits_card(draw: &Draw<'_>, group: u64, edits: &[EditCard]) -> AnyElement {
    let p = draw.p;
    let card = div()
        .ml(px(18.))
        .flex()
        .flex_col()
        .rounded(px(10.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .overflow_hidden();
    if let [edit] = edits {
        return one_file(draw, card, edit).into_any_element();
    }
    let total = edits
        .iter()
        .fold(fold::Counts::default(), |had, e| fold::Counts {
            add: had.add + e.counts.add,
            del: had.del + e.counts.del,
        });
    let mut card = card.child(
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(10.))
            .py(px(6.))
            .border_b_1()
            .border_color(p.border)
            .child(
                div()
                    .flex_1()
                    .text_size(px(12.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(format!("{} files", edits.len())),
            )
            .child(counts_view(p, total)),
    );
    let all_key = format!("edits-{group}");
    let all = draw.open(&all_key);
    let shown = if all { edits.len() } else { CARD_FILES };
    for edit in edits.iter().take(shown) {
        card = card.child(file_row(draw, edit));
        if draw.open(&format!("edit-{}", edit.seq)) {
            card = card.child(diff_lines(p, edit.diff.lines()));
        }
    }
    if edits.len() > CARD_FILES {
        let more = edits.len() - CARD_FILES;
        card = card.child(div().px(px(10.)).py(px(5.)).child(draw.more(
            all_key,
            all,
            format!("+{more} more"),
            "Fewer files",
        )));
    }
    card.into_any_element()
}

/// A one-file edit card: the file and its counts, its first changed lines and how many more;
/// open, the whole diff.
fn one_file(draw: &Draw<'_>, mut card: Div, edit: &EditCard) -> Div {
    let p = draw.p;
    let key = format!("edit-{}", edit.seq);
    let open = draw.open(&key);
    card = card.child(
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(10.))
            .py(px(6.))
            .child(glyph(IconName::Pencil, p.faint, 11.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(12.5))
                    .font_family("monospace")
                    .child(edit.file.clone()),
            )
            .child(counts_view(p, edit.counts)),
    );
    if open {
        return card.child(diff_lines(p, edit.diff.lines())).child(
            div()
                .px(px(10.))
                .py(px(4.))
                .child(draw.more(key, true, "", "Fewer lines")),
        );
    }
    let (lines, more) = changed_lines(&edit.diff, CARD_LINES);
    card = card.child(diff_lines(p, lines.into_iter()));
    if more > 0 {
        card = card.child(div().px(px(10.)).py(px(4.)).child(draw.more(
            key,
            false,
            format!("{more} more line{}", if more == 1 { "" } else { "s" }),
            "",
        )));
    }
    card
}

/// A file's row in a many-file card: its name and counts; a click opens its diff under it.
fn file_row(draw: &Draw<'_>, edit: &EditCard) -> Stateful<Div> {
    let p = draw.p;
    let key = format!("edit-{}", edit.seq);
    let open = draw.open(&key);
    tab_stop(
        div()
            .id(ElementId::Name(key.clone().into()))
            .button_named(format!("{} {}", edit.file, edit.counts.words()))
            .aria_expanded(open)
            .border_1()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(10.))
            .py(px(4.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(glyph(IconName::Pencil, p.faint, 11.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_size(px(12.5))
                    .font_family("monospace")
                    .child(edit.file.clone()),
            )
            .child(counts_view(p, edit.counts))
            .child(glyph(
                if open {
                    IconName::ChevronUp
                } else {
                    IconName::ChevronDown
                },
                p.faint,
                10.,
            ))
            .on_click(draw.toggle(key)),
        p,
    )
}

/// Lines of a diff in a card, coloured by what happened to each.
fn diff_lines<'a>(p: &Pal, lines: impl Iterator<Item = &'a str>) -> Div {
    let mut block = div()
        .flex()
        .flex_col()
        .py(px(2.))
        .text_size(px(11.5))
        .font_family("monospace");
    for line in lines {
        block = block.child(diff_line(p, line).px(px(10.)));
    }
    block
}

/// The one live line at the transcript's end: the ember's pulsing dot and what it is doing in
/// the present tense. Hovered, how long the turn has run and its tokens.
fn live_line(
    view: &SessionView,
    head: &Summary,
    words: &str,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> AnyElement {
    let elapsed = head
        .since
        .as_ref()
        .and_then(crate::store::tasks::clock::instant)
        .map(|since| words::timer(since, jiff::Timestamp::now()));
    let tokens = view
        .tokens()
        .filter(|t| *t > 0.)
        .map(|t| format!("{} tokens", words::tokens(t)));
    let hover = [elapsed, tokens]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
    let mark = dot(p.accent, 9.);
    let mark: AnyElement = if crate::motion::reduced(cx) {
        mark.into_any_element()
    } else {
        mark.with_animation(
            "session-live-dot",
            Animation::new(std::time::Duration::from_millis(1400))
                .repeat()
                .with_easing(pulsating_between(0.35, 1.)),
            Styled::opacity,
        )
        .into_any_element()
    };
    let line = div()
        .id("session-live-line")
        .announced(words.to_owned())
        .flex()
        .items_center()
        .gap(px(8.))
        .py(px(2.))
        .child(div().w(px(10.)).flex().justify_center().child(mark))
        .child(
            div()
                .min_w_0()
                .truncate()
                .text_size(px(13.))
                .text_color(p.text)
                .child(words.to_owned()),
        );
    if hover.is_empty() {
        line.into_any_element()
    } else {
        tip(line, hover).into_any_element()
    }
}

/// A turn's end (`Turn 3 · done`) or the runner's own note (moved account, restarted).
fn note(p: &Pal, step: &SessionStep) -> AnyElement {
    if step.kind == StepKind::End {
        let outcome = match step.outcome.as_deref() {
            Some("completed") => "done",
            Some(other) => other,
            None => "",
        };
        return div()
            .text_size(px(11.5))
            .text_color(p.faint)
            .child(format!("Turn {} · {outcome}", step.n.unwrap_or(0)))
            .into_any_element();
    }
    let text = step.text.clone().unwrap_or_default();
    let icon = if text.starts_with("Moved") {
        IconName::ArrowLeftRight
    } else {
        IconName::Info
    };
    div()
        .flex()
        .items_center()
        .gap(px(6.))
        .text_size(px(12.))
        .text_color(p.warn)
        .child(glyph(icon, p.warn, 12.))
        .child(text)
        .into_any_element()
}

/// A finished turn's calls, folded: `12 steps · Ran the tests · 1 failed`; open, each call.
fn folded(draw: &Draw<'_>, calls: &[ToolCall<'_>]) -> AnyElement {
    let p = draw.p;
    let first = calls.first().map_or(0, |c| c.call.seq);
    let key = format!("tools-{first}");
    let open = draw.open(&key);
    let failed = calls.iter().any(ToolCall::failed);
    let line = turns::folded(calls);
    let mut fold = div().flex().flex_col().gap(px(4.)).child(tab_stop(
        div()
            .id(ElementId::Name(key.clone().into()))
            // Read as its line, open or folded.
            .button_named(line.clone())
            .aria_expanded(open)
            .aria_value(a11y::folded(open))
            .border_1()
            .rounded(px(6.))
            .flex()
            .items_center()
            .gap(px(6.))
            .cursor_pointer()
            .child(glyph(
                if open {
                    IconName::ChevronDown
                } else {
                    IconName::ChevronRight
                },
                p.faint,
                11.,
            ))
            .child(glyph(IconName::Wrench, p.muted, 12.))
            .child(
                div()
                    .truncate()
                    .text_size(px(12.5))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(if failed { p.danger } else { p.text })
                    .child(line),
            )
            .on_click(draw.toggle(key)),
        p,
    ));
    if open {
        for call in calls {
            fold = fold.child(tool_line(draw, call, false, false));
        }
    }
    fold.into_any_element()
}

/// One call as a compact line (or a finished thought); open, its input and output, and a
/// helper's own steps.
pub(crate) fn tool_line(
    draw: &Draw<'_>,
    call: &ToolCall<'_>,
    live: bool,
    peek: bool,
) -> AnyElement {
    if call.is_thought() {
        return thought(draw, call.call);
    }
    let p = draw.p;
    let step = call.call;
    let key = format!("call-{}", step.seq);
    let open = draw.open(&key);
    let icon = match ToolIcon::of(step.name.as_deref()) {
        ToolIcon::Terminal => IconName::Terminal,
        ToolIcon::Document => IconName::FileText,
        ToolIcon::Pencil => IconName::Pencil,
        ToolIcon::Search => IconName::Search,
        ToolIcon::People => IconName::Users,
        ToolIcon::Globe => IconName::Globe,
        ToolIcon::Checklist => IconName::ListChecks,
        ToolIcon::Wrench => IconName::Wrench,
    };
    let mut head = div()
        .id(ElementId::Name(key.clone().into()))
        // Read as the call's line, failed or not, open or folded.
        .button_named(a11y::line(&[
            &turns::tool_line(step),
            if call.failed() { "failed" } else { "" },
        ]))
        .aria_expanded(open)
        .aria_value(a11y::folded(open))
        .border_1()
        .rounded(px(6.))
        .flex()
        .items_center()
        .gap(px(7.))
        .cursor_pointer()
        .child(div().w(px(16.)).child(glyph(icon, p.muted, 12.)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .when(!open, Styled::truncate)
                .text_size(px(12.))
                .font_family("monospace")
                .child(turns::tool_line(step)),
        );
    if call.result.is_none() && live {
        head = head.child(super::marks::spinner(
            p,
            ElementId::Name(format!("spin-{key}").into()),
            12.,
            draw.cx,
        ));
    } else if call.failed() {
        head = head.child(glyph(IconName::CircleX, p.danger, 12.));
    }
    if !call.inside.is_empty() {
        head = head.child(
            div()
                .text_size(px(11.))
                .text_color(p.muted)
                .child(call.helper_calls().to_string()),
        );
    }
    head = head.child(glyph(
        if open {
            IconName::ChevronUp
        } else {
            IconName::ChevronDown
        },
        p.faint,
        10.,
    ));
    let mut column = div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .py(px(1.))
        .child(tab_stop(head.on_click(draw.toggle(key.clone())), p));
    if peek && !open && !call.is_agent() {
        column = column.child(live::peek(p, call));
    }
    if open {
        column = tool_line_details(draw, call, live, &key, column);
    }
    column.into_any_element()
}

fn tool_line_details(
    draw: &Draw<'_>,
    call: &ToolCall<'_>,
    live: bool,
    key: &str,
    mut column: Div,
) -> Div {
    let step = call.call;
    if let Some(diff) = step.diff.as_deref().filter(|d| !d.trim().is_empty()) {
        column = column.child(diff_block(draw, key, diff));
    } else if let Some(input) = step.input.as_deref().filter(|i| !i.trim().is_empty()) {
        column = column.child(block(draw, &format!("{key}-input"), "Input", input, false));
    }
    if let Some(result) = call.result
        && let Some(out) = result.text.as_deref().filter(|o| !o.trim().is_empty())
    {
        let failed = result.failed();
        column = column.child(block(
            draw,
            &format!("{key}-output"),
            if failed { "Error" } else { "Output" },
            out,
            failed,
        ));
    }
    if !call.inside.is_empty() {
        column = column.child(helper_steps(draw, call, live));
    }
    column
}

/// A helper agent's own steps inside its call, indented with a line beside them.
fn helper_steps(draw: &Draw<'_>, call: &ToolCall<'_>, live: bool) -> Div {
    let p = draw.p;
    let mut steps = div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .pl(px(12.))
        .border_l_2()
        .border_color(p.border)
        .child(
            div()
                .text_size(px(11.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.muted)
                .child("Helper agent's steps"),
        );
    for item in turns::items(&call.inside, call.call.call.as_ref()) {
        steps = steps.child(match &item {
            Item::Said(step) => div()
                .text_size(px(12.))
                .line_clamp(8)
                .child(step.text.clone().unwrap_or_default())
                .into_any_element(),
            Item::Tools(calls) => {
                let mut run = div().flex().flex_col().gap(px(4.));
                for call in calls {
                    run = run.child(tool_line(draw, call, live, false));
                }
                run.into_any_element()
            }
            Item::Note(step) => note(p, step),
            Item::Question(step) => question(draw, step, false, None),
            Item::Todos(_) => div().into_any_element(),
        });
    }
    steps
}

/// A finished thinking block: `Thought for 6s`; open, what it thought, when it shared it.
fn thought(draw: &Draw<'_>, step: &SessionStep) -> AnyElement {
    let p = draw.p;
    let text = step.text.clone().unwrap_or_default();
    let has = !text.trim().is_empty();
    let key = format!("thought-{}", step.seq);
    let open = draw.open(&key);
    let label = step.ms.map_or_else(
        || "Thought".to_owned(),
        |ms| format!("Thought for {}s", (ms / 1000).max(1)),
    );
    let label_said = label.clone();
    let mut row = div()
        .id(ElementId::Name(key.clone().into()))
        .border_1()
        .rounded(px(6.))
        .flex()
        .items_center()
        .gap(px(7.))
        .child(div().w(px(16.)).child(glyph(IconName::Brain, p.muted, 12.)))
        .child(
            div()
                .text_size(px(12.))
                .italic()
                .text_color(p.muted)
                .child(label),
        );
    if has {
        row = row
            .button_named(label_said)
            .aria_expanded(open)
            .aria_value(a11y::folded(open))
            .cursor_pointer()
            .child(div().flex_1())
            .child(glyph(
                if open {
                    IconName::ChevronUp
                } else {
                    IconName::ChevronDown
                },
                p.faint,
                10.,
            ))
            .on_click(draw.toggle(key));
    }
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .child(tab_stop(row, p))
        .when(open && has, |d| {
            d.child(
                div()
                    .w_full()
                    .min_w_0()
                    .overflow_hidden()
                    .pl(px(23.))
                    .text_size(px(12.))
                    .italic()
                    .text_color(p.muted)
                    .child(text),
            )
        })
        .into_any_element()
}

/// A tool's input or output, monospaced, twelve lines until More; red for an error.
fn block(draw: &Draw<'_>, key: &str, title: &'static str, text: &str, red: bool) -> AnyElement {
    let p = draw.p;
    let open = draw.open(key);
    let long = is_long_block(text);
    let shown: SharedString = if long && !open {
        text.lines()
            .take(BLOCK_LINES)
            .collect::<Vec<_>>()
            .join("\n")
            .into()
    } else {
        text.to_owned().into()
    };
    div()
        .flex()
        .flex_col()
        .w_full()
        .min_w_0()
        .max_w_full()
        .overflow_hidden()
        .gap(px(3.))
        .p(px(8.))
        .rounded(px(8.))
        .bg(p.hover)
        .child(
            div()
                .text_size(px(11.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.muted)
                .child(title),
        )
        .child(
            div()
                .w_full()
                .min_w_0()
                .overflow_hidden()
                .text_size(px(11.5))
                .font_family("monospace")
                .text_color(if red { p.danger } else { p.text })
                .child(SelectableText::new(
                    ElementId::Name(format!("block-{key}-{open}").into()),
                    shown,
                )),
        )
        .when(long, |d| {
            d.child(draw.more(key.to_owned(), open, "More", "Less"))
        })
        .into_any_element()
}

/// An edit's changed lines: removed in red, added in green, sixteen until the rest.
fn diff_block(draw: &Draw<'_>, key: &str, diff: &str) -> AnyElement {
    let p = draw.p;
    let key = format!("{key}-diff");
    let open = draw.open(&key);
    let lines: Vec<&str> = diff.lines().collect();
    let more = lines.len().saturating_sub(DIFF_LINES);
    let mut block = div()
        .flex()
        .flex_col()
        .w_full()
        .min_w_0()
        .max_w_full()
        .overflow_hidden()
        .p(px(8.))
        .rounded(px(8.))
        .bg(p.hover)
        .text_size(px(11.5))
        .font_family("monospace");
    for line in lines
        .iter()
        .take(if open { lines.len() } else { DIFF_LINES })
    {
        block = block.child(diff_line(p, line));
    }
    if more > 0 {
        block = block.child(
            draw.more(key, open, format!("{more} more lines"), "Less")
                .mt(px(4.)),
        );
    }
    block.into_any_element()
}

/// One line of a diff, coloured by what happened to it.
pub(crate) fn diff_line(p: &Pal, line: &str) -> Div {
    let (color, fill) = if line.starts_with("- ") {
        (p.danger, Some(p.danger.opacity(0.08)))
    } else if line.starts_with("+ ") {
        (p.success, Some(p.success.opacity(0.08)))
    } else {
        (p.muted, None)
    };
    div()
        .w_full()
        .min_w_0()
        .overflow_hidden()
        .text_color(color)
        .when_some(fill, Styled::bg)
        .child(if line.is_empty() {
            " ".to_owned()
        } else {
            line.to_owned()
        })
}

/// What a session asks the user, headed `NEEDS YOUR ANSWER · <header>` while it waits: each
/// question with its options, none picked; while it waits a click on one answers it at once.
/// Once answered, `You chose …` (or what was written instead).
fn question(draw: &Draw<'_>, step: &SessionStep, asking: bool, answer: Option<&str>) -> AnyElement {
    let p = draw.p;
    let one = step.questions.len() == 1;
    let header = step
        .questions
        .first()
        .and_then(|q| q.header.as_deref())
        .filter(|h| one && !h.trim().is_empty());
    let lead = if asking {
        "NEEDS YOUR ANSWER"
    } else {
        "IT ASKED YOU"
    };
    let heading = header.map_or_else(
        || lead.to_owned(),
        |h| format!("{lead} · {}", h.to_uppercase()),
    );
    let mut card = div()
        .flex()
        .flex_col()
        .gap(px(10.))
        .p(px(14.))
        .rounded(px(12.))
        .border_1()
        .border_color(if asking { p.accent } else { p.border })
        .bg(p.card)
        .child(
            div()
                .text_size(px(11.5))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(if asking { p.accent } else { p.muted })
                .child(heading),
        );
    let mut picked = None;
    for (qi, q) in step.questions.iter().enumerate() {
        let mut part = div().flex().flex_col().gap(px(6.));
        if !one && let Some(header) = q.header.as_deref().filter(|h| !h.trim().is_empty()) {
            part = part.child(
                div()
                    .text_size(px(11.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.muted)
                    .child(header.to_uppercase()),
            );
        }
        part = part.child(
            div()
                .text_size(px(15.))
                .font_weight(FontWeight::SEMIBOLD)
                .when(reads::starts_right(&q.question), Styled::text_right)
                .child(q.question.clone()),
        );
        for (oi, option) in q.options.iter().enumerate() {
            let sends = turns::answer(step, qi, oi);
            let chosen =
                answer.is_some_and(|a| a.trim() == option.label || Some(a) == sends.as_deref());
            if chosen {
                picked = Some(option.label.as_str());
            }
            part = part.child(option_button(
                draw,
                step.seq,
                (qi, oi),
                option,
                asking.then_some(sends).flatten(),
                chosen,
            ));
        }
        card = card.child(part);
    }
    let foot = if asking {
        Some("Or write your own answer below.".to_owned())
    } else {
        match (picked, answer) {
            (Some(label), _) => Some(format!("You chose {label}")),
            (None, Some(answer)) => Some(format!(
                "You answered: {}",
                answer.lines().next().unwrap_or_default()
            )),
            (None, None) => None,
        }
    };
    card.when_some(foot, |d, foot| {
        d.child(div().text_size(px(12.5)).text_color(p.muted).child(foot))
    })
    .into_any_element()
}

/// One option of a question: its label and what it means. With `sends` (while the question
/// waits), a click sends it as the answer; else it is dimmed, but for the one `chosen`.
fn option_button(
    draw: &Draw<'_>,
    seq: u64,
    (qi, oi): (usize, usize),
    option: &emberhut_api::runner::steps::QuestionOption,
    sends: Option<String>,
    chosen: bool,
) -> AnyElement {
    let p = draw.p;
    let button = div()
        .id(ElementId::Name(format!("answer-{seq}-{qi}-{oi}").into()))
        // Read as one answer: its label and what it means.
        .button_named(a11y::line(&[
            &option.label,
            option.description.as_deref().unwrap_or_default(),
        ]))
        .border_1()
        .flex()
        .flex_col()
        .gap(px(2.))
        .px(px(12.))
        .py(px(8.))
        .rounded(px(10.))
        .bg(p.hover)
        .when(chosen, |d| d.border_color(p.accent))
        .child(
            div()
                .text_size(px(13.5))
                .font_weight(FontWeight::SEMIBOLD)
                .child(option.label.clone()),
        )
        .when_some(
            option.description.clone().filter(|d| !d.trim().is_empty()),
            |d, description| {
                d.child(
                    div()
                        .text_size(px(12.5))
                        .text_color(p.muted)
                        .child(description),
                )
            },
        );
    match sends {
        Some(sends) => tab_stop(
            button
                .cursor_pointer()
                .hover(|d| d.border_color(p.accent))
                .on_click(draw.cx.listener(move |page, _, _, cx| {
                    page.answer(&sends, cx);
                })),
            p,
        )
        .into_any_element(),
        None => button.when(!chosen, |d| d.opacity(0.6)).into_any_element(),
    }
}
