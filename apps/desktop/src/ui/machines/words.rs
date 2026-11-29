//! What a hut's card says: its kind (from the platform and names its runner reports), whether
//! it is online or asleep and since when, its sessions and resources, and each of its accounts
//! with how much of it is used. Plain functions of their inputs ("now" is passed in), so they are
//! tested without a window.

use emberhut_api::machines::{Machine, MachineState};
use emberhut_api::runner::accounts::ClaudeAccount;
use gpui_kit::assets::IconName;
use jiff::Timestamp;
use jiff::tz::TimeZone;

use crate::format::{percent, whole};
use crate::store::tasks::clock::instant;
use crate::store::working::usage;

/// What kind of computer a hut is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HutKind {
    /// A Mac.
    Mac,
    /// A PC running Linux.
    Linux,
    /// A PC running Windows.
    Windows,
    /// A server or a box kept on in a corner (its name says so).
    Server,
    /// A computer rented in the cloud.
    Cloud,
    /// A computer whose runner didn't say what it runs.
    Computer,
}

/// Words in a hut's name or host name that make it a server.
const SERVER_WORDS: [&str; 4] = ["server", "vps", "srv", "nas"];

impl HutKind {
    /// The kind of `machine`: from the platform its runner reports, and a server when its name
    /// or host name says so.
    #[must_use]
    pub(crate) fn of(machine: &Machine) -> Self {
        let platform = machine
            .platform
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let named = format!(
            "{} {}",
            machine.name,
            machine.host.as_deref().unwrap_or_default()
        )
        .to_ascii_lowercase();
        match platform.as_str() {
            "darwin" | "macos" => Self::Mac,
            "win32" | "windows" => Self::Windows,
            "cloud" => Self::Cloud,
            _ if SERVER_WORDS.iter().any(|word| named.contains(word)) => Self::Server,
            "linux" => Self::Linux,
            _ => Self::Computer,
        }
    }

    /// Its name, as the card says it.
    #[must_use]
    pub(crate) const fn word(self) -> &'static str {
        match self {
            Self::Mac => "Mac",
            Self::Linux => "Linux PC",
            Self::Windows => "Windows PC",
            Self::Server => "Server",
            Self::Cloud => "Cloud",
            Self::Computer => "Computer",
        }
    }

    /// Its icon: a laptop for one with a battery, else a desktop's screen, a rack or a cloud.
    #[must_use]
    pub(crate) const fn icon(self, laptop: bool) -> IconName {
        match self {
            Self::Mac | Self::Linux | Self::Windows if laptop => IconName::Laptop,
            Self::Mac | Self::Linux | Self::Windows => IconName::Monitor,
            Self::Server => IconName::Server,
            Self::Cloud => IconName::Cloud,
            Self::Computer => IconName::Computer,
        }
    }
}

/// Whether a hut is there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Presence {
    /// Its runner reports.
    Online,
    /// No report for a minute: still counted on.
    Quiet,
    /// No report for two minutes: off, asleep or away.
    Asleep,
    /// It never reported.
    NotYet,
}

impl Presence {
    /// How `state` reads.
    #[must_use]
    pub(crate) fn of(state: &MachineState) -> Self {
        match state {
            MachineState::Ok | MachineState::Warn | MachineState::Low => Self::Online,
            MachineState::Stale => Self::Quiet,
            MachineState::Offline => Self::Asleep,
            // Unknown, and a state this app doesn't know yet.
            _ => Self::NotYet,
        }
    }

    /// Its word.
    #[must_use]
    pub(crate) const fn word(self) -> &'static str {
        match self {
            Self::Online => "Online",
            Self::Quiet => "Quiet",
            Self::Asleep => "Asleep",
            Self::NotYet => "Not reported yet",
        }
    }
}

/// What an asleep hut's head says under its kind, quietly: being asleep isn't a fault.
pub(crate) const ASLEEP_NOTE: &str = "Won't take new sessions until it wakes";

/// How long ago, short: `just now`, `5 min ago`, `2 h ago`, `3 d ago`.
#[must_use]
pub(crate) fn ago(seconds: f64) -> String {
    let seconds = whole(seconds.max(0.));
    match seconds {
        0..60 => "just now".to_owned(),
        60..3600 => format!("{} min ago", seconds / 60),
        3600..86_400 => format!("{} h ago", seconds / 3600),
        _ => format!("{} d ago", seconds / 86_400),
    }
}

