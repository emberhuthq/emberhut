//! Device connections: the opaque pipe, marks, tickets, limits and the relay's own answers.

use std::time::Duration;

use futures_util::SinkExt as _;
use futures_util::io::{AsyncReadExt as _, AsyncWriteExt as _};
use opensecond_relay::gateway::wire::{MarkKind, TicketId};
use opensecond_relay::sim::{self, Received};
use tokio_tungstenite::tungstenite::Message;

use crate::support::{Harness, eventually, key, ticket, ticket_message};

const WAIT: Duration = Duration::from_secs(3);

#[tokio::test]
async fn bytes_cross_both_ways_untouched_and_an_end_closes_with_1000() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device
        .send(Message::binary(b"hello machine".to_vec()))
        .await
        .unwrap();
    let mut stream = tokio::time::timeout(WAIT, machine.streams.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stream.id().val() % 2, 1, "the relay is the yamux client");
    let mut got = [0; 13];
    stream.read_exact(&mut got).await.unwrap();
    assert_eq!(&got, b"hello machine");
    machine.mark(stream.id().val(), MarkKind::Device).await;
    // A big answer arrives whole, cut into messages of at most 16 KiB.
    let answer: Vec<u8> = (0..100_000_u32).map(|n| (n % 251) as u8).collect();
    stream.write_all(&answer).await.unwrap();
    let mut received = Vec::new();
    while received.len() < answer.len() {
        match sim::receive(&mut device, WAIT).await {
            Some(Received::Bytes(bytes)) => {
                assert!(bytes.len() <= 16 * 1024);
                received.extend(bytes);
            }
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(received, answer);
    stream.close().await.unwrap();
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(1000, String::new()))
    );
    let metrics = harness.gateway.metrics().clone();
    assert!(eventually(WAIT, || metrics.device_closes("1000") == 1).await);
}

#[tokio::test]
async fn a_machine_that_resets_the_stream_gives_4499() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    let stream = tokio::time::timeout(WAIT, machine.streams.recv())
        .await
        .unwrap()
        .unwrap();
    // Dropped without a close: yamux resets it.
    drop(stream);
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4499, "reason=reset".to_owned()))
    );
}

#[tokio::test]
async fn an_unmarked_connection_is_closed_after_its_window() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    let _stream = machine.streams.recv().await.unwrap();
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4410, "reason=timeout".to_owned()))
    );
}

#[tokio::test]
async fn more_than_16_kib_before_the_mark_is_4413() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(vec![7; 10_000])).await.unwrap();
    let mut stream = machine.streams.recv().await.unwrap();
    let mut sink = vec![0; 10_000];
    stream.read_exact(&mut sink).await.unwrap();
    device.send(Message::binary(vec![7; 10_000])).await.unwrap();
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4413, "reason=too-large".to_owned()))
    );
}

#[tokio::test]
async fn a_machine_that_isnt_connected_is_4503_offline() {
    let harness = Harness::start(&[1]).await;
    let mut device = harness.device(&key(1).machine_id()).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4503, "reason=offline".to_owned()))
    );
}

#[tokio::test]
async fn a_text_message_after_the_first_is_4400() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    let _stream = machine.streams.recv().await.unwrap();
    device.send(Message::text("{}")).await.unwrap();
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4400, "reason=bad-request".to_owned()))
    );
}

#[tokio::test]
async fn no_first_message_within_the_deadline_is_4410() {
    let harness = Harness::start(&[1]).await;
    let machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4410, "reason=timeout".to_owned()))
    );
}

