//! The semantic extractors the Focus plugin reads owner turns with, wired at start-up:
//! Perceive's per-turn lift (tier 1) and a structured chat completions model (tier 2), and the
//! owner's switch between them ([`FocusReader`]): Ember Lite by default, Perceive alone, their
//! own endpoint, or tasks and pins only. Neither plugin crate depends on the other; this module
//! is the only place they meet.

use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock, PoisonError, RwLock};
use std::time::{Duration, Instant};

use emberhut_core::{MessageId, RoomId};
use emberhut_db::{SettingKey, SettingStore};
use emberhut_plugin_focus::dto::{FocusConfigUpdate, FocusConfigView, FocusTestResult};
use emberhut_plugin_focus::semantic::{
    ExtractionError, ExtractionInput, FocusExtraction, FocusReadingMode, LiftVerdict,
    LiftedTurnSignal, PerceiveSignalSource, ReadingState, ReadingSwitch, StructuredTurnExtractor,
    TurnExtraction,
};
use emberhut_plugin_perceive::{PerceiveFocusFeed, PerceiveFocusVerdict};
use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config::{FOCUS_EXTRACTOR_KEY, FocusExtractorConfig};
use crate::services::ember_lite::{EmberLite, LiteError};
use crate::services::messaging::secrets::Secrets;

/// Extra wait past Perceive's own inference timeout before Focus gives up on its lift.
const PERCEIVE_GRACE: Duration = Duration::from_millis(500);

/// Most bytes of an extractor answer read.
const ANSWER_LIMIT: usize = 64 << 10;

/// The structured endpoint `config` names, if any (tier 2).
#[must_use]
pub fn structured_extractor(
    config: &FocusExtractorConfig,
    secrets_dir: &std::path::Path,
    client: &reqwest::Client,
) -> Option<Arc<dyn StructuredTurnExtractor>> {
    config.focus_extractor_url.as_deref().map(|url| {
        Arc::new(HttpTurnExtractor::new(
            client.clone(),
            url,
            config.focus_extractor_model.clone(),
            Some(secrets_dir.join(FOCUS_EXTRACTOR_KEY)),
            config.focus_extractor_timeout,
        )) as Arc<dyn StructuredTurnExtractor>
    })
}

/// Focus's extractors: Perceive's feed (it reports itself not ready until a calibrated
/// backend observes turns) and `structured` when given.
#[must_use]
pub fn focus_extraction(
    feed: PerceiveFocusFeed,
    structured: Option<Arc<dyn StructuredTurnExtractor>>,
) -> FocusExtraction {
    FocusExtraction {
        perceive: Some(Arc::new(PerceiveFocusBridge::new(feed))),
        structured,
        switch: None,
    }
}

/// Focus's extractors with the owner's switch: Perceive's feed, and `reader` as both the
/// structured tier and the switch.
#[must_use]
pub fn switched_focus_extraction(feed: PerceiveFocusFeed, reader: &FocusReader) -> FocusExtraction {
    FocusExtraction {
        perceive: Some(Arc::new(PerceiveFocusBridge::new(feed))),
        structured: Some(Arc::new(reader.clone())),
        switch: Some(Arc::new(reader.clone())),
    }
}

/// Tier 1: Perceive's lift of each turn, as Focus reads it.
#[derive(Clone, Debug)]
pub struct PerceiveFocusBridge {
    feed: PerceiveFocusFeed,
}

impl PerceiveFocusBridge {
    /// Reads `feed`.
    #[must_use]
    pub const fn new(feed: PerceiveFocusFeed) -> Self {
        Self { feed }
    }
}

impl PerceiveSignalSource for PerceiveFocusBridge {
    fn is_ready(&self) -> bool {
        self.feed.is_ready()
    }