/// Seconds from `at` to `now`.
#[expect(
    clippy::cast_precision_loss,
    reason = "seconds between two moments: far inside f64's whole numbers"
)]
fn since(at: Timestamp, now: Timestamp) -> f64 {
    (now.as_second() - at.as_second()) as f64
}

/// How long since `machine`'s last report, as of `now`: from its last sample's time, else the
/// age the server gave.
fn silent_for(machine: &Machine, now: Timestamp) -> Option<f64> {
    machine
        .seen
        .as_ref()
        .and_then(instant)
        .map(|seen| since(seen, now))
        .or(machine.age)
}

/// The pill's words: whether `machine` is there, and for how long it hasn't reported when it
/// is quiet or asleep, as of `now`: `Online`, `Asleep · 2 h ago`.
#[must_use]
pub(crate) fn pill_line(machine: &Machine, now: Timestamp) -> String {
    let presence = Presence::of(&machine.state);
    if matches!(presence, Presence::Online | Presence::NotYet) {
        return presence.word().to_owned();
    }
    match silent_for(machine, now) {
        Some(seconds) => format!("{} · {}", presence.word(), ago(seconds)),
        None => presence.word().to_owned(),
    }
}

/// Its sessions: `2 open · 1 working · 2 queued`, `None`.
#[must_use]
pub(crate) fn sessions_line(machine: &Machine) -> String {
    let open = machine.sessions.len();
    let working = machine.sessions.iter().filter(|s| s.running).count();
    let queued = machine
        .runner
        .as_ref()
        .and_then(|runner| runner.queued)
        .unwrap_or(0);
    if open == 0 && queued == 0 {
        return "None".to_owned();
    }
    let mut parts = vec![format!("{open} open")];
    if working > 0 {
        parts.push(format!("{working} working"));
    }
    if queued > 0 {
        parts.push(format!("{queued} queued"));
    }
    parts.join(" · ")
}

/// Bytes in a gigabyte, as the server counts them (1024³).
const GIGABYTE: f64 = 1024.0 * 1024.0 * 1024.0;

/// A GPU busier than this share isn't idle.
const IDLE: f64 = 0.03;

/// Its processor, memory and graphics at a glance, in whole numbers: `CPU 12% · RAM 18 / 64
/// GB · GPU idle`; none when its runner measures none of them.
#[must_use]
pub(crate) fn resources_line(machine: &Machine) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(usage) = machine.cpu.as_ref().and_then(|cpu| cpu.usage) {
        parts.push(format!("CPU {}", percent(usage)));
    }
    if let Some(memory) = &machine.memory {
        let used = match (memory.total, memory.available) {
            (Some(total), Some(free)) => Some(total - free),
            _ => memory.used,
        };
        if let (Some(used), Some(total)) = (used, memory.total) {
            parts.push(format!(
                "RAM {} / {} GB",
                whole(used / GIGABYTE),
                whole(total / GIGABYTE)
            ));
        }
    }
    let busiest = machine
        .gpus
        .iter()
        .filter_map(|gpu| gpu.util)
        .reduce(f64::max);
    let gpu = if machine.gpus.len() > 1 {
        "GPUs"
    } else {
        "GPU"
    };
    match busiest {
        Some(util) if util < IDLE => parts.push(format!("{gpu} idle")),
        Some(util) => parts.push(format!("{gpu} {}", percent(util))),
        None => {}
    }
    (!parts.is_empty()).then(|| parts.join(" · "))
}

/// How old an asleep hut's figures are, as of `now`: `as of 2 h ago`; none for a hut that is
/// there (its figures are live) or when the age isn't known.
#[must_use]
pub(crate) fn as_of(machine: &Machine, now: Timestamp) -> Option<String> {
    (Presence::of(&machine.state) == Presence::Asleep)
        .then(|| silent_for(machine, now))
        .flatten()
        .map(|seconds| format!("as of {}", ago(seconds)))
}

/// The page's subtitle: when the huts were last fetched, as of `now`: `Updated just now`,
/// `Updated 2 min ago`.
#[must_use]
pub(crate) fn updated_line(fetched: Timestamp, now: Timestamp) -> String {
    let seconds = since(fetched, now);
    if seconds < 60. {
        "Updated just now".to_owned()
    } else {
        format!("Updated {}", ago(seconds))
    }
}

