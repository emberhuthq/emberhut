//! Sessions end to end, device against machine.

use opensecond_identity::{
    Host, MachineId, Role, Scheme, SecretKey, Signature, TicketId, UnixMillis,
};

use crate::{
    AcceptKind, CloseCode, Decision, Device, DeviceConfig, DeviceError, DeviceEvent, EARLY_DATA,
    Machine, MachineConfig, MachineError, MachineEvent, StaticKey, Ticket,
};

pub(crate) const NOW: u64 = 1_795_561_073_000;

pub(crate) fn now() -> UnixMillis {
    UnixMillis::new(NOW).unwrap()
}

pub(crate) fn machine_identity() -> SecretKey {
    SecretKey::from_bytes(&[1; 32])
}

pub(crate) fn device_identity() -> SecretKey {
    SecretKey::from_bytes(&[2; 32])
}

fn host(name: &str) -> Host {
    Host::normalize(name, Scheme::Https).unwrap()
}

struct Pair {
    device: Device,
    machine: Machine,
}

fn machine_config(identity: &SecretKey, machine: MachineId, relay: &str) -> MachineConfig {
    MachineConfig {
        static_key: StaticKey::generate(identity, Role::Machine, now()).unwrap(),
        machine,
        relay_host: host(relay),
        speaks: vec![1],
    }
}

fn device_config(relay: &str) -> DeviceConfig {
    DeviceConfig {
        static_key: StaticKey::generate(&device_identity(), Role::Device, now()).unwrap(),
        machine: machine_identity().machine_id(),
        relay_host: host(relay),
        pinned: Some(machine_identity().public_key()),
        version: 1,
    }
}

fn pair() -> Pair {
    Pair {
        device: Device::new(device_config("relay.example"), now()).unwrap(),
        machine: Machine::new(machine_config(
            &machine_identity(),
            machine_identity().machine_id(),
            "relay.example",
        )),
    }
}

impl Pair {
    fn deliver_to_machine(&mut self) -> Result<(), MachineError> {
        let bytes = self.device.take_output();
        self.machine.receive(&bytes, now())
    }

    fn deliver_to_device(&mut self) -> Result<(), crate::DeviceFailure> {
        let bytes = self.machine.take_output();
        self.device.receive(&bytes, now())
    }

    /// Runs the handshake to the machine's decision.
    fn handshake(&mut self) -> [u8; 32] {
        self.deliver_to_machine().unwrap();
        self.deliver_to_device().unwrap();
        self.deliver_to_machine().unwrap();
        let Some(MachineEvent::Hello {
            device,
            handshake_hash,
        }) = self.machine.poll_event()
        else {
            panic!("a hello");
        };
        assert_eq!(device, device_identity().public_key());
        assert_eq!(self.device.handshake_hash(), Some(handshake_hash));
        handshake_hash
    }
}

fn ticket() -> Ticket {
    Ticket {
        id: TicketId::from_bytes([5; 16]),
        expires: now(),
        signature: Signature::from_bytes(&[6; 64]),
    }
}