    fn lifted_turn(
        &self,
        _room: RoomId,
        message: MessageId,
    ) -> BoxFuture<'_, Option<LiftedTurnSignal>> {
        Box::pin(async move {
            let wait = self.feed.inference_timeout() + PERCEIVE_GRACE;
            let signal = self.feed.wait_for(message, wait).await?;
            Some(LiftedTurnSignal {
                verdict: match signal.verdict {
                    PerceiveFocusVerdict::Accept => LiftVerdict::Accept,
                    PerceiveFocusVerdict::Abstain => LiftVerdict::Abstain,
                    PerceiveFocusVerdict::Escalate => LiftVerdict::Escalate,
                    PerceiveFocusVerdict::Unavailable => LiftVerdict::Unavailable,
                },
                dialogue_act: signal.dialogue_act,
                topic_cues: signal.topic_cues,
                step_completion_cue: signal.step_completion_cue,
                interruption_cue: signal.interruption_cue,
                confidence: signal.calibrated_confidence,
            })
        })
    }
}

/// What the structured endpoint is told to answer.
const SYSTEM_PROMPT: &str = r#"You read one message from the owner of a chat workspace and say what it does to their line of work. Answer with exactly one JSON object and nothing else.

Fields:
- "speech_act": one of
  "chitchat_ack" (acknowledgement, thanks, approval, opinion or small talk: "yes please", "okay I like the third but"),
  "meta_question" (a question about the conversation or the assistant's own work: "is it finished?"),
  "continue_active" (more work on the active frame),
  "resume_frame" (back to a suspended frame; set target_frame_id),
  "new_workstream" (a genuinely new goal with concrete work to do),
  "complete_active" (the active frame's goal is reached),
  "step_update" (progress on steps of the active frame; list them in completed_step_ids).
- "confidence": number from 0 to 1.
- "target_frame_id": id of the frame the message is about, or null. Only ids given in the input.
- "frame_scores": object mapping frame ids given in the input to how strongly the message belongs to each (0 to 1).
- "synthesized_title": for new_workstream only, a clean 3 to 7 word title in your own words. Never copy the message, its typos or its filler.
- "goal_summary": for new_workstream, one sentence stating the goal.
- "steps": for new_workstream (or a frame without steps), 1 to 8 concrete ordered steps, short imperative lines.
- "completed_step_ids": ids of active-frame steps the message reports done. Only ids given in the input.

When unsure, prefer chitchat_ack or meta_question with a low confidence: an unchanged focus is better than a wrong one."#;

/// Tier 2: a chat completions endpoint answering strict JSON readings, not streamed.
#[derive(Clone)]
pub struct HttpTurnExtractor {
    client: reqwest::Client,
    url: String,
    model: Option<String>,
    key_file: Option<PathBuf>,
    timeout: Duration,
}

impl fmt::Debug for HttpTurnExtractor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HttpTurnExtractor")
            .field("url", &self.url)
            .field("model", &self.model)
            .field("timeout", &self.timeout)
            .finish_non_exhaustive()
    }
}

impl HttpTurnExtractor {
    /// The endpoint at `base` (`/chat/completions` is added), reached with `client`, asking
    /// for `model` and sending the key in `key_file` (read at every call) when it is there.
    #[must_use]
    pub fn new(
        client: reqwest::Client,
        base: &str,
        model: Option<String>,
        key_file: Option<PathBuf>,
        timeout: Duration,
    ) -> Self {
        let base = base.trim_end_matches('/');
        let url = if base.ends_with("/chat/completions") {
            base.to_owned()
        } else {
            format!("{base}/chat/completions")
        };
        Self {
            client,
            url,
            model,
            key_file,
            timeout,
        }
    }

