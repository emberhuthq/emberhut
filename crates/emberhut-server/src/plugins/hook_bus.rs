//! Typed `HookBus` implementing the 4 microkernel lifecycle hooks with timeouts, budget
//! packing, panic containment, circuit breaking, and shutdown draining.

use std::any::Any;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use emberhut_plugin_sdk::{
    AfterTurnHook, BeforeTurnContextHook, ContextFrame, HookRegistrations, OnSignalEventHook,
    OnTaskEventHook, SignalEvent, TaskLifecycleEvent, TurnCompletedEvent, TurnContextInput,
};
use tokio::task::JoinSet;
use tokio_util::task::TaskTracker;

use crate::plugins::event_bus::{KernelEvent, KernelEventBus};
use crate::plugins::health::{
    DEFAULT_CIRCUIT_COOLDOWN, DEFAULT_CIRCUIT_THRESHOLD, PluginHealthTracker,
};

/// Default per-plugin timeout for `before_turn_context` (`150 ms` per `ADR 0042`).
pub const BEFORE_TURN_PER_PLUGIN_TIMEOUT: Duration = Duration::from_millis(150);

/// Default total wall-clock cap for `before_turn_context` fan-out (`250 ms` per `ADR 0042`).
pub const BEFORE_TURN_TOTAL_TIMEOUT: Duration = Duration::from_millis(250);

/// Configuration tuning hook timeouts and circuit-breaker thresholds.
#[derive(Clone, Debug)]
pub struct HookBusConfig {
    /// Maximum time allowed for one plugin inside `before_turn_context`.
    pub per_plugin_timeout: Duration,
    /// Total wall-clock cap across all concurrent `before_turn_context` plugins.
    pub total_context_timeout: Duration,
    /// Consecutive failures before tripping a plugin's circuit breaker.
    pub circuit_threshold: u32,
    /// Duration the circuit breaker remains open before allowing a probe.
    pub circuit_cooldown: Duration,
}

impl Default for HookBusConfig {
    fn default() -> Self {
        Self {
            per_plugin_timeout: BEFORE_TURN_PER_PLUGIN_TIMEOUT,
            total_context_timeout: BEFORE_TURN_TOTAL_TIMEOUT,
            circuit_threshold: DEFAULT_CIRCUIT_THRESHOLD,
            circuit_cooldown: DEFAULT_CIRCUIT_COOLDOWN,
        }
    }
}

struct HookEntry<T: ?Sized> {
    plugin_id: Arc<str>,
    hook: Arc<T>,
}

impl<T: ?Sized> Clone for HookEntry<T> {
    fn clone(&self) -> Self {
        Self {
            plugin_id: Arc::clone(&self.plugin_id),
            hook: Arc::clone(&self.hook),
        }
    }
}

#[derive(Default)]
struct HookSlots {
    before_turn_context: Vec<HookEntry<dyn BeforeTurnContextHook>>,
    after_turn: Vec<HookEntry<dyn AfterTurnHook>>,
    on_task_event: Vec<HookEntry<dyn OnTaskEventHook>>,
    on_signal_event: Vec<HookEntry<dyn OnSignalEventHook>>,
}

/// Concurrent, timeout-bounded, panic-contained lifecycle hook bus.
#[derive(Clone)]
pub struct HookBus {
    slots: Arc<RwLock<HookSlots>>,
    health: PluginHealthTracker,
    events: KernelEventBus,
    tracker: TaskTracker,
    config: HookBusConfig,
}

impl std::fmt::Debug for HookBus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HookBus")
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

impl HookBus {
    /// Creates a new `HookBus` backed by `config`, `health`, and `events`.
    #[must_use]
    pub fn new(config: HookBusConfig, health: PluginHealthTracker, events: KernelEventBus) -> Self {
        Self {
            slots: Arc::default(),
            health,
            events,
            tracker: TaskTracker::new(),
            config,
        }
    }

