//! A session's page, live: its head (status, where, its tasks, the technical-details and
//! thinking switches), its checklist pinned under it (its task's plan, else its to-do list),
//! the transcript (calm, or with its technical details) with the model's words appearing as
//! they are typed, and a box to drive it by hand. It follows the newest step only while it is
//! at the end: scrolled up it stays put, and a New activity pill brings it back. Opening or
//! folding a part never moves what is read, and a session opens on the agent's newest words.
//! While a turn runs the box has Stop (Esc), and what is typed is queued behind the turn (↵) or
//! sent now (⌘↵), the turn stopped first. Stop in the head asks first on the assistant's session
//! and drops what is queued; on the user's own it ends only the turn (⌘.), and its settings
//! change the next turn's model and effort.
//!
//! The same page shows a helper agent's own steps (read only), an external thread (read only, its
//! latest steps every 10 s) and a new session's draft (its first message opens it). It shows
//! the place of the page its window's column has on top.

use std::collections::HashSet;

use emberhut_api::runner::actions::SessionSettings;
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, Div, Entity, FocusHandle, ScrollHandle, Subscription, WeakEntity, Window, div,
    point, px,
};

use super::reply::{self, Reply};
use super::{
    CONTEXT, EscapeStop, NewSession, StopTurn, checklist, head, live, t3_page, transcript,
};
use crate::store::sessions::files::SessionFiles;
use crate::store::sessions::places::{SessionKey, SessionPlace};
use crate::store::sessions::sheet::DraftSession;
use crate::store::sessions::summary::{self, Summary};
use crate::store::sessions::t3::T3Watch;
use crate::store::sessions::watch::SessionWatch;
use crate::store::{Page, Store};
use crate::ui::column::Column;
use crate::ui::palette::pal;
use crate::ui::widgets::scroller;

/// How often a running session's page redraws, for its timers.
const TICK: std::time::Duration = std::time::Duration::from_secs(1);

/// How close to the end the page counts as at its newest step.
const NEAR_END: f32 = 48.;

/// Where a transcript's scrolling stands.
#[derive(Debug)]
struct Follow {
    /// The page stays on the newest step; only the user's own scrolling up (or opening a part
    /// above the end) turns it off.
    following: bool,
    /// Something new came while the page wasn't following: the New activity pill shows.
    new_activity: bool,
    /// The session's first load is in and the page hasn't landed on its newest words yet.
    landing: bool,
    /// The scroller's child a page opening lands on, as last drawn.
    land_at: Option<usize>,
}

impl Follow {
    /// A page just opened: following, nothing new, not landed.
    fn new() -> Self {
        Self {
            following: true,
            new_activity: false,
            landing: false,
            land_at: None,
        }
    }
}

/// What the page shows now.
enum Shown {
    /// Nothing (the column shows another page).
    Nothing,
    /// A session, or a helper's steps.
    Session(Entity<SessionWatch>),
    /// A new session's draft; once its first message opened it, the session.
    Draft {
        draft: Entity<DraftSession>,
        opened: Option<Entity<SessionWatch>>,
    },
    /// An external thread.
    Thread(Entity<T3Watch>),
    /// A thread of work in flight not on a runner, read only.
    Work(emberhut_api::ids::WorkId),
}

/// A session's page.
pub(crate) struct SessionPage {
    /// The page itself, for the menus' callbacks.
    pub(super) this: WeakEntity<SessionPage>,
    pub(super) store: Entity<Store>,
    shown_key: Option<SessionKey>,
    shown: Shown,
    /// What the page heard of the session it shows (dropped with it).
    watching: Vec<Subscription>,
    pub(super) reply: Reply,
    pub(super) files: Entity<SessionFiles>,
    pub(super) scroll: ScrollHandle,
    focus: FocusHandle,
    /// Where the transcript's scrolling stands.
    follow: Follow,
    /// The folded parts opened, by key.
    open: HashSet<String>,
    /// Stop was pressed on a session that asks first.
    pub(super) confirm_stop: bool,
    /// Dictation into the box of the user's own session.
    pub(super) dictation: crate::dictation::Dictation,
    /// The steps and typed words last drawn, to follow what comes.
    drawn: (u64, usize),
    /// Whether the session's first load was in when last drawn.
    loaded: bool,
}

