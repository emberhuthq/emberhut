//! Per-plugin runtime failure tracking, circuit breaker, and merged `PluginHealth`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use jiff::{SignedDuration, Timestamp};
use opensecond_core::Clock;
use opensecond_plugin_sdk::{PluginHealth, PluginHealthStatus};

use crate::convert::timestamp_to_api;
use crate::plugins::event_bus::{KernelEvent, KernelEventBus};

/// Default consecutive failures before tripping a plugin's hook circuit breaker.
pub const DEFAULT_CIRCUIT_THRESHOLD: u32 = 3;

/// Default circuit-open cooldown before allowing a probe execution.
pub const DEFAULT_CIRCUIT_COOLDOWN: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Default)]
struct RuntimeHealth {
    consecutive_failures: u32,
    total_failures: u64,
    last_error: Option<String>,
    checked_at: Option<Timestamp>,
    circuit_open_until: Option<Timestamp>,
    disabled: bool,
    boot_error: Option<String>,
}

/// Tracks hook failures, timeouts, and panics per plugin and drives `PluginHealth`.
#[derive(Clone, Debug)]
pub struct PluginHealthTracker {
    states: Arc<Mutex<HashMap<String, RuntimeHealth>>>,
    threshold: u32,
    cooldown: SignedDuration,
    clock: Arc<dyn Clock>,
    events: KernelEventBus,
}

