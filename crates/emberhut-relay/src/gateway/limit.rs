//! The gateway's counting: client addresses as relay.md defines them, token buckets per key,
//! and failed handshakes per client address.

use std::collections::HashMap;
use std::hash::Hash;
use std::net::IpAddr;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use tokio::time::Instant;

/// A client address, for every limit, share and penalty: an IPv4 address, or the /64 prefix of
/// an IPv6 address (one host usually holds a whole /64).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ClientAddr {
    /// An IPv4 address (an IPv4-mapped IPv6 address counts as its IPv4 address).
    V4([u8; 4]),
    /// An IPv6 /64.
    V6([u8; 8]),
}

/// An IPv6 /48: a home line or a server's whole allocation, the second tier of the shares.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Net48([u8; 6]);

impl ClientAddr {
    /// The client address of `ip`.
    #[must_use]
    pub fn of(ip: IpAddr) -> Self {
        match ip {
            IpAddr::V4(v4) => Self::V4(v4.octets()),
            IpAddr::V6(v6) => {
                if let Some(v4) = v6.to_ipv4_mapped() {
                    Self::V4(v4.octets())
                } else {
                    let mut prefix = [0; 8];
                    prefix.copy_from_slice(&v6.octets()[..8]);
                    Self::V6(prefix)
                }
            }
        }
    }

    /// Its IPv6 /48, if it is an IPv6 address.
    #[must_use]
    pub fn net48(self) -> Option<Net48> {
        match self {
            Self::V4(_) => None,
            Self::V6(prefix) => {
                let mut net = [0; 6];
                net.copy_from_slice(&prefix[..6]);
                Some(Net48(net))
            }
        }
    }
}

/// How many events one key may have: `burst` at once, then one more every `every`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rate {
    /// Events at once.
    pub burst: u32,
    /// How long until one more.
    pub every: Duration,
}

impl Rate {
    /// `per_second` a second, in bursts of `burst`.
    #[must_use]
    pub const fn per_second(per_second: u32, burst: u32) -> Self {
        Self {
            burst,
            every: Duration::from_nanos(1_000_000_000 / per_second as u64),
        }
    }

    /// `per_minute` a minute, in bursts of `burst`.
    #[must_use]
    pub const fn per_minute(per_minute: u32, burst: u32) -> Self {
        Self {
            burst,
            every: Duration::from_nanos(60_000_000_000 / per_minute as u64),
        }
    }
}

/// The most keys a [`Limiter`] holds; past it, buckets that have filled again are dropped, and
/// if that isn't enough, every count starts again (the limits slacken rather than lock anyone
/// out, and memory stays bounded).
const MAX_KEYS: usize = 200_000;

/// A token bucket per key.
#[derive(Debug)]
pub(crate) struct Limiter<K> {
    rate: Rate,
    buckets: Mutex<HashMap<K, Bucket>>,
}

#[derive(Clone, Copy, Debug)]
struct Bucket {
    tokens: f64,
    at: Instant,
}

impl<K: Hash + Eq + Copy> Limiter<K> {
    /// A limiter at `rate`.
    #[must_use]
    pub(crate) fn new(rate: Rate) -> Self {
        Self {
            rate,
            buckets: Mutex::default(),
        }
    }

    fn burst(&self) -> f64 {
        f64::from(self.rate.burst.max(1))
    }

    fn refilled(&self, bucket: Bucket, now: Instant) -> f64 {
        let every = self.rate.every.as_secs_f64();
        let gained = if every > 0.0 {
            now.saturating_duration_since(bucket.at).as_secs_f64() / every
        } else {
            self.burst()
        };
        (bucket.tokens + gained).min(self.burst())
    }

    fn wait(&self, tokens: f64) -> Duration {
        Duration::from_secs_f64((1.0 - tokens).max(0.0) * self.rate.every.as_secs_f64())
    }

    /// Takes one event for `key`, or says how long until one may be had.
    ///
    /// # Errors
    ///
    /// How long to wait, when the key's bucket is empty.
    pub(crate) fn take(&self, key: K) -> Result<(), Duration> {
        let now = Instant::now();
        let mut buckets = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        self.bound(&mut buckets, now);
        let bucket = buckets.entry(key).or_insert(Bucket {
            tokens: self.burst(),
            at: now,
        });
        let tokens = self.refilled(*bucket, now);
        if tokens >= 1.0 {
            *bucket = Bucket {
                tokens: tokens - 1.0,
                at: now,
            };
            Ok(())
        } else {
            Err(self.wait(tokens))
        }
    }

    /// Whether `key` has an event left, without taking it.
    ///
    /// # Errors
    ///
    /// How long to wait, when the key's bucket is empty.
    pub(crate) fn check(&self, key: K) -> Result<(), Duration> {
        let now = Instant::now();
        let buckets = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        match buckets.get(&key) {
            None => Ok(()),
            Some(bucket) => {
                let tokens = self.refilled(*bucket, now);
                if tokens >= 1.0 {
                    Ok(())
                } else {
                    Err(self.wait(tokens))
                }
            }
        }
    }

