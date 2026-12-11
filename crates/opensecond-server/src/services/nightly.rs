//! Nightly memory review kernel shim delegating scheduling and prompt synthesis to
//! `opensecond-plugin-briefings` (`ADR 0034` + `ADR 0042` Phase 2a).

use std::sync::Arc;

use jiff::civil::{Time, Weekday};
use jiff::tz::TimeZone;
use opensecond_core::memory::learning::{TRIAL_DAYS, TrialJudge};
use opensecond_core::{Clock, RoomId};
use opensecond_db::{DbError, SettingKey, SettingStore};
use opensecond_plugin_briefings::BriefingsPlugin;
use opensecond_plugin_briefings::nightly::{
    NIGHTLY_AT, NIGHTLY_WEEKLY, NightlyPlanInput, duration_until_next, is_nightly_due,
    plan_nightly_review,
};
use tokio_util::sync::CancellationToken;

use super::facts::{FactError, FactService};
use super::learning::LearningService;
use super::profile::ProfileService;
use super::talk::TalkService;

/// Whether the review runs (on unless turned off).
pub const ON: SettingKey<bool> = SettingKey::new("memoryNightly");

/// The last day it ran (`2026-11-28`, in the server's time zone).
const LAST: SettingKey<String> = SettingKey::new("memoryNightlyAt");

/// When it runs, in the server's time zone.
pub const AT: Time = NIGHTLY_AT;

/// The day the weekly card comes with it.
pub const WEEKLY: Weekday = NIGHTLY_WEEKLY;

/// Why a night's review stopped.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum NightlyError {
    /// The database failed.
    #[error(transparent)]
    Database(#[from] DbError),
    /// The facts could not be read or the profile written.
    #[error(transparent)]
    Facts(#[from] FactError),
}

/// What one night did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Night {
    /// The trial rules kept, by id.
    pub kept: Vec<i64>,
    /// The trial rules left for the weekly card (the mistake came back), by id.
    pub held: Vec<i64>,
    /// The candidates the assistant was asked to triage.
    pub triage: usize,
    /// The weekly card was asked for.
    pub weekly: bool,
    /// What Main's assistant was told (none: nothing to decide tonight).
    pub asked: Option<String>,
}

/// What the review is built from.
#[derive(Clone, Debug)]
pub struct NightlyParts {
    /// Where the switch and the last night are kept.
    pub settings: SettingStore,
    /// The corrections and rules.
    pub learning: LearningService,
    /// The facts.
    pub facts: FactService,
    /// The profile.
    pub profile: ProfileService,
    /// Main's assistant, told what to decide.
    pub talk: TalkService,
    /// The clock.
    pub clock: Arc<dyn Clock>,
    /// The server's time zone.
    pub zone: TimeZone,
}

/// Thin kernel shim running the nightly memory review via [`BriefingsPlugin`].
#[derive(Clone, Debug)]
pub struct NightlyService {
    parts: Arc<NightlyParts>,
    briefings: Option<BriefingsPlugin>,
}

impl NightlyService {
    /// The review over `parts`.
    #[must_use]
    pub fn new(parts: NightlyParts) -> Self {
        Self {
            parts: Arc::new(parts),
            briefings: None,
        }
    }

    /// Attaches [`BriefingsPlugin`] so config overrides and run logs stay unified.
    #[must_use]
    pub fn with_briefings(mut self, briefings: BriefingsPlugin) -> Self {
        self.briefings = Some(briefings);
        self
    }

    /// Whether it runs.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn is_on(&self) -> Result<bool, DbError> {
        if let Some(briefings) = &self.briefings
            && briefings.is_initialized()
            && let Ok(Some(enabled)) = briefings.nightly_review_enabled_override().await
        {
            return Ok(enabled);
        }
        Ok(self.parts.settings.get(&ON).await?.unwrap_or(true))
    }

    /// Turns it on or off, synchronizing both the kernel setting and plugin config.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn set_on(&self, on: bool) -> Result<(), DbError> {
        self.parts.settings.set(&ON, &on).await?;
        if let Some(briefings) = &self.briefings
            && briefings.is_initialized()
            && let Err(error) = briefings.sync_nightly_review_enabled(on).await
        {
            tracing::warn!(%error, "nightly review: failed syncing toggle to briefings plugin");
        }
        Ok(())
    }

    /// Runs one night's review now.
    ///
    /// # Errors
    ///
    /// [`NightlyError`].
    pub async fn run(&self) -> Result<Night, NightlyError> {
        self.run_with_day(None).await
    }

    async fn run_with_day(&self, day: Option<&str>) -> Result<Night, NightlyError> {
        let parts = &self.parts;
        let now = parts.clock.now();
        parts.profile.profile().await?;

        let corrections = parts.learning.corrections(TRIAL_DAYS * 2).await?;
        let trials = parts.learning.trials().await?;
        let untriaged = parts.learning.untriaged(TRIAL_DAYS).await?;
        let pending_facts: Vec<_> = parts
            .facts
            .facts(None)
            .await?
            .into_iter()
            .filter(|fact| fact.pending)
            .collect();

        let plan = plan_nightly_review(NightlyPlanInput {
            now,
            zone: parts.zone.clone(),
            trials,
            corrections,
            untriaged,
            pending_facts,
        });

        let mut night = Night {
            kept: Vec::new(),
            held: plan.held,
            triage: plan.triage,
            weekly: plan.weekly,
            asked: None,
        };
        for id in plan.to_keep {
            if parts
                .learning
                .keep_trial(id, TrialJudge::Review)
                .await?
                .is_some()
            {
                night.kept.push(id);
            }
        }
        if let Some(brief) = plan.prompt {
            match parts.talk.post(RoomId::MAIN, brief.clone()).await {
                Ok(_) => night.asked = Some(brief),
                Err(error) => {
                    tracing::warn!(%error, "the nightly memory review could not ask the assistant");
                }
            }
        }

        if let Some(briefings) = &self.briefings
            && briefings.is_initialized()
            && let Err(error) = briefings
                .record_nightly_review_run(
                    night.kept.len(),
                    night.held.len(),
                    night.triage,
                    night.weekly,
                    night.asked.is_some(),
                    day,
                )
                .await
        {
            tracing::warn!(%error, "nightly review: failed recording run in briefings plugin");
        }
        Ok(night)
    }

    /// Runs the review every night at [`AT`] until `stop`, and at the first start after a missed
    /// night; never twice in a day.
    pub async fn keep_running(self, stop: CancellationToken) {
        loop {
            if let Err(error) = self.run_if_due().await {
                tracing::warn!(%error, "the nightly memory review failed; it runs again tomorrow");
            }
            let wait = duration_until_next(self.parts.clock.now(), &self.parts.zone);
            tokio::select! {
                () = stop.cancelled() => return,
                () = tokio::time::sleep(wait) => {}
            }
        }
    }

    /// Runs tonight's review when it is on, past [`AT`], and not done today.
    async fn run_if_due(&self) -> Result<(), NightlyError> {
        if !self.is_on().await? {
            return Ok(());
        }
        let now = self.parts.clock.now();
        let last = self.parts.settings.get(&LAST).await?;
        let Some(today) = is_nightly_due(now, &self.parts.zone, last.as_deref()) else {
            return Ok(());
        };
        let night = self.run_with_day(Some(&today)).await?;
        tracing::info!(
            kept = night.kept.len(),
            held = night.held.len(),
            triage = night.triage,
            weekly = night.weekly,
            "the nightly memory review ran"
        );
        self.parts.settings.set(&LAST, &today).await?;
        Ok(())
    }
}