    async fn key(&self) -> Result<Option<String>, ExtractionError> {
        let Some(file) = &self.key_file else {
            return Ok(None);
        };
        match tokio::fs::read_to_string(file).await {
            Ok(key) => Ok(Some(key.trim().to_owned()).filter(|key| !key.is_empty())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(ExtractionError::Unavailable(format!(
                "reading the extractor key: {error}"
            ))),
        }
    }

    fn body(&self, input: &ExtractionInput) -> Result<Value, ExtractionError> {
        let mut body = json!({
            "temperature": 0,
            "max_tokens": 700,
            "response_format": { "type": "json_object" },
            "messages": reading_messages(input)?,
        });
        if let (Some(model), Some(obj)) = (&self.model, body.as_object_mut()) {
            obj.insert("model".to_owned(), Value::String(model.clone()));
        }
        Ok(body)
    }

    async fn call(&self, input: &ExtractionInput) -> Result<String, ExtractionError> {
        let mut request = self.client.post(&self.url).json(&self.body(input)?);
        if let Some(key) = self.key().await? {
            request = request.bearer_auth(key);
        }
        let response = request
            .send()
            .await
            .map_err(|err| ExtractionError::Unavailable(err.without_url().to_string()))?;
        let status = response.status();
        let bytes = response
            .bytes()
            .await
            .map_err(|err| ExtractionError::Unavailable(err.without_url().to_string()))?;
        if !status.is_success() {
            return Err(ExtractionError::Unavailable(format!(
                "the extractor answered {status}"
            )));
        }
        if bytes.len() > ANSWER_LIMIT {
            return Err(ExtractionError::Malformed("answer too long".to_owned()));
        }
        answer_content(&bytes)
    }
}

/// The system prompt and `input`, as a chat's messages.
fn reading_messages(input: &ExtractionInput) -> Result<Value, ExtractionError> {
    let user = serde_json::to_string(input)
        .map_err(|err| ExtractionError::Unavailable(err.to_string()))?;
    Ok(json!([
        { "role": "system", "content": SYSTEM_PROMPT },
        { "role": "user", "content": user },
    ]))
}

/// The first choice's message content of a chat completions answer.
fn answer_content(bytes: &[u8]) -> Result<String, ExtractionError> {
    let value: Value =
        serde_json::from_slice(bytes).map_err(|err| ExtractionError::Malformed(err.to_string()))?;
    value
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| ExtractionError::Malformed("no message content in the answer".to_owned()))
}

impl StructuredTurnExtractor for HttpTurnExtractor {
    fn extract<'a>(
        &'a self,
        input: &'a ExtractionInput,
    ) -> BoxFuture<'a, Result<String, ExtractionError>> {
        Box::pin(async move {
            tokio::time::timeout(self.timeout, self.call(input))
                .await
                .unwrap_or_else(|_| {
                    Err(ExtractionError::Unavailable(format!(
                        "no answer within {} s",
                        self.timeout.as_secs()
                    )))
                })
        })
    }
}

/// Where the owner's reading choice is kept.
const SAVED: SettingKey<SavedReading> = SettingKey::new("focusReading");

/// What the plain words say when Ember Lite has no sign-in to go with.
pub const SIGN_IN_HINT: &str = "Sign in to enable automatic Focus with Ember Lite";

/// A sample message a test reads.
const SAMPLE: &str = "Let's set up nightly backups for the photo library this week";

/// The longest custom address or model id taken.
const FIELD_MAX: usize = 512;

/// The owner's reading choice, as saved (the custom key is a secret, not here).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedReading {
    mode: FocusReadingMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    custom_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    custom_model: Option<String>,
}

struct ReaderInner {
    lite: EmberLite,
    client: reqwest::Client,
    secrets: Secrets,
    timeout: Duration,
    set_by_server: bool,
    saved: RwLock<SavedReading>,
    settings: OnceLock<SettingStore>,
}

/// The owner's switch between the ways Focus reads messages, and the model that reads them:
/// Ember Lite with the sign-in the apps forward (the default), Perceive alone, the owner's own
/// endpoint (its key a secret), or none. A hut started with `--focus-extractor-url` starts on
/// that endpoint until the owner picks otherwise.
#[derive(Clone)]
pub struct FocusReader {
    inner: Arc<ReaderInner>,
}

impl fmt::Debug for FocusReader {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FocusReader")
            .field("saved", &self.saved())
            .field("lite", &self.inner.lite)
            .finish_non_exhaustive()
    }
}