#[test]
fn a_device_session_carries_data_pings_rekeys_and_a_close() {
    let mut pair = pair();
    pair.handshake();
    pair.machine
        .decide(Decision::Accept {
            kind: AcceptKind::Device,
            ticket: Some(ticket()),
        })
        .unwrap();
    pair.deliver_to_device().unwrap();
    assert_eq!(
        pair.device.poll_event(),
        Some(DeviceEvent::Accepted {
            kind: AcceptKind::Device,
            ticket: Some(ticket())
        })
    );
    pair.device.send(&vec![7; 40_000]).unwrap();
    pair.device.ping([9; 8]).unwrap();
    pair.deliver_to_machine().unwrap();
    let mut received = Vec::new();
    while let Some(event) = pair.machine.poll_event() {
        match event {
            MachineEvent::Data(bytes) => received.extend(bytes),
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(received, vec![7; 40_000]);
    pair.deliver_to_device().unwrap();
    assert_eq!(pair.device.poll_event(), Some(DeviceEvent::Pong([9; 8])));
    // An hour later, the device rekeys before its next record, and both sides go on.
    let later = UnixMillis::new(NOW + 3_600_000).unwrap();
    pair.device.tick(later).unwrap();
    pair.device.send(b"after").unwrap();
    pair.deliver_to_machine().unwrap();
    assert_eq!(
        pair.machine.poll_event(),
        Some(MachineEvent::Data(b"after".to_vec()))
    );
    pair.machine.send(b"answer").unwrap();
    pair.machine.close(CloseCode::SignedOut, "signed out");
    pair.deliver_to_device().unwrap();
    assert_eq!(
        pair.device.poll_event(),
        Some(DeviceEvent::Data(b"answer".to_vec()))
    );
    let Some(DeviceEvent::Closed(close)) = pair.device.poll_event() else {
        panic!("a close");
    };
    assert_eq!(close.code, CloseCode::SignedOut);
    assert!(pair.device.is_closed());
    assert_eq!(pair.device.end_of_stream(), Ok(()));
}

#[test]
fn early_data_waits_for_a_device_session_and_is_bounded() {
    let mut pair = pair();
    pair.device.send(&vec![1; 30_000]).unwrap();
    pair.deliver_to_machine().unwrap();
    pair.deliver_to_device().unwrap();
    let early = pair.device.take_output();
    // Message 3 (2 + 170 bytes), and at most 8,192 bytes of frames after it.
    assert!(early.len() <= 172 + EARLY_DATA, "{}", early.len());
    pair.machine.receive(&early, now()).unwrap();
    assert!(matches!(
        pair.machine.poll_event(),
        Some(MachineEvent::Hello { .. })
    ));
    assert_eq!(pair.machine.poll_event(), None, "early data is held unread");
    pair.machine
        .decide(Decision::Accept {
            kind: AcceptKind::Device,
            ticket: None,
        })
        .unwrap();
    pair.deliver_to_device().unwrap();
    pair.deliver_to_machine().unwrap();
    let mut received = 0;
    while let Some(MachineEvent::Data(bytes)) = pair.machine.poll_event() {
        received += bytes.len();
    }
    assert_eq!(received, 30_000, "the rest follows accept, in order");
}

#[test]
fn a_pairing_session_drops_early_data_on_both_sides() {
    let mut pair = pair();
    pair.device.send(b"GET /api/state").unwrap();
    pair.handshake();
    pair.machine
        .decide(Decision::Accept {
            kind: AcceptKind::Pairing,
            ticket: None,
        })
        .unwrap();
    assert_eq!(pair.machine.poll_event(), None);
    pair.deliver_to_device().unwrap();
    assert!(matches!(
        pair.device.poll_event(),
        Some(DeviceEvent::Accepted {
            kind: AcceptKind::Pairing,
            ..
        })
    ));
    pair.device.send(b"POST start").unwrap();
    pair.deliver_to_machine().unwrap();
    assert_eq!(
        pair.machine.poll_event(),
        Some(MachineEvent::Data(b"POST start".to_vec()))
    );
    pair.machine.paired();
    assert_eq!(pair.machine.open_kind(), Some(AcceptKind::Device));
}

#[test]
fn a_refusal_in_place_of_accept_is_the_machines_close() {
    let mut pair = pair();
    pair.handshake();
    pair.machine
        .decide(Decision::Refuse(CloseCode::Busy))
        .unwrap();
    assert!(pair.machine.is_closed());
    pair.deliver_to_device().unwrap();
    let Some(DeviceEvent::Closed(close)) = pair.device.poll_event() else {
        panic!("a close");
    };
    assert_eq!(close.code, CloseCode::Busy);
}

#[test]
fn another_relay_domain_in_the_prologue_fails_the_handshake() {
    let mut pair = pair();
    pair.machine = Machine::new(machine_config(
        &machine_identity(),
        machine_identity().machine_id(),
        "other.example",
    ));
    pair.deliver_to_machine().unwrap();
    let failure = pair.deliver_to_device().unwrap_err();
    assert_eq!(failure.error, DeviceError::Handshake);
    assert!(!failure.close_queued);
}

#[test]
fn a_key_that_isnt_pinned_or_doesnt_give_the_id_is_refused() {
    let other = SecretKey::from_bytes(&[9; 32]);
    // A party that knows the id and the relay, with its own identity key.
    let mut pair = pair();
    pair.machine = Machine::new(machine_config(
        &other,
        machine_identity().machine_id(),
        "relay.example",
    ));
    pair.deliver_to_machine().unwrap();
    assert_eq!(
        pair.deliver_to_device().unwrap_err().error,
        DeviceError::MachineKey
    );
    // A device that hasn't paired, connecting to that party's own id but pinning nothing,
    // still checks the id.
    let mut config = device_config("relay.example");
    config.pinned = None;
    let mut device = Device::new(config, now()).unwrap();
    let mut machine = Machine::new(machine_config(
        &other,
        machine_identity().machine_id(),
        "relay.example",
    ));
    machine.receive(&device.take_output(), now()).unwrap();
    assert_eq!(
        device
            .receive(&machine.take_output(), now())
            .unwrap_err()
            .error,
        DeviceError::MachineKey
    );
}

#[test]
fn a_stale_static_statement_fails_as_a_clock() {
    let mut config = machine_config(
        &machine_identity(),
        machine_identity().machine_id(),
        "relay.example",
    );
    config.static_key = StaticKey::from_secret(
        &machine_identity(),
        Role::Machine,
        [4; 32],
        UnixMillis::new(NOW - 25 * 3_600_000).unwrap(),
    );
    let mut pair = pair();
    pair.machine = Machine::new(config);
    pair.deliver_to_machine().unwrap();
    assert_eq!(
        pair.deliver_to_device().unwrap_err().error,
        DeviceError::Statement { clock: true }
    );
}

#[test]
fn a_device_statement_that_fails_gets_close_with_statement() {
    let mut config = device_config("relay.example");
    config.static_key = StaticKey::from_secret(
        &device_identity(),
        Role::Device,
        [4; 32],
        UnixMillis::new(NOW + 73 * 3_600_000).unwrap(),
    );
    let mut pair = pair();
    pair.device = Device::new(config, now()).unwrap();
    pair.deliver_to_machine().unwrap();
    pair.deliver_to_device().unwrap();
    assert_eq!(pair.deliver_to_machine(), Err(MachineError::Statement));
    pair.deliver_to_device().unwrap();
    let Some(DeviceEvent::Closed(close)) = pair.device.poll_event() else {
        panic!("a close");
    };
    assert_eq!(close.code, CloseCode::Statement);
}

#[test]
fn an_unknown_version_is_declined_with_the_versions_spoken() {
    let mut config = device_config("relay.example");
    config.version = 2;
    let mut pair = pair();
    pair.device = Device::new(config, now()).unwrap();
    pair.deliver_to_machine().unwrap();
    assert_eq!(pair.machine.poll_event(), Some(MachineEvent::Declined));
    pair.deliver_to_device().unwrap();
    assert_eq!(
        pair.device.poll_event(),
        Some(DeviceEvent::Refused { versions: vec![1] })
    );
}

#[test]
fn a_message_1_of_another_length_or_a_low_order_e_is_cut() {
    let mut machine = Machine::new(machine_config(
        &machine_identity(),
        machine_identity().machine_id(),
        "relay.example",
    ));
    let mut bytes = b"embh\x01\x00\x21".to_vec();
    bytes.extend([1; 33]);
    assert_eq!(machine.receive(&bytes, now()), Err(MachineError::Cut));
    let mut machine = Machine::new(machine_config(
        &machine_identity(),
        machine_identity().machine_id(),
        "relay.example",
    ));
    let mut low = b"embh\x01\x00\x20".to_vec();
    low.extend([0; 32]);
    assert_eq!(machine.receive(&low, now()), Err(MachineError::Cut));
    let mut machine = Machine::new(machine_config(
        &machine_identity(),
        machine_identity().machine_id(),
        "relay.example",
    ));
    assert_eq!(
        machine.receive(b"HTTP/", now()),
        Err(MachineError::Cut),
        "plain HTTP gets nothing"
    );
    assert_eq!(machine.take_output(), Vec::<u8>::new());
}

#[test]
fn a_stream_that_ends_says_how_far_it_got() {
    let mut pair = pair();
    pair.deliver_to_machine().unwrap();
    assert_eq!(pair.device.end_of_stream(), Err(DeviceError::Refused));
    let mut pair = self::pair();
    pair.handshake();
    pair.machine
        .decide(Decision::Accept {
            kind: AcceptKind::Device,
            ticket: None,
        })
        .unwrap();
    pair.deliver_to_device().unwrap();
    assert_eq!(pair.device.end_of_stream(), Err(DeviceError::Cut));
}

#[test]
fn a_changed_record_cuts_the_session() {
    let mut pair = pair();
    pair.handshake();
    pair.machine
        .decide(Decision::Accept {
            kind: AcceptKind::Device,
            ticket: None,
        })
        .unwrap();
    pair.deliver_to_device().unwrap();
    pair.device.send(b"hello").unwrap();
    let mut bytes = pair.device.take_output();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    assert_eq!(pair.machine.receive(&bytes, now()), Err(MachineError::Cut));
    assert!(
        pair.machine.take_output().is_empty(),
        "no record after a cut"
    );
}
