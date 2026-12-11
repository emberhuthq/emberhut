//! The relay's metrics (ADR 0007, section 3, "Observability without content"), in Prometheus'
//! text format at `OPENSECOND_RELAY_METRICS`.
//!
//! Every metric is an aggregate over the box: none has a machine, ticket or address label, and
//! nothing about a session's content is counted beyond its bytes.

use std::fmt::Write as _;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::time::Duration;

/// The labels of a family of counters, fixed when the family is made.
#[derive(Debug)]
struct Family {
    labels: &'static [&'static str],
    values: Box<[AtomicU64]>,
}

impl Family {
    fn new(labels: &'static [&'static str]) -> Self {
        Self {
            labels,
            values: labels.iter().map(|_| AtomicU64::new(0)).collect(),
        }
    }

    fn add(&self, label: &str, by: u64) {
        if let Some(index) = self.labels.iter().position(|known| *known == label) {
            self.values[index].fetch_add(by, Ordering::Relaxed);
        }
    }

    fn get(&self, label: &str) -> u64 {
        self.labels
            .iter()
            .position(|known| *known == label)
            .map_or(0, |index| self.values[index].load(Ordering::Relaxed))
    }
}

/// The uplink's close codes, and `welcome`.
const UPLINK_CODES: &[&str] = &[
    "4400", "4401", "4403", "4408", "4409", "4410", "4429", "4502", "1009", "1000", "drain",
    "dropped",
];
/// The device connections' close codes, and their ends without a close.
const DEVICE_CODES: &[&str] = &[
    "1000", "1009", "4001", "4400", "4410", "4411", "4413", "4429", "4499", "4503", "4507",
    "dropped",
];
/// Why an uplink's handshake failed.
const HANDSHAKE_FAILURES: &[&str] = &[
    "bad-handshake",
    "bad-signature",
    "not-allowed",
    "clock",
    "timeout",
    "limit",
    "unreachable",
    "too-large",
];
/// Device connections by kind.
const KINDS: &[&str] = &["unmarked", "device", "pairing", "declined"];
/// The limits that refuse.
const LIMITS: &[&str] = &[
    "open",
    "ticketed-unmarked",
    "per-ticket",
    "per-ticket-rate",
    "ticketed-rate",
    "unticketed",
    "unticketed-per-address",
    "unticketed-per-net48",
    "unticketed-rate",
    "unticketed-rate-per-address",
    "unticketed-rate-per-net48",
    "pairing",
    "failed-handshakes",
    "uplink-rate",
    "account",
];
/// The buckets of the time to the machine's mark, in seconds.
const MARK_BUCKETS: [f64; 9] = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 5.0, 15.0];

/// The relay's counters.
#[derive(Debug)]
pub struct Metrics {
    machines: AtomicI64,
    uplink_closes: Family,
    handshake_failures: Family,
    welcomes: AtomicU64,
    device_open: [AtomicI64; 4],
    device_connections: AtomicU64,
    device_closes: Family,
    bytes_to_machines: AtomicU64,
    bytes_to_devices: AtomicU64,
    mark_buckets: [AtomicU64; MARK_BUCKETS.len()],
    mark_count: AtomicU64,
    mark_sum_micros: AtomicU64,
    buffered: AtomicI64,
    window_stalls: AtomicU64,
    limit_hits: Family,
    refusals: Family,
    tls_reloads: Family,
}

impl Default for Metrics {
    fn default() -> Self {
        Self {
            machines: AtomicI64::new(0),
            uplink_closes: Family::new(UPLINK_CODES),
            handshake_failures: Family::new(HANDSHAKE_FAILURES),
            welcomes: AtomicU64::new(0),
            device_open: Default::default(),
            device_connections: AtomicU64::new(0),
            device_closes: Family::new(DEVICE_CODES),
            bytes_to_machines: AtomicU64::new(0),
            bytes_to_devices: AtomicU64::new(0),
            mark_buckets: Default::default(),
            mark_count: AtomicU64::new(0),
            mark_sum_micros: AtomicU64::new(0),
            buffered: AtomicI64::new(0),
            window_stalls: AtomicU64::new(0),
            limit_hits: Family::new(LIMITS),
            refusals: Family::new(&["404", "426", "429", "431"]),
            tls_reloads: Family::new(&["ok", "failed"]),
        }
    }
}

/// A device connection's kind, for the gauge of open connections.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Not marked yet.
    Unmarked = 0,
    /// Marked `device`.
    Device = 1,
    /// Marked `pairing`.
    Pairing = 2,
    /// Marked `declined`.
    Declined = 3,
}

impl Metrics {
    /// A machine's uplink was welcomed.
    pub fn welcomed(&self) {
        self.welcomes.fetch_add(1, Ordering::Relaxed);
        self.machines.fetch_add(1, Ordering::Relaxed);
    }

