//! The owner's health and screen time, as their phone and Mac send them in: thin backwards-compatible
//! kernel shim delegating parsing, walk-task policy, and summary formatting to
//! `opensecond-plugin-health`.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Arc, OnceLock};

use futures_util::future::BoxFuture;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use opensecond_api::health_data::Saved;
use opensecond_api::health_today::HealthToday;
use opensecond_api::time::Timestamp as WireTime;
use opensecond_core::Clock;
use opensecond_core::health_data::{STEPS_TARGET, WALK_MINUTES};
use opensecond_db::{DbError, HealthStore, SettingKey, SettingStore};
use opensecond_plugin_health::HealthPlugin;
pub use opensecond_plugin_health::ingest::HealthProject;
use opensecond_plugin_health::ingest::{
    NotSent, WalkDecision, build_health_today, extract_health_days, extract_not_sent_why,
    extract_screentime_days, extract_time_zone, format_day, format_health_days_tool_json,
    format_screentime_days_tool_json, phone_day_at, plan_walk_action, select_walk_targets,
    system_zone,
};
use opensecond_plugin_sdk::HealthSyncSnapshot;
use serde_json::{Value, json};

use crate::convert::timestamp_to_api;
use crate::services::activity::ActivityLog;

/// When the phone last sent days.
const HEALTH_AT: SettingKey<WireTime> = SettingKey::new("healthAt");
/// Why the phone last sent no days, until days come again.
const HEALTH_PHONE: SettingKey<NotSent> = SettingKey::new("healthPhone");
/// The phone's time zone.
const HEALTH_TZ: SettingKey<String> = SettingKey::new("healthTz");
/// The daily steps target.
const STEPS: SettingKey<f64> = SettingKey::new("stepsTarget");
/// The days whose walk closed (or logged) a task, and that task.
const WALKS: SettingKey<BTreeMap<String, i64>> = SettingKey::new("healthWalks");
/// When the Mac last sent screen time.
const SCREENTIME_AT: SettingKey<WireTime> = SettingKey::new("screentimeAt");

/// Why the tasks could not be read or changed.
#[derive(Debug, thiserror::Error)]
#[error("the tasks could not be read or changed")]
pub struct WalkTaskError(#[source] pub Box<dyn std::error::Error + Send + Sync>);

/// The health project's tasks, as the walk rules use them.
pub trait WalkTasks: fmt::Debug + Send + Sync {
    /// The active project named "Health" (any case), if there is one.
    fn project(&self) -> BoxFuture<'_, Result<Option<HealthProject>, WalkTaskError>>;

    /// The project's open tasks (not subtasks), by id: their ids and titles.
    fn open_tasks(
        &self,
        project: HealthProject,
    ) -> BoxFuture<'_, Result<Vec<(i64, String)>, WalkTaskError>>;

    /// Closes `task` with `evidence` as its note, done at `done_at`.
    fn close(
        &self,
        task: i64,
        evidence: String,
        done_at: Timestamp,
    ) -> BoxFuture<'_, Result<(), WalkTaskError>>;

    /// Logs a done task `title` under `project`, with `evidence` as its note, done at
    /// `done_at`: its id.
    fn log(
        &self,
        project: HealthProject,
        title: String,
        evidence: String,
        done_at: Timestamp,
    ) -> BoxFuture<'_, Result<i64, WalkTaskError>>;
}

/// No tasks: there is no health project, so no walk closes anything.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoWalkTasks;

impl WalkTasks for NoWalkTasks {
    fn project(&self) -> BoxFuture<'_, Result<Option<HealthProject>, WalkTaskError>> {
        Box::pin(async { Ok(None) })
    }

    fn open_tasks(
        &self,
        _project: HealthProject,
    ) -> BoxFuture<'_, Result<Vec<(i64, String)>, WalkTaskError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    fn close(
        &self,
        _task: i64,
        _evidence: String,
        _done_at: Timestamp,
    ) -> BoxFuture<'_, Result<(), WalkTaskError>> {
        Box::pin(async { Ok(()) })
    }

    fn log(
        &self,
        _project: HealthProject,
        _title: String,
        _evidence: String,
        _done_at: Timestamp,
    ) -> BoxFuture<'_, Result<i64, WalkTaskError>> {
        Box::pin(async { Ok(0) })
    }
}

