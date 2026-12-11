//! Generalized failover pools across any provider driver sharing a `continuation_family`, plus
//! structured failover history events and quota/login detection.
//!
//! A session stays on the instance it is on while that one can take work; once it is out (the
//! service refused a turn, or said so in the turn's answer), it is marked out until the time
//! the service gave (the pool's configured cooldown when it gave none) and the session moves to
//! the next eligible member in priority order sharing the same `continuation_family`. With every
//! eligible member out, nothing moves and the answer reaches the chat as it came.
//!
//! An answer that says the CLI isn't logged in at all ([`says_not_logged_in`]) is read here
//! too. It is not an account running out, so nothing moves: the agent has nothing to think
//! with until its model provider is set up.

use std::collections::BTreeMap;

use jiff::{SignedDuration, Timestamp};

use crate::RoomId;
use crate::providers::continuation::ContinuationOutcome;
use crate::providers::pools::{DEFAULT_COOLDOWN_SECS, PoolMember, PoolPolicy};
use crate::providers::{DriverKind, ProviderRecord, continuation_family};

/// How long an instance is out when the service didn't say until when and no pool cooldown overrides it.
pub const OUT_WITHOUT_A_TIME: SignedDuration = SignedDuration::from_hours(1);

/// How long a pretend limit (the `testLimit` setting) keeps an instance out.
pub const TEST_LIMIT: SignedDuration = SignedDuration::from_mins(10);

/// Why an instance can't take work, and until when.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limit {
    /// Until when it is out.
    pub until: Timestamp,
    /// Why, in a few words ("hit its five-hour limit").
    pub why: String,
}

/// A turn's instance ran out: why, and until when if the service said.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LimitHit {
    /// Why, in a few words.
    pub why: String,
    /// When the instance takes work again, if the service said.
    pub until: Option<Timestamp>,
}

impl LimitHit {
    /// The pretend limit of the `testLimit` setting: out for [`TEST_LIMIT`] from `now`.
    #[must_use]
    pub fn test(now: Timestamp) -> Self {
        Self {
            why: "hit a test limit".to_owned(),
            until: now.checked_add(TEST_LIMIT).ok(),
        }
    }

    /// The limit a rejected rate-limit notice gives: `kind` is the service's window name
    /// (`five_hour`, `seven_day`), written with a dash (`five-hour`).
    #[must_use]
    pub fn rejected(kind: Option<&str>, until: Option<Timestamp>) -> Self {
        let kind = kind.unwrap_or("usage").replacen('_', "-", 1);
        Self {
            why: format!("hit its {kind} limit"),
            until,
        }
    }

    /// The limit an answer names without a time ("You've hit your limit").
    #[must_use]
    pub fn usage() -> Self {
        Self {
            why: "hit its usage limit".to_owned(),
            until: None,
        }
    }
}

/// Policy attributes for one member inside [`AccountPool`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolMemberSpec {
    /// Whether this member may be picked.
    pub enabled: bool,
    /// Work groups this member serves.
    pub groups: Vec<String>,
    /// Whether this member exclusively serves its listed groups.
    pub groups_only: bool,
    /// Whether this member is opt-in (picked only when asked or when regular members are out).
    pub opt_in: bool,
    /// Priority order (lower first).
    pub order: i64,
}

impl Default for PoolMemberSpec {
    fn default() -> Self {
        Self {
            enabled: true,
            groups: Vec::new(),
            groups_only: false,
            opt_in: false,
            order: 0,
        }
    }
}

impl From<&PoolMember> for PoolMemberSpec {
    fn from(member: &PoolMember) -> Self {
        Self {
            enabled: member.enabled,
            groups: member.groups.clone(),
            groups_only: member.groups_only,
            opt_in: member.opt_in,
            order: member.order,
        }
    }
}