impl PluginHealthTracker {
    /// Creates a new health tracker backed by `clock` and broadcasting changes onto `events`.
    #[must_use]
    pub fn new(
        threshold: u32,
        cooldown: Duration,
        clock: Arc<dyn Clock>,
        events: KernelEventBus,
    ) -> Self {
        let signed =
            SignedDuration::try_from(cooldown).unwrap_or_else(|_| SignedDuration::from_secs(30));
        Self {
            states: Arc::default(),
            threshold: threshold.max(1),
            cooldown: signed,
            clock,
            events,
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, RuntimeHealth>> {
        self.states.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Marks `plugin_id` as disabled at startup or after disabling.
    pub fn mark_disabled(&self, plugin_id: &str) {
        let mut guard = self.lock();
        let entry = guard.entry(plugin_id.to_owned()).or_default();
        entry.disabled = true;
        entry.checked_at = Some(self.clock.now());
    }

    /// Clears disabled and boot-failure markers when `plugin_id` is activated.
    pub fn mark_enabled(&self, plugin_id: &str) {
        let mut guard = self.lock();
        let entry = guard.entry(plugin_id.to_owned()).or_default();
        entry.disabled = false;
        entry.boot_error = None;
        entry.checked_at = Some(self.clock.now());
    }

    /// Clears circuit-breaker failure state after a successful live probe.
    pub fn reset_circuit(&self, plugin_id: &str) {
        let now = self.clock.now();
        let mut changed = false;
        {
            let mut guard = self.lock();
            let entry = guard.entry(plugin_id.to_owned()).or_default();
            if entry.consecutive_failures > 0
                || entry.circuit_open_until.is_some()
                || entry.boot_error.is_some()
                || entry.last_error.is_some()
            {
                changed = true;
            }
            entry.consecutive_failures = 0;
            entry.circuit_open_until = None;
            entry.boot_error = None;
            entry.last_error = None;
            entry.checked_at = Some(now);
        }
        if changed {
            let health = self.merge_health(plugin_id, PluginHealth::healthy());
            self.events
                .publish_kernel(KernelEvent::PluginHealthChanged {
                    plugin_id: plugin_id.to_owned(),
                    health,
                });
        }
    }

    /// Removes all tracked health state when a dynamic plugin is uninstalled.
    pub fn remove(&self, plugin_id: &str) {
        let mut guard = self.lock();
        guard.remove(plugin_id);
    }

    /// Records a boot-level failure for `plugin_id`.
    pub fn mark_boot_failed(&self, plugin_id: &str, error: impl Into<String>) {
        let err = error.into();
        let mut guard = self.lock();
        let entry = guard.entry(plugin_id.to_owned()).or_default();
        entry.boot_error = Some(err.clone());
        entry.last_error = Some(err);
        entry.consecutive_failures += 1;
        entry.total_failures += 1;
        entry.checked_at = Some(self.clock.now());
    }

    /// Returns `true` while the circuit breaker is open for `plugin_id`.
    #[must_use]
    pub fn is_circuit_open(&self, plugin_id: &str) -> bool {
        let now = self.clock.now();
        let guard = self.lock();
        guard
            .get(plugin_id)
            .and_then(|s| s.circuit_open_until)
            .is_some_and(|until| now < until)
    }

    /// Resets consecutive failures and closes any expired circuit breaker after a clean run.
    pub fn record_success(&self, plugin_id: &str) {
        let now = self.clock.now();
        let mut changed = false;
        {
            let mut guard = self.lock();
            let entry = guard.entry(plugin_id.to_owned()).or_default();
            if entry.consecutive_failures > 0 || entry.circuit_open_until.is_some() {
                changed = true;
            }
            entry.consecutive_failures = 0;
            entry.circuit_open_until = None;
            entry.checked_at = Some(now);
        }
        if changed {
            let health = self.merge_health(plugin_id, PluginHealth::healthy());
            self.events
                .publish_kernel(KernelEvent::PluginHealthChanged {
                    plugin_id: plugin_id.to_owned(),
                    health,
                });
        }
    }

    /// Records a hook failure, timeout, or panic and trips the circuit breaker when threshold
    /// consecutive failures accumulate.
    pub fn record_failure(&self, plugin_id: &str, error: impl Into<String>) {
        let now = self.clock.now();
        let err = error.into();
        {
            let mut guard = self.lock();
            let entry = guard.entry(plugin_id.to_owned()).or_default();
            entry.consecutive_failures = entry.consecutive_failures.saturating_add(1);
            entry.total_failures = entry.total_failures.saturating_add(1);
            entry.last_error = Some(err);
            entry.checked_at = Some(now);
            if entry.consecutive_failures >= self.threshold {
                entry.circuit_open_until = Some(now + self.cooldown);
            }
        }
        let health = self.merge_health(plugin_id, PluginHealth::healthy());
        self.events
            .publish_kernel(KernelEvent::PluginHealthChanged {
                plugin_id: plugin_id.to_owned(),
                health,
            });
    }

    /// Merges plugin-reported health with kernel runtime counters and circuit-breaker state.
    #[must_use]
    pub fn merge_health(&self, plugin_id: &str, reported: PluginHealth) -> PluginHealth {
        let now = self.clock.now();
        let guard = self.lock();
        let Some(runtime) = guard.get(plugin_id) else {
            return reported;
        };
        if runtime.disabled {
            return PluginHealth {
                status: PluginHealthStatus::Disabled,
                message: Some("Disabled".to_owned()),
                consecutive_failures: 0,
                total_failures: runtime.total_failures,
                last_error: runtime.last_error.clone(),
                checked_at: runtime
                    .checked_at
                    .map(|t| timestamp_to_api(t).as_str().to_owned()),
            };
        }
        if let Some(boot_err) = &runtime.boot_error {
            return PluginHealth {
                status: PluginHealthStatus::Failed,
                message: Some(boot_err.clone()),
                consecutive_failures: runtime.consecutive_failures,
                total_failures: runtime.total_failures,
                last_error: runtime.last_error.clone(),
                checked_at: runtime
                    .checked_at
                    .map(|t| timestamp_to_api(t).as_str().to_owned()),
            };
        }
        let circuit_open = runtime.circuit_open_until.is_some_and(|until| now < until);
        let status = if circuit_open {
            PluginHealthStatus::CircuitOpen
        } else if reported.status == PluginHealthStatus::Failed {
            PluginHealthStatus::Failed
        } else if reported.status == PluginHealthStatus::Degraded
            || runtime.consecutive_failures > 0
        {
            PluginHealthStatus::Degraded
        } else {
            reported.status
        };
        let message = reported.message.or_else(|| {
            if circuit_open {
                Some("Circuit breaker open due to repeated hook failures".to_owned())
            } else {
                runtime.last_error.clone()
            }
        });
        let checked_at = reported.checked_at.or_else(|| {
            runtime
                .checked_at
                .map(|t| timestamp_to_api(t).as_str().to_owned())
        });
        PluginHealth {
            status,
            message,
            consecutive_failures: runtime
                .consecutive_failures
                .max(reported.consecutive_failures),
            total_failures: runtime.total_failures.max(reported.total_failures),
            last_error: runtime.last_error.clone().or(reported.last_error),
            checked_at,
        }
    }
}