impl SessionPage {
    /// The page over `store`, showing what `column` has on top.
    pub(crate) fn new(
        store: Entity<Store>,
        column: &Entity<Column>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        cx.observe_in(column, window, |this, column, window, cx| {
            let key = match column.read(cx).current() {
                Some(Page::Session(key)) => Some(key),
                _ => None,
            };
            this.show(key, window, cx);
        })
        .detach();
        cx.observe_in(&store, window, |this, _, window, cx| {
            this.follow_kind(window, cx);
            this.follow_plan(cx);
            cx.notify();
        })
        .detach();
        let files = store.update(cx, |store, cx| store.session_files(cx));
        cx.observe(&files, |_, _, cx| cx.notify()).detach();
        let mut page = Self {
            this: cx.entity().downgrade(),
            reply: Reply::new(false, window, cx),
            store,
            shown_key: None,
            shown: Shown::Nothing,
            watching: Vec::new(),
            files,
            scroll: ScrollHandle::new(),
            focus: cx.focus_handle(),
            follow: Follow::new(),
            open: HashSet::new(),
            confirm_stop: false,
            dictation: crate::dictation::Dictation::system(),
            drawn: (0, 0),
            loaded: false,
        };
        let key = match column.read(cx).current() {
            Some(Page::Session(key)) => Some(key),
            _ => None,
        };
        page.show(key, window, cx);
        page
    }

    /// Shows the place of `key` (none: nothing, and the session it showed is let go).
    fn show(&mut self, key: Option<SessionKey>, window: &mut Window, cx: &mut Context<'_, Self>) {
        if key == self.shown_key {
            return;
        }
        self.shown_key = key;
        self.watching.clear();
        self.open.clear();
        self.confirm_stop = false;
        self.follow = Follow::new();
        self.loaded = false;
        self.drawn = (0, 0);
        self.scroll.set_offset(point(px(0.), px(0.)));
        let place = key
            .and_then(|key| self.store.read(cx).session_place(key).cloned())
            .map(|place| self.on_runner(place, cx));
        self.shown = match (key, place) {
            (Some(key), Some(SessionPlace::Draft(_))) => match self.store.read(cx).draft(key) {
                Some(draft) => {
                    self.watching
                        .push(cx.observe_in(&draft, window, |this, draft, window, cx| {
                            this.draft_changed(&draft, window, cx);
                        }));
                    let opened = draft.read(cx).opened().cloned();
                    let opened = opened.map(|id| self.watch(&id, window, cx));
                    Shown::Draft { draft, opened }
                }
                None => Shown::Nothing,
            },
            (_, Some(SessionPlace::Session(reference))) => {
                let watch = self
                    .store
                    .update(cx, |store, cx| store.watch_session(&reference, cx));
                self.watching
                    .push(cx.observe_in(&watch, window, |this, watch, window, cx| {
                        this.watch_changed(&watch, window, cx);
                    }));
                Shown::Session(watch)
            }
            (_, Some(SessionPlace::Thread { machine, thread })) => {
                let watch = self
                    .store
                    .update(cx, |store, cx| store.watch_t3(machine, thread, cx));
                self.watching
                    .push(cx.observe(&watch, |_, _, cx| cx.notify()));
                Shown::Thread(watch)
            }
            (_, Some(SessionPlace::Work(id))) => Shown::Work(id),
            _ => Shown::Nothing,
        };
        if let Some(key) = key {
            Self::tick_while_running(key, cx);
        }
        let direct = self.is_direct(cx) || matches!(self.shown, Shown::Draft { .. });
        self.reply = Reply::new(direct, window, cx);
        self.files = self.store.update(cx, |store, cx| store.session_files(cx));
        self.watching
            .push(cx.observe(&self.files, |_, _, cx| cx.notify()));
        cx.notify();
    }