/// Parameters controlling [`AccountPool::choose_for`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PoolPickRequest<'a> {
    /// Currently active instance id (kept sticky when still eligible).
    pub current: Option<&'a str>,
    /// Instance ids excluded for this pick (for example the instance that just failed).
    pub exclude: &'a [&'a str],
    /// Work groups of the session/room; empty means general (non-group) work.
    pub work_groups: &'a [String],
    /// Whether opt-in members may be picked alongside regular members.
    pub allow_opt_in: bool,
    /// Optional explicit allow-list of instance ids (for example pinned or model-restricted).
    pub only_ids: Option<&'a [String]>,
}

/// A structured record emitted and persisted whenever a pool fails over, runs out, or resets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FailoverEvent {
    /// Event row id (`0` before persistence).
    pub id: i64,
    /// When the failover happened.
    pub at: Timestamp,
    /// Pool identifier (or `"direct"` when outside an explicit pool).
    pub pool_id: String,
    /// Continuation family shared by the pool.
    pub continuation_family: String,
    /// Driver kind (`claude`, `codex`, `opencode`, `http`, `acp`).
    pub driver: DriverKind,
    /// Device hosting the session (`"server"` or runner name).
    pub device: String,
    /// Room id, when linked to a room.
    pub room_id: Option<RoomId>,
    /// Runner session id, when linked to a runner session.
    pub session_id: Option<String>,
    /// Instance that hit a limit or was replaced.
    pub from_instance: String,
    /// Replacement instance (`None` when all members are exhausted).
    pub to_instance: Option<String>,
    /// Short reason (`"hit its five-hour limit"`, `"manual start afresh"`, ...).
    pub reason: String,
    /// How conversation continuation was handled.
    pub outcome: ContinuationOutcome,
    /// Optional detail line (for example relink target or reset note).
    pub detail: Option<String>,
    /// Earliest time an exhausted pool member becomes eligible again.
    pub resume_at: Option<Timestamp>,
}

/// An ordered failover pool of provider instances sharing a `continuation_family`, with active
/// cooldowns and per-member policy rules.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountPool {
    order: Vec<String>,
    out: BTreeMap<String, Limit>,
    continuation_family: String,
    default_cooldown: SignedDuration,
    members: BTreeMap<String, PoolMemberSpec>,
}

impl Default for AccountPool {
    fn default() -> Self {
        Self {
            order: Vec::new(),
            out: BTreeMap::new(),
            continuation_family: "claude".to_owned(),
            default_cooldown: OUT_WITHOUT_A_TIME,
            members: BTreeMap::new(),
        }
    }
}

impl AccountPool {
    /// An ordered pool of `ids` (repeated ids count once) in the default `"claude"` family.
    #[must_use]
    pub fn new(ids: impl IntoIterator<Item = String>) -> Self {
        let mut order: Vec<String> = Vec::new();
        let mut members = BTreeMap::new();
        for id in ids {
            if !order.contains(&id) {
                let idx = i64::try_from(order.len()).unwrap_or(i64::MAX);
                members.insert(
                    id.clone(),
                    PoolMemberSpec {
                        order: idx,
                        ..PoolMemberSpec::default()
                    },
                );
                order.push(id);
            }
        }
        Self {
            order,
            out: BTreeMap::new(),
            continuation_family: "claude".to_owned(),
            default_cooldown: OUT_WITHOUT_A_TIME,
            members,
        }
    }

    /// Builds an [`AccountPool`] from a unified [`PoolPolicy`].
    #[must_use]
    pub fn from_policy(policy: &PoolPolicy) -> Self {
        let mut pool = Self {
            continuation_family: policy.continuation_family.clone(),
            default_cooldown: cooldown_duration(policy.default_cooldown_secs),
            ..Self::default()
        };
        pool.sync_policy(policy);
        pool
    }

