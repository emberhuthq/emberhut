//! The machine's connection: the handshake, its close codes, one connection per id, drain and
//! revocation.

use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use opensecond_api::relay::{Control, Hello};
use opensecond_relay::sim::{self, Handshake};
use tokio_tungstenite::tungstenite::Message;

use crate::support::{DOMAIN, Harness, eventually, key};

#[tokio::test]
async fn an_allowed_machine_is_welcomed_with_its_route_and_limits() {
    let harness = Harness::start(&[1]).await;
    let machine = harness.machine(1).await;
    let id = key(1).machine_id();
    assert_eq!(
        machine.welcome.url,
        format!("wss://{DOMAIN}/v1/sealed/{id}")
    );
    assert_eq!(machine.welcome.limits.streams, 256);
    assert_eq!(machine.welcome.limits.window, 262_144);
    assert_eq!(machine.welcome.ping, 20);
    assert!(eventually(Duration::from_secs(1), || harness.gateway.connected() == 1).await);
}

#[tokio::test]
async fn a_machine_off_the_list_is_refused_with_4403() {
    let harness = Harness::start(&[1]).await;
    let Handshake::Closed(code, reason) = harness.dial(2).await else {
        panic!("welcomed")
    };
    assert_eq!((code, reason.as_str()), (4403, "reason=not-allowed"));
}

#[tokio::test]
async fn a_signature_for_another_relay_is_refused_with_4401() {
    let harness = Harness::start(&[1]).await;
    let other = "other.example".parse().unwrap();
    let answer = sim::dial(
        &harness.url("/v1/uplink"),
        &other,
        &key(1),
        "Main computer",
        None,
    )
    .await
    .unwrap();
    let Handshake::Closed(code, _) = answer else {
        panic!("welcomed")
    };
    assert_eq!(code, 4401);
}

#[tokio::test]
async fn no_auth_within_the_deadline_is_4410_timeout() {
    let harness = Harness::start(&[1]).await;
    let mut socket = sim::open(&harness.url("/v1/uplink"), None).await.unwrap();
    let hello = socket.next().await.unwrap().unwrap();
    let Message::Text(text) = hello else {
        panic!("not text")
    };
    let Ok(Control::Hello(Hello { version: 1, .. })) = serde_json::from_str(text.as_str()) else {
        panic!("not hello: {text}")
    };
    let received = sim::receive(&mut socket, Duration::from_secs(2)).await;
    assert_eq!(
        received,
        Some(sim::Received::Closed(4410, "reason=timeout".to_owned()))
    );
}

#[tokio::test]
async fn something_other_than_auth_is_4400() {
    let harness = Harness::start(&[1]).await;
    let mut socket = sim::open(&harness.url("/v1/uplink"), None).await.unwrap();
    let _hello = socket.next().await;
    socket
        .send(Message::text(
            r#"{"type":"mark","stream":1,"kind":"device"}"#,
        ))
        .await
        .unwrap();
    let received = sim::receive(&mut socket, Duration::from_secs(2)).await;
    assert_eq!(
        received,
        Some(sim::Received::Closed(
            4400,
            "reason=bad-handshake".to_owned()
        ))
    );
}

#[tokio::test]
async fn a_newer_connection_replaces_the_older_with_4409() {
    let harness = Harness::start(&[1]).await;
    let mut first = harness.machine(1).await;
    let _second = harness.machine(1).await;
    let code = tokio::time::timeout(Duration::from_secs(3), first.closed())
        .await
        .unwrap();
    assert_eq!(code, Some(4409));
    assert_eq!(harness.gateway.connected(), 1);
}

#[tokio::test]
async fn too_many_uplinks_a_minute_get_4429_with_retry() {
    let harness = Harness::start(&[1]).await;
    for _ in 0..6 {
        let _ = harness.machine(1).await;
    }
    let Handshake::Closed(code, reason) = harness.dial(1).await else {
        panic!("welcomed")
    };
    assert_eq!(code, 4429);
    assert!(reason.starts_with("reason=limit;retry="), "{reason}");
}

#[tokio::test]
async fn taking_a_machine_off_the_list_closes_its_uplink_with_4403() {
    let harness = Harness::start(&[1, 2]).await;
    let mut machine = harness.machine(1).await;
    std::fs::write(&harness.allow_list, format!("{}\n", key(2).machine_id())).unwrap();
    let code = tokio::time::timeout(Duration::from_secs(12), machine.closed())
        .await
        .unwrap();
    assert_eq!(code, Some(4403));
}

#[tokio::test]
async fn a_handover_drains_machines_then_closes_with_moving() {
    let harness = Harness::start(&[1]).await;
    let mut machine = harness.machine(1).await;
    let gateway = harness.gateway.clone();
    let handing = tokio::spawn(async move { gateway.hand_over(Duration::from_millis(500)).await });
    let drain = tokio::time::timeout(Duration::from_secs(2), machine.control.recv())
        .await
        .unwrap();
    assert!(matches!(drain, Some(Control::Drain(drain)) if drain.within == 1));
    let code = tokio::time::timeout(Duration::from_secs(5), machine.closed())
        .await
        .unwrap();
    assert_eq!(code, Some(4001));
    handing.await.unwrap();
    assert_eq!(harness.gateway.metrics().uplink_closes("drain"), 1);
}