/// Why health or screen time could not be taken or read.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum HealthError {
    /// The database failed.
    #[error("database error")]
    Database(#[from] DbError),
    /// The tasks failed.
    #[error(transparent)]
    Tasks(#[from] WalkTaskError),
}

/// Health and screen time kernel shim backed by `opensecond-plugin-health`.
#[derive(Clone, Debug)]
pub struct HealthDataService {
    inner: Arc<Inner>,
}

#[derive(Debug)]
struct Inner {
    store: HealthStore,
    settings: SettingStore,
    activity: ActivityLog,
    walks: Arc<dyn WalkTasks>,
    clock: Arc<dyn Clock>,
    /// Finds a time zone by name (the phone's).
    zones: fn(&str) -> Option<TimeZone>,
    plugin: OnceLock<HealthPlugin>,
}

/// What the health service is built from.
#[derive(Debug)]
pub struct HealthParts {
    /// The days.
    pub store: HealthStore,
    /// The settings (the phone's zone, the last syncs).
    pub settings: SettingStore,
    /// The activity log.
    pub activity: ActivityLog,
    /// The walk tasks.
    pub walks: Arc<dyn WalkTasks>,
    /// What time it is.
    pub clock: Arc<dyn Clock>,
}

impl HealthDataService {
    /// The service from its parts.
    #[must_use]
    pub fn new(parts: HealthParts) -> Self {
        let HealthParts {
            store,
            settings,
            activity,
            walks,
            clock,
        } = parts;
        Self {
            inner: Arc::new(Inner {
                store,
                settings,
                activity,
                walks,
                clock,
                zones: system_zone,
                plugin: OnceLock::new(),
            }),
        }
    }

    /// Attaches [`HealthPlugin`] so uploads, walk closures, and config policy stay unified.
    pub fn use_plugin(&self, plugin: HealthPlugin) {
        drop(self.inner.plugin.set(plugin));
    }

    fn plugin(&self) -> Option<&HealthPlugin> {
        self.inner.plugin.get()
    }

    /// Reads raw recent health days (backing [`crate::plugins::KernelHealthReader`]).
    pub(crate) async fn raw_recent_health_days(&self, limit: u64) -> Result<Vec<Value>, DbError> {
        Ok(self
            .inner
            .store
            .recent_health(limit)
            .await?
            .iter()
            .filter_map(|data| serde_json::from_str(data).ok())
            .collect())
    }

    /// Reads raw recent screen-time days (backing [`crate::plugins::KernelHealthReader`]).
    pub(crate) async fn raw_recent_screentime_days(
        &self,
        days: i64,
    ) -> Result<Vec<Value>, DbError> {
        let today = TimeZone::UTC.to_datetime(self.inner.clock.now()).date();
        let from = today
            .checked_sub(jiff::Span::new().days(days))
            .unwrap_or(today);
        Ok(self
            .inner
            .store
            .screentime_since(&format_day(from))
            .await?
            .iter()
            .filter_map(|data| serde_json::from_str(data).ok())
            .collect())
    }

    /// Reads non-empty sync metadata snapshot (backing [`crate::plugins::KernelHealthReader`]).
    pub(crate) async fn sync_snapshot(&self) -> Result<HealthSyncSnapshot, DbError> {
        let health_at = self.health_at().await?.map(|t| t.as_str().to_owned());
        let screentime_at = self.screentime_at().await?.map(|t| t.as_str().to_owned());
        let time_zone = self.inner.settings.get(&HEALTH_TZ).await?;
        let steps_target = self.effective_steps_target().await?;
        let phone = self.inner.settings.get(&HEALTH_PHONE).await?;
        let walks = self.inner.settings.get_or(&WALKS, BTreeMap::new()).await?;
        Ok(HealthSyncSnapshot {
            health_at,
            screentime_at,
            time_zone,
            steps_target,
            not_sent_why: phone.as_ref().map(|p| p.why.clone()),
            not_sent_at: phone.map(|p| p.at),
            logged_walk_days: walks.values().filter(|id| **id != 0).count(),
        })
    }

    async fn effective_steps_target(&self) -> Result<f64, DbError> {
        if let Some(plugin) = self.plugin().filter(|p| p.is_initialized())
            && let Ok(Some(override_target)) = plugin.steps_target_override().await
        {
            return Ok(override_target);
        }
        self.inner.settings.get_or(&STEPS, STEPS_TARGET).await
    }

    /// The phone's time zone (UTC until it says).
    async fn zone(&self) -> Result<TimeZone, DbError> {
        Ok(self
            .inner
            .settings
            .get(&HEALTH_TZ)
            .await?
            .and_then(|name| (self.inner.zones)(&name))
            .unwrap_or(TimeZone::UTC))
    }

    /// The phone's calendar day, `back` days ago.
    async fn phone_day(&self, back: i64) -> Result<Date, DbError> {
        let zone = self.zone().await?;
        Ok(phone_day_at(&zone, self.inner.clock.now(), back))
    }

    /// A day's summary, as stored.
    async fn day(&self, date: &str) -> Result<Option<Value>, DbError> {
        Ok(self
            .inner
            .store
            .health_day(date)
            .await?
            .and_then(|data| serde_json::from_str(&data).ok()))
    }

    /// Takes the phone's upload: each day with a `YYYY-MM-DD` date is kept (in place of what
    /// that day had); `why` (the phone sent no days) is kept until days come; `tz` becomes the
    /// phone's zone. Then a real walk closes its task. How many days were kept.
    ///
    /// # Errors
    ///
    /// [`HealthError`].
    pub async fn take_health(&self, body: &Value) -> Result<Saved, HealthError> {
        let now = self.inner.clock.now();
        let days = extract_health_days(body);
        let saved = u32::try_from(days.len()).unwrap_or(u32::MAX);
        let any = !days.is_empty();
        self.inner.store.put_health(days, now).await?;
        let why_note = extract_not_sent_why(body);
        if let Some(why) = &why_note {
            let before = self.inner.settings.get(&HEALTH_PHONE).await?;
            if before.is_none_or(|before| before.why != *why) {
                self.inner
                    .activity
                    .note(format!("Health: the phone didn't send its days: {why}"))
                    .await?;
            }
            self.inner
                .settings
                .set(
                    &HEALTH_PHONE,
                    &NotSent {
                        why: why.clone(),
                        at: timestamp_to_api(now).as_str().to_owned(),
                    },
                )
                .await?;
        }
        if any {
            self.inner
                .settings
                .set(&HEALTH_AT, &timestamp_to_api(now))
                .await?;
            self.inner.settings.remove(&HEALTH_PHONE).await?;
        }
        if let Some(tz) = extract_time_zone(body) {
            self.inner.settings.set(&HEALTH_TZ, &tz).await?;
        }
        self.walk_tick().await?;
        if let Some(plugin) = self.plugin().filter(|p| p.is_initialized()) {
            let today = self.now().await.ok();
            plugin
                .record_sync("apple_health", saved, why_note, today)
                .await;
        }
        Ok(Saved { ok: true, saved })
    }

    /// Takes the Mac helper's screen time: each entry with a `YYYY-MM-DD` date and a `device`
    /// is kept (in place of what that day and device had). How many were kept.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn take_screentime(&self, body: &Value) -> Result<Saved, DbError> {
        let now = self.inner.clock.now();
        let days = extract_screentime_days(body);
        let saved = u32::try_from(days.len()).unwrap_or(u32::MAX);
        self.inner.store.put_screentime(days, now).await?;
        self.inner
            .settings
            .set(&SCREENTIME_AT, &timestamp_to_api(now))
            .await?;
        if let Some(plugin) = self.plugin().filter(|p| p.is_initialized()) {
            plugin.record_sync("screentime", saved, None, None).await;
        }
        Ok(Saved { ok: true, saved })
    }

    /// When the phone last sent days.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn health_at(&self) -> Result<Option<WireTime>, DbError> {
        self.inner.settings.get(&HEALTH_AT).await
    }

    /// When the Mac last sent screen time.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn screentime_at(&self) -> Result<Option<WireTime>, DbError> {
        self.inner.settings.get(&SCREENTIME_AT).await
    }

    /// The health project's walk tasks, and their targets.
    async fn walk_tasks(
        &self,
        project: Option<HealthProject>,
    ) -> Result<Vec<(i64, f64)>, HealthError> {
        let Some(project) = project else {
            return Ok(Vec::new());
        };
        Ok(select_walk_targets(
            self.inner.walks.open_tasks(project).await?,
        ))
    }

    /// Today's health for the state: the phone's day, its numbers, the steps target, and the
    /// walk tasks that get a bar.
    ///
    /// # Errors
    ///
    /// [`HealthError`].
    pub async fn now(&self) -> Result<HealthToday, HealthError> {
        let today = format_day(self.phone_day(0).await?);
        let data = self.day(&today).await?.unwrap_or_else(|| json!({}));
        let project = self.inner.walks.project().await?;
        let tasks = self.walk_tasks(project).await?;
        let steps_target = self.effective_steps_target().await?;
        let at = self.health_at().await?;
        Ok(build_health_today(
            today,
            &data,
            steps_target,
            at,
            project,
            tasks,
        ))
    }

    /// After each upload: yesterday's and today's walk (on the phone's days), each once, closes
    /// the first walk task it reaches, or is logged as a done task under the health project.
    async fn walk_tick(&self) -> Result<(), HealthError> {
        let (auto_close, min_walk_minutes) =
            self.plugin()
                .filter(|p| p.is_initialized())
                .map_or((true, WALK_MINUTES), |p| {
                    let cfg = p.config_snapshot();
                    (cfg.auto_close_walk_tasks, cfg.min_walk_minutes)
                });
        if !auto_close {
            return Ok(());
        }
        let Some(project) = self.inner.walks.project().await? else {
            return Ok(());
        };
        let zone = self.zone().await?;
        let mut done = self.inner.settings.get_or(&WALKS, BTreeMap::new()).await?;
        for back in [1, 0] {
            let date = format_day(self.phone_day(back).await?);
            let stored = self.day(&date).await?.unwrap_or_else(|| json!({}));
            let open_targets = self.walk_tasks(Some(project)).await?;
            let Some(decision) = plan_walk_action(
                &date,
                &stored,
                &zone,
                min_walk_minutes,
                &open_targets,
                done.get(&date).copied(),
            ) else {
                continue;
            };
            let (id, action, evidence) = match decision {
                WalkDecision::Close {
                    task_id,
                    evidence,
                    done_at,
                } => {
                    self.inner
                        .walks
                        .close(task_id, evidence.clone(), done_at)
                        .await?;
                    (task_id, "closed", evidence)
                }
                WalkDecision::Log {
                    title,
                    evidence,
                    done_at,
                } => {
                    let id = self
                        .inner
                        .walks
                        .log(project, title, evidence.clone(), done_at)
                        .await?;
                    (id, "logged", evidence)
                }
            };
            done.insert(date.clone(), id);
            self.inner
                .activity
                .note(format!("Health: {evidence} → task {id} done"))
                .await?;
            if let Some(plugin) = self.plugin().filter(|p| p.is_initialized()) {
                plugin
                    .record_walk_closure(&date, id, action, &evidence)
                    .await;
            }
        }
        self.inner.settings.set(&WALKS, &done).await?;
        Ok(())
    }

    /// The `health` tool: the newest `days` days' summaries, newest first, when the phone last
    /// sent days, and why it last sent none.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn health_days(&self, days: u64) -> Result<Option<Value>, DbError> {
        let rows = self.raw_recent_health_days(days).await?;
        if rows.is_empty() {
            return Ok(None);
        }
        let last_sync = self.health_at().await?;
        let not_sent = self.inner.settings.get(&HEALTH_PHONE).await?;
        Ok(format_health_days_tool_json(
            &rows,
            last_sync.as_ref(),
            not_sent.as_ref(),
        ))
    }

    /// The `screen_time` tool: the last `days` days (UTC), newest first and by device, and
    /// when the Mac last sent them.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn screentime_days(&self, days: i64) -> Result<Option<Value>, DbError> {
        let rows = self.raw_recent_screentime_days(days).await?;
        if rows.is_empty() {
            return Ok(None);
        }
        let last_sync = self.screentime_at().await?;
        Ok(format_screentime_days_tool_json(&rows, last_sync.as_ref()))
    }
}