    /// Registers validated hook implementations belonging to `plugin_id`.
    pub fn register_from(&self, plugin_id: impl Into<Arc<str>>, registrations: HookRegistrations) {
        let plugin_id: Arc<str> = plugin_id.into();
        let mut slots = self
            .slots
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for hook in registrations.before_turn_context {
            slots.before_turn_context.push(HookEntry {
                plugin_id: Arc::clone(&plugin_id),
                hook,
            });
        }
        for hook in registrations.after_turn {
            slots.after_turn.push(HookEntry {
                plugin_id: Arc::clone(&plugin_id),
                hook,
            });
        }
        for hook in registrations.on_task_event {
            slots.on_task_event.push(HookEntry {
                plugin_id: Arc::clone(&plugin_id),
                hook,
            });
        }
        for hook in registrations.on_signal_event {
            slots.on_signal_event.push(HookEntry {
                plugin_id: Arc::clone(&plugin_id),
                hook,
            });
        }
    }

    /// Removes all hook registrations belonging to `plugin_id` (used when disabling or
    /// uninstalling a dynamic plugin).
    pub fn unregister_plugin(&self, plugin_id: &str) {
        let mut slots = self
            .slots
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        slots
            .before_turn_context
            .retain(|entry| entry.plugin_id.as_ref() != plugin_id);
        slots
            .after_turn
            .retain(|entry| entry.plugin_id.as_ref() != plugin_id);
        slots
            .on_task_event
            .retain(|entry| entry.plugin_id.as_ref() != plugin_id);
        slots
            .on_signal_event
            .retain(|entry| entry.plugin_id.as_ref() != plugin_id);
    }

    /// Returns `true` when at least one `before_turn_context` hook is registered.
    #[must_use]
    pub fn has_before_turn_context_hooks(&self) -> bool {
        !self
            .slots
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .before_turn_context
            .is_empty()
    }

    /// Returns `true` when at least one `after_turn` hook is registered.
    #[must_use]
    pub fn has_after_turn_hooks(&self) -> bool {
        !self
            .slots
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .after_turn
            .is_empty()
    }

    /// Returns `true` when at least one `on_task_event` hook is registered.
    #[must_use]
    pub fn has_task_event_hooks(&self) -> bool {
        !self
            .slots
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .on_task_event
            .is_empty()
    }

    /// Returns `true` when at least one `on_signal_event` hook is registered.
    #[must_use]
    pub fn has_signal_event_hooks(&self) -> bool {
        !self
            .slots
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .on_signal_event
            .is_empty()
    }

