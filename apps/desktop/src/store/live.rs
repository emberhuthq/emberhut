//! The live stream of the assistant's steps in the open room. Each room is followed on a thread
//! of its own (a long-lived blocking stream): a room switch starts the new room's stream at
//! once, and the old one ends at its next line, an event or the server's ping, so within
//! [`PING_INTERVAL_SECS`] (or the client's live read timeout if the pings stop). Until then it
//! holds its thread and its connection, and anything it reads is dropped. emberhut-client offers no
//! way to close a stream from another thread; that bound is the cost, and flicking through
//! rooms leaves one winding-down stream per switch for those seconds.
//!
//! The stream also says when an approval request changes, whichever room it follows: what
//! shows approvals is fetched again then (`approvals`).

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use emberhut_api::ids::RoomId;
#[cfg(doc)]
use emberhut_api::live::PING_INTERVAL_SECS;
use emberhut_api::live::{
    Live, LiveActivityGroup, LiveDelta, LiveEvent, LiveMessageEvent, LivePlanEvent, LivePlanItem,
    LiveSnapshot, LiveStep, LiveStepEvent, LiveSubagent, LiveSubagentEvent, LiveThink, LiveTurnEnd,
    RoomStreamEvent,
};
use emberhut_api::time::Timestamp;
use gpui_kit::Context;

use super::{Store, update_or_log};
use crate::backend::{Backend, RoomEvent};

/// How long to wait before following the stream again after it ended or failed.
const RECONNECT_AFTER: Duration = Duration::from_secs(2);

/// How long a v1 `Idle` turn stays visible while `/api/state` fetches the committed message.
const SETTLING_HOLD: Duration = Duration::from_millis(1500);

/// How the open room tracks live turns: whether SSE is connected and the newest ended turn id.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct LiveSync {
    pub(super) following: bool,
    pub(super) last_ended_turn: Option<u64>,
}

impl LiveSync {
    pub(super) fn record_ended_turn(&mut self, turn: u64) {
        self.last_ended_turn = Some(self.last_ended_turn.map_or(turn, |prev| prev.max(turn)));
    }

    pub(super) fn is_stale_turn(self, turn: Option<u64>) -> bool {
        turn.is_some_and(|t| self.last_ended_turn.is_some_and(|ended| t <= ended))
    }
}

/// Streaming state for an active (or just-settling) assistant turn in the open room.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct LiveTurn {
    /// Server turn id when known (`v2` stream).
    pub(crate) turn: Option<u64>,
    /// When the turn started, for elapsed timer display.
    pub(crate) started_at: Option<Timestamp>,
    /// Current single-line activity label (`doing`).
    pub(crate) doing: Option<String>,
    /// Monotonic counter bumped whenever `doing` changes text (keys crossfade animations).
    pub(crate) doing_seq: u64,
    /// Steps recorded in the current turn, oldest first.
    pub(crate) steps: Vec<LiveStep>,
    /// Masked live thinking summary tail.
    pub(crate) thinking: String,
    /// Current thinking heading, if any.
    pub(crate) thinking_heading: Option<String>,
    /// Live turn checklist (`update_steps`, ACP `plan`, or `TodoWrite`).
    pub(crate) plan: Vec<LivePlanItem>,
    /// Purposeful grouped work summaries folded from `steps`.
    pub(crate) groups: Vec<LiveActivityGroup>,
    /// Active and completed helper subagents in this turn.
    pub(crate) subagents: Vec<LiveSubagent>,
    /// Streamed response text accumulated so far.
    pub(crate) text: String,
    /// Grace deadline after v1 `Idle` so the bubble remains until state sync arrives.
    pub(crate) settling_until: Option<Instant>,
}

fn now_wire() -> Timestamp {
    Timestamp::new(jiff::Timestamp::now().to_string())
}

impl LiveTurn {
    /// Builds a [`LiveTurn`] from a server [`Live`] snapshot.
    pub(crate) fn from_live(live: &Live, prev_doing: Option<&str>, prev_seq: u64) -> Self {
        let doing_changed = prev_doing != live.doing.as_deref();
        Self {
            turn: live.turn,
            started_at: live.started_at.clone().or_else(|| Some(now_wire())),
            doing: live.doing.clone(),
            doing_seq: if doing_changed {
                prev_seq.saturating_add(1)
            } else {
                prev_seq
            },
            steps: live.steps.clone(),
            thinking: live.thinking.clone().unwrap_or_default(),
            thinking_heading: live.thinking_heading.clone(),
            plan: live.plan.clone(),
            groups: live.groups.clone(),
            subagents: live.subagents.clone(),
            text: live.text.clone(),
            settling_until: None,
        }
    }

