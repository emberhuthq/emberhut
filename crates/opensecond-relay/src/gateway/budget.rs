//! A machine's budgets for device connections (relay.md, "Limits"): what is open, by kind,
//! the rates of new connections, and the tickets the machine has retired.
//!
//! A [`Slot`] is one device connection's place in its machine's budgets. It moves between
//! kinds as the machine marks it, and gives its place back when it is dropped.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_identity::UnixMillis;

use super::limit::{ClientAddr, Limiter, Net48, Rate, retry_secs};
use super::wire::TicketId;

/// The device connections' limits, relay.md's table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DeviceLimits {
    /// Device connections open per machine (the welcome's `streams`).
    pub open: u32,
    /// Unmarked connections open per machine, with a ticket.
    pub ticketed_unmarked: u32,
    /// Connections open per ticket.
    pub per_ticket: u32,
    /// New connections per ticket.
    pub per_ticket_rate: Rate,
    /// New connections per machine, with a ticket.
    pub ticketed_rate: Rate,
    /// Unmarked and `pairing` connections open per machine, without a ticket.
    pub unticketed: u32,
    /// Of which `pairing`.
    pub pairing: u32,
    /// The same, per machine and client address.
    pub unticketed_per_address: u32,
    /// The same, per machine and IPv6 /48.
    pub unticketed_per_net48: u32,
    /// New connections per machine, without a ticket.
    pub unticketed_rate: Rate,
    /// The same, per machine and client address.
    pub unticketed_rate_per_address: Rate,
    /// The same, per machine and IPv6 /48.
    pub unticketed_rate_per_net48: Rate,
}

impl Default for DeviceLimits {
    fn default() -> Self {
        Self {
            open: 256,
            ticketed_unmarked: 32,
            per_ticket: 8,
            per_ticket_rate: Rate::per_second(1, 10),
            ticketed_rate: Rate::per_second(20, 100),
            unticketed: 16,
            pairing: 4,
            unticketed_per_address: 2,
            unticketed_per_net48: 4,
            unticketed_rate: Rate::per_second(5, 20),
            unticketed_rate_per_address: Rate::per_second(1, 3),
            unticketed_rate_per_net48: Rate::per_second(2, 5),
        }
    }
}

/// Which limit refused a connection: the metric's label, and how long to wait.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Refused {
    /// The limit's name, for the metric.
    pub limit: &'static str,
    /// Seconds to wait (`retry=`).
    pub retry: u32,
}

impl Refused {
    const fn open(limit: &'static str) -> Self {
        // A connection open over a count waits for one to end: a second is the shortest wait
        // that makes sense, and the device's own backoff takes it from there.
        Self { limit, retry: 1 }
    }
}

/// One machine's budgets. Shared by the machine's uplink and its device connections, and kept
/// across uplinks while it holds retired tickets.
#[derive(Debug)]
pub struct MachineBudget {
    limits: DeviceLimits,
    counts: Mutex<Counts>,
    per_ticket_rate: Limiter<TicketId>,
    ticketed_rate: Limiter<()>,
    unticketed_rate: Limiter<()>,
    unticketed_rate_per_address: Limiter<ClientAddr>,
    unticketed_rate_per_net48: Limiter<Net48>,
}

#[derive(Debug, Default)]
struct Counts {
    open: u32,
    ticketed_unmarked: u32,
    per_ticket: HashMap<TicketId, u32>,
    unticketed: u32,
    pairing: u32,
    per_address: HashMap<ClientAddr, u32>,
    per_net48: HashMap<Net48, u32>,
    retired: HashMap<TicketId, UnixMillis>,
}

/// Where a connection counts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Place {
    /// Unmarked, with a valid ticket.
    Ticketed(TicketId),
    /// Unmarked without a ticket, or marked `pairing` (`pairing: true`).
    Unticketed { pairing: bool },
    /// Marked `device`: only the open count.
    Device,
}

impl MachineBudget {
    /// Empty budgets under `limits`.
    #[must_use]
    pub fn new(limits: DeviceLimits) -> Self {
        Self {
            limits,
            counts: Mutex::default(),
            per_ticket_rate: Limiter::new(limits.per_ticket_rate),
            ticketed_rate: Limiter::new(limits.ticketed_rate),
            unticketed_rate: Limiter::new(limits.unticketed_rate),
            unticketed_rate_per_address: Limiter::new(limits.unticketed_rate_per_address),
            unticketed_rate_per_net48: Limiter::new(limits.unticketed_rate_per_net48),
        }
    }

    fn counts(&self) -> MutexGuard<'_, Counts> {
        self.counts.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Device connections open now.
    #[must_use]
    pub fn open(&self) -> u32 {
        self.counts().open
    }

    /// Whether `ticket` was retired and hasn't expired by `now`.
    #[must_use]
    pub fn is_retired(&self, ticket: TicketId, now: UnixMillis) -> bool {
        self.counts()
            .retired
            .get(&ticket)
            .is_some_and(|expires| *expires > now)
    }