    /// Fans out `before_turn_context` across all enabled plugins concurrently, enforcing
    /// per-plugin (`150 ms`) and total (`250 ms`) caps, panic containment, deterministic
    /// `(priority DESC, source_plugin ASC, id ASC)` ordering, and `remaining_token_budget`.
    pub async fn before_turn_context(&self, input: &TurnContextInput) -> Vec<ContextFrame> {
        let entries = {
            let slots = self
                .slots
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            slots.before_turn_context.clone()
        };
        if entries.is_empty() {
            return Vec::new();
        }

        let per_plugin_timeout = self.config.per_plugin_timeout;
        let total_timeout = self.config.total_context_timeout;
        let mut set = JoinSet::new();
        let mut pending_plugins = std::collections::HashSet::new();

        for entry in entries {
            if self.health.is_circuit_open(entry.plugin_id.as_ref()) {
                continue;
            }
            pending_plugins.insert(Arc::clone(&entry.plugin_id));
            let input_clone = input.clone();
            let plugin_id = Arc::clone(&entry.plugin_id);
            let hook = Arc::clone(&entry.hook);
            set.spawn(async move {
                let inner =
                    tokio::spawn(async move { hook.before_turn_context(&input_clone).await });
                match tokio::time::timeout(per_plugin_timeout, inner).await {
                    Ok(Ok(Ok(frames))) => (plugin_id, Ok(frames)),
                    Ok(Ok(Err(err))) => (plugin_id, Err(format!("hook error: {err}"))),
                    Ok(Err(join_err)) => (
                        plugin_id,
                        Err(format!("hook panicked: {}", join_error_text(join_err))),
                    ),
                    Err(_) => (plugin_id, Err("before_turn_context timed out".to_owned())),
                }
            });
        }

        let mut collected = Vec::new();
        drop(
            tokio::time::timeout(total_timeout, async {
                while let Some(res) = set.join_next().await {
                    match res {
                        Ok((plugin_id, Ok(frames))) => {
                            pending_plugins.remove(plugin_id.as_ref());
                            self.health.record_success(plugin_id.as_ref());
                            collected.extend(frames);
                        }
                        Ok((plugin_id, Err(reason))) => {
                            pending_plugins.remove(plugin_id.as_ref());
                            tracing::warn!(plugin = %plugin_id, %reason, "before_turn_context hook failed");
                            self.health.record_failure(plugin_id.as_ref(), reason);
                        }
                        Err(join_err) => {
                            tracing::error!(error = %join_error_text(join_err), "before_turn_context wrapper task failed");
                        }
                    }
                }
            })
            .await,
        );

        if !pending_plugins.is_empty() {
            set.abort_all();
            for plugin_id in pending_plugins {
                tracing::warn!(
                    plugin = %plugin_id,
                    "before_turn_context exceeded total phase cap"
                );
                self.health.record_failure(
                    plugin_id.as_ref(),
                    "before_turn_context exceeded total phase cap",
                );
            }
        }

        pack_context_frames(collected, input.remaining_token_budget)
    }

    /// Dispatches `after_turn` asynchronously off the critical reply path inside tracked,
    /// panic-contained Tokio tasks.
    pub fn after_turn(&self, event: TurnCompletedEvent) {
        self.events
            .publish_kernel(KernelEvent::TurnCompleted(event.clone()));
        let entries = {
            let slots = self
                .slots
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            slots.after_turn.clone()
        };
        if entries.is_empty() {
            return;
        }
        let shared = Arc::new(event);
        for entry in entries {
            if self.health.is_circuit_open(entry.plugin_id.as_ref()) {
                continue;
            }
            let plugin_id = Arc::clone(&entry.plugin_id);
            let hook = Arc::clone(&entry.hook);
            let event = Arc::clone(&shared);
            let health = self.health.clone();
            self.tracker.spawn(async move {
                let res = tokio::spawn(async move { hook.after_turn(&event).await }).await;
                match res {
                    Ok(Ok(())) => health.record_success(plugin_id.as_ref()),
                    Ok(Err(err)) => {
                        tracing::warn!(plugin = %plugin_id, %err, "after_turn hook failed");
                        health.record_failure(plugin_id.as_ref(), err.to_string());
                    }
                    Err(join_err) => {
                        let msg = format!("after_turn panicked: {}", join_error_text(join_err));
                        tracing::error!(plugin = %plugin_id, %msg);
                        health.record_failure(plugin_id.as_ref(), msg);
                    }
                }
            });
        }
    }

    /// Dispatches a post-commit [`TaskLifecycleEvent`] asynchronously inside tracked,
    /// panic-contained Tokio tasks (never inside an open database transaction).
    pub fn on_task_event(&self, event: TaskLifecycleEvent) {
        self.events.publish_kernel(KernelEvent::Task(event.clone()));
        let entries = {
            let slots = self
                .slots
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            slots.on_task_event.clone()
        };
        if entries.is_empty() {
            return;
        }
        let shared = Arc::new(event);
        for entry in entries {
            if self.health.is_circuit_open(entry.plugin_id.as_ref()) {
                continue;
            }
            let plugin_id = Arc::clone(&entry.plugin_id);
            let hook = Arc::clone(&entry.hook);
            let event = Arc::clone(&shared);
            let health = self.health.clone();
            self.tracker.spawn(async move {
                let res = tokio::spawn(async move { hook.on_task_event(&event).await }).await;
                match res {
                    Ok(Ok(())) => health.record_success(plugin_id.as_ref()),
                    Ok(Err(err)) => {
                        tracing::warn!(plugin = %plugin_id, %err, "on_task_event hook failed");
                        health.record_failure(plugin_id.as_ref(), err.to_string());
                    }
                    Err(join_err) => {
                        let msg = format!("on_task_event panicked: {}", join_error_text(join_err));
                        tracing::error!(plugin = %plugin_id, %msg);
                        health.record_failure(plugin_id.as_ref(), msg);
                    }
                }
            });
        }
    }