    /// Converts this turn state back into a [`Live`] view value for status/composer callers.
    pub(crate) fn to_live(&self) -> Live {
        Live {
            text: self.text.clone(),
            doing: self.doing.clone(),
            steps: self.steps.clone(),
            thinking: (!self.thinking.is_empty()).then(|| self.thinking.clone()),
            thinking_heading: self.thinking_heading.clone(),
            plan: self.plan.clone(),
            groups: self.groups.clone(),
            subagents: self.subagents.clone(),
            started_at: self.started_at.clone(),
            turn: self.turn,
        }
    }

    fn blank(turn: Option<u64>) -> Self {
        Self {
            turn,
            started_at: Some(now_wire()),
            doing: None,
            doing_seq: 1,
            steps: Vec::new(),
            thinking: String::new(),
            thinking_heading: None,
            plan: Vec::new(),
            groups: Vec::new(),
            subagents: Vec::new(),
            text: String::new(),
            settling_until: None,
        }
    }
}

fn preserve_same_turn_fields(turn: &mut LiveTurn, prev: &LiveTurn, incoming_started_at: bool) {
    if !incoming_started_at {
        turn.started_at = prev.started_at.clone().or_else(|| turn.started_at.clone());
    }
    if turn.text.len() < prev.text.len() {
        turn.text.clone_from(&prev.text);
    }
    if turn.thinking.len() < prev.thinking.len() {
        turn.thinking.clone_from(&prev.thinking);
    }
    if turn.thinking_heading.is_none() {
        turn.thinking_heading.clone_from(&prev.thinking_heading);
    }
    if turn.plan.is_empty() && !prev.plan.is_empty() {
        turn.plan.clone_from(&prev.plan);
    }
    if turn.groups.is_empty() && !prev.groups.is_empty() {
        turn.groups.clone_from(&prev.groups);
    }
    if turn.subagents.is_empty() && !prev.subagents.is_empty() {
        turn.subagents.clone_from(&prev.subagents);
    }
}

/// An event of a room's stream, sent from its thread to the store.
type Sent = (RoomId, RoomEvent);

/// The live stream's side of the store.
pub(crate) struct LiveFeed {
    backend: Arc<dyn Backend>,
    /// Bumped on every [`LiveFeed::follow`]: a thread whose number is no longer current stops.
    generation: Arc<AtomicU64>,
    /// Where the threads send; `None` until [`LiveFeed::start`].
    events: Option<smol::channel::Sender<Sent>>,
}

impl LiveFeed {
    /// The feed, not following anything yet.
    pub(crate) fn new(backend: Arc<dyn Backend>) -> Self {
        Self {
            backend,
            generation: Arc::new(AtomicU64::new(0)),
            events: None,
        }
    }

    /// Starts taking the threads' events into the store in `cx`.
    pub(crate) fn start(&mut self, cx: &mut Context<'_, Store>) {
        let (events, received) = smol::channel::unbounded::<Sent>();
        self.events = Some(events);
        cx.spawn(async move |this, cx| {
            while let Ok((room, event)) = received.recv().await {
                let taken = update_or_log(&this, cx, |store, cx| match event {
                    RoomEvent::Live(live) => store.take_live(room, live, cx),
                    RoomEvent::Stream(stream) => store.take_stream_event(room, stream, cx),
                    RoomEvent::Approvals(changed) => store.approvals_changed(&changed, cx),
                });
                if taken.is_none() {
                    return;
                }
            }
        })
        .detach();
    }

    /// Follows `room` from now on (once started); any earlier room's thread stops.
    pub(crate) fn follow(&self, room: RoomId) {
        let mine = self.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let Some(events) = self.events.clone() else {
            return;
        };
        let (backend, generation) = (Arc::clone(&self.backend), Arc::clone(&self.generation));
        let thread = std::thread::Builder::new()
            .name(format!("live-{room}"))
            .spawn(move || follow(&*backend, room, &generation, mine, &events));
        if let Err(error) = thread {
            log::error!("couldn't start the live stream's thread: {error}");
        }
    }
}

impl LiveFeed {
    /// Follows `room` through `backend` from now on (another server's): the thread on the old
    /// one stops at its next line. Nothing is followed until the feed is started.
    pub(crate) fn switch(&mut self, backend: Arc<dyn Backend>, room: RoomId) {
        self.backend = backend;
        self.follow(room);
    }