    /// Retires `tickets` until `expires` (a ticket lives at most a day; the machine doesn't say
    /// when each expires, so they are held that long).
    pub fn retire(&self, tickets: impl IntoIterator<Item = TicketId>, expires: UnixMillis) {
        let mut counts = self.counts();
        for ticket in tickets {
            counts.retired.insert(ticket, expires);
        }
    }

    /// Drops retired tickets that have expired by `now`; whether any are left.
    pub fn prune(&self, now: UnixMillis) -> bool {
        let mut counts = self.counts();
        counts.retired.retain(|_, expires| *expires > now);
        !counts.retired.is_empty() || counts.open > 0
    }

    /// A place for a new connection from `addr`, with `ticket` if it showed a valid one.
    ///
    /// # Errors
    ///
    /// [`Refused`], naming the limit, when a count or a rate is over.
    pub fn admit(
        self: &Arc<Self>,
        addr: ClientAddr,
        ticket: Option<TicketId>,
    ) -> Result<Slot, Refused> {
        let limits = self.limits;
        let mut counts = self.counts();
        if counts.open >= limits.open {
            return Err(Refused::open("open"));
        }
        let place = if let Some(ticket) = ticket {
            if counts.ticketed_unmarked >= limits.ticketed_unmarked {
                return Err(Refused::open("ticketed-unmarked"));
            }
            if counts.per_ticket.get(&ticket).copied().unwrap_or(0) >= limits.per_ticket {
                return Err(Refused::open("per-ticket"));
            }
            self.per_ticket_rate
                .take(ticket)
                .map_err(|wait| rated("per-ticket-rate", wait))?;
            self.ticketed_rate
                .take(())
                .map_err(|wait| rated("ticketed-rate", wait))?;
            counts.ticketed_unmarked += 1;
            *counts.per_ticket.entry(ticket).or_default() += 1;
            Place::Ticketed(ticket)
        } else {
            let net = addr.net48();
            if counts.unticketed >= limits.unticketed {
                return Err(Refused::open("unticketed"));
            }
            if counts.per_address.get(&addr).copied().unwrap_or(0) >= limits.unticketed_per_address
            {
                return Err(Refused::open("unticketed-per-address"));
            }
            if let Some(net) = net
                && counts.per_net48.get(&net).copied().unwrap_or(0) >= limits.unticketed_per_net48
            {
                return Err(Refused::open("unticketed-per-net48"));
            }
            self.unticketed_rate_per_address
                .take(addr)
                .map_err(|wait| rated("unticketed-rate-per-address", wait))?;
            if let Some(net) = net {
                self.unticketed_rate_per_net48
                    .take(net)
                    .map_err(|wait| rated("unticketed-rate-per-net48", wait))?;
            }
            self.unticketed_rate
                .take(())
                .map_err(|wait| rated("unticketed-rate", wait))?;
            counts.unticketed += 1;
            *counts.per_address.entry(addr).or_default() += 1;
            if let Some(net) = net {
                *counts.per_net48.entry(net).or_default() += 1;
            }
            Place::Unticketed { pairing: false }
        };
        counts.open += 1;
        drop(counts);
        Ok(Slot {
            budget: Arc::clone(self),
            addr,
            place,
        })
    }

    fn leave(counts: &mut Counts, addr: ClientAddr, place: Place) {
        match place {
            Place::Ticketed(ticket) => {
                counts.ticketed_unmarked = counts.ticketed_unmarked.saturating_sub(1);
                if let Some(count) = counts.per_ticket.get_mut(&ticket) {
                    *count = count.saturating_sub(1);
                    if *count == 0 {
                        counts.per_ticket.remove(&ticket);
                    }
                }
            }
            Place::Unticketed { pairing } => {
                counts.unticketed = counts.unticketed.saturating_sub(1);
                if pairing {
                    counts.pairing = counts.pairing.saturating_sub(1);
                }
                decrement(&mut counts.per_address, &addr);
                if let Some(net) = addr.net48() {
                    decrement(&mut counts.per_net48, &net);
                }
            }
            Place::Device => {}
        }
    }
}

fn rated(limit: &'static str, wait: std::time::Duration) -> Refused {
    Refused {
        limit,
        retry: retry_secs(wait),
    }
}

fn decrement<K: std::hash::Hash + Eq>(map: &mut HashMap<K, u32>, key: &K) {
    if let Some(count) = map.get_mut(key) {
        *count = count.saturating_sub(1);
        if *count == 0 {
            map.remove(key);
        }
    }
}

/// One device connection's place in its machine's budgets, given back when dropped.
#[derive(Debug)]
pub struct Slot {
    budget: Arc<MachineBudget>,
    addr: ClientAddr,
    place: Place,
}