    /// Builds an [`AccountPool`] directly from runner [`ProviderRecord`]s belonging to the same
    /// continuation family, ordered by `order` then `id`.
    #[must_use]
    pub fn from_records<'a>(
        family: impl Into<String>,
        records: impl IntoIterator<Item = &'a ProviderRecord>,
    ) -> Self {
        let family = family.into();
        let mut matching: Vec<&ProviderRecord> = records
            .into_iter()
            .filter(|r| continuation_family(r) == family)
            .collect();
        matching.sort_by(|a, b| {
            a.order
                .unwrap_or(i64::MAX)
                .cmp(&b.order.unwrap_or(i64::MAX))
                .then_with(|| a.id.cmp(&b.id))
        });
        let mut order = Vec::new();
        let mut members = BTreeMap::new();
        for (idx, record) in matching.into_iter().enumerate() {
            let id = record.id.as_str().to_owned();
            if order.contains(&id) {
                continue;
            }
            members.insert(
                id.clone(),
                PoolMemberSpec {
                    enabled: record.enabled,
                    groups: record.groups.clone(),
                    groups_only: record.groups_only,
                    opt_in: record.opt_in,
                    order: record
                        .order
                        .unwrap_or_else(|| i64::try_from(idx).unwrap_or(i64::MAX)),
                },
            );
            order.push(id);
        }
        Self {
            order,
            out: BTreeMap::new(),
            continuation_family: family,
            default_cooldown: OUT_WITHOUT_A_TIME,
            members,
        }
    }

    /// Replaces membership, order, family, and cooldown from `policy`, keeping still-active
    /// cooldowns for members that stay in the pool.
    pub fn sync_policy(&mut self, policy: &PoolPolicy) {
        self.continuation_family
            .clone_from(&policy.continuation_family);
        self.default_cooldown = cooldown_duration(policy.default_cooldown_secs);
        let mut next_order = Vec::new();
        let mut next_members = BTreeMap::new();
        for member in policy.sorted_members() {
            let id = member.instance_id.as_str().to_owned();
            if !next_order.contains(&id) {
                next_members.insert(id.clone(), PoolMemberSpec::from(member));
                next_order.push(id);
            }
        }
        self.out.retain(|id, _| next_members.contains_key(id));
        self.order = next_order;
        self.members = next_members;
    }

    /// The pool's continuation family key.
    #[must_use]
    pub fn continuation_family(&self) -> &str {
        &self.continuation_family
    }

    /// Default cooldown when a limit omits a reset timestamp.
    #[must_use]
    pub fn default_cooldown(&self) -> SignedDuration {
        self.default_cooldown
    }

    /// The member ids, in priority order.
    #[must_use]
    pub fn ids(&self) -> &[String] {
        &self.order
    }

    /// Whether there are no members in the pool.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.order.is_empty()
    }

    /// Why `id` is out at `now`, if it is.
    #[must_use]
    pub fn limit(&self, id: &str, now: Timestamp) -> Option<&Limit> {
        self.out.get(id).filter(|limit| limit.until > now)
    }

    /// Whether `id` is an enabled member and can take work at `now`.
    #[must_use]
    pub fn can_work(&self, id: &str, now: Timestamp) -> bool {
        self.order.iter().any(|known| known == id)
            && self.members.get(id).is_none_or(|spec| spec.enabled)
            && self.limit(id, now).is_none()
    }

    /// Where a session on `current` runs at `now`: there while it can take work, else the
    /// first eligible member in order that isn't in `exclude`. None when none can.
    #[must_use]
    pub fn choose(&self, current: Option<&str>, exclude: &[&str], now: Timestamp) -> Option<&str> {
        self.choose_for(
            &PoolPickRequest {
                current,
                exclude,
                work_groups: &[],
                allow_opt_in: true,
                only_ids: None,
            },
            now,
        )
    }

    /// Picks the next member honoring group affinity, `opt_in`, explicit allow-lists, exclusions,
    /// and cooldowns.
    #[must_use]
    pub fn choose_for(&self, req: &PoolPickRequest<'_>, now: Timestamp) -> Option<&str> {
        let base_ok = |id: &str| -> bool {
            !req.exclude.contains(&id)
                && req
                    .only_ids
                    .is_none_or(|only| only.iter().any(|allowed| allowed == id))
                && self.can_work(id, now)
                && self.member_takes_groups(id, req.work_groups)
        };
        let is_opt_in = |id: &str| self.members.get(id).is_some_and(|spec| spec.opt_in);

        // Pass 1: regular members (or opt-in members too when explicitly permitted).
        let pass1 = |id: &str| base_ok(id) && (req.allow_opt_in || !is_opt_in(id));
        if let Some(current) = req.current
            && pass1(current)
            && let Some(kept) = self.order.iter().find(|id| id.as_str() == current)
        {
            return Some(kept);
        }
        if let Some(found) = self.order.iter().map(String::as_str).find(|id| pass1(id)) {
            return Some(found);
        }

        // Pass 2: if caller did not opt in explicitly, fall back to opt-in members only once all
        // regular members are exhausted.
        if !req.allow_opt_in {
            if let Some(current) = req.current
                && base_ok(current)
                && let Some(kept) = self.order.iter().find(|id| id.as_str() == current)
            {
                return Some(kept);
            }
            return self.order.iter().map(String::as_str).find(|id| base_ok(id));
        }
        None
    }

    fn member_takes_groups(&self, id: &str, work_groups: &[String]) -> bool {
        let Some(spec) = self.members.get(id) else {
            return work_groups.is_empty();
        };
        if work_groups.is_empty() {
            !spec.groups_only
        } else {
            work_groups.iter().any(|group| spec.groups.contains(group))
        }
    }

    /// Takes `id` out of the pool for good (and forgets why it was out): `false` when it
    /// wasn't in it.
    pub fn remove(&mut self, id: &str) -> bool {
        self.out.remove(id);
        self.members.remove(id);
        let before = self.order.len();
        self.order.retain(|known| known != id);
        self.order.len() != before
    }

    /// Clears an active cooldown limit for `id`; returns `true` when one was present.
    pub fn clear_limit(&mut self, id: &str) -> bool {
        self.out.remove(id).is_some()
    }

    /// Marks `id` out after `hit`, until its time (or `default_cooldown` from `now`).
    pub fn mark_out(&mut self, id: &str, hit: &LimitHit, now: Timestamp) {
        let until = hit
            .until
            .filter(|until| *until > now)
            .or_else(|| now.checked_add(self.default_cooldown).ok())
            .unwrap_or(now);
        self.out.insert(
            id.to_owned(),
            Limit {
                until,
                why: hit.why.clone(),
            },
        );
    }

    /// Earliest `until` timestamp among currently out members (`None` when none are limited).
    #[must_use]
    pub fn next_free(&self, now: Timestamp) -> Option<Timestamp> {
        self.out
            .values()
            .map(|limit| limit.until)
            .filter(|until| *until > now)
            .min()
    }
}