    /// Words the box for the kind of session shown, once its head or the state says it, and
    /// for a question waiting on the user.
    fn follow_kind(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let direct = self.is_direct(cx) || matches!(self.shown, Shown::Draft { .. });
        self.reply.set_direct(direct, window, cx);
        let waiting = self.summary(cx).is_some_and(|s| s.status == "waiting");
        self.reply.set_waiting(waiting, window, cx);
    }

    /// Asks for the plan of the session's first task (on a server that keeps plans), again
    /// whenever the state says it changed.
    fn follow_plan(&mut self, cx: &mut Context<'_, Self>) {
        let Some(watch) = self.session().cloned() else {
            return;
        };
        if watch.read(cx).view().reference().agent.is_some() {
            return;
        }
        let store = self.store.read(cx);
        if !store.keeps_plans() {
            return;
        }
        let Some(task) = self.summary(cx).and_then(|s| s.tasks.first().copied()) else {
            return;
        };
        let changed = store
            .task_of(task)
            .and_then(|issue| issue.plan.as_ref())
            .and_then(|plan| plan.updated.clone());
        watch.update(cx, |watch, cx| watch.follow_plan(task, changed, cx));
    }

    /// Whether the page shows the session's technical details.
    pub(super) fn details(&self, cx: &gpui_kit::App) -> bool {
        self.store.read(cx).session_details()
    }

    /// Whether the page shows the agent's thinking.
    pub(super) fn thinking(&self, cx: &gpui_kit::App) -> bool {
        let store = self.store.read(cx);
        store.session_details() || store.session_thinking()
    }

    /// A working row on a runner is its session.
    fn on_runner(&self, place: SessionPlace, cx: &gpui_kit::App) -> SessionPlace {
        let SessionPlace::Work(id) = &place else {
            return place;
        };
        let row = self
            .store
            .read(cx)
            .state()
            .and_then(|state| state.working.iter().find(|row| &row.id == id));
        match row {
            Some(row)
                if row
                    .machine
                    .as_ref()
                    .is_some_and(|m| m.as_str().starts_with("runner")) =>
            {
                row.thread.clone().map_or(place, |thread| {
                    SessionPlace::Session(crate::store::sessions::view::SessionRef::whole(
                        emberhut_api::ids::SessionId::from(thread),
                    ))
                })
            }
            _ => place,
        }
    }

