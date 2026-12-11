//! What the assistant is doing in each room, for the state's `live` and the live stream.
//!
//! Each room has both a [`watch`] channel (for `/api/state` and v1 `/api/live` subscribers) and a
//! sequenced [`broadcast`] channel (for v2 `/api/live?v=2` subscribers receiving incremental
//! deltas, thinking chunks, step updates, committed chat messages, and turn endings).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_api::chat::ChatMessage;
use opensecond_api::ids::MessageId as ApiMessageId;
use opensecond_api::live::{
    Live, LiveActivityGroup, LiveDelta, LiveMessageEvent, LivePlanEvent, LivePlanItem,
    LiveQueueEvent, LiveSnapshot, LiveStep, LiveStepEvent, LiveSubagent, LiveSubagentEvent,
    LiveThink, LiveTurnEnd, RoomStreamEvent, TurnEndReason,
};
use opensecond_api::plugins::PluginLiveEvent;
use opensecond_api::time::Timestamp as ApiTimestamp;
use opensecond_core::RoomId;
use tokio::sync::{broadcast, watch};

/// Maximum capacity of the per-room v2 broadcast channel before a slow subscriber lags and receives
/// a fresh snapshot.
const STREAM_CAPACITY: usize = 256;

/// Maximum UTF-8 bytes of live thinking summary retained in [`Live::thinking`].
pub(crate) const MAX_LIVE_THINKING_BYTES: usize = 2048;

#[derive(Debug)]
struct RoomLive {
    watch: watch::Sender<Option<Live>>,
    broadcast: broadcast::Sender<RoomStreamEvent>,
    seq: u64,
    turn: u64,
    ended: bool,
}

impl Default for RoomLive {
    fn default() -> Self {
        let (broadcast, _) = broadcast::channel(STREAM_CAPACITY);
        Self {
            watch: watch::Sender::new(None),
            broadcast,
            seq: 0,
            turn: 0,
            ended: true,
        }
    }
}

/// Every room's live value and global plugin live events.
#[derive(Clone, Debug)]
pub struct LiveHub {
    rooms: Arc<Mutex<HashMap<RoomId, RoomLive>>>,
    plugin_events: broadcast::Sender<PluginLiveEvent>,
}

impl Default for LiveHub {
    fn default() -> Self {
        let (plugin_events, _) = broadcast::channel(STREAM_CAPACITY);
        Self {
            rooms: Arc::default(),
            plugin_events,
        }
    }
}