impl FocusReader {
    /// The reader `config` starts with, keys in `secrets_dir`, reaching endpoints with
    /// `client` and Ember Lite as `lite`.
    #[must_use]
    pub fn new(
        config: &FocusExtractorConfig,
        secrets_dir: &std::path::Path,
        client: &reqwest::Client,
        lite: EmberLite,
    ) -> Self {
        let from_flags = config
            .focus_extractor_url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty());
        let saved = from_flags.map_or_else(SavedReading::default, |url| SavedReading {
            mode: FocusReadingMode::CustomEndpoint,
            custom_url: Some(url.to_owned()),
            custom_model: config.focus_extractor_model.clone(),
        });
        Self {
            inner: Arc::new(ReaderInner {
                lite,
                client: client.clone(),
                secrets: Secrets::new(secrets_dir.to_path_buf()),
                timeout: config.focus_extractor_timeout,
                set_by_server: from_flags.is_some(),
                saved: RwLock::new(saved),
                settings: OnceLock::new(),
            }),
        }
    }

    /// Saves the owner's choices in `settings` from now on (read back at start).
    pub fn attach(&self, settings: SettingStore) {
        drop(self.inner.settings.set(settings));
    }

    fn saved(&self) -> SavedReading {
        self.inner
            .saved
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn key_saved(&self) -> bool {
        self.inner.secrets.dir().join(FOCUS_EXTRACTOR_KEY).is_file()
    }

    fn custom(&self, saved: &SavedReading) -> Option<HttpTurnExtractor> {
        saved.custom_url.as_deref().map(|url| {
            HttpTurnExtractor::new(
                self.inner.client.clone(),
                url,
                saved.custom_model.clone(),
                Some(self.inner.secrets.dir().join(FOCUS_EXTRACTOR_KEY)),
                self.inner.timeout,
            )
        })
    }

    fn state_of(&self, saved: &SavedReading) -> ReadingState {
        let signed_in = self.inner.lite.signed_in();
        let (structured_ready, hint) = match saved.mode {
            FocusReadingMode::AutoLite => {
                (signed_in, (!signed_in).then(|| SIGN_IN_HINT.to_owned()))
            }
            FocusReadingMode::CustomEndpoint => {
                let ready = saved.custom_url.is_some();
                (
                    ready,
                    (!ready).then(|| "Add your model's address to use a custom model".to_owned()),
                )
            }
            FocusReadingMode::PerceiveLocal => (
                false,
                Some("Perceive isn't calibrated on this hut yet".to_owned()),
            ),
            FocusReadingMode::ManualAndTasksOnly => (false, None),
        };
        ReadingState {
            configured: saved.mode,
            structured_ready,
            hint,
        }
    }

    async fn read_with(
        &self,
        saved: &SavedReading,
        input: &ExtractionInput,
    ) -> Result<String, ExtractionError> {
        match saved.mode {
            FocusReadingMode::AutoLite => self
                .inner
                .lite
                .complete(
                    "focus",
                    reading_messages(input)?,
                    700,
                    true,
                    self.inner.timeout,
                )
                .await
                .map_err(|err| match err {
                    LiteError::Malformed(why) => ExtractionError::Malformed(why),
                    other => ExtractionError::Unavailable(other.to_string()),
                }),
            FocusReadingMode::CustomEndpoint => match self.custom(saved) {
                Some(custom) => custom.extract(input).await,
                None => Err(ExtractionError::Unavailable(
                    "no custom model address is saved".to_owned(),
                )),
            },
            FocusReadingMode::PerceiveLocal | FocusReadingMode::ManualAndTasksOnly => Err(
                ExtractionError::Unavailable("message reading by a model is off".to_owned()),
            ),
        }
    }

    /// `update` checked and tidied into what would be saved.
    fn checked(&self, update: &FocusConfigUpdate) -> Result<SavedReading, String> {
        let current = self.saved();
        let tidy = |value: &Option<String>, current: Option<String>| match value {
            Some(v) if v.trim().is_empty() => None,
            Some(v) => Some(v.trim().to_owned()),
            None => current,
        };
        let custom_url = tidy(&update.custom_url, current.custom_url);
        let custom_model = tidy(&update.custom_model, current.custom_model);
        if let Some(url) = &custom_url {
            let parsed = reqwest::Url::parse(url)
                .map_err(|_| "The model's address must be a full web address".to_owned())?;
            if !matches!(parsed.scheme(), "http" | "https") || url.len() > FIELD_MAX {
                return Err("The model's address must start with https:// or http://".to_owned());
            }
        }
        if custom_model.as_ref().is_some_and(|m| m.len() > FIELD_MAX) {
            return Err("The model's name is too long".to_owned());
        }
        if update.mode == FocusReadingMode::CustomEndpoint && custom_url.is_none() {
            return Err("Add your model's address to use a custom model".to_owned());
        }
        Ok(SavedReading {
            mode: update.mode,
            custom_url,
            custom_model,
        })
    }
}