#[cfg(test)]
mod tests {
    use opensecond_plugin_health::ingest;

    use super::*;

    #[test]
    fn a_summary_reads_its_steps_exercise_and_workouts() {
        let day = ingest::parse_health_day(&json!({
            "date": "2026-10-12", "steps": 9120, "exerciseMin": "41",
            "workouts": [{ "type": "Walking", "min": 22, "at": "07:40" }, { "min": 5 }]
        }));
        assert_eq!(day.steps, Some(9120.0));
        assert_eq!(day.exercise_min, Some(41.0));
        assert_eq!(day.workouts[0].kind, "Walking");
        assert_eq!(day.workouts[1].kind, "undefined");
    }

    #[test]
    fn zone_names_and_walk_times() {
        assert!(ingest::is_zone_name("Europe/Paris"));
        assert!(ingest::is_zone_name("America/Argentina/Salta"));
        assert!(!ingest::is_zone_name("UTC"));
        assert!(!ingest::is_zone_name("/Paris"));
        let utc = TimeZone::UTC;
        assert_eq!(
            ingest::walk_done_at("2026-10-12", Some("07:40"), &utc).to_string(),
            "2026-10-12T07:40:00Z"
        );
        assert_eq!(
            ingest::walk_done_at("2026-10-12", None, &utc).to_string(),
            "2026-10-12T12:00:00Z"
        );
    }
}