impl LiveHub {
    /// Sets `room`'s live value; subscribers hear of it only if it changed.
    pub fn set(&self, room: RoomId, live: Option<Live>) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut changed = false;
        entry.watch.send_if_modified(|current| {
            if *current == live {
                return false;
            }
            current.clone_from(&live);
            changed = true;
            true
        });
        if !changed {
            return;
        }
        entry.seq += 1;
        let seq = entry.seq;
        if live.is_some() {
            entry.ended = false;
            drop(
                entry
                    .broadcast
                    .send(RoomStreamEvent::Snapshot(Box::new(LiveSnapshot {
                        seq,
                        live,
                    }))),
            );
        } else if !entry.ended {
            entry.ended = true;
            drop(entry.broadcast.send(RoomStreamEvent::TurnEnd(LiveTurnEnd {
                turn: entry.turn,
                seq,
                reason: TurnEndReason::Idle,
                message_id: None,
            })));
        }
    }

    /// Changes `room`'s live value with `change` (starting from an empty one when nothing
    /// runs); subscribers hear of it only if it changed.
    pub fn update(&self, room: RoomId, change: impl FnOnce(&mut Live)) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut updated = None;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            change(&mut live);
            if current.as_ref() == Some(&live) {
                return false;
            }
            *current = Some(live.clone());
            updated = Some(live);
            true
        });
        if let Some(live) = updated {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(
                entry
                    .broadcast
                    .send(RoomStreamEvent::Snapshot(Box::new(LiveSnapshot {
                        seq,
                        live: Some(live),
                    }))),
            );
        }
    }

    /// Marks the start of a new turn in `room`, returning its monotonic turn id.
    #[must_use]
    pub fn begin_turn(&self, room: RoomId, started_at: ApiTimestamp, doing: Option<String>) -> u64 {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        entry.turn += 1;
        entry.seq += 1;
        entry.ended = false;
        let turn = entry.turn;
        let seq = entry.seq;
        let live = Live {
            doing,
            started_at: Some(started_at),
            turn: Some(turn),
            ..Live::default()
        };
        entry.watch.send_replace(Some(live.clone()));
        drop(
            entry
                .broadcast
                .send(RoomStreamEvent::Snapshot(Box::new(LiveSnapshot {
                    seq,
                    live: Some(live),
                }))),
        );
        turn
    }

    /// Appends or resets live reply text for `room`'s active turn.
    pub fn push_delta(&self, room: RoomId, start: bool, delta: &str) {
        if !start && delta.is_empty() {
            return;
        }
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut turn = entry.turn;
        let mut changed = false;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            turn = live.turn.unwrap_or(entry.turn);
            if start {
                live.text.clear();
            }
            live.text.push_str(delta);
            if current.as_ref() == Some(&live) && !start {
                return false;
            }
            *current = Some(live);
            changed = true;
            true
        });
        if changed || start {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::Delta(LiveDelta {
                turn,
                seq,
                start,
                text: delta.to_owned(),
            })));
        }
    }

    /// Appends or resets live thinking summary text for `room`'s active turn.
    pub fn push_think(&self, room: RoomId, start: bool, delta: &str, heading: Option<String>) {
        if !start && delta.is_empty() && heading.is_none() {
            return;
        }
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut turn = entry.turn;
        let mut changed = false;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            turn = live.turn.unwrap_or(entry.turn);
            let buf = live.thinking.get_or_insert_with(String::new);
            if start {
                buf.clear();
                live.thinking_heading = None;
            }
            if let Some(h) = &heading {
                live.thinking_heading = Some(h.clone());
            }
            buf.push_str(delta);
            if buf.len() > MAX_LIVE_THINKING_BYTES {
                let mut cut = buf.len() - MAX_LIVE_THINKING_BYTES;
                while cut < buf.len() && !buf.is_char_boundary(cut) {
                    cut += 1;
                }
                buf.drain(..cut);
            }
            if current.as_ref() == Some(&live) && !start {
                return false;
            }
            *current = Some(live);
            changed = true;
            true
        });
        if changed || start {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::Think(LiveThink {
                turn,
                seq,
                start,
                text: delta.to_owned(),
                heading,
            })));
        }
    }

    /// Updates `room`'s `doing` status line without altering existing steps or groups.
    pub fn push_doing(&self, room: RoomId, doing: String) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut emitted: Option<(u64, Vec<LiveStep>, Vec<LiveActivityGroup>)> = None;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            if live.doing.as_deref() == Some(doing.as_str()) {
                return false;
            }
            live.doing = Some(doing.clone());
            let turn = live.turn.unwrap_or(entry.turn);
            emitted = Some((turn, live.steps.clone(), live.groups.clone()));
            *current = Some(live);
            true
        });
        if let Some((turn, steps, groups)) = emitted {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::Step(LiveStepEvent {
                turn,
                seq,
                doing: Some(doing),
                steps,
                groups,
            })));
        }
    }

    /// Updates `room`'s step trail, grouped summaries, and `doing` status line as one change.
    pub fn push_activity(
        &self,
        room: RoomId,
        doing: Option<String>,
        steps: &[LiveStep],
        groups: &[LiveActivityGroup],
    ) {
        struct PendingStep {
            turn: u64,
            doing: Option<String>,
            steps: Vec<LiveStep>,
            groups: Vec<LiveActivityGroup>,
        }
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut emitted: Option<PendingStep> = None;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            if let Some(doing) = doing {
                live.doing = Some(doing);
            }
            if live.steps != steps {
                live.steps = steps.to_vec();
            }
            if live.groups != groups {
                live.groups = groups.to_vec();
            }
            if current.as_ref() == Some(&live) {
                return false;
            }
            let turn = live.turn.unwrap_or(entry.turn);
            emitted = Some(PendingStep {
                turn,
                doing: live.doing.clone(),
                steps: live.steps.clone(),
                groups: live.groups.clone(),
            });
            *current = Some(live);
            true
        });
        if let Some(pending) = emitted {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::Step(LiveStepEvent {
                turn: pending.turn,
                seq,
                doing: pending.doing,
                steps: pending.steps,
                groups: pending.groups,
            })));
        }
    }

    /// Replaces `room`'s live turn checklist and emits an `event: plan` frame for v3 streams.
    pub fn push_plan(&self, room: RoomId, source: Option<String>, items: &[LivePlanItem]) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut emitted: Option<(u64, Vec<LivePlanItem>)> = None;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            if live.plan == items {
                return false;
            }
            live.plan = items.to_vec();
            let turn = live.turn.unwrap_or(entry.turn);
            emitted = Some((turn, live.plan.clone()));
            *current = Some(live);
            true
        });
        if let Some((turn, items)) = emitted {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::Plan(LivePlanEvent {
                turn,
                seq,
                source,
                items,
            })));
        }
    }

    /// Replaces `room`'s helper subagents telemetry and emits `event: subagent` for v3 streams.
    pub fn push_subagents(&self, room: RoomId, subagents: &[LiveSubagent]) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let mut emitted: Option<(u64, Vec<LiveSubagent>)> = None;
        entry.watch.send_if_modified(|current| {
            let mut live = current.clone().unwrap_or_default();
            if live.turn.is_none() && entry.turn > 0 {
                live.turn = Some(entry.turn);
            }
            if live.subagents == subagents {
                return false;
            }
            live.subagents = subagents.to_vec();
            let turn = live.turn.unwrap_or(entry.turn);
            emitted = Some((turn, live.subagents.clone()));
            *current = Some(live);
            true
        });
        if let Some((turn, subagents)) = emitted {
            entry.ended = false;
            entry.seq += 1;
            let seq = entry.seq;
            drop(
                entry
                    .broadcast
                    .send(RoomStreamEvent::Subagent(LiveSubagentEvent {
                        turn,
                        seq,
                        subagents,
                    })),
            );
        }
    }

    /// Pushes a committed chat message immediately to v2 room stream subscribers.
    pub fn push_message(&self, room: RoomId, turn: Option<u64>, message: ChatMessage) {
        let rooms = self.channels();
        if let Some(entry) = rooms.get(&room) {
            drop(
                entry
                    .broadcast
                    .send(RoomStreamEvent::Message(Box::new(LiveMessageEvent {
                        turn,
                        message,
                    }))),
            );
        }
    }

    /// Pushes `room`'s queued messages, whole, to v2 room stream subscribers after a change.
    pub fn push_queue(&self, room: RoomId, queued: Vec<opensecond_api::talk::QueuedMessage>) {
        let rooms = self.channels();
        if let Some(entry) = rooms.get(&room) {
            drop(
                entry
                    .broadcast
                    .send(RoomStreamEvent::Queue(LiveQueueEvent { queued })),
            );
        }
    }

    /// Updates `live.context` on an active turn without starting a turn or emitting a v2 snapshot.
    ///
    /// Live SSE clients receive dedicated `event: room_context` frames; updating the watch value
    /// keeps `GET /api/state`'s `live.context` and v1 `/api/live` in sync while a turn is running.
    pub fn set_context_if_working(
        &self,
        room: RoomId,
        context: Option<opensecond_api::room_context::RoomContextUsage>,
    ) {
        let rooms = self.channels();
        let Some(entry) = rooms.get(&room) else {
            return;
        };
        entry.watch.send_if_modified(|current| {
            let Some(live) = current.as_mut() else {
                return false;
            };
            if live.context == context {
                return false;
            }
            live.context = context;
            true
        });
    }

    /// Marks the active turn as finished, clearing `now(room)` and broadcasting `turn_end`.
    /// When `turn_id` is given and no longer matches the room's active turn, nothing is cleared.
    pub fn end_turn(
        &self,
        room: RoomId,
        turn_id: Option<u64>,
        reason: TurnEndReason,
        message_id: Option<ApiMessageId>,
    ) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        if let Some(tid) = turn_id
            && entry.turn != tid
        {
            return;
        }
        entry.watch.send_if_modified(|current| {
            if current.is_none() {
                return false;
            }
            *current = None;
            true
        });
        if !entry.ended {
            entry.ended = true;
            entry.seq += 1;
            let seq = entry.seq;
            drop(entry.broadcast.send(RoomStreamEvent::TurnEnd(LiveTurnEnd {
                turn: turn_id.unwrap_or(entry.turn),
                seq,
                reason,
                message_id,
            })));
        }
    }

    /// `room`'s live value now.
    #[must_use]
    pub fn now(&self, room: RoomId) -> Option<Live> {
        self.channels()
            .get(&room)
            .and_then(|channel| channel.watch.borrow().clone())
    }

    /// A receiver of `room`'s live value: its current value, then each change (v1).
    #[must_use]
    pub fn subscribe(&self, room: RoomId) -> watch::Receiver<Option<Live>> {
        self.channels().entry(room).or_default().watch.subscribe()
    }

    /// Current v2 snapshot paired atomically with a broadcast receiver for subsequent events.
    #[must_use]
    pub fn subscribe_v2(
        &self,
        room: RoomId,
    ) -> (LiveSnapshot, broadcast::Receiver<RoomStreamEvent>) {
        let mut rooms = self.channels();
        let entry = rooms.entry(room).or_default();
        let rx = entry.broadcast.subscribe();
        let snap = LiveSnapshot {
            seq: entry.seq,
            live: entry.watch.borrow().clone(),
        };
        (snap, rx)
    }

    /// Broadcasts a namespaced `plugin_event` SSE frame to active `/api/live` subscribers.
    pub fn publish_plugin_event(&self, event: PluginLiveEvent) {
        drop(self.plugin_events.send(event));
    }

    /// Subscribes to live `plugin_event` broadcasts emitted by microkernel plugins.
    #[must_use]
    pub fn subscribe_plugin_events(&self) -> broadcast::Receiver<PluginLiveEvent> {
        self.plugin_events.subscribe()
    }

    fn channels(&self) -> MutexGuard<'_, HashMap<RoomId, RoomLive>> {
        // A map of channels: a panic elsewhere cannot leave it half-written.
        self.rooms.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use opensecond_api::live::LivePlanStatus;

    fn working(step: &str) -> Live {
        Live {
            text: String::new(),
            doing: Some(step.to_owned()),
            steps: Vec::new(),
            ..Live::default()
        }
    }

    #[tokio::test]
    async fn subscribers_see_the_current_value_then_changes() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        assert_eq!(hub.now(room), None);
        hub.set(room, Some(working("Reading")));
        let mut live = hub.subscribe(room);
        assert_eq!(*live.borrow_and_update(), Some(working("Reading")));
        hub.set(room, None);
        live.changed().await.unwrap();
        assert_eq!(*live.borrow_and_update(), None);
        assert_eq!(hub.now(room), None);
    }

    #[tokio::test]
    async fn setting_the_same_value_again_is_not_a_change() {
        let hub = LiveHub::default();
        let mut live = hub.subscribe(RoomId::MAIN);
        live.borrow_and_update();
        hub.set(RoomId::MAIN, None);
        assert!(!live.has_changed().unwrap());
        hub.set(RoomId::MAIN, Some(working("Reading")));
        assert!(live.has_changed().unwrap());
    }

    #[test]
    fn rooms_are_apart() {
        let hub = LiveHub::default();
        hub.set(RoomId::new(2), Some(working("Elsewhere")));
        assert_eq!(hub.now(RoomId::MAIN), None);
        assert_eq!(hub.now(RoomId::new(2)), Some(working("Elsewhere")));
    }

    #[tokio::test]
    async fn v2_stream_tracks_turn_deltas_and_end_atomically() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let turn = hub.begin_turn(
            room,
            ApiTimestamp::from("2026-11-30T22:00:00Z".to_owned()),
            Some("Thinking…".to_owned()),
        );
        let (snap, mut rx) = hub.subscribe_v2(room);
        assert_eq!(snap.live.as_ref().and_then(|l| l.turn), Some(turn));
        hub.push_delta(room, true, "Hello");
        hub.push_delta(room, false, " world");
        hub.push_think(room, true, "Checking", Some("Checking".to_owned()));
        assert_eq!(
            hub.now(room).and_then(|l| l.thinking_heading).as_deref(),
            Some("Checking")
        );
        hub.push_plan(
            room,
            Some("acp_steps".to_owned()),
            &[LivePlanItem {
                id: "1".to_owned(),
                title: "Check logs".to_owned(),
                status: LivePlanStatus::Done,
                active_label: None,
            }],
        );
        assert_eq!(hub.now(room).unwrap().plan.len(), 1);
        hub.end_turn(room, Some(turn), TurnEndReason::NoReply, None);

        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::Delta(d) if d.start && d.text == "Hello"
        ));
        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::Delta(d) if !d.start && d.text == " world"
        ));
        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::Think(t) if t.start && t.text == "Checking"
        ));
        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::Plan(p) if p.items.len() == 1
        ));
        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::TurnEnd(e) if e.turn == turn && e.reason == TurnEndReason::NoReply
        ));
        assert_eq!(hub.now(room), None);
    }

    #[tokio::test]
    async fn set_context_if_working_respects_idle_and_avoids_duplicate_v2_snapshot() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let ctx = opensecond_api::room_context::RoomContextUsage {
            used_tokens: 1_200,
            max_tokens: 200_000,
            percent: 1,
            input_tokens: Some(1_200),
            cache_read_tokens: None,
            cache_write_tokens: None,
            model: Some("claude-opus-5-5".to_owned()),
            estimated: false,
            compacted_at: None,
            updated_at: ApiTimestamp::from("2026-12-03T12:00:00.000Z".to_owned()),
        };

        // Never flips an idle room into working.
        hub.set_context_if_working(room, Some(ctx.clone()));
        assert_eq!(hub.now(room), None);

        let turn = hub.begin_turn(
            room,
            ApiTimestamp::from("2026-12-03T12:00:00.000Z".to_owned()),
            Some("Thinking".to_owned()),
        );
        let (snap, mut rx) = hub.subscribe_v2(room);
        assert_eq!(snap.live.as_ref().and_then(|l| l.context.as_ref()), None);

        hub.set_context_if_working(room, Some(ctx.clone()));
        assert_eq!(hub.now(room).unwrap().context, Some(ctx));
        assert!(rx.try_recv().is_err());

        hub.end_turn(room, Some(turn), TurnEndReason::NoReply, None);
        assert!(matches!(
            rx.recv().await.unwrap(),
            RoomStreamEvent::TurnEnd(e) if e.turn == turn
        ));
    }
}