impl ReadingSwitch for FocusReader {
    fn load(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let Some(settings) = self.inner.settings.get() else {
                return;
            };
            match settings.get(&SAVED).await {
                Ok(Some(saved)) => {
                    *self
                        .inner
                        .saved
                        .write()
                        .unwrap_or_else(PoisonError::into_inner) = saved;
                }
                Ok(None) => {}
                Err(error) => tracing::warn!(%error, "reading Focus's saved reading choice"),
            }
        })
    }

    fn state(&self) -> ReadingState {
        self.state_of(&self.saved())
    }

    fn config(&self) -> FocusConfigView {
        let saved = self.saved();
        FocusConfigView {
            mode: saved.mode,
            lite_url: self.inner.lite.url().to_owned(),
            signed_in: self.inner.lite.signed_in(),
            custom_url: saved.custom_url,
            custom_model: saved.custom_model,
            custom_key_saved: self.key_saved(),
            set_by_server: self.inner.set_by_server,
            perceive_ready: false,
            status: emberhut_plugin_focus::dto::FocusExtractionStatusView::default(),
        }
    }

    fn set_config(
        &self,
        update: FocusConfigUpdate,
    ) -> BoxFuture<'_, Result<FocusConfigView, String>> {
        Box::pin(async move {
            let next = self.checked(&update)?;
            let secrets = &self.inner.secrets;
            if update.clear_custom_key {
                secrets
                    .remove(FOCUS_EXTRACTOR_KEY)
                    .await
                    .map_err(|_| "The saved key couldn't be removed".to_owned())?;
            }
            if let Some(key) = update
                .custom_key
                .as_deref()
                .map(str::trim)
                .filter(|k| !k.is_empty())
            {
                if key.len() > 4096 {
                    return Err("That key is too long".to_owned());
                }
                secrets
                    .write(FOCUS_EXTRACTOR_KEY, key)
                    .await
                    .map_err(|_| "The key couldn't be saved".to_owned())?;
            }
            if let Some(settings) = self.inner.settings.get() {
                settings
                    .set(&SAVED, &next)
                    .await
                    .map_err(|_| "The choice couldn't be saved".to_owned())?;
            }
            *self
                .inner
                .saved
                .write()
                .unwrap_or_else(PoisonError::into_inner) = next;
            Ok(self.config())
        })
    }

    fn test(&self, update: Option<FocusConfigUpdate>) -> BoxFuture<'_, FocusTestResult> {
        Box::pin(async move {
            let saved = match update.as_ref().map(|u| self.checked(u)) {
                None => self.saved(),
                Some(Ok(saved)) => saved,
                Some(Err(why)) => {
                    return FocusTestResult {
                        ok: false,
                        mode: update.map_or(FocusReadingMode::default(), |u| u.mode),
                        message: why,
                        latency_ms: None,
                    };
                }
            };
            let mode = saved.mode;
            let who = match mode {
                FocusReadingMode::AutoLite => "Ember Lite",
                FocusReadingMode::CustomEndpoint => "Your model",
                FocusReadingMode::PerceiveLocal | FocusReadingMode::ManualAndTasksOnly => {
                    return FocusTestResult {
                        ok: true,
                        mode,
                        message: "Reading is off: Focus follows your tasks, agent tools and what you pin."
                            .to_owned(),
                        latency_ms: None,
                    };
                }
            };
            if mode == FocusReadingMode::AutoLite && !self.inner.lite.signed_in() {
                return FocusTestResult {
                    ok: false,
                    mode,
                    message: format!("{SIGN_IN_HINT}."),
                    latency_ms: None,
                };
            }
            let input = ExtractionInput {
                turn_text: SAMPLE.to_owned(),
                ..ExtractionInput::default()
            };
            let started = Instant::now();
            let reading = self
                .read_with(&saved, &input)
                .await
                .and_then(|raw| TurnExtraction::parse_strict(&raw, &input));
            let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            match reading {
                Ok(_) => FocusTestResult {
                    ok: true,
                    mode,
                    message: format!("{who} read a sample message in {latency_ms} ms."),
                    latency_ms: Some(latency_ms),
                },
                Err(err) => FocusTestResult {
                    ok: false,
                    mode,
                    message: format!("{who} couldn't read a sample message: {err}"),
                    latency_ms: Some(latency_ms),
                },
            }
        })
    }
}