impl Slot {
    /// The machine marked it `device`: it leaves the unmarked budgets.
    pub fn mark_device(&mut self) {
        let mut counts = self.budget.counts();
        MachineBudget::leave(&mut counts, self.addr, self.place);
        self.place = Place::Device;
    }

    /// The machine marked it `pairing`: it counts as a pairing connection, on the budget for
    /// connections without a ticket.
    ///
    /// # Errors
    ///
    /// [`Refused`] when the machine already has as many pairing connections as it may.
    pub fn mark_pairing(&mut self) -> Result<(), Refused> {
        let limits = self.budget.limits;
        let mut counts = self.budget.counts();
        match self.place {
            Place::Unticketed { pairing: true } | Place::Device => return Ok(()),
            Place::Unticketed { pairing: false } => {
                if counts.pairing >= limits.pairing {
                    return Err(Refused::open("pairing"));
                }
                counts.pairing += 1;
                self.place = Place::Unticketed { pairing: true };
            }
            Place::Ticketed(_) => {
                if counts.pairing >= limits.pairing || counts.unticketed >= limits.unticketed {
                    return Err(Refused::open("pairing"));
                }
                MachineBudget::leave(&mut counts, self.addr, self.place);
                counts.unticketed += 1;
                counts.pairing += 1;
                *counts.per_address.entry(self.addr).or_default() += 1;
                if let Some(net) = self.addr.net48() {
                    *counts.per_net48.entry(net).or_default() += 1;
                }
                self.place = Place::Unticketed { pairing: true };
            }
        }
        Ok(())
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut counts = self.budget.counts();
        MachineBudget::leave(&mut counts, self.addr, self.place);
        counts.open = counts.open.saturating_sub(1);
    }
}

#[cfg(test)]
mod tests {
    use std::net::IpAddr;

    use super::*;

    fn addr(text: &str) -> ClientAddr {
        ClientAddr::of(text.parse::<IpAddr>().unwrap())
    }

    #[tokio::test(start_paused = true)]
    async fn an_address_gets_two_unticketed_places_and_a_48_four() {
        let budget = Arc::new(MachineBudget::new(DeviceLimits::default()));
        let a = addr("2001:db8:1:1::1");
        let first = budget.admit(a, None).unwrap();
        let _second = budget.admit(a, None).unwrap();
        assert_eq!(
            budget.admit(a, None).unwrap_err().limit,
            "unticketed-per-address"
        );
        let _c = budget.admit(addr("2001:db8:1:2::1"), None).unwrap();
        tokio::time::advance(std::time::Duration::from_secs(1)).await;
        let _d = budget.admit(addr("2001:db8:1:3::1"), None).unwrap();
        assert_eq!(
            budget
                .admit(addr("2001:db8:1:4::1"), None)
                .unwrap_err()
                .limit,
            "unticketed-per-net48"
        );
        drop(first);
        tokio::time::advance(std::time::Duration::from_secs(1)).await;
        assert!(budget.admit(a, None).is_ok(), "a place came back");
    }

    #[tokio::test(start_paused = true)]
    async fn a_device_mark_frees_the_unmarked_places() {
        let limits = DeviceLimits {
            per_ticket: 1,
            ..DeviceLimits::default()
        };
        let budget = Arc::new(MachineBudget::new(limits));
        let ticket = TicketId::from_bytes([1; 16]);
        let a = addr("192.0.2.1");
        let mut slot = budget.admit(a, Some(ticket)).unwrap();
        assert_eq!(
            budget.admit(a, Some(ticket)).unwrap_err().limit,
            "per-ticket"
        );
        slot.mark_device();
        let _next = budget.admit(a, Some(ticket)).unwrap();
        assert_eq!(budget.counts().open, 2);
        drop(slot);
        assert_eq!(budget.counts().open, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn pairing_has_four_places() {
        let budget = Arc::new(MachineBudget::new(DeviceLimits::default()));
        let mut slots = Vec::new();
        for n in 1..=5 {
            tokio::time::advance(std::time::Duration::from_secs(1)).await;
            let mut slot = budget.admit(addr(&format!("192.0.2.{n}")), None).unwrap();
            let marked = slot.mark_pairing();
            if n <= 4 {
                assert!(marked.is_ok());
            } else {
                assert_eq!(marked.unwrap_err().limit, "pairing");
            }
            slots.push(slot);
        }
    }

    #[test]
    fn retired_tickets_count_until_they_expire() {
        let budget = MachineBudget::new(DeviceLimits::default());
        let ticket = TicketId::from_bytes([2; 16]);
        let at = |ms| UnixMillis::new(ms).unwrap();
        budget.retire([ticket], at(2_000));
        assert!(budget.is_retired(ticket, at(1_000)));
        assert!(!budget.is_retired(ticket, at(2_000)));
        assert!(budget.prune(at(1_000)));
        assert!(!budget.prune(at(3_000)));
    }
}