    /// Counts one event for `key`, even past its bucket (a penalty: it only delays the next).
    pub(crate) fn charge(&self, key: K) {
        let now = Instant::now();
        let mut buckets = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        self.bound(&mut buckets, now);
        let burst = self.burst();
        let bucket = buckets.entry(key).or_insert(Bucket {
            tokens: burst,
            at: now,
        });
        let tokens = self.refilled(*bucket, now);
        // Never more than one burst in debt.
        *bucket = Bucket {
            tokens: (tokens - 1.0).max(-burst),
            at: now,
        };
    }

    fn bound(&self, buckets: &mut HashMap<K, Bucket>, now: Instant) {
        if buckets.len() < MAX_KEYS {
            return;
        }
        let burst = self.burst();
        buckets.retain(|_, bucket| self.refilled(*bucket, now) < burst);
        if buckets.len() >= MAX_KEYS {
            tracing::warn!(
                keys = buckets.len(),
                "too many keys are being limited at once; starting their counts again"
            );
            buckets.clear();
        }
    }

    /// Drops the buckets that have filled again.
    pub(crate) fn prune(&self) {
        let now = Instant::now();
        let burst = self.burst();
        self.buckets
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|_, bucket| self.refilled(*bucket, now) < burst);
    }
}

/// Failed handshakes per client address, and per IPv6 /48.
#[derive(Debug)]
pub struct FailedHandshakes {
    per_address: Limiter<ClientAddr>,
    per_net48: Limiter<Net48>,
    enabled: bool,
}

impl FailedHandshakes {
    /// Counting at `per_address` and `per_net48`; `enabled: false` (the load test) counts
    /// nothing.
    #[must_use]
    pub fn new(per_address: Rate, per_net48: Rate, enabled: bool) -> Self {
        Self {
            per_address: Limiter::new(per_address),
            per_net48: Limiter::new(per_net48),
            enabled,
        }
    }

    /// Whether `addr` is under the limit, or how long it waits.
    ///
    /// # Errors
    ///
    /// How long until the address may try again.
    pub fn check(&self, addr: ClientAddr) -> Result<(), Duration> {
        if !self.enabled {
            return Ok(());
        }
        self.per_address.check(addr)?;
        if let Some(net) = addr.net48() {
            self.per_net48.check(net)?;
        }
        Ok(())
    }

    /// Counts a failed handshake for `addr`.
    pub fn count(&self, addr: ClientAddr) {
        if !self.enabled {
            return;
        }
        self.per_address.charge(addr);
        if let Some(net) = addr.net48() {
            self.per_net48.charge(net);
        }
    }

    /// Drops the counts that have run out.
    pub fn prune(&self) {
        self.per_address.prune();
        self.per_net48.prune();
    }
}

/// Seconds to wait, rounded up, at least 1: what `retry=` and `Retry-After` say.
#[must_use]
pub(crate) fn retry_secs(wait: Duration) -> u32 {
    let millis = wait.as_millis();
    u32::try_from(millis.div_ceil(1_000).max(1)).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipv6_counts_by_its_64_and_48_and_mapped_v4_as_v4() {
        let a: IpAddr = "2001:db8:1:2:aaaa::1".parse().unwrap();
        let b: IpAddr = "2001:db8:1:2:bbbb::9".parse().unwrap();
        let c: IpAddr = "2001:db8:1:3::1".parse().unwrap();
        assert_eq!(ClientAddr::of(a), ClientAddr::of(b));
        assert_ne!(ClientAddr::of(a), ClientAddr::of(c));
        assert_eq!(ClientAddr::of(a).net48(), ClientAddr::of(c).net48());
        let mapped: IpAddr = "::ffff:192.0.2.1".parse().unwrap();
        let v4: IpAddr = "192.0.2.1".parse().unwrap();
        assert_eq!(ClientAddr::of(mapped), ClientAddr::of(v4));
        assert_eq!(ClientAddr::of(v4).net48(), None);
    }

    #[tokio::test(start_paused = true)]
    async fn buckets_refill_and_penalties_only_delay() {
        let limiter = Limiter::new(Rate::per_second(1, 2));
        assert!(limiter.take(1).is_ok());
        assert!(limiter.take(1).is_ok());
        assert!(limiter.take(1).is_err());
        assert!(limiter.check(2).is_ok());
        tokio::time::advance(Duration::from_secs(1)).await;
        assert!(limiter.check(1).is_ok());
        // Two penalties from one token: one in debt, two seconds from the next.
        limiter.charge(1);
        limiter.charge(1);
        assert_eq!(retry_secs(limiter.check(1).unwrap_err()), 2);
        tokio::time::advance(Duration::from_secs(2)).await;
        assert!(limiter.take(1).is_ok());
    }

    #[test]
    fn rates_read_as_the_table_writes_them() {
        assert_eq!(Rate::per_second(5, 20).every, Duration::from_millis(200));
        assert_eq!(
            Rate::per_minute(100, 1_000).every,
            Duration::from_millis(600)
        );
        assert_eq!(retry_secs(Duration::from_millis(1)), 1);
        assert_eq!(retry_secs(Duration::from_millis(2_001)), 3);
    }
}
