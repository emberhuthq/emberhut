//! The off-the-record room: thin backwards-compatible kernel shim delegating orchestration,
//! local-first sampling policy, and formatting to `opensecond-plugin-dark`.
//!
//! Keeps its own isolated database (`DarkStore`, `dark.db`, excluded from backups), opened only
//! when the room is used; zero room/chat rows, zero events, zero memory, zero tools, and zero
//! logged content.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use opensecond_api::dark::{DarkEvent, DarkRoom};
use opensecond_core::Clock;
use opensecond_core::dark::{self, DarkRole};
use opensecond_db::{DARK_FILE, DarkLine, DarkStore, DbError};
use opensecond_plugin_dark::DarkPlugin;
use opensecond_plugin_dark::orchestration;
use opensecond_plugin_sdk::DarkStatusSnapshot;
use serde_json::{Map, Value};
use tokio::sync::{OnceCell, mpsc};
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

use crate::services::chat_model::{
    ChatLine, ChatModel, ChatModelError, ChatPiece, ChatReply, ChatRequest, ChatRole, NoChatModel,
};

/// The models the room talks with: a cloud one, and a local one tried first if there is one.
#[derive(Clone, Debug)]
pub struct DarkModels {
    /// The cloud model.
    pub cloud: Arc<dyn ChatModel>,
    /// Its name, as the room shows it.
    pub cloud_label: String,
    /// A local model tried first, and its name.
    pub local: Option<(Arc<dyn ChatModel>, String)>,
}

impl Default for DarkModels {
    /// No model.
    fn default() -> Self {
        Self {
            cloud: Arc::new(NoChatModel),
            cloud_label: "no model".to_owned(),
            local: None,
        }
    }
}

/// Why the room did not do what was asked.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum DarkError {
    /// The message is blank.
    #[error("Say something.")]
    Blank,
    /// A reply is still being written.
    #[error("A reply is still being written.")]
    Busy,
    /// The room's database failed.
    #[error("database error")]
    Database(#[from] DbError),
}

/// The off-the-record room kernel shim backed by `opensecond-plugin-dark`.
#[derive(Clone, Debug)]
pub struct DarkService {
    inner: Arc<Inner>,
}

#[derive(Debug)]
struct Inner {
    path: PathBuf,
    store: OnceCell<DarkStore>,
    clock: Arc<dyn Clock>,
    models: DarkModels,
    busy: AtomicBool,
    stopping: CancellationToken,
    tracker: TaskTracker,
    plugin: OnceLock<DarkPlugin>,
}