#[tokio::test]
async fn an_address_gets_two_connections_without_a_ticket_and_a_ticket_more() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut held = Vec::new();
    for _ in 0..2 {
        let mut device = harness.device(&machine.id).await;
        device.send(Message::binary(b"x".to_vec())).await.unwrap();
        held.push((device, machine.streams.recv().await.unwrap()));
    }
    let mut third = harness.device(&machine.id).await;
    third.send(Message::binary(b"x".to_vec())).await.unwrap();
    assert_eq!(
        sim::receive(&mut third, WAIT).await,
        Some(Received::Closed(4429, "reason=limit;retry=1".to_owned()))
    );
    // A ticket counts on its own budget: the ticket message never reaches the machine.
    let mut ticketed = harness.device(&machine.id).await;
    ticketed
        .send(Message::text(ticket_message(&ticket(1, [5; 16]))))
        .await
        .unwrap();
    ticketed
        .send(Message::binary(b"after".to_vec()))
        .await
        .unwrap();
    let mut stream = tokio::time::timeout(WAIT, machine.streams.recv())
        .await
        .unwrap()
        .unwrap();
    let mut got = [0; 5];
    stream.read_exact(&mut got).await.unwrap();
    assert_eq!(&got, b"after");
}

#[tokio::test]
async fn a_retired_ticket_counts_as_none() {
    let harness = Harness::with(&[1], |config| config.limits.unticketed_per_address = 0).await;
    let mut machine = harness.machine(1).await;
    machine.retire(vec![TicketId::from_bytes([6; 16])]).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let mut retired = harness.device(&machine.id).await;
    retired
        .send(Message::text(ticket_message(&ticket(1, [6; 16]))))
        .await
        .unwrap();
    assert_eq!(
        sim::receive(&mut retired, WAIT).await,
        Some(Received::Closed(4429, "reason=limit;retry=1".to_owned()))
    );
    let mut live = harness.device(&machine.id).await;
    live.send(Message::text(ticket_message(&ticket(1, [7; 16]))))
        .await
        .unwrap();
    // yamux opens a stream towards the machine with its first bytes.
    live.send(Message::binary(b"x".to_vec())).await.unwrap();
    assert!(
        tokio::time::timeout(WAIT, machine.streams.recv())
            .await
            .unwrap()
            .is_some()
    );
    // A ticket signed by another key is no ticket.
    let mut forged = harness.device(&machine.id).await;
    let mut wrong = ticket(2, [8; 16]);
    wrong.expires = ticket(1, [8; 16]).expires;
    forged
        .send(Message::text(ticket_message(&wrong)))
        .await
        .unwrap();
    assert!(matches!(
        sim::receive(&mut forged, WAIT).await,
        Some(Received::Closed(4429, _))
    ));
}

#[tokio::test]
async fn a_connection_that_ends_unmarked_retires_its_ticket() {
    let harness = Harness::with(&[1], |config| config.limits.unticketed_per_address = 0).await;
    let mut machine = harness.machine(1).await;
    let shown = ticket(1, [9; 16]);
    let mut first = harness.device(&machine.id).await;
    first
        .send(Message::text(ticket_message(&shown)))
        .await
        .unwrap();
    first.send(Message::binary(b"x".to_vec())).await.unwrap();
    let _stream = tokio::time::timeout(WAIT, machine.streams.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(matches!(
        sim::receive(&mut first, WAIT).await,
        Some(Received::Closed(4410, _))
    ));
    let mut again = harness.device(&machine.id).await;
    again
        .send(Message::text(ticket_message(&shown)))
        .await
        .unwrap();
    assert!(matches!(
        sim::receive(&mut again, WAIT).await,
        Some(Received::Closed(4429, _))
    ));
}

#[tokio::test]
async fn a_pairing_mark_lifts_the_byte_cap_until_its_life_ends() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    let mut stream = machine.streams.recv().await.unwrap();
    machine.mark(stream.id().val(), MarkKind::Pairing).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    stream.write_all(&vec![1; 40_000]).await.unwrap();
    let mut received = 0;
    while received < 40_000 {
        match sim::receive(&mut device, WAIT).await {
            Some(Received::Bytes(bytes)) => received += bytes.len(),
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4410, "reason=timeout".to_owned()))
    );
}