fn cooldown_duration(secs: u64) -> SignedDuration {
    if secs == 0 {
        return OUT_WITHOUT_A_TIME;
    }
    let clamped =
        i64::try_from(secs).unwrap_or(i64::try_from(DEFAULT_COOLDOWN_SECS).unwrap_or(3600));
    SignedDuration::from_secs(clamped)
}

/// Whether a turn's error output says its provider instance hit a quota or rate limit for `driver`.
#[must_use]
pub fn says_out_of_usage_for(driver: &DriverKind, text: &str) -> bool {
    if says_out_of_usage(text) {
        return true;
    }
    if matches!(driver, DriverKind::Claude) {
        return false;
    }
    let lower = text.to_lowercase();
    lower.contains("rate_limit_exceeded")
        || lower.contains("insufficient_quota")
        || lower.contains("quota exceeded")
        || lower.contains("too many requests")
        || lower.contains("credit balance is too low")
        || lower.contains("usage limit")
        || lower.contains("http 429")
        || lower.contains("status 429")
}

/// Whether a turn's answer says its account ran out (`You've hit your limit · resets 5pm`,
/// `usage limit reached`, `You've hit your org's monthly spend limit`), the wordings the CLI
/// uses. Only an error result is read this way:
/// the assistant talks about limits itself.
#[must_use]
pub fn says_out_of_usage(text: &str) -> bool {
    let text = text.to_lowercase();
    hit_your_limit(&text)
        || text.contains("usage limit reached")
        || text.contains("out of usage")
        || text.contains("out of extra usage")
        || rate_limited_until(&text)
        || text.contains("limit · resets")
}

