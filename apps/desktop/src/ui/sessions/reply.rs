//! A session page's box, for driving it by hand: the field (Return sends, Shift-Return a new
//! line), the files added to the message and Send. While a turn runs, Stop is always there
//! (Esc), and once something is typed two equal buttons choose: Queue (it runs after this turn;
//! Return) or Send now (the turn stops, then it runs; ⌘Return), with the keys in a hint row
//! under the box. Typing `/` first lists the shortcuts, each filling the field with its words.
//! On the user's own session it takes pictures and files. A message that didn't go comes back
//! into the box, its files too.

use std::path::PathBuf;

use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::component::spinner::Spinner;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Div, ElementId, Entity, FontWeight, PathPromptOptions, Subscription, Window,
    div, px,
};

use super::page::SessionPage;
use crate::store::sessions::files::SessionFiles;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::palette::Pal;
use crate::ui::tasks::marks::glyph;

/// The page's field.
pub(crate) struct Reply {
    field: Entity<TextareaState>,
    /// Whether the box is for the user's own session (it takes files then).
    direct: bool,
    /// Whether the session waits on the user's answer to a question.
    waiting: bool,
    /// The session's count of messages that went, as last seen.
    sent_seen: u64,
    _enter: Subscription,
}

impl Reply {
    /// A field for the user's own session (`direct`) or the assistant's.
    pub(crate) fn new(
        direct: bool,
        window: &mut Window,
        cx: &mut Context<'_, SessionPage>,
    ) -> Self {
        let field = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 6)
                .submit_on_enter(true)
                .placeholder(prompt(false))
        });
        let enter = cx.subscribe_in(&field, window, |page, _, event: &InputEvent, window, cx| {
            match event {
                InputEvent::PressEnter {
                    secondary: true, ..
                } => page.send_now(window, cx),
                InputEvent::PressEnter { shift: false, .. } => {
                    let text = page.reply.text(cx);
                    match shortcuts(&text).first() {
                        // Return on a shortcut picks it; the next Return sends it.
                        Some((_, words)) if *words != text => {
                            page.reply.restore(words, window, cx);
                        }
                        _ => page.send(window, cx),
                    }
                }
                // The box's buttons and the shortcuts follow what is typed.
                InputEvent::Change => cx.notify(),
                _ => {}
            }
        });
        Self {
            field,
            direct,
            waiting: false,
            sent_seen: 0,
            _enter: enter,
        }
    }

    /// Makes the box the user's own session's (`direct`: it takes files) or the assistant's, as
    /// the session turns out to be once it has loaded.
    pub(crate) fn set_direct(&mut self, direct: bool, _: &mut Window, _: &mut App) {
        self.direct = direct;
    }

    /// Words the field for a question waiting on the user's answer, or not.
    pub(crate) fn set_waiting(&mut self, waiting: bool, window: &mut Window, cx: &mut App) {
        if self.waiting == waiting {
            return;
        }
        self.waiting = waiting;
        self.field.update(cx, |field, cx| {
            field.set_placeholder(prompt(waiting), window, cx);
        });
    }

    /// Whether the box is for the user's own session (it takes files then).
    pub(crate) fn is_direct(&self) -> bool {
        self.direct
    }

    /// What the field holds.
    pub(crate) fn text(&self, cx: &App) -> String {
        self.field.read(cx).value().to_string()
    }

    /// The count of messages that went, as last seen.
    pub(crate) fn sent_seen(&self) -> u64 {
        self.sent_seen
    }

    /// A message went: the count moves on.
    pub(crate) fn sent(&mut self, count: u64, _: &mut Window, _: &mut App) {
        self.sent_seen = count;
    }

    /// A message is on its way: the field empties (it comes back if the message doesn't go).
    pub(crate) fn sending(&mut self, window: &mut Window, cx: &mut App) {
        self.clear(window, cx);
    }

    /// Empties the field.
    pub(crate) fn clear(&mut self, window: &mut Window, cx: &mut App) {
        self.field
            .update(cx, |field, cx| field.set_value("", window, cx));
    }

    /// Puts the words of a message that didn't go back in the field.
    pub(crate) fn restore(&mut self, text: &str, window: &mut Window, cx: &mut App) {
        self.field
            .update(cx, |field, cx| field.set_value(text.to_owned(), window, cx));
    }
}

/// The empty field's words: an answer to the question waiting, or a message.
fn prompt(waiting: bool) -> &'static str {
    if waiting {
        "Answer, or write your own"
    } else {
        "Message the agent"
    }
}