impl StructuredTurnExtractor for FocusReader {
    fn extract<'a>(
        &'a self,
        input: &'a ExtractionInput,
    ) -> BoxFuture<'a, Result<String, ExtractionError>> {
        Box::pin(async move { self.read_with(&self.saved(), input).await })
    }
}

#[cfg(test)]
mod tests {
    use axum::Json;
    use axum::routing::post;
    use emberhut_plugin_focus::semantic::{SpeechAct, TurnExtraction};

    use super::*;

    #[expect(
        clippy::disallowed_methods,
        reason = "a stand-in model endpoint for the test, not an API route"
    )]
    async fn serve(answer: Value) -> String {
        let app = axum::Router::new().route(
            "/v1/chat/completions",
            post(move |Json(body): Json<Value>| {
                let answer = answer.clone();
                async move {
                    assert_eq!(body["response_format"]["type"], "json_object");
                    assert_eq!(body["model"], "tiny");
                    Json(answer)
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}/v1")
    }

    #[tokio::test]
    async fn reads_the_first_choice_and_focus_validates_it() {
        let content = r#"{"speech_act":"new_workstream","confidence":0.9,
            "synthesized_title":"Staging deploy pipeline",
            "goal_summary":"Set up staging deploys.","steps":["Write config"]}"#;
        let base = serve(json!({ "choices": [{ "message": { "content": content } }] })).await;
        let extractor = HttpTurnExtractor::new(
            reqwest::Client::new(),
            &base,
            Some("tiny".to_owned()),
            None,
            Duration::from_secs(5),
        );
        let input = ExtractionInput {
            turn_text: "set up staging deploys please".to_owned(),
            ..ExtractionInput::default()
        };
        let raw = extractor.extract(&input).await.unwrap();
        let parsed = TurnExtraction::parse_strict(&raw, &input).unwrap();
        assert_eq!(parsed.speech_act, SpeechAct::NewWorkstream);
        assert_eq!(parsed.synthesized_title, "Staging deploy pipeline");
    }

    #[tokio::test]
    async fn an_answer_without_content_is_malformed() {
        let base = serve(json!({ "choices": [] })).await;
        let extractor = HttpTurnExtractor::new(
            reqwest::Client::new(),
            &base,
            Some("tiny".to_owned()),
            None,
            Duration::from_secs(5),
        );
        let err = extractor
            .extract(&ExtractionInput::default())
            .await
            .unwrap_err();
        assert!(matches!(err, ExtractionError::Malformed(_)));
    }

    #[tokio::test]
    async fn an_unreachable_endpoint_is_unavailable() {
        let extractor = HttpTurnExtractor::new(
            reqwest::Client::new(),
            "http://127.0.0.1:9/v1",
            None,
            None,
            Duration::from_secs(2),
        );
        let err = extractor
            .extract(&ExtractionInput::default())
            .await
            .unwrap_err();
        assert!(matches!(err, ExtractionError::Unavailable(_)));
    }
}