/// The longest answer that is read as the CLI's own line about its login rather than the
/// assistant's words.
const LOGIN_LINE: usize = 200;

/// Whether a turn's answer is the CLI saying it has nothing to sign in with (`Not logged in ·
/// Please run /login`, `Invalid API key · Please run /login`), the wordings Claude Code uses.
/// An error result (`error`) counts when it asks for `/login` or starts with `not logged in`;
/// any other answer only when it is that one short line, both at once, as the assistant may
/// talk about logging in itself.
#[must_use]
pub fn says_not_logged_in(text: &str, error: bool) -> bool {
    let text = text.trim().to_lowercase();
    let not_logged_in = text.starts_with("not logged in");
    if error {
        asks_for_login(&text) || not_logged_in
    } else {
        text.chars().count() <= LOGIN_LINE && not_logged_in && asks_for_login(&text)
    }
}

/// `run /login` as the CLI writes it: `/login` not run into a longer word.
fn asks_for_login(text: &str) -> bool {
    text.match_indices("run /login").any(|(at, found)| {
        text[at + found.len()..]
            .chars()
            .next()
            .is_none_or(|c| !(c.is_alphanumeric() || c == '_' || c == '-'))
    })
}

/// The most words read between `hit your` and `limit` (`org's monthly spend`).
const LIMIT_WORDS: usize = 3;

/// `hit your limit`, or `hit your <words> limit` with up to [`LIMIT_WORDS`] words between
/// (`hit your weekly limit`, `hit your org's monthly spend limit`).
fn hit_your_limit(text: &str) -> bool {
    text.match_indices("hit your ").any(|(at, found)| {
        text[at + found.len()..]
            .split_whitespace()
            .take(LIMIT_WORDS + 1)
            .any(|word| {
                word.trim_end_matches(|c: char| !c.is_alphanumeric())
                    .eq("limit")
            })
    })
}

