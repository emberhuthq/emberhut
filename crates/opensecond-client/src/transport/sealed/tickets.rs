//! Where a device keeps its relay tickets (`docs/sealed.md`, "Relay tickets"): the newest per
//! machine and relay, shown on the next connection.

use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

use opensecond_api::relay::Ticket;
use opensecond_identity::{Host, MachineId};

/// A device's relay tickets, the newest per machine and relay.
///
/// A sealed session loads the ticket for its route before it dials, and saves the one an
/// `accept` or a sealed pairing's answer carries. A store that persists them lets a device
/// that restarts within a day keep its ticketed budget at the relay.
pub trait TicketStore: Send + Sync + fmt::Debug {
    /// The newest ticket for `machine` at the relay `relay`, if one is held.
    fn load(&self, machine: &MachineId, relay: &Host) -> Option<Ticket>;

    /// Keeps `ticket` for `machine` at `relay`, in place of an older one.
    fn save(&self, machine: &MachineId, relay: &Host, ticket: Ticket);
}

/// Tickets kept in memory, for as long as the process runs.
#[derive(Debug, Default)]
pub struct MemoryTickets {
    tickets: Mutex<HashMap<(MachineId, Host), Ticket>>,
}

impl MemoryTickets {
    /// An empty store.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
}

impl TicketStore for MemoryTickets {
    fn load(&self, machine: &MachineId, relay: &Host) -> Option<Ticket> {
        let tickets = self
            .tickets
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        tickets.get(&(*machine, relay.clone())).copied()
    }

    fn save(&self, machine: &MachineId, relay: &Host, ticket: Ticket) {
        let mut tickets = self
            .tickets
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let held = tickets.entry((*machine, relay.clone())).or_insert(ticket);
        if ticket.expires >= held.expires {
            *held = ticket;
        }
    }
}

#[cfg(test)]
mod tests {
    use opensecond_identity::{Scheme, Signature, TicketId, UnixMillis};

    use super::*;

    fn ticket(id: u8, expires: u64) -> Ticket {
        Ticket {
            id: TicketId::from_bytes([id; 16]),
            expires: UnixMillis::new(expires).unwrap(),
            signature: Signature::from_bytes(&[id; 64]),
        }
    }

    #[test]
    fn keeps_the_newest_ticket_per_machine_and_relay() {
        let store = MemoryTickets::new();
        let machine = opensecond_identity::SecretKey::from_bytes(&[4; 32]).machine_id();
        let relay = Host::normalize("relay.example", Scheme::Https).unwrap();
        let other = Host::normalize("other.example", Scheme::Https).unwrap();
        assert_eq!(store.load(&machine, &relay), None);
        store.save(&machine, &relay, ticket(1, 2_000));
        store.save(&machine, &relay, ticket(2, 1_000));
        assert_eq!(store.load(&machine, &relay), Some(ticket(1, 2_000)));
        store.save(&machine, &relay, ticket(3, 3_000));
        assert_eq!(store.load(&machine, &relay), Some(ticket(3, 3_000)));
        assert_eq!(store.load(&machine, &other), None);
    }
}