/// The shortcuts typing `/` lists: each fills the field with its words (the user still sends).
pub(crate) const SHORTCUTS: [(&str, &str); 5] = [
    ("/continue", "Carry on"),
    ("/status", "Where are you? Two lines."),
    ("/test", "Run the tests and fix what fails"),
    ("/plan", "Show me your plan before changing more"),
    ("/short", "Keep replies short"),
];

/// The shortcuts for what is typed: those it starts, while it is a `/` and a word.
#[must_use]
pub(crate) fn shortcuts(typed: &str) -> Vec<(&'static str, &'static str)> {
    let typed = typed.trim_end();
    if !typed.starts_with('/') || typed.contains(char::is_whitespace) {
        return Vec::new();
    }
    SHORTCUTS
        .into_iter()
        .filter(|(name, _)| name.starts_with(typed))
        .collect()
}

/// The key that sends now: ⌘Return on a Mac, Ctrl-Return elsewhere.
const SEND_NOW_KEY: &str = if cfg!(target_os = "macos") {
    "⌘↵"
} else {
    "Ctrl ↵"
};

/// Send (`ready`: with something to send), or a spinner while a message is on its way.
fn send_button(sending: bool, ready: bool, p: &Pal, cx: &Context<'_, SessionPage>) -> AnyElement {
    if sending {
        return a11y::said("session-sending", "Sending…")
            .p(px(4.))
            .child(Spinner::new().color(p.muted))
            .into_any_element();
    }
    div()
        .id("session-send")
        .button_named("Send")
        .accessibility_id("session send")
        .p(px(3.))
        .cursor_pointer()
        .child(glyph(
            IconName::CircleArrowUp,
            if ready { p.accent } else { p.faint },
            24.,
        ))
        .on_click(cx.listener(|page, _, window, cx| page.send(window, cx)))
        .test_support()
        .into_any_element()
}