    /// A welcomed uplink ended, with `code`.
    pub fn uplink_ended(&self, code: &str) {
        self.machines.fetch_sub(1, Ordering::Relaxed);
        self.uplink_closes.add(code, 1);
    }

    /// An uplink's handshake failed, for `reason`, and was closed with `code`.
    pub fn handshake_failed(&self, reason: &str, code: &str) {
        self.handshake_failures.add(reason, 1);
        self.uplink_closes.add(code, 1);
    }

    /// Machines connected now.
    #[must_use]
    pub fn machines(&self) -> i64 {
        self.machines.load(Ordering::Relaxed)
    }

    /// A device connection was accepted.
    pub fn device_opened(&self) {
        self.device_connections.fetch_add(1, Ordering::Relaxed);
        self.device_open[Kind::Unmarked as usize].fetch_add(1, Ordering::Relaxed);
    }

    /// A device connection changed kind.
    pub fn device_marked(&self, from: Kind, to: Kind) {
        self.device_open[from as usize].fetch_sub(1, Ordering::Relaxed);
        self.device_open[to as usize].fetch_add(1, Ordering::Relaxed);
    }

    /// A device connection of `kind` ended, with `code`.
    pub fn device_closed(&self, kind: Kind, code: &str) {
        self.device_open[kind as usize].fetch_sub(1, Ordering::Relaxed);
        self.device_closes.add(code, 1);
    }

    /// A device connection was closed with `code` before it was counted open.
    pub fn device_refused(&self, code: &str) {
        self.device_connections.fetch_add(1, Ordering::Relaxed);
        self.device_closes.add(code, 1);
    }

    /// Device connections closed with `code`.
    #[must_use]
    pub fn device_closes(&self, code: &str) -> u64 {
        self.device_closes.get(code)
    }

    /// Uplinks closed with `code`.
    #[must_use]
    pub fn uplink_closes(&self, code: &str) -> u64 {
        self.uplink_closes.get(code)
    }

    /// Bytes copied from devices to machines.
    pub fn to_machine(&self, bytes: usize) {
        self.bytes_to_machines
            .fetch_add(bytes as u64, Ordering::Relaxed);
    }

    /// Bytes copied from machines to devices.
    pub fn to_device(&self, bytes: usize) {
        self.bytes_to_devices
            .fetch_add(bytes as u64, Ordering::Relaxed);
    }