#[tokio::test]
async fn a_handover_sends_devices_drain_then_moving() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let mut device = harness.device(&machine.id).await;
    device.send(Message::binary(b"x".to_vec())).await.unwrap();
    let stream = machine.streams.recv().await.unwrap();
    machine.mark(stream.id().val(), MarkKind::Device).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let gateway = harness.gateway.clone();
    tokio::spawn(async move { gateway.hand_over(Duration::from_millis(500)).await });
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Text(r#"{"type":"drain","within":1}"#.to_owned()))
    );
    assert_eq!(
        sim::receive(&mut device, WAIT).await,
        Some(Received::Closed(4001, "reason=moving".to_owned()))
    );
    drop(stream);
}

#[tokio::test]
async fn refusals_before_the_upgrade_are_plain_http_with_the_relay_header() {
    let harness = Harness::start(&[1]).await;
    let bad_id = harness
        .raw("GET /v1/sealed/NOT-AN-ID HTTP/1.1\r\nhost: relay.example\r\n\r\n")
        .await;
    assert!(bad_id.starts_with("HTTP/1.1 404"), "{bad_id}");
    assert!(
        bad_id.contains("opensecond-relay-error: unknown-path"),
        "{bad_id}"
    );
    let id = key(1).machine_id();
    let plain = harness
        .raw(&format!(
            "GET /v1/sealed/{id} HTTP/1.1\r\nhost: relay.example\r\n\r\n"
        ))
        .await;
    assert!(plain.starts_with("HTTP/1.1 426"), "{plain}");
    assert!(
        plain.contains("opensecond-relay-error: upgrade-required"),
        "{plain}"
    );
    let big = "a".repeat(9 * 1024);
    let large = harness
        .raw(&format!(
            "GET /v1/sealed/{id} HTTP/1.1\r\nhost: relay.example\r\nx-big: {big}\r\n\r\n"
        ))
        .await;
    assert!(large.starts_with("HTTP/1.1 431"), "{large}");
    let elsewhere = harness
        .raw("GET / HTTP/1.1\r\nhost: relay.example\r\n\r\n")
        .await;
    assert!(elsewhere.starts_with("HTTP/1.1 404"), "{elsewhere}");
    // No extension is ever agreed: permessage-deflate is refused by leaving it out.
    let upgrade = harness
        .raw(&format!(
            "GET /v1/sealed/{id} HTTP/1.1\r\nhost: relay.example\r\nconnection: Upgrade\r\n\
             upgrade: websocket\r\nsec-websocket-version: 13\r\n\
             sec-websocket-key: {key}\r\n\
             sec-websocket-extensions: permessage-deflate\r\n\r\n",
            key = websocket_key()
        ))
        .await;
    assert!(upgrade.starts_with("HTTP/1.1 101"), "{upgrade}");
    assert!(
        !upgrade
            .to_ascii_lowercase()
            .contains("sec-websocket-extensions"),
        "{upgrade}"
    );
}

#[tokio::test]
async fn an_address_over_its_failed_handshakes_is_refused_before_the_upgrade() {
    let harness = Harness::with(&[1], |config| {
        config.failed_per_address = opensecond_relay::gateway::Rate::per_minute(1, 2);
    })
    .await;
    let machine = harness.machine(1).await;
    for _ in 0..2 {
        let mut device = harness.device(&machine.id).await;
        assert!(matches!(
            sim::receive(&mut device, WAIT).await,
            Some(Received::Closed(4410, _))
        ));
    }
    let id = machine.id;
    let refused = harness
        .raw(&format!(
            "GET /v1/sealed/{id} HTTP/1.1\r\nhost: relay.example\r\nconnection: Upgrade\r\n\
             upgrade: websocket\r\nsec-websocket-version: 13\r\n\
             sec-websocket-key: {key}\r\n\r\n",
            key = websocket_key()
        ))
        .await;
    assert!(refused.starts_with("HTTP/1.1 429"), "{refused}");
    assert!(refused.contains("retry-after:"), "{refused}");
}

/// A `Sec-WebSocket-Key`: 16 bytes in base64.
fn websocket_key() -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode([7_u8; 16])
}
