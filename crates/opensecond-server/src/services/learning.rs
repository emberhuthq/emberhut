//! Learning from corrections (`opensecond_core::memory::learning`): backwards-compatible kernel
//! shim delegating domain rules to `opensecond-plugin-memory`.

use std::sync::Arc;

use jiff::SignedDuration;
use opensecond_core::memory::learning::{
    ChatLine, ChatPage, Correction, Lesson, Trial, TrialJudge, trial_window,
};
use opensecond_core::{Clock, RoomId};
use opensecond_db::{ConversationStore, CorrectionStore, DbError, SettingKey, SettingStore};
use opensecond_plugin_memory::MemoryPlugin;
pub use opensecond_plugin_memory::learning::LogCorrection;
use opensecond_plugin_memory::learning::{
    StoredLesson, apply_lesson_drop, apply_lesson_upsert, build_new_correction, decode_lessons,
    detect_correction_candidate, format_chat_log_page, format_rules_text, select_open_trials,
};

/// The standing rules: `[{ id, text, at }]`.
const LESSONS: SettingKey<Vec<StoredLesson>> = SettingKey::new("lessons");

/// Keeps what the assistant learns.
#[derive(Clone, Debug)]
pub struct LearningService {
    corrections: CorrectionStore,
    settings: SettingStore,
    conversation: ConversationStore,
    clock: Arc<dyn Clock>,
    memory: Option<MemoryPlugin>,
}

impl LearningService {
    /// A service over these stores.
    #[must_use]
    pub fn new(
        corrections: CorrectionStore,
        settings: SettingStore,
        conversation: ConversationStore,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            corrections,
            settings,
            conversation,
            clock,
            memory: None,
        }
    }

    /// Attaches [`MemoryPlugin`] to the learning shim.
    #[must_use]
    pub fn with_memory(mut self, memory: MemoryPlugin) -> Self {
        self.memory = Some(memory);
        self
    }

    /// Logs a correction the assistant gives; its id (its lesson's trial rule is `T<id>`).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn log(&self, correction: LogCorrection) -> Result<i64, DbError> {
        let entry = build_new_correction(correction, self.clock.now());
        self.corrections.log(entry).await
    }

    /// Logs the owner's message `said` as a candidate correction when it sounds like one,
    /// with the assistant's answer before it; its id, when it was logged.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn notice(
        &self,
        said: &str,
        last_answer: Option<&str>,
    ) -> Result<Option<i64>, DbError> {
        let Some(candidate) = detect_correction_candidate(said, last_answer, self.clock.now())
        else {
            return Ok(None);
        };
        let id = self.corrections.log(candidate).await?;
        Ok(Some(id))
    }

    /// The corrections of the last `days` days, oldest first.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn corrections(&self, days: i64) -> Result<Vec<Correction>, DbError> {
        self.corrections
            .since(self.clock.now() - SignedDuration::from_hours(24 * days))
            .await
    }

    /// The candidates the server noticed in the last `days` days that no review has looked at
    /// yet, oldest first.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn untriaged(&self, days: i64) -> Result<Vec<Correction>, DbError> {
        self.corrections
            .untriaged(self.clock.now() - SignedDuration::from_hours(24 * days))
            .await
    }

    /// The review of noticed candidate `id`: noise (no `lesson`), or a real correction, whose
    /// lesson goes on trial. `false` when there is no such candidate left to review.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn triage(
        &self,
        id: i64,
        lesson: Option<&str>,
        lesson_to_owner: Option<&str>,
    ) -> Result<bool, DbError> {
        self.corrections.triage(id, lesson, lesson_to_owner).await
    }

    /// The standing rules, by number.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn lessons(&self) -> Result<Vec<Lesson>, DbError> {
        Ok(decode_lessons(self.stored_lessons().await?))
    }

    async fn stored_lessons(&self) -> Result<Vec<StoredLesson>, DbError> {
        Ok(self.settings.get(&LESSONS).await?.unwrap_or_default())
    }

    /// Keeps a standing rule: a new one (no `id`), or rule `id` reworded. With `trial`, it is
    /// that trial rule kept: its trial ends as kept, as this rule. Its number.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn set_lesson(
        &self,
        id: Option<i64>,
        text: &str,
        trial: Option<i64>,
    ) -> Result<i64, DbError> {
        self.keep_rule(id, text, trial.map(|trial| (trial, TrialJudge::Review)))
            .await
    }

    /// Keeps trial rule `id` now, as `by` decided, before the weekly review: its lesson becomes
    /// a new standing rule, as worded. The standing rule's number; none when no such trial runs
    /// (it was kept, dropped, or its days are over).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn keep_trial(&self, id: i64, by: TrialJudge) -> Result<Option<i64>, DbError> {
        let Some(trial) = self
            .trials()
            .await?
            .into_iter()
            .find(|trial| trial.id == id)
        else {
            return Ok(None);
        };
        self.keep_rule(None, &trial.text, Some((id, by)))
            .await
            .map(Some)
    }

    /// Keeps standing rule `id` (none: a new one) as `text`; with `trial`, that trial ends as
    /// kept, as this rule, by whoever kept it. Its number.
    async fn keep_rule(
        &self,
        id: Option<i64>,
        text: &str,
        trial: Option<(i64, TrialJudge)>,
    ) -> Result<i64, DbError> {
        let now = self.clock.now();
        let mut stored = self.stored_lessons().await?;
        let id = apply_lesson_upsert(&mut stored, id, text, now);
        self.settings.set(&LESSONS, &stored).await?;
        if let Some((trial, by)) = trial {
            self.corrections.keep_trial(trial, id, by, now).await?;
        }
        Ok(id)
    }

    /// Drops standing rule `id` (nothing when there is none).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn drop_lesson(&self, id: i64) -> Result<(), DbError> {
        let mut stored = self.stored_lessons().await?;
        if apply_lesson_drop(&mut stored, id) {
            self.settings.set(&LESSONS, &stored).await?;
        }
        Ok(())
    }

    /// The rules on trial now, oldest first.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn trials(&self) -> Result<Vec<Trial>, DbError> {
        let rows = self
            .corrections
            .open_trials(trial_window(self.clock.now()))
            .await?;
        Ok(select_open_trials(&rows))
    }

    /// Takes trial rule `id` out of the prompt, as `by` decided; `false` when no such trial
    /// runs (it was kept, dropped, or its days are over).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn drop_trial(&self, id: i64, by: TrialJudge) -> Result<bool, DbError> {
        let now = self.clock.now();
        self.corrections
            .drop_trial(id, by, now, trial_window(now))
            .await
    }

    /// The standing and trial rules as the assistant's prompt carries them (empty: none).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn rules_text(&self) -> Result<String, DbError> {
        Ok(format_rules_text(
            &self.lessons().await?,
            &self.trials().await?,
        ))
    }

    /// A page of the chat with the assistant over the last `days` days, every room, oldest
    /// first, after the instant `after` (the last page's `next`).
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn chat_log(&self, days: i64, after: Option<&str>) -> Result<ChatPage, DbError> {
        let since = self.clock.now() - SignedDuration::from_hours(24 * days);
        let lines: Vec<ChatLine> = self
            .conversation
            .said_since(since)
            .await?
            .into_iter()
            .map(|said| ChatLine {
                at: said.at,
                mine: said.mine,
                room: (said.room != RoomId::MAIN).then_some(said.room_name),
                text: said.text,
            })
            .collect();
        Ok(format_chat_log_page(&lines, after))
    }
}