/// `rate limit` (or `rate limited`) as a word, with `reset` or `try again` after it.
fn rate_limited_until(text: &str) -> bool {
    text.match_indices("rate limit").any(|(at, found)| {
        let mut rest = &text[at + found.len()..];
        if let Some(after) = rest.strip_prefix("ed") {
            rest = after;
        }
        let ends_word = rest
            .chars()
            .next()
            .is_none_or(|c| !(c.is_alphanumeric() || c == '_'));
        ends_word && (rest.contains("reset") || rest.contains("try again"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::pools::{PoolId, PoolMember};
    use crate::providers::{InstanceId, ProviderRecord};

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    fn pool() -> AccountPool {
        AccountPool::new(["personal", "work", "spare", "work"].map(str::to_owned))
    }

    fn id(s: &str) -> InstanceId {
        InstanceId::new(s).unwrap()
    }

    #[test]
    fn a_session_stays_where_it_is_while_that_account_can_work() {
        let now = at("2026-11-26T10:00:00Z");
        let pool = pool();
        assert_eq!(pool.ids(), ["personal", "work", "spare"]);
        assert_eq!(pool.choose(Some("work"), &[], now), Some("work"));
        assert_eq!(pool.choose(None, &[], now), Some("personal"));
        assert_eq!(pool.choose(Some("gone"), &[], now), Some("personal"));
    }

    #[test]
    fn an_account_that_is_out_is_left_until_its_time() {
        let now = at("2026-11-26T10:00:00Z");
        let mut pool = pool();
        let hit = LimitHit::rejected(Some("five_hour"), Some(at("2026-11-26T12:00:00Z")));
        assert_eq!(hit.why, "hit its five-hour limit");
        pool.mark_out("personal", &hit, now);
        assert_eq!(pool.choose(Some("personal"), &[], now), Some("work"));
        assert_eq!(pool.choose(None, &["work"], now), Some("spare"));
        assert_eq!(
            pool.limit("personal", now).map(|l| l.why.as_str()),
            Some("hit its five-hour limit")
        );
        let later = at("2026-11-26T12:00:01Z");
        assert_eq!(pool.choose(None, &[], later), Some("personal"));
        assert!(pool.limit("personal", later).is_none());
    }

    #[test]
    fn a_removed_account_is_never_chosen_again() {
        let now = at("2026-11-26T10:00:00Z");
        let mut pool = pool();
        pool.mark_out("work", &LimitHit::usage(), now);
        assert!(pool.remove("work"));
        assert!(!pool.remove("work"), "once");
        assert_eq!(pool.ids(), ["personal", "spare"]);
        assert!(pool.limit("work", now).is_none());
        assert!(!pool.can_work("work", now));
        assert_eq!(pool.choose(Some("work"), &["personal"], now), Some("spare"));
    }

    #[test]
    fn no_time_given_is_an_hour_and_none_left_is_none() {
        let now = at("2026-11-26T10:00:00Z");
        let mut pool = AccountPool::new(["only".to_owned()]);
        pool.mark_out("only", &LimitHit::usage(), now);
        assert_eq!(
            pool.limit("only", now).map(|l| l.until),
            Some(at("2026-11-26T11:00:00Z"))
        );
        assert_eq!(pool.choose(Some("only"), &[], now), None);
        assert!(AccountPool::default().is_empty());
        let test = LimitHit::test(now);
        assert_eq!(test.until, Some(at("2026-11-26T10:10:00Z")));
    }

    #[test]
    fn generalized_policy_enforces_groups_opt_in_and_sync_preserves_limits() {
        let now = at("2026-12-11T10:00:00Z");
        let mut policy = PoolPolicy {
            id: PoolId::new("codex-pool").unwrap(),
            label: "Codex Pool".to_owned(),
            continuation_family: "codex:~/.codex".to_owned(),
            driver: DriverKind::Codex,
            device: Some("runner".to_owned()),
            groups: Vec::new(),
            groups_only: false,
            enabled: true,
            default_cooldown_secs: 900,
            relink_on_failover: true,
            members: vec![
                PoolMember {
                    instance_id: id("codex-opt"),
                    device: "runner".to_owned(),
                    order: 0,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: true,
                    enabled: true,
                },
                PoolMember {
                    instance_id: id("codex-client"),
                    device: "runner".to_owned(),
                    order: 1,
                    groups: vec!["client".to_owned()],
                    groups_only: true,
                    opt_in: false,
                    enabled: true,
                },
                PoolMember {
                    instance_id: id("codex-main"),
                    device: "runner".to_owned(),
                    order: 2,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: false,
                    enabled: true,
                },
            ],
        };
        let mut pool = AccountPool::from_policy(&policy);
        assert_eq!(pool.continuation_family(), "codex:~/.codex");

        // General work skips opt-in and groups-only members.
        let general = PoolPickRequest::default();
        assert_eq!(pool.choose_for(&general, now), Some("codex-main"));

        // Client group work ONLY sees client-group members.
        let client_groups = ["client".to_owned()];
        let client_req = PoolPickRequest {
            work_groups: &client_groups,
            ..PoolPickRequest::default()
        };
        assert_eq!(pool.choose_for(&client_req, now), Some("codex-client"));

        // Exhausting regular member falls back to opt-in reserve.
        pool.mark_out("codex-main", &LimitHit::usage(), now);
        assert_eq!(
            pool.limit("codex-main", now).map(|l| l.until),
            Some(at("2026-12-11T10:15:00Z"))
        );
        assert_eq!(pool.choose_for(&general, now), Some("codex-opt"));

        // Syncing policy preserves cooldown on retained member while updating order/membership.
        policy
            .members
            .retain(|m| m.instance_id.as_str() != "codex-client");
        pool.sync_policy(&policy);
        assert!(!pool.can_work("codex-main", now));
        assert!(pool.clear_limit("codex-main"));
        assert_eq!(pool.choose_for(&general, now), Some("codex-main"));
    }

    #[test]
    fn from_records_groups_matching_continuation_family() {
        let now = at("2026-12-11T10:00:00Z");
        let mut a = ProviderRecord::new(id("x-a"), DriverKind::Codex, "Codex A");
        a.order = Some(2);
        let mut b = ProviderRecord::new(id("x-b"), DriverKind::Codex, "Codex B");
        b.order = Some(1);
        let mut other = ProviderRecord::new(id("x-c"), DriverKind::Codex, "Codex C");
        other.codex_home = Some("/tmp/separate".to_owned());
        let pool = AccountPool::from_records("codex:~/.codex", [&a, &b, &other]);
        assert_eq!(pool.ids(), ["x-b", "x-a"]);
        assert_eq!(pool.choose(None, &[], now), Some("x-b"));
    }

    #[test]
    fn non_claude_quota_phrases_are_detected() {
        assert!(says_out_of_usage_for(
            &DriverKind::Codex,
            "Error: rate_limit_exceeded for model"
        ));
        assert!(says_out_of_usage_for(
            &DriverKind::OpenCode,
            "HTTP 429 too many requests"
        ));
        assert!(says_out_of_usage_for(
            &DriverKind::Http,
            "credit balance is too low"
        ));
        assert!(!says_out_of_usage_for(
            &DriverKind::Codex,
            "Build finished cleanly."
        ));
    }

    #[test]
    fn the_cli_s_wordings_for_running_out_are_recognised() {
        for text in [
            "You've hit your limit · resets 5pm",
            "You've hit your weekly limit",
            "You've hit your org's monthly spend limit",
            "API Error: You've hit your org's monthly spend limit. Ask an admin to raise it.",
            "Claude usage limit reached. Your limit will reset at 5pm",
            "You're out of extra usage",
            "API Error: Rate limited, please try again later",
            "rate limit exceeded; resets in 2h",
        ] {
            assert!(says_out_of_usage(text), "{text}");
        }
        for text in [
            "I'll keep an eye on the limit",
            "The rate limiter is configured",
            "hit your target",
            "hit your target well within the limit",
            "",
        ] {
            assert!(!says_out_of_usage(text), "{text}");
        }
    }

    #[test]
    fn the_cli_s_wordings_for_no_login_are_recognised() {
        for text in [
            "Not logged in · Please run /login",
            "  NOT LOGGED IN · please run /login.\n",
            "Invalid API key · Please run /login",
            "OAuth token has expired. Please run /login",
            "Not logged in",
        ] {
            assert!(says_not_logged_in(text, true), "{text}");
        }
        assert!(says_not_logged_in(
            "Not logged in · Please run /login",
            false
        ));
        for (text, error) in [
            ("Invalid API key · Please run /login", false),
            ("To sign in again, run /login in a terminal.", false),
            ("Not logged in to Gmail yet.", false),
            ("Please run /loginhelper", true),
            ("", true),
        ] {
            assert!(!says_not_logged_in(text, error), "{text}");
        }
        let long = format!("Not logged in · Please run /login {}", "word ".repeat(50));
        assert!(!says_not_logged_in(&long, false));
        assert!(says_not_logged_in(&long, true));
    }
}