    /// Follows nothing any more: the room's thread stops at its next line, and none starts
    /// again until [`LiveFeed::follow`].
    pub(crate) fn halt(&self) {
        self.generation.fetch_add(1, Ordering::Relaxed);
    }
}

impl Drop for LiveFeed {
    /// A store that goes away stops its room's thread too (at the thread's next line).
    fn drop(&mut self) {
        self.generation.fetch_add(1, Ordering::Relaxed);
    }
}

/// A room's thread: follows its stream, again after each end, while `mine` is current.
fn follow(
    backend: &dyn Backend,
    room: RoomId,
    generation: &AtomicU64,
    mine: u64,
    events: &smol::channel::Sender<Sent>,
) {
    let current = || generation.load(Ordering::Relaxed) == mine;
    while current() {
        let mut open = true;
        let outcome = backend.follow_live(room, &|| !current(), &mut |event| {
            open = events.send_blocking((room, event)).is_ok();
        });
        if let Err(error) = outcome {
            log::debug!("room {room}'s live stream broke off: {error}");
        }
        if !current() {
            return;
        }
        // However it ended, the turn shows as over until the stream says otherwise.
        let over = RoomEvent::Live(LiveEvent::Idle);
        if !open || events.send_blocking((room, over)).is_err() {
            return; // the store is gone
        }
        std::thread::sleep(RECONNECT_AFTER);
    }
}

impl Store {
    /// Applies a legacy v1 live event (`Working` or `Idle`).
    pub(super) fn take_live(&mut self, room: RoomId, event: LiveEvent, cx: &mut Context<'_, Self>) {
        if room != self.room {
            return;
        }
        let mut changed = false;
        match event {
            LiveEvent::Working(live) => {
                let (prev_doing, prev_seq) = self
                    .live_turn
                    .as_ref()
                    .map_or((None, 0), |t| (t.doing.as_deref(), t.doing_seq));
                let next_turn = LiveTurn::from_live(&live, prev_doing, prev_seq);
                if self.live_turn.as_ref() != Some(&next_turn) {
                    self.live_turn = Some(next_turn);
                    changed = true;
                }
                if self.live.as_ref() != Some(&live) {
                    self.live = Some(live);
                    changed = true;
                }
            }
            LiveEvent::Idle => {
                if self.live_sync.following {
                    self.live_sync.following = false;
                    changed = true;
                }
                // The turn is over: the answer is in the server's chat already, so fetch it now.
                if self.live.is_some() {
                    self.kicker.kick();
                    self.live = None;
                    changed = true;
                }
                if let Some(turn) = self.live_turn.as_mut() {
                    if turn.text.is_empty() {
                        self.live_turn = None;
                        changed = true;
                    } else {
                        let deadline = Instant::now() + SETTLING_HOLD;
                        turn.settling_until = Some(deadline);
                        turn.doing = None;
                        Self::schedule_settling_clear(room, deadline, cx);
                        changed = true;
                    }
                }
            }
        }
        if changed {
            cx.notify();
        }
    }

    /// Applies one sequenced v2/v3 stream event for `room`.
    pub(super) fn take_stream_event(
        &mut self,
        room: RoomId,
        event: RoomStreamEvent,
        cx: &mut Context<'_, Self>,
    ) {
        if room != self.room {
            return;
        }
        let became_following = !self.live_sync.following;
        self.live_sync.following = true;
        match event {
            RoomStreamEvent::Snapshot(snapshot) => self.apply_snapshot(room, &snapshot, cx),
            RoomStreamEvent::Delta(delta) => self.apply_delta(&delta, cx),
            RoomStreamEvent::Think(think) => self.apply_think(think, cx),
            RoomStreamEvent::Step(step) => self.apply_step(&step, cx),
            RoomStreamEvent::Plan(plan) => self.apply_plan(&plan, cx),
            RoomStreamEvent::Subagent(subagent) => self.apply_subagent(&subagent, cx),
            RoomStreamEvent::Message(message) => self.apply_message(room, *message, cx),
            RoomStreamEvent::TurnEnd(end) => self.apply_turn_end(room, &end, cx),
        }
        if became_following {
            cx.notify();
        }
    }

    fn clear_state_live(&mut self, room: RoomId) -> bool {
        let Some(state) = self.state.as_mut().filter(|state| state.room == room) else {
            return false;
        };
        let cleared = state.live.take().is_some() || state.busy;
        state.busy = false;
        cleared
    }