/// The box: the shortcuts while `/` is typed, the files, the field with Stop while a turn
/// runs (else Send), Queue and Send now once something is typed while it runs, and the keys.
pub(crate) fn composer(
    page: &SessionPage,
    running: bool,
    note: &str,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> Div {
    let direct = page.reply.is_direct();
    let files = page.files.read(cx);
    let typed = page.reply.text(cx);
    let ready = !typed.trim().is_empty() || !files.files().is_empty();
    let sending = page.is_busy(cx);
    let mut column = div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .px(px(20.))
        .pt(px(8.))
        .pb(px(10.))
        .border_t_1()
        .border_color(p.border);
    if !note.is_empty() {
        column = column.child(
            div()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(note.to_owned()),
        );
    }
    let picks = shortcuts(&typed);
    if !picks.is_empty() {
        column = column.child(shortcut_list(&picks, p, cx));
    }
    if direct {
        column = attached(column, &page.files, files, p);
    }
    column = column.child(field_row(page, (running, sending, ready), p, cx));
    // A shortcut being picked isn't a message yet: Queue and Send now wait for it.
    if running && ready && !sending && picks.is_empty() {
        column = column.child(
            div()
                .flex()
                .gap(px(8.))
                .child(choice(
                    "session-queue",
                    "Queue",
                    "Runs after this turn",
                    p,
                    cx.listener(|page, _, window, cx| page.send(window, cx)),
                ))
                .child(choice(
                    "session-send-now",
                    "Send now",
                    "Stops this turn, then runs yours",
                    p,
                    cx.listener(|page, _, window, cx| page.send_now(window, cx)),
                )),
        );
    }
    if running {
        column = column.child(hints(p));
    }
    if direct && let Some(error) = page.dictation.error() {
        column = column.child(
            a11y::said("session-dictation-problem", error.to_owned())
                .text_size(px(11.5))
                .text_color(p.warn)
                .child(error.to_owned()),
        );
    }
    column
}

/// The box itself: attach (on the user's own session), the field (or a recording), the mic,
/// then Stop while a turn runs, else Send. `(running, sending, ready)`: a turn runs, a message
/// is on its way, something is typed.
fn field_row(
    page: &SessionPage,
    (running, sending, ready): (bool, bool, bool),
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> Div {
    let direct = page.reply.is_direct();
    let mut row = div()
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(10.))
        .py(px(6.))
        .rounded(px(14.))
        .border_1()
        .border_color(p.border)
        .bg(p.surface);
    if direct {
        let box_ = page.files.clone();
        row = row.child(
            div()
                .id("session-attach")
                .button_named("Attach files")
                .p(px(5.))
                .rounded(px(6.))
                .cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .child(glyph(IconName::Plus, p.muted, 17.))
                .on_click(move |_, _, cx| pick_files(&box_, cx)),
        );
    }
    if direct && page.dictation.is_listening() {
        row = row.child(recording(page, p, cx));
    } else {
        row = row.child(
            div()
                .flex_1()
                .min_w_0()
                .child(Textarea::new(&page.reply.field).appearance(false)),
        );
        if direct && page.dictation.is_available() {
            row = row.child(mic(page, p, cx));
        }
    }
    if running {
        row = row.child(stop_button(p, cx));
        if sending {
            row = row.child(send_button(true, ready, p, cx));
        }
    } else {
        row = row.child(send_button(sending, ready, p, cx));
    }
    row
}

/// Stop, always there while a turn runs: a square and the word, in the danger tint.
fn stop_button(p: &Pal, cx: &Context<'_, SessionPage>) -> impl IntoElement {
    div()
        .id("session-stop-turn")
        .button_named("Stop this turn")
        .accessibility_id("session stop")
        .flex()
        .flex_none()
        .items_center()
        .gap(px(6.))
        .px(px(10.))
        .py(px(5.))
        .rounded(px(9.))
        .bg(p.danger.opacity(0.12))
        .text_color(p.danger)
        .text_size(px(13.))
        .font_weight(FontWeight::SEMIBOLD)
        .cursor_pointer()
        .hover(|d| d.bg(p.danger.opacity(0.2)))
        .child(div().size(px(10.)).rounded(px(2.)).bg(p.danger))
        .child("Stop")
        .on_click(cx.listener(|page, _, _, cx| page.stop_turn(cx)))
}

/// One of Queue and Send now: an outline button half the box wide, with what it does on hover.
fn choice(
    id: &'static str,
    label: &'static str,
    what: &'static str,
    p: &Pal,
    on_click: impl Fn(&gpui_kit::ClickEvent, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    crate::ui::controls::tip(
        div()
            .id(id)
            .button_named(label)
            .hint(what)
            .flex_1()
            .flex()
            .justify_center()
            .py(px(6.))
            .rounded(px(9.))
            .border_1()
            .border_color(p.border)
            .bg(p.surface)
            .text_size(px(13.))
            .font_weight(FontWeight::MEDIUM)
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(label)
            .on_click(on_click),
        what,
    )
}

/// The keys while a turn runs: `⌘↵ Send now · ↵ Queue · Esc Stop · / Shortcuts`.
fn hints(p: &Pal) -> Div {
    let key = |cap: &'static str, what: &'static str| {
        div()
            .flex()
            .items_center()
            .gap(px(5.))
            .child(
                div()
                    .px(px(5.))
                    .rounded(px(4.))
                    .border_1()
                    .border_color(p.border)
                    .text_size(px(11.))
                    .text_color(p.muted)
                    .child(cap),
            )
            .child(div().text_size(px(12.)).text_color(p.muted).child(what))
    };
    div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(px(14.))
        .px(px(4.))
        .child(key(SEND_NOW_KEY, "Send now"))
        .child(key("↵", "Queue"))
        .child(key("Esc", "Stop"))
        .child(key("/", "Shortcuts"))
}

/// The shortcuts for what is typed: each its name and its words; a click fills the field.
fn shortcut_list(
    picks: &[(&'static str, &'static str)],
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> Div {
    let mut list = div()
        .flex()
        .flex_col()
        .py(px(4.))
        .rounded(px(10.))
        .border_1()
        .border_color(p.border)
        .bg(p.surface)
        .shadow_md();
    for (name, words) in picks {
        let words: &'static str = words;
        list = list.child(
            div()
                .id(ElementId::Name(format!("shortcut-{name}").into()))
                .button_named(a11y::line(&[name, words]))
                .flex()
                .items_center()
                .gap(px(12.))
                .px(px(12.))
                .py(px(5.))
                .cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .child(
                    div()
                        .w(px(80.))
                        .text_size(px(12.5))
                        .font_family("monospace")
                        .text_color(p.accent)
                        .child(*name),
                )
                .child(div().text_size(px(13.)).text_color(p.muted).child(words))
                .on_click(cx.listener(move |page, _, window, cx| {
                    page.reply.restore(words, window, cx);
                    cx.notify();
                })),
        );
    }
    list
}

/// The mic: it starts dictating (a spinner while the words are on their way).
fn mic(page: &SessionPage, p: &Pal, cx: &Context<'_, SessionPage>) -> impl IntoElement {
    let preparing = page.dictation.is_preparing();
    div()
        .id("session-dictate")
        .button_named("Dictate")
        .accessibility_id("session dictate")
        .p(px(5.))
        .rounded(px(6.))
        .cursor_pointer()
        .hover(|d| d.bg(p.hover))
        .child(if preparing {
            super::marks::spinner(p, "session-dictation-spin", 16., cx)
        } else {
            glyph(IconName::Mic, p.muted, 17.).into_any_element()
        })
        .when(!preparing, |d| {
            d.on_click(cx.listener(|page, _, window, cx| page.start_dictation(window, cx)))
        })
}

/// A recording in the field's place: ✕ drops it, the time, ✓ turns it into words.
fn recording(page: &SessionPage, p: &Pal, cx: &Context<'_, SessionPage>) -> impl IntoElement {
    div()
        .flex_1()
        .flex()
        .items_center()
        .gap(px(10.))
        .px(px(10.))
        .py(px(6.))
        .rounded(px(10.))
        .bg(p.hover)
        .child(
            div()
                .id("session-drop-dictation")
                .button_named("Cancel recording")
                .cursor_pointer()
                .child(glyph(IconName::X, p.muted, 15.))
                .on_click(cx.listener(|page, _, _, cx| page.drop_dictation(cx))),
        )
        .child(crate::ui::widgets::dot(p.danger, 8.))
        .child(
            div()
                .flex_1()
                .text_size(px(13.))
                .child(crate::dictation::clock(page.dictation.elapsed())),
        )
        .child(
            div()
                .id("session-done-dictation")
                .button_named("Done recording")
                .cursor_pointer()
                .child(glyph(IconName::Check, p.accent, 17.))
                .on_click(cx.listener(|page, _, window, cx| page.stop_dictation(window, cx))),
        )
}

/// The files added to the message, each with its ✕, and a spinner while one uploads.
fn attached(mut column: Div, box_: &Entity<SessionFiles>, files: &SessionFiles, p: &Pal) -> Div {
    if files.files().is_empty() && !files.is_uploading() && files.note().is_none() {
        return column;
    }
    let mut chips = div().flex().flex_wrap().gap(px(6.));
    for (i, file) in files.files().iter().enumerate() {
        let box_ = box_.clone();
        chips = chips.child(
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .px(px(8.))
                .py(px(4.))
                .rounded(px(8.))
                .border_1()
                .border_color(p.border)
                .text_size(px(12.))
                .child(glyph(IconName::File, p.muted, 13.))
                .child(file.name.clone())
                .child(
                    div()
                        .id(ElementId::NamedInteger(
                            "session-file-remove".into(),
                            i as u64,
                        ))
                        .button_named(format!("Remove {}", file.name))
                        .cursor_pointer()
                        .child(glyph(IconName::X, p.muted, 12.))
                        .on_click(move |_, _, cx| box_.update(cx, |b, cx| b.remove(i, cx))),
                ),
        );
    }
    if files.is_uploading() {
        chips = chips.child(Spinner::new().small().color(p.muted));
    }
    column = column.child(chips);
    if let Some(note) = files.note() {
        column = column.child(
            div()
                .text_size(px(11.5))
                .text_color(p.warn)
                .child(note.to_owned()),
        );
    }
    column
}

/// Asks for files to add to the message.
fn pick_files(box_: &Entity<SessionFiles>, cx: &mut App) {
    let picked = cx.prompt_for_paths(PathPromptOptions {
        files: true,
        directories: false,
        multiple: true,
        prompt: Some("Add".into()),
    });
    let box_ = box_.clone();
    cx.spawn(async move |cx| {
        let paths: Vec<PathBuf> = match picked.await {
            Ok(Ok(Some(paths))) => paths,
            Ok(Ok(None)) => return,
            Ok(Err(error)) => {
                log::warn!("the file picker failed: {error}");
                return;
            }
            Err(error) => {
                log::warn!("the file picker went away: {error}");
                return;
            }
        };
        box_.update(cx, |box_, cx| box_.add(paths, cx));
    })
    .detach();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slash_lists_the_shortcuts_it_starts() {
        assert_eq!(shortcuts("/").len(), SHORTCUTS.len());
        assert_eq!(
            shortcuts("/s"),
            [
                ("/status", "Where are you? Two lines."),
                ("/short", "Keep replies short")
            ]
        );
        assert_eq!(
            shortcuts("/test "),
            [("/test", "Run the tests and fix what fails")]
        );
        assert!(
            shortcuts("/test now").is_empty(),
            "past a word it is a message"
        );
        assert_eq!(shortcuts("carry on"), [], "words aren't a shortcut");
        assert_eq!(shortcuts("/nope"), []);
    }
}