    /// While `key` shows, redraws the page every second its session runs, so its timers tick.
    fn tick_while_running(key: SessionKey, cx: &mut Context<'_, Self>) {
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(TICK).await;
                let going = this.update(cx, |this, cx| {
                    if this.shown_key != Some(key) {
                        return false;
                    }
                    if this.summary(cx).is_some_and(|s| s.running) {
                        cx.notify();
                    }
                    true
                });
                if !matches!(going, Ok(true)) {
                    break;
                }
            }
        })
        .detach();
    }

    /// Follows the opened session of a draft.
    fn watch(
        &mut self,
        id: &emberhut_api::ids::SessionId,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Entity<SessionWatch> {
        let reference = crate::store::sessions::view::SessionRef::whole(id.clone());
        let watch = self
            .store
            .update(cx, |store, cx| store.watch_session(&reference, cx));
        self.watching
            .push(cx.observe_in(&watch, window, |this, watch, window, cx| {
                this.watch_changed(&watch, window, cx);
            }));
        watch
    }

    fn draft_changed(
        &mut self,
        draft: &Entity<DraftSession>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let unsent = draft.update(cx, |draft, _| draft.take_unsent());
        if let Some((text, files)) = unsent {
            self.reply.restore(&text, window, cx);
            self.files.update(cx, |box_, cx| box_.put_back(files, cx));
        }
        let opened = draft.read(cx).opened().cloned();
        if let (Some(id), Shown::Draft { opened: None, .. }) = (opened, &self.shown) {
            let watch = self.watch(&id, window, cx);
            if let Shown::Draft { opened, .. } = &mut self.shown {
                *opened = Some(watch);
            }
            self.reply.clear(window, cx);
        }
        cx.notify();
    }

    fn watch_changed(
        &mut self,
        watch: &Entity<SessionWatch>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let unsent = watch.update(cx, |watch, _| watch.take_unsent());
        if let Some((text, files)) = unsent {
            self.reply.restore(&text, window, cx);
            self.files.update(cx, |box_, cx| box_.put_back(files, cx));
        }
        self.follow_kind(window, cx);
        self.follow_plan(cx);
        let sent = watch.read(cx).sent();
        if sent != self.reply.sent_seen() {
            self.reply.sent(sent, window, cx);
            self.follow.following = true;
            self.follow.new_activity = false;
            self.scroll.scroll_to_bottom();
        }
        let view = watch.read(cx).view();
        let now = (
            view.steps().last().map_or(0, |s| s.seq),
            view.typing().len() / 40,
        );
        if !self.loaded && view.is_loaded() {
            self.loaded = true;
            self.follow.landing = true;
        } else if now != self.drawn {
            if self.follow.following {
                // A jump, not a glide: the frame's newest words are where the eye is.
                self.scroll.scroll_to_bottom();
            } else if !self.follow.landing {
                self.follow.new_activity = true;
            }
        }
        self.drawn = now;
        cx.notify();
    }

    /// The session shown: a session's, or a draft's once it opened.
    pub(super) fn session(&self) -> Option<&Entity<SessionWatch>> {
        match &self.shown {
            Shown::Session(watch) => Some(watch),
            Shown::Draft { opened, .. } => opened.as_ref(),
            Shown::Nothing | Shown::Thread(_) | Shown::Work(_) => None,
        }
    }

    /// The page head of the session shown.
    pub(super) fn summary(&self, cx: &gpui_kit::App) -> Option<Summary> {
        let watch = self.session()?;
        Some(summary::summary(
            watch.read(cx).view(),
            self.store.read(cx).state(),
        ))
    }

    fn is_direct(&self, cx: &gpui_kit::App) -> bool {
        self.summary(cx).is_some_and(|s| s.direct)
    }

    /// Whether the folded part `key` is open.
    pub(super) fn is_open(&self, key: &str) -> bool {
        self.open.contains(key)
    }

    /// Opens or folds the part `key` (`tail`: the transcript's last part). The view stays
    /// where it is; a part opened above the end stops the following, so what comes next
    /// doesn't pull the opened part away.
    pub(super) fn toggle(&mut self, key: &str, tail: bool, cx: &mut Context<'_, Self>) {
        if !self.open.remove(key) {
            self.open.insert(key.to_owned());
        }
        if !tail {
            self.follow.following = false;
        }
        cx.notify();
    }

    /// Whether the view is at its end (within a few lines of it).
    fn at_end(&self) -> bool {
        -self.scroll.offset().y >= self.scroll.max_offset().y - px(NEAR_END)
    }

    /// The user scrolled: following stops when they leave the end, and starts again when they
    /// come back to it (the New activity pill goes then).
    fn scrolled(&mut self, cx: &mut Context<'_, Self>) {
        let at_end = self.at_end();
        if at_end != self.follow.following || (at_end && self.follow.new_activity) {
            self.follow.following = at_end;
            if at_end {
                self.follow.new_activity = false;
            }
            cx.notify();
        }
    }

    /// Lands a session just opened on its newest words: at the end when the words' top shows
    /// there, else with their top at the view's top (the start of a long answer, not the
    /// middle of tool output). Following goes on only at the end.
    fn land(&mut self, cx: &mut Context<'_, Self>) {
        if !self.follow.landing {
            return;
        }
        self.follow.landing = false;
        let max = self.scroll.max_offset().y;
        let top = self.follow.land_at.and_then(|ix| {
            let item = self.scroll.bounds_for_item(ix)?;
            // Laid out as if unscrolled, as the handle's own scrolling to an item reads it.
            Some(item.top() - self.scroll.bounds().top())
        });
        match top {
            Some(top) if top < max => {
                self.scroll.set_offset(point(px(0.), -top.max(px(0.))));
                self.follow.following = false;
            }
            _ => {
                self.scroll.set_offset(point(px(0.), -max));
                self.follow.following = true;
            }
        }
        cx.notify();
    }

    /// Starts dictating into the box, opening the microphone off the UI thread, and takes the
    /// voice's loudness while it records.
    pub(super) fn start_dictation(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(opening) = self.dictation.begin() else {
            return;
        };
        let (session, microphone) = (opening.session, opening.microphone);
        let opened = cx.background_spawn(async move { microphone.start() });
        cx.spawn_in(window, async move |this, cx| {
            let opened = opened.await;
            let updated = this.update_in(cx, |this, window, cx| {
                let unwanted = this.dictation.opened(session, opened);
                let_go(unwanted, cx);
                if this.dictation.is_listening() {
                    Self::follow_levels(session, window, cx);
                }
                cx.notify();
            });
            if let Err(error) = updated {
                log::debug!("the page closed while the microphone opened: {error}");
            }
        })
        .detach();
        cx.notify();
    }

    /// Takes a loudness reading every tick while recording `session`, and redraws; stops the
    /// recording at the longest the server takes.
    fn follow_levels(session: u64, window: &Window, cx: &mut Context<'_, Self>) {
        cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(crate::dictation::TICK).await;
                let going = this.update_in(cx, |this, window, cx| {
                    if !this.dictation.is_recording(session) {
                        return false;
                    }
                    this.dictation.tick();
                    if this.dictation.is_full() {
                        this.stop_dictation(window, cx);
                    }
                    cx.notify();
                    this.dictation.is_recording(session)
                });
                if !matches!(going, Ok(true)) {
                    break;
                }
            }
        })
        .detach();
    }

    /// Stops dictating: the recording is finished and turned into text off the UI thread, and
    /// the words, once the server has them, come after what is typed.
    pub(super) fn stop_dictation(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let Some(stopped) = self.dictation.stop() else {
            cx.notify();
            return;
        };
        let session = stopped.session;
        let said = self
            .store
            .update(cx, |store, cx| store.transcribe(stopped.recording, cx));
        cx.spawn_in(window, async move |this, cx| {
            let said = said.await;
            let updated = this.update_in(cx, |this, window, cx| {
                if let Some(said) = this.dictation.finish(session, said) {
                    let typed = this.reply.text(cx);
                    let text = crate::dictation::append(&typed, &said);
                    this.reply.restore(&text, window, cx);
                }
                cx.notify();
            });
            if let Err(error) = updated {
                log::debug!("the page closed before the dictation's words came: {error}");
            }
        })
        .detach();
        cx.notify();
    }

    /// Drops the recording unused.
    pub(super) fn drop_dictation(&mut self, cx: &mut Context<'_, Self>) {
        let_go(self.dictation.discard(), cx);
        cx.notify();
    }

    /// Back to the newest step, following it again (the New activity pill).
    pub(super) fn back_to_live(&mut self, cx: &mut Context<'_, Self>) {
        self.follow.following = true;
        self.follow.new_activity = false;
        self.scroll.scroll_to_bottom();
        cx.notify();
    }

    /// Sends what the box holds: to the session, or as a draft's first message.
    ///
    /// While a message is on its way (or the draft is being opened) the box keeps what it holds:
    /// nothing is taken from it until the message is.
    pub(super) fn send(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.send_as(false, window, cx);
    }

    /// Sends what the box holds now: the running turn stops first, then the message goes (and
    /// runs next). With no turn running, a plain send.
    pub(super) fn send_now(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let running = self.summary(cx).is_some_and(|s| s.running);
        self.send_as(running, window, cx);
    }

    fn send_as(&mut self, now: bool, window: &mut Window, cx: &mut Context<'_, Self>) {
        let text = self.reply.text(cx);
        if self.files.read(cx).is_uploading() || self.is_busy(cx) {
            return;
        }
        let files = self.files.read(cx).files().to_vec();
        if text.trim().is_empty() && files.is_empty() {
            return;
        }
        let taken = match &self.shown {
            Shown::Draft {
                draft,
                opened: None,
            } => draft.update(cx, |draft, cx| draft.open(&text, files, cx)),
            _ => match self.session() {
                Some(watch) if now => {
                    watch.update(cx, |watch, cx| watch.send_now(&text, files, cx))
                }
                Some(watch) => watch.update(cx, |watch, cx| watch.send(&text, files, cx)),
                None => false,
            },
        };
        if !taken {
            return;
        }
        // Taken: only now does the box let go of its words and files.
        self.files.update(cx, SessionFiles::clear);
        self.follow.following = true;
        self.follow.new_activity = false;
        self.scroll.scroll_to_bottom();
        self.reply.sending(window, cx);
    }

    /// Whether a message from the box is on its way: the session's, or the draft's first.
    pub(super) fn is_busy(&self, cx: &gpui_kit::App) -> bool {
        match &self.shown {
            Shown::Draft {
                draft,
                opened: None,
            } => draft.read(cx).is_opening(),
            _ => self
                .session()
                .is_some_and(|watch| watch.read(cx).is_sending()),
        }
    }

    /// An answer picked on the session's question card.
    pub(super) fn answer(&mut self, text: &str, cx: &mut Context<'_, Self>) {
        if let Some(watch) = self.session() {
            watch.update(cx, |watch, cx| watch.send(text, Vec::new(), cx));
            self.follow.following = true;
        }
    }

    /// Stop: on the user's own session only the running turn; on the assistant's it asks
    /// first (the confirm card).
    pub(super) fn stop_pressed(&mut self, cx: &mut Context<'_, Self>) {
        let Some(head) = self.summary(cx) else {
            return;
        };
        if head.direct {
            self.stop_turn(cx);
        } else if head.running {
            self.confirm_stop = true;
            cx.notify();
        }
    }

    /// Stops the running turn; what is queued runs next.
    pub(super) fn stop_turn(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(watch) = self.session() {
            watch.update(cx, SessionWatch::interrupt);
        }
    }

    /// Stops the session: the step it's on ends and nothing queued runs (asked first).
    pub(super) fn stop_all(&mut self, cx: &mut Context<'_, Self>) {
        self.confirm_stop = false;
        if let Some(watch) = self.session() {
            watch.update(cx, SessionWatch::stop);
        }
        cx.notify();
    }

    /// Changes the next turn's model or effort.
    pub(super) fn change(&mut self, settings: SessionSettings, cx: &mut Context<'_, Self>) {
        if let Some(watch) = self.session() {
            watch.update(cx, |watch, cx| watch.change(settings, cx));
        }
    }

    fn stop_shortcut(&mut self, _: &StopTurn, _: &mut Window, cx: &mut Context<'_, Self>) {
        if self.summary(cx).is_some_and(|s| s.direct && s.running) {
            self.stop_turn(cx);
        } else {
            cx.propagate();
        }
    }

    /// Puts the keyboard on the page, as a click in it does (tests).
    #[cfg(test)]
    pub(super) fn focus_page(&self, window: &mut Window, cx: &mut gpui_kit::App) {
        self.focus.focus(window, cx);
    }

    /// Esc anywhere on the page stops the running turn; with none running it goes on to
    /// whatever else Esc does.
    fn escape_stop(&mut self, _: &EscapeStop, _: &mut Window, cx: &mut Context<'_, Self>) {
        let running = self.summary(cx).is_some_and(|s| s.running);
        if running && !self.confirm_stop && self.session().is_some() {
            self.stop_turn(cx);
        } else {
            cx.propagate();
        }
    }

    fn session_view(
        &mut self,
        watch: &Entity<SessionWatch>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let p = pal(cx);
        let head = summary::summary(watch.read(cx).view(), self.store.read(cx).state());
        let body = transcript::body(self, watch, &head, &p, cx);
        self.follow.land_at = body.land;
        if self.follow.landing {
            // The frame being drawn lays the transcript out; the landing reads it after.
            let this = self.this.clone();
            window.on_next_frame(move |_, cx| {
                this.update(cx, SessionPage::land)
                    .inspect_err(|error| log::debug!("the page closed: {error}"))
                    .ok();
            });
        }
        let foot = live::foot(self, watch, &head, &p, cx);
        let pill = (self.follow.new_activity && !self.follow.following)
            .then(|| live::back_to_live(&p, cx));
        let list = checklist::of(watch, cx).map(|list| checklist::pinned(self, &list, &p, cx));
        div()
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .child(head::bar(self, watch, &head, &p, cx))
            .children(list)
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .flex()
                    .flex_col()
                    .child(
                        scroller("session-scroll", &self.scroll)
                            .on_scroll(cx.listener(|this, _, _, cx| this.scrolled(cx)))
                            .flex()
                            .flex_col()
                            .gap(px(14.))
                            .px(px(20.))
                            .py(px(14.))
                            .children(body.children),
                    )
                    .children(pill),
            )
            .child(foot)
            .when(self.confirm_stop, |d| d.child(head::confirm(&p, cx)))
    }

    fn draft_view(&self, draft: &Entity<DraftSession>, cx: &mut Context<'_, Self>) -> Div {
        let p = pal(cx);
        let read = draft.read(cx);
        let state = self.store.read(cx).state();
        let card = head::draft_card(
            &p,
            &read.setup().where_line(),
            &read.setup().what_line(state),
            read.is_opening(),
            read.problem(),
            cx,
        );
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(div().flex_1().p(px(14.)).child(card))
            .child(reply::composer(self, false, "What should it do?", &p, cx))
    }
}