impl DarkService {
    /// The room kept in `folder`'s [`DARK_FILE`], talking with `models`.
    #[must_use]
    pub fn new(
        folder: &Path,
        clock: Arc<dyn Clock>,
        models: DarkModels,
        stopping: CancellationToken,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                path: folder.join(DARK_FILE),
                store: OnceCell::new(),
                clock,
                models,
                busy: AtomicBool::new(false),
                stopping,
                tracker: TaskTracker::new(),
                plugin: OnceLock::new(),
            }),
        }
    }

    /// Attaches [`DarkPlugin`] so routing policy and non-sensitive in-memory counters stay
    /// synchronized without logging or storing chat text.
    pub fn use_plugin(&self, plugin: DarkPlugin) {
        drop(self.inner.plugin.set(plugin));
    }

    fn plugin(&self) -> Option<&DarkPlugin> {
        self.inner.plugin.get()
    }

    /// Returns strictly non-sensitive routing and disk-existence metadata WITHOUT opening
    /// `dark.db` or reading any chat lines (backing [`crate::plugins::KernelDarkStatusReader`]).
    #[must_use]
    pub(crate) fn status_snapshot(&self) -> DarkStatusSnapshot {
        DarkStatusSnapshot {
            cloud_label: self.inner.models.cloud_label.clone(),
            local_label: self.inner.models.local.as_ref().map(|(_, l)| l.clone()),
            local_configured: self.inner.models.local.is_some(),
            busy: self.inner.busy.load(Ordering::SeqCst),
            store_initialized: self.inner.path.is_file(),
            isolated_file_name: DARK_FILE.to_owned(),
        }
    }

    async fn store(&self) -> Result<&DarkStore, DbError> {
        self.inner
            .store
            .get_or_try_init(|| DarkStore::open(&self.inner.path))
            .await
    }

    /// The model, where it runs, whether a reply is being written, and the chat.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn page(&self) -> Result<DarkRoom, DbError> {
        let models = &self.inner.models;
        let local_label = models.local.as_ref().map(|(_, l)| l.as_str());
        let (model, place) =
            orchestration::format_model_and_place(&models.cloud_label, local_label);
        Ok(DarkRoom {
            model,
            place: Some(place),
            busy: self.inner.busy.load(Ordering::SeqCst),
            chat: self
                .store()
                .await?
                .lines()
                .await?
                .iter()
                .map(|line| {
                    orchestration::format_dark_message(
                        line.id,
                        line.role,
                        line.text.clone(),
                        line.at,
                    )
                })
                .collect(),
        })
    }

    /// Clears the chat.
    ///
    /// # Errors
    ///
    /// [`DarkError::Busy`] while a reply is being written, [`DarkError::Database`].
    pub async fn clear(&self) -> Result<(), DarkError> {
        // Claimed for the clear, as a reply claims it: no reply starts while the chat is
        // being cleared.
        if self
            .inner
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(DarkError::Busy);
        }
        let cleared = match self.store().await {
            Ok(store) => store.clear().await,
            Err(error) => Err(error),
        };
        self.inner.busy.store(false, Ordering::SeqCst);
        cleared?;
        if let Some(plugin) = self.plugin() {
            plugin.record_clear();
        }
        Ok(())
    }

    /// Stores what the person says and starts the reply on its own task: its events come on
    /// the receiver, the last one `done` or `error`.
    ///
    /// # Errors
    ///
    /// [`DarkError::Blank`], [`DarkError::Busy`], [`DarkError::Database`].
    pub async fn say(&self, text: &str) -> Result<mpsc::UnboundedReceiver<DarkEvent>, DarkError> {
        let Some(text) = orchestration::validate_user_text(text) else {
            return Err(DarkError::Blank);
        };
        if self
            .inner
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(DarkError::Busy);
        }
        let store = match self.store().await {
            Ok(store) => store.clone(),
            Err(error) => {
                self.inner.busy.store(false, Ordering::SeqCst);
                return Err(error.into());
            }
        };
        if let Err(error) = store
            .add(DarkRole::User, text, self.inner.clock.now())
            .await
        {
            self.inner.busy.store(false, Ordering::SeqCst);
            return Err(error.into());
        }
        let (events, receiver) = mpsc::unbounded_channel();
        let service = self.clone();
        self.inner.tracker.spawn(async move {
            let last = match service.reply(&store, &events).await {
                Ok(line) => DarkEvent {
                    done: Some(orchestration::format_dark_message(
                        line.id, line.role, line.text, line.at,
                    )),
                    ..DarkEvent::default()
                },
                Err(error) => DarkEvent {
                    error: Some(orchestration::truncate_error(&error)),
                    ..DarkEvent::default()
                },
            };
            service.inner.busy.store(false, Ordering::SeqCst);
            // The app may be gone: the reply is kept all the same.
            let _unheard = events.send(last);
        });
        Ok(receiver)
    }

    /// Asks the models and stores the reply.
    async fn reply(
        &self,
        store: &DarkStore,
        events: &mpsc::UnboundedSender<DarkEvent>,
    ) -> Result<DarkLine, String> {
        let history = store.lines().await.map_err(|error| error.to_string())?;
        let lines: Vec<ChatLine> = history
            .iter()
            .map(|line| ChatLine {
                role: match line.role {
                    DarkRole::User => ChatRole::User,
                    DarkRole::Assistant => ChatRole::Assistant,
                },
                content: orchestration::prepare_history_content(line.role, &line.text),
            })
            .collect();
        let emit = |event: DarkEvent| {
            let _unheard = events.send(event);
        };
        let reply = self
            .ask(lines, &emit)
            .await
            .map_err(|error| error.to_string())?;
        store
            .add(DarkRole::Assistant, &reply, self.inner.clock.now())
            .await
            .map_err(|error| error.to_string())
    }

    /// The local model first when there is one, `preferLocal` is enabled, and it is up; the
    /// cloud one when it is off or fails before it has written a word (if `allowCloudFallback`
    /// permits). Once it has written, a failure is just a failure: the person's message stays,
    /// to send again.
    async fn ask(
        &self,
        lines: Vec<ChatLine>,
        emit: &(dyn Fn(DarkEvent) + Send + Sync),
    ) -> Result<String, ChatModelError> {
        let pieces = |piece: ChatPiece| {
            emit(match piece {
                ChatPiece::Thinking => DarkEvent {
                    thinking: Some(true),
                    ..DarkEvent::default()
                },
                ChatPiece::Text(text) => DarkEvent {
                    delta: Some(text),
                    ..DarkEvent::default()
                },
            });
        };
        let cfg = self.plugin().filter(|p| p.is_initialized()).map_or_else(
            orchestration::default_dark_config,
            DarkPlugin::config_snapshot,
        );
        let models = &self.inner.models;
        let stop = &self.inner.stopping;
        let Some((local, _)) = &models.local else {
            if !cfg.allow_cloud_fallback {
                return Err(ChatModelError::Stream(
                    "Cloud fallback is disabled by Dark Room policy and no local model is configured."
                        .to_owned(),
                ));
            }
            let text = models
                .cloud
                .chat(request(lines, Map::new()), &pieces, stop)
                .await?
                .text;
            if let Some(plugin) = self.plugin() {
                plugin.record_cloud_fallback();
            }
            return Ok(text);
        };
        let mut tried_up = false;
        let mut local_err: Option<ChatModelError> = None;
        if cfg.prefer_local {
            tried_up = local.is_up().await;
            if tried_up {
                let fitted =
                    orchestration::fit_local_history(&lines, |l| l.content.chars().count());
                let wrote = AtomicBool::new(false);
                let local_pieces = |piece: ChatPiece| {
                    if matches!(piece, ChatPiece::Text(_)) {
                        wrote.store(true, Ordering::SeqCst);
                    }
                    pieces(piece);
                };
                let sampling = orchestration::build_local_sampling(&cfg);
                match local
                    .chat(request(fitted, sampling), &local_pieces, stop)
                    .await
                {
                    Ok(ChatReply { text, .. }) => {
                        if let Some(plugin) = self.plugin() {
                            plugin.record_local_reply();
                        }
                        return Ok(text);
                    }
                    Err(error) if wrote.load(Ordering::SeqCst) => return Err(error),
                    Err(error) => {
                        // Only its kind and status: the error's text may quote the chat.
                        tracing::info!(
                            kind = error.kind(),
                            status = error.status(),
                            "the local model didn't answer; checking fallback policy"
                        );
                        local_err = Some(error);
                    }
                }
            }
        }
        if !cfg.allow_cloud_fallback {
            return Err(local_err.unwrap_or_else(|| {
                ChatModelError::Stream(
                    "Local model is unavailable and cloud fallback is disabled by policy."
                        .to_owned(),
                )
            }));
        }
        let mark = orchestration::fallback_mark(tried_up);
        pieces(ChatPiece::Text(mark.to_owned()));
        let reply = models
            .cloud
            .chat(request(lines, Map::new()), &pieces, stop)
            .await?;
        if let Some(plugin) = self.plugin() {
            plugin.record_cloud_fallback();
        }
        Ok(orchestration::format_fallback_reply(mark, &reply.text))
    }
}

/// The request for `lines`, with the room's system prompt.
fn request(lines: Vec<ChatLine>, sampling: Map<String, Value>) -> ChatRequest {
    let (max_tokens, sampling) = orchestration::split_max_tokens(sampling);
    ChatRequest {
        model: String::new(),
        system: dark::SYSTEM.to_owned(),
        lines,
        max_tokens,
        sampling,
    }
}