/// The accounts kept on the hut `machine`, in the server's order.
#[must_use]
pub(crate) fn accounts_on<'a>(
    accounts: &'a [ClaudeAccount],
    machine: &Machine,
) -> Vec<&'a ClaudeAccount> {
    accounts
        .iter()
        .filter(|account| account.is_on(&machine.id))
        .collect()
}

/// The colour of an account's word when it can't work or has no figures.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomTone {
    /// It can't take work now (out, off, not logged in).
    Out,
    /// Its use isn't known.
    Unknown,
}

/// One of an account's windows, as Settings' usage bars show it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Window {
    /// `5-hour` or `Week`.
    pub(crate) label: &'static str,
    /// How much of it is used, in percent; none when it isn't reported.
    pub(crate) used: Option<f64>,
    /// Beside its bar: `resets 4 pm`, `resets Tue 9 am` while that is ahead, `not reported`
    /// without a number; empty when there is nothing to say.
    pub(crate) note: String,
}

/// An account's use on its hut.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Room {
    /// What the row says on the right when the account can't work or has no figures: `Not
    /// logged in`, `Off`, `Out until 18:00`, `Not checked yet`.
    pub(crate) value: Option<(String, RoomTone)>,
    /// Its 5-hour and week windows, when any use is known (none while it isn't logged in).
    pub(crate) windows: Vec<Window>,
    /// Under them on an asleep hut: `Checked 2 h ago`; else empty.
    pub(crate) detail: String,
}

/// `account`'s use as of `now` (times in `zone`): each window's share used and when it
/// resets, as Settings' usage bars. An unknown 5-hour use is said as not reported, never read
/// as 0% used; an account with no use known at all hasn't been checked yet. `asleep`: its hut
/// is asleep, so the row says how old the figures are.
#[must_use]
pub(crate) fn room(account: &ClaudeAccount, now: Timestamp, zone: &TimeZone, asleep: bool) -> Room {
    let window = |label, used: Option<f64>, at| Window {
        label,
        used,
        note: if used.is_some() {
            usage::resets(at, now, zone)
        } else {
            "not reported".to_owned()
        },
    };
    let known = account.used_5h.is_some() || account.used_7d.is_some();
    let windows = if known && account.logged_in != Some(false) {
        vec![
            window("5-hour", account.used_5h, account.resets_5h.as_ref()),
            window("Week", account.used_7d, account.resets_7d.as_ref()),
        ]
    } else {
        Vec::new()
    };
    let detail = account
        .checked
        .as_ref()
        .and_then(instant)
        .filter(|_| asleep)
        .map_or_default(|checked| format!("Checked {}", ago(since(checked, now))));
    let out = account
        .limited_until
        .as_ref()
        .and_then(instant)
        .filter(|until| *until > now);
    let value = if account.logged_in == Some(false) {
        Some(("Not logged in".to_owned(), RoomTone::Out))
    } else if account.enabled == Some(false) {
        Some(("Off".to_owned(), RoomTone::Out))
    } else if let Some(until) = out {
        let until = until.to_zoned_datetime(zone.clone()).strftime("%H:%M");
        Some((format!("Out until {until}"), RoomTone::Out))
    } else if !known {
        Some(("Not checked yet".to_owned(), RoomTone::Unknown))
    } else {
        None
    };
    Room {
        value,
        windows,
        detail,
    }
}