    /// Dispatches an inbound [`SignalEvent`] inside tracked, panic-contained Tokio tasks.
    pub fn on_signal_event(&self, event: SignalEvent) {
        self.events
            .publish_kernel(KernelEvent::Signal(event.clone()));
        let entries = {
            let slots = self
                .slots
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            slots.on_signal_event.clone()
        };
        if entries.is_empty() {
            return;
        }
        let shared = Arc::new(event);
        for entry in entries {
            if self.health.is_circuit_open(entry.plugin_id.as_ref()) {
                continue;
            }
            let plugin_id = Arc::clone(&entry.plugin_id);
            let hook = Arc::clone(&entry.hook);
            let event = Arc::clone(&shared);
            let health = self.health.clone();
            self.tracker.spawn(async move {
                let res = tokio::spawn(async move { hook.on_signal_event(&event).await }).await;
                match res {
                    Ok(Ok(())) => health.record_success(plugin_id.as_ref()),
                    Ok(Err(err)) => {
                        tracing::warn!(plugin = %plugin_id, %err, "on_signal_event hook failed");
                        health.record_failure(plugin_id.as_ref(), err.to_string());
                    }
                    Err(join_err) => {
                        let msg =
                            format!("on_signal_event panicked: {}", join_error_text(join_err));
                        tracing::error!(plugin = %plugin_id, %msg);
                        health.record_failure(plugin_id.as_ref(), msg);
                    }
                }
            });
        }
    }

    /// Closes the hook task tracker and waits up to `grace` for active background hooks to finish.
    pub async fn drain(&self, grace: Duration) {
        self.tracker.close();
        if tokio::time::timeout(grace, self.tracker.wait())
            .await
            .is_err()
        {
            tracing::warn!(
                ?grace,
                "plugin hook tasks did not finish before drain grace"
            );
        }
    }
}

/// Deterministically orders frames by `(priority DESC, source_plugin ASC, id ASC)` and packs
/// those fitting within `budget` tokens.
#[must_use]
pub fn pack_context_frames(mut frames: Vec<ContextFrame>, budget: u32) -> Vec<ContextFrame> {
    frames.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| a.source_plugin.cmp(&b.source_plugin))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut used = 0_u32;
    let mut packed = Vec::new();
    for frame in frames {
        if frame.content.trim().is_empty() {
            continue;
        }
        let Some(next_used) = used.checked_add(frame.estimated_tokens) else {
            continue;
        };
        if next_used > budget {
            continue;
        }
        used = next_used;
        packed.push(frame);
    }
    packed
}

/// Formats packed [`ContextFrame`] items into bounded prompt context text.
#[must_use]
pub fn format_context_frames(frames: &[ContextFrame]) -> String {
    if frames.is_empty() {
        return String::new();
    }
    let mut out = String::from("[Plugin Context]");
    for frame in frames {
        out.push_str("\n- (");
        out.push_str(frame.source_plugin.as_ref());
        out.push(':');
        out.push_str(&frame.id);
        out.push_str(") ");
        out.push_str(frame.content.trim());
    }
    out
}

fn join_error_text(err: tokio::task::JoinError) -> String {
    if let Ok(panic_payload) = err.try_into_panic() {
        panic_text(&*panic_payload)
    } else {
        "task cancelled".to_owned()
    }
}

fn panic_text(payload: &(dyn Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_owned()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "non-string panic payload".to_owned()
    }
}