    fn apply_snapshot(
        &mut self,
        room: RoomId,
        snapshot: &LiveSnapshot,
        cx: &mut Context<'_, Self>,
    ) {
        let prev_turn_id = self.live_turn.as_ref().and_then(|t| t.turn);
        let ended = (self.live.is_some() || self.live_turn.is_some()) && snapshot.live.is_none();
        let cleared_state = snapshot.live.is_none() && self.clear_state_live(room);
        let next_turn = snapshot.live.as_ref().map(|live| {
            let (prev_doing, prev_seq) = self
                .live_turn
                .as_ref()
                .map_or((None, 0), |t| (t.doing.as_deref(), t.doing_seq));
            let mut turn = LiveTurn::from_live(live, prev_doing, prev_seq);
            if let Some(prev) = self
                .live_turn
                .as_ref()
                .filter(|t| t.turn.is_none() || live.turn.is_none() || t.turn == live.turn)
            {
                preserve_same_turn_fields(&mut turn, prev, live.started_at.is_some());
            }
            turn
        });
        let next_turn_id = next_turn.as_ref().and_then(|t| t.turn);
        let turn_advanced = next_turn_id.is_some() && prev_turn_id != next_turn_id;
        let next_live = next_turn.as_ref().map(LiveTurn::to_live);
        if ended || (turn_advanced && !self.queued().is_empty()) {
            self.kicker.kick();
        }
        if self.live != next_live || self.live_turn != next_turn || cleared_state {
            self.live = next_live;
            self.live_turn = next_turn;
            cx.notify();
        }
    }

    fn ensure_turn_for(&mut self, turn_id: u64) -> &mut LiveTurn {
        if self
            .live_turn
            .as_ref()
            .is_some_and(|t| t.turn.is_some_and(|id| id != turn_id))
        {
            self.live_turn = None;
        }
        let turn = self
            .live_turn
            .get_or_insert_with(|| LiveTurn::blank(Some(turn_id)));
        turn.turn = Some(turn_id);
        turn.settling_until = None;
        turn
    }

    fn apply_delta(&mut self, delta: &LiveDelta, cx: &mut Context<'_, Self>) {
        let turn = self.ensure_turn_for(delta.turn);
        if delta.start {
            turn.text.clear();
        }
        if !delta.text.is_empty() || delta.start {
            turn.text.push_str(&delta.text);
        }
        let next_live = turn.to_live();
        self.live = Some(next_live);
        cx.notify();
    }

    fn apply_think(&mut self, think: LiveThink, cx: &mut Context<'_, Self>) {
        let turn = self.ensure_turn_for(think.turn);
        if think.start {
            turn.thinking.clear();
            turn.thinking_heading = think.heading.clone();
        } else if think.heading.is_some() {
            turn.thinking_heading = think.heading;
        }
        turn.thinking.push_str(&think.text);
        let next_live = turn.to_live();
        self.live = Some(next_live);
        cx.notify();
    }

    fn apply_step(&mut self, step: &LiveStepEvent, cx: &mut Context<'_, Self>) {
        let turn = self.ensure_turn_for(step.turn);
        if turn.doing != step.doing {
            turn.doing_seq = turn.doing_seq.saturating_add(1);
            turn.doing.clone_from(&step.doing);
        }
        turn.steps.clone_from(&step.steps);
        if !step.groups.is_empty() {
            turn.groups.clone_from(&step.groups);
        }
        let next_live = turn.to_live();
        self.live = Some(next_live);
        cx.notify();
    }

    fn apply_plan(&mut self, plan: &LivePlanEvent, cx: &mut Context<'_, Self>) {
        let turn = self.ensure_turn_for(plan.turn);
        turn.plan.clone_from(&plan.items);
        let next_live = turn.to_live();
        self.live = Some(next_live);
        cx.notify();
    }

    fn apply_subagent(&mut self, subagent: &LiveSubagentEvent, cx: &mut Context<'_, Self>) {
        let turn = self.ensure_turn_for(subagent.turn);
        turn.subagents.clone_from(&subagent.subagents);
        let next_live = turn.to_live();
        self.live = Some(next_live);
        cx.notify();
    }