    /// The machine marked a connection, `after` its stream opened.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "microseconds of a 15 s window fit in 64 bits"
    )]
    pub fn mark_time(&self, after: Duration) {
        let secs = after.as_secs_f64();
        for (bucket, le) in self.mark_buckets.iter().zip(MARK_BUCKETS) {
            if secs <= le {
                bucket.fetch_add(1, Ordering::Relaxed);
            }
        }
        self.mark_count.fetch_add(1, Ordering::Relaxed);
        self.mark_sum_micros
            .fetch_add(after.as_micros() as u64, Ordering::Relaxed);
    }

    /// `bytes` more (or fewer, when negative) are held in the relay's buffers.
    pub fn buffered(&self, bytes: i64) {
        self.buffered.fetch_add(bytes, Ordering::Relaxed);
    }

    /// A copy waited for buffer room.
    pub fn window_stall(&self) {
        self.window_stalls.fetch_add(1, Ordering::Relaxed);
    }

    /// A limit refused a connection.
    pub fn limit_hit(&self, limit: &str) {
        self.limit_hits.add(limit, 1);
    }

    /// A plain HTTP refusal before an upgrade, by status.
    pub fn refused(&self, status: &str) {
        self.refusals.add(status, 1);
    }

    /// The certificate was reloaded, or failed to.
    pub fn tls_reload(&self, ok: bool) {
        self.tls_reloads.add(if ok { "ok" } else { "failed" }, 1);
    }

    /// Everything, in Prometheus' text format.
    #[must_use]
    #[expect(
        clippy::too_many_lines,
        reason = "one block per metric family, in the order they are listed"
    )]
    pub fn render(&self) -> String {
        let mut out = String::with_capacity(8 * 1024);
        let load = |value: &AtomicU64| value.load(Ordering::Relaxed);
        gauge(
            &mut out,
            "opensecond_relay_machines_connected",
            "Machines whose uplink is up.",
            self.machines.load(Ordering::Relaxed),
        );
        counter(
            &mut out,
            "opensecond_relay_uplink_welcomes_total",
            "Uplinks welcomed.",
            load(&self.welcomes),
        );
        family(
            &mut out,
            "opensecond_relay_uplink_closes_total",
            "Uplinks ended, by close code.",
            "code",
            &self.uplink_closes,
        );
        family(
            &mut out,
            "opensecond_relay_uplink_handshake_failures_total",
            "Uplink handshakes that failed, by reason.",
            "reason",
            &self.handshake_failures,
        );
        counter(
            &mut out,
            "opensecond_relay_device_connections_total",
            "Device connections accepted.",
            load(&self.device_connections),
        );
        writeln!(
            out,
            "# HELP opensecond_relay_device_connections_open Device connections open, by kind.\n\
             # TYPE opensecond_relay_device_connections_open gauge"
        )
        .ok();
        for (kind, value) in KINDS.iter().zip(&self.device_open) {
            writeln!(
                out,
                "opensecond_relay_device_connections_open{{kind=\"{kind}\"}} {}",
                value.load(Ordering::Relaxed)
            )
            .ok();
        }
        family(
            &mut out,
            "opensecond_relay_device_closes_total",
            "Device connections ended, by close code.",
            "code",
            &self.device_closes,
        );
        writeln!(
            out,
            "# HELP opensecond_relay_bytes_total Bytes copied, by direction.\n\
             # TYPE opensecond_relay_bytes_total counter\n\
             opensecond_relay_bytes_total{{direction=\"to_machine\"}} {}\n\
             opensecond_relay_bytes_total{{direction=\"to_device\"}} {}",
            load(&self.bytes_to_machines),
            load(&self.bytes_to_devices)
        )
        .ok();
        writeln!(
            out,
            "# HELP opensecond_relay_mark_seconds Time from a device stream's opening to the machine's mark.\n\
             # TYPE opensecond_relay_mark_seconds histogram"
        ).ok();
        for (bucket, le) in self.mark_buckets.iter().zip(MARK_BUCKETS) {
            writeln!(
                out,
                "opensecond_relay_mark_seconds_bucket{{le=\"{le}\"}} {}",
                load(bucket)
            )
            .ok();
        }
        let count = load(&self.mark_count);
        #[expect(
            clippy::cast_precision_loss,
            reason = "a sum of seconds for a metric: precision past 2^52 µs doesn't matter"
        )]
        let sum = load(&self.mark_sum_micros) as f64 / 1e6;
        writeln!(
            out,
            "opensecond_relay_mark_seconds_bucket{{le=\"+Inf\"}} {count}\n\
             opensecond_relay_mark_seconds_sum {sum}\n\
             opensecond_relay_mark_seconds_count {count}"
        )
        .ok();
        gauge(
            &mut out,
            "opensecond_relay_buffered_bytes",
            "Bytes held in the relay's copy buffers.",
            self.buffered.load(Ordering::Relaxed),
        );
        counter(
            &mut out,
            "opensecond_relay_window_stalls_total",
            "Copies that waited for buffer room.",
            load(&self.window_stalls),
        );
        family(
            &mut out,
            "opensecond_relay_limit_hits_total",
            "Connections refused by a limit, by limit.",
            "limit",
            &self.limit_hits,
        );
        family(
            &mut out,
            "opensecond_relay_upgrade_refusals_total",
            "Plain HTTP refusals before an upgrade, by status.",
            "status",
            &self.refusals,
        );
        family(
            &mut out,
            "opensecond_relay_tls_reloads_total",
            "Certificate reloads, by result.",
            "result",
            &self.tls_reloads,
        );
        out
    }
}

fn gauge(out: &mut String, name: &str, help: &str, value: i64) {
    writeln!(
        out,
        "# HELP {name} {help}\n# TYPE {name} gauge\n{name} {value}"
    )
    .ok();
}

fn counter(out: &mut String, name: &str, help: &str, value: u64) {
    writeln!(
        out,
        "# HELP {name} {help}\n# TYPE {name} counter\n{name} {value}"
    )
    .ok();
}

fn family(out: &mut String, name: &str, help: &str, label: &str, family: &Family) {
    writeln!(out, "# HELP {name} {help}\n# TYPE {name} counter").ok();
    for (value, key) in family.values.iter().zip(family.labels) {
        writeln!(
            out,
            "{name}{{{label}=\"{key}\"}} {}",
            value.load(Ordering::Relaxed)
        )
        .ok();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_text_format_has_every_family_and_no_machine_label() {
        let metrics = Metrics::default();
        metrics.welcomed();
        metrics.device_opened();
        metrics.device_marked(Kind::Unmarked, Kind::Device);
        metrics.mark_time(Duration::from_millis(40));
        metrics.device_closed(Kind::Device, "1000");
        metrics.to_machine(10);
        let text = metrics.render();
        assert!(text.contains("opensecond_relay_machines_connected 1"));
        assert!(text.contains("opensecond_relay_device_closes_total{code=\"1000\"} 1"));
        assert!(text.contains("opensecond_relay_mark_seconds_bucket{le=\"0.05\"} 1"));
        assert!(text.contains("opensecond_relay_mark_seconds_bucket{le=\"0.025\"} 0"));
        assert!(text.contains("opensecond_relay_bytes_total{direction=\"to_machine\"} 10"));
        assert!(!text.contains("machine=\""));
        assert!(!text.contains("id=\""));
    }
}