impl Render for SessionPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let content: AnyElement = match &self.shown {
            Shown::Nothing => div().into_any_element(),
            Shown::Session(watch)
            | Shown::Draft {
                opened: Some(watch),
                ..
            } => {
                let watch = watch.clone();
                self.session_view(&watch, window, cx).into_any_element()
            }
            Shown::Draft {
                draft,
                opened: None,
            } => {
                let draft = draft.clone();
                self.draft_view(&draft, cx).into_any_element()
            }
            Shown::Thread(watch) => {
                let watch = watch.clone();
                t3_page::page(self, &watch, cx).into_any_element()
            }
            Shown::Work(id) => t3_page::work(self, id, cx).into_any_element(),
        };
        div()
            .id("session-page")
            .key_context(CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::stop_shortcut))
            .on_action(cx.listener(Self::escape_stop))
            .on_action(cx.listener(|_, _: &NewSession, _, cx| cx.propagate()))
            .size_full()
            .child(content)
    }
}

/// Lets go of a recording no longer wanted on a background thread: stopping the device waits
/// for its audio thread.
fn let_go(
    recording: Option<Box<dyn crate::dictation::mic::Recording>>,
    cx: &mut Context<'_, SessionPage>,
) {
    if let Some(recording) = recording {
        cx.background_spawn(async move { drop(recording) }).detach();
    }
}