    fn apply_message(&mut self, room: RoomId, event: LiveMessageEvent, cx: &mut Context<'_, Self>) {
        let message = event.message;
        let msg_id = message.id;
        let single = std::slice::from_ref(&message);
        let changed = self.chats.join_new(room, single);
        let had_pending = self.pending.is_some();
        self.settle_pending(single);
        let handed_off = event.turn.is_some()
            && self
                .live_turn
                .as_ref()
                .is_some_and(|t| t.turn == event.turn || t.turn.is_none());
        if handed_off {
            if let Some(turn) = event.turn {
                self.live_sync.record_ended_turn(turn);
            }
            self.handed_off_message = Some(msg_id);
            self.live_turn = None;
            self.live = None;
            self.clear_state_live(room);
            self.kicker.kick();
        } else if message.mine && (self.live.is_some() || self.live_turn.is_some()) {
            self.kicker.kick();
        }
        if changed {
            self.chat_changed(room, cx);
        } else if handed_off || (had_pending && self.pending.is_none()) {
            cx.notify();
        }
    }

    fn apply_turn_end(&mut self, room: RoomId, end: &LiveTurnEnd, cx: &mut Context<'_, Self>) {
        self.live_sync.record_ended_turn(end.turn);
        let newer_turn_active = self
            .live_turn
            .as_ref()
            .and_then(|t| t.turn)
            .is_some_and(|active| active > end.turn);
        let mut changed = false;
        if !newer_turn_active {
            if self.live_turn.take().is_some() {
                changed = true;
            }
            if self.live.take().is_some() {
                changed = true;
            }
            if self.clear_state_live(room) {
                changed = true;
            }
        }
        self.kicker.kick();
        if changed {
            cx.notify();
        }
    }

    fn schedule_settling_clear(room: RoomId, deadline: Instant, cx: &mut Context<'_, Self>) {
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SETTLING_HOLD).await;
            update_or_log(&this, cx, |store, cx| {
                if store.room == room
                    && store
                        .live_turn
                        .as_ref()
                        .and_then(|t| t.settling_until)
                        .is_some_and(|until| until <= deadline)
                {
                    store.live_turn = None;
                    cx.notify();
                }
            });
        })
        .detach();
    }
}

#[cfg(test)]
impl Store {
    /// Applies a sequenced v2/v3 room stream event for the open room, for the views' tests.
    pub(crate) fn take_stream_event_for_tests(
        &mut self,
        event: RoomStreamEvent,
        cx: &mut Context<'_, Self>,
    ) {
        self.take_stream_event(self.room, event, cx);
    }

    /// Applies a legacy v1 live event for the open room, for the views' tests.
    pub(crate) fn take_live_for_tests(&mut self, event: LiveEvent, cx: &mut Context<'_, Self>) {
        self.take_live(self.room, event, cx);
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use emberhut_api::live::Live;

    use super::*;
    use crate::backend::fake::FakeBackend;

    /// Waits (up to a second) for `thread` to end; whether it did.
    fn ends(thread: &std::thread::JoinHandle<()>) -> bool {
        let deadline = Instant::now() + Duration::from_secs(1);
        while !thread.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        thread.is_finished()
    }

    #[test]
    fn a_switch_ends_the_old_rooms_thread_and_drops_its_end() {
        let step = Live {
            text: String::new(),
            doing: Some("Reading".into()),
            steps: Vec::new(),
            ..Live::default()
        };
        let backend =
            Arc::new(FakeBackend::new([]).with_live(vec![LiveEvent::Working(step.clone())]));
        let generation = Arc::new(AtomicU64::new(1));
        let (events, received) = smol::channel::unbounded();
        let thread = {
            let (backend, generation) = (Arc::clone(&backend), Arc::clone(&generation));
            std::thread::spawn(move || follow(&*backend, RoomId::new(2), &generation, 1, &events))
        };
        assert_eq!(
            received.recv_blocking().unwrap(),
            (RoomId::new(2), RoomEvent::Live(LiveEvent::Working(step)))
        );
        generation.fetch_add(1, Ordering::Relaxed); // the user switched rooms
        assert!(ends(&thread), "the old room's thread ended");
        assert!(
            received.try_recv().is_err(),
            "no \"turn over\" for a room no longer open"
        );
    }

    #[test]
    fn dropping_the_feed_stops_its_thread() {
        let backend: Arc<dyn Backend> = Arc::new(FakeBackend::new([]));
        let feed = LiveFeed::new(Arc::clone(&backend));
        let generation = Arc::clone(&feed.generation);
        let before = generation.load(Ordering::Relaxed);
        drop(feed);
        assert_ne!(generation.load(Ordering::Relaxed), before);
    }
}