/// The page's line over the cards: `2 huts · 1 asleep`, `1 hut`.
#[must_use]
pub(crate) fn count_line(machines: &[Machine]) -> String {
    let asleep = machines
        .iter()
        .filter(|machine| Presence::of(&machine.state) == Presence::Asleep)
        .count();
    let huts = if machines.len() == 1 {
        "1 hut".to_owned()
    } else {
        format!("{} huts", machines.len())
    };
    if asleep == 0 {
        huts
    } else {
        format!("{huts} · {asleep} asleep")
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn machine(extra: serde_json::Value) -> Machine {
        let mut base = json!({"id": "studio", "name": "Studio", "state": "ok", "status": "ok"});
        if let (Some(base), serde_json::Value::Object(extra)) = (base.as_object_mut(), extra) {
            base.extend(extra);
        }
        serde_json::from_value(base).unwrap()
    }

    fn account(extra: serde_json::Value) -> ClaudeAccount {
        let mut base = json!({"id": "a", "name": "Work", "machine": "studio", "loggedIn": true});
        if let (Some(base), serde_json::Value::Object(extra)) = (base.as_object_mut(), extra) {
            base.extend(extra);
        }
        serde_json::from_value(base).unwrap()
    }

    fn now() -> Timestamp {
        "2026-11-28T12:00:00Z".parse().unwrap()
    }

    fn room_of(extra: serde_json::Value) -> Room {
        room(&account(extra), now(), &TimeZone::UTC, false)
    }

    #[test]
    fn a_hut_is_named_for_what_it_runs() {
        let kind = |extra| HutKind::of(&machine(extra));
        assert_eq!(kind(json!({"platform": "darwin"})), HutKind::Mac);
        assert_eq!(kind(json!({"platform": "linux"})), HutKind::Linux);
        assert_eq!(kind(json!({"platform": "win32"})), HutKind::Windows);
        assert_eq!(
            kind(json!({"platform": "linux", "host": "build-server.lan"})),
            HutKind::Server
        );
        assert_eq!(kind(json!({"platform": "cloud"})), HutKind::Cloud);
        assert_eq!(kind(json!({})), HutKind::Computer, "an older runner");
        assert_eq!(HutKind::Linux.word(), "Linux PC");
        assert_eq!(HutKind::Mac.icon(true), IconName::Laptop);
        assert_eq!(HutKind::Linux.icon(false), IconName::Monitor);
        assert_eq!(HutKind::Server.icon(false), IconName::Server);
    }

    #[test]
    fn the_pill_says_whether_it_is_there_and_since_when() {
        let online = machine(json!({"state": "warn"}));
        assert_eq!(pill_line(&online, now()), "Online");
        let asleep = machine(json!({"state": "offline", "seen": "2026-11-28T10:00:00Z"}));
        assert_eq!(pill_line(&asleep, now()), "Asleep · 2 h ago");
        let quiet = machine(json!({"state": "stale", "age": 90.0}));
        assert_eq!(pill_line(&quiet, now()), "Quiet · 1 min ago");
        let never = machine(json!({"state": "unknown"}));
        assert_eq!(pill_line(&never, now()), "Not reported yet");
        assert_eq!(ago(30.), "just now");
        assert_eq!(ago(3. * 86_400.), "3 d ago");
    }

    #[test]
    fn its_sessions_are_counted() {
        assert_eq!(sessions_line(&machine(json!({}))), "None");
        let busy = machine(json!({
            "runner": {"queued": 2},
            "sessions": [
                {"id": "r-1", "running": true}, {"id": "r-2", "running": false},
                {"id": "r-3", "running": false}
            ]
        }));
        assert_eq!(sessions_line(&busy), "3 open · 1 working · 2 queued");
    }

    #[test]
    fn its_resources_read_in_whole_numbers_with_the_gpu_as_a_state() {
        let hut = |gpus| {
            machine(json!({
                "cpu": {"usage": 0.12},
                "memory": {"total": 64.0 * GIGABYTE, "available": 46.2 * GIGABYTE},
                "gpus": gpus
            }))
        };
        assert_eq!(
            resources_line(&hut(json!([{"util": 0.01}]))).as_deref(),
            Some("CPU 12% · RAM 18 / 64 GB · GPU idle")
        );
        assert_eq!(
            resources_line(&hut(json!([{"util": 0.1}, {"util": 0.45}]))).as_deref(),
            Some("CPU 12% · RAM 18 / 64 GB · GPUs 45%")
        );
        assert_eq!(
            resources_line(&hut(json!([{"name": "unmeasured"}]))).as_deref(),
            Some("CPU 12% · RAM 18 / 64 GB")
        );
        assert_eq!(resources_line(&machine(json!({}))), None);
    }

    #[test]
    fn an_asleep_huts_figures_say_how_old_they_are() {
        let asleep = machine(json!({"state": "offline", "seen": "2026-11-28T10:00:00Z"}));
        assert_eq!(as_of(&asleep, now()).as_deref(), Some("as of 2 h ago"));
        assert_eq!(as_of(&machine(json!({})), now()), None, "live figures");
        let checked = room(
            &account(json!({"used5h": 28.0, "used7d": 10.0, "checked": "2026-11-28T10:00:00Z"})),
            now(),
            &TimeZone::UTC,
            true,
        );
        assert_eq!(checked.detail, "Checked 2 h ago");
    }

    #[test]
    fn the_page_says_when_it_was_updated() {
        let at = |s: &str| s.parse::<Timestamp>().unwrap();
        assert_eq!(
            updated_line(at("2026-11-28T11:59:50Z"), now()),
            "Updated just now"
        );
        assert_eq!(
            updated_line(at("2026-11-28T11:57:00Z"), now()),
            "Updated 3 min ago"
        );
    }

    #[test]
    fn each_window_says_how_much_is_used() {
        let both = room_of(json!({"used5h": 28.0, "used7d": 10.0}));
        assert_eq!(both.value, None);
        let used: Vec<_> = both.windows.iter().map(|w| (w.label, w.used)).collect();
        assert_eq!(used, [("5-hour", Some(28.0)), ("Week", Some(10.0))]);
    }

    #[test]
    fn each_window_always_says_when_it_resets_while_that_is_ahead() {
        let notes =
            |extra| -> Vec<String> { room_of(extra).windows.into_iter().map(|w| w.note).collect() };
        assert_eq!(
            notes(json!({"used5h": 10.0, "used7d": 40.0,
                "resets5h": "2026-11-28T13:20:00Z", "resets7d": "2026-12-01T00:00:00Z"})),
            ["resets 1:20 pm", "resets Tue 12 am"],
            "a little used, still said"
        );
        assert_eq!(
            notes(json!({"used5h": 10.0, "used7d": 40.0, "resets5h": "2026-11-28T08:00:00Z"})),
            ["", ""],
            "a reset gone by"
        );
    }

    #[test]
    fn an_unknown_five_hour_use_is_not_reported_never_zero() {
        let hut = room_of(json!({"used5h": null, "used7d": 40.0}));
        assert_eq!(hut.windows[0].used, None);
        assert_eq!(hut.windows[0].note, "not reported");
        assert_eq!(hut.windows[1].used, Some(40.0));
    }

    #[test]
    fn an_account_with_no_use_known_is_not_checked_yet() {
        let fresh = room_of(json!({}));
        assert_eq!(
            fresh.value,
            Some(("Not checked yet".to_owned(), RoomTone::Unknown))
        );
        assert_eq!(fresh.windows, Vec::new());
    }

    #[test]
    fn an_account_that_cant_work_says_why() {
        let say = |extra| room_of(extra).value.map(|(value, _)| value);
        assert_eq!(
            say(json!({"loggedIn": false})).as_deref(),
            Some("Not logged in")
        );
        assert_eq!(
            room_of(json!({"loggedIn": false, "used5h": 20.0})).windows,
            Vec::new()
        );
        assert_eq!(say(json!({"enabled": false})).as_deref(), Some("Off"));
        let out = room_of(json!({"used5h": 100.0, "limitedUntil": "2026-11-28T18:00:00Z"}));
        assert_eq!(
            out.value,
            Some(("Out until 18:00".to_owned(), RoomTone::Out))
        );
        assert_eq!(out.windows[0].used, Some(100.0), "its bars stay");
        assert_eq!(
            say(json!({"used5h": 20.0, "limitedUntil": "2026-11-28T08:00:00Z"})),
            None,
            "a limit that has passed"
        );
    }

    #[test]
    fn a_huts_accounts_are_the_ones_kept_on_it() {
        let accounts: Vec<ClaudeAccount> = serde_json::from_value(json!([
            {"id": "a", "name": "Work", "machine": "studio"},
            {"id": "b", "name": "Home", "machine": "runner"},
            {"id": "c", "name": "Unplaced"}
        ]))
        .unwrap();
        let names = |m: &Machine| -> Vec<String> {
            accounts_on(&accounts, m)
                .iter()
                .map(|a| a.name.clone())
                .collect()
        };
        assert_eq!(names(&machine(json!({}))), ["Work"]);
        assert_eq!(
            names(&machine(json!({"id": "runner"}))),
            ["Home", "Unplaced"],
            "an account placed nowhere is the Linux runner's"
        );
    }

    #[test]
    fn the_page_counts_its_huts_and_the_asleep_ones() {
        assert_eq!(count_line(&[machine(json!({}))]), "1 hut");
        assert_eq!(
            count_line(&[machine(json!({})), machine(json!({"state": "offline"}))]),
            "2 huts · 1 asleep"
        );
    }
}
