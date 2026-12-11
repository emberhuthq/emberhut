//! `opensecond-relay serve` as a whole: `--role gateway` with an allow list, and a planned
//! restart that hands the listening socket to a `--takeover` process.

use std::time::Duration;

use clap::Parser as _;
use opensecond_relay::cli::{Cli, Command, ServeArgs};
use opensecond_relay::sim::{self, Handshake};

use crate::support::{DOMAIN, key};

#[expect(
    clippy::unwrap_used,
    reason = "a test helper: the arguments are the test's own"
)]
fn args(extra: &[&str]) -> ServeArgs {
    let mut all = vec![
        "opensecond-relay",
        "serve",
        "--role",
        "gateway",
        "--domain",
        DOMAIN,
    ];
    all.extend_from_slice(extra);
    let Command::Serve(serve) = Cli::try_parse_from(all).unwrap().command;
    serve
}

#[cfg(unix)]
#[tokio::test]
async fn a_gateway_hands_its_socket_to_the_next_process_without_dropping_machines() {
    let dir = tempfile::tempdir().unwrap();
    let machines = dir.path().join("machines");
    std::fs::write(&machines, format!("{}\n", key(1).machine_id())).unwrap();
    let handover = dir.path().join("handover.sock");
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let listen = format!("127.0.0.1:{port}");
    let common = [
        "--machines",
        machines.to_str().unwrap(),
        "--listen",
        &listen,
        "--handover-socket",
        handover.to_str().unwrap(),
    ];
    let old = tokio::spawn(opensecond_relay::serve(
        args(&common),
        std::future::pending(),
    ));
    let url = format!("ws://{listen}/v1/uplink");
    let domain: opensecond_identity::RelayDomain = DOMAIN.parse().unwrap();
    let machine_key = key(1);
    let dial = || sim::dial(&url, &domain, &machine_key, "Main computer", None);
    let mut first = None;
    for _ in 0..50 {
        if let Ok(Handshake::Welcome(machine)) = dial().await {
            first = Some(machine);
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let mut first = first.expect("the old process welcomes the machine");

    let mut takeover = common.to_vec();
    takeover.push("--takeover");
    let new = tokio::spawn(opensecond_relay::serve(
        args(&takeover),
        std::future::pending(),
    ));
    // The old process tells the machine to move.
    let drain = tokio::time::timeout(Duration::from_secs(5), first.control.recv())
        .await
        .unwrap();
    assert!(
        matches!(drain, Some(opensecond_api::relay::Control::Drain(drain)) if drain.within == 10)
    );
    // The machine moves: the same address now reaches the new process.
    let Ok(Handshake::Welcome(_second)) = dial().await else {
        panic!("the new process doesn't welcome the machine")
    };
    first.close().await;
    // With nothing left, the old process stops.
    let stopped = tokio::time::timeout(Duration::from_secs(10), old).await;
    assert!(matches!(stopped, Ok(Ok(Ok(())))), "{stopped:?}");
    assert!(!new.is_finished());
    new.abort();
}

#[tokio::test]
async fn settings_that_dont_fit_the_role_stop_the_start() {
    let refused = opensecond_relay::serve(args(&[]), std::future::pending()).await;
    assert!(
        refused
            .unwrap_err()
            .to_string()
            .contains("OPENSECOND_RELAY_MACHINES"),
        "a gateway needs an authoriser"
    );
    let public_metrics = args(&["--machines", "/dev/null", "--metrics", "0.0.0.0:9100"]);
    let refused = opensecond_relay::serve(public_metrics, std::future::pending()).await;
    assert!(
        refused
            .unwrap_err()
            .to_string()
            .contains("OPENSECOND_RELAY_METRICS")
    );
}

#[tokio::test]
async fn takeover_with_nothing_to_take_binds_the_socket_itself() {
    let dir = tempfile::tempdir().unwrap();
    let machines = dir.path().join("machines");
    std::fs::write(&machines, format!("{}\n", key(1).machine_id())).unwrap();
    let handover = dir.path().join("handover.sock");
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let listen = format!("127.0.0.1:{port}");
    let first = args(&[
        "--machines",
        machines.to_str().unwrap(),
        "--listen",
        &listen,
        "--handover-socket",
        handover.to_str().unwrap(),
        "--takeover",
    ]);
    let serving = tokio::spawn(opensecond_relay::serve(first, std::future::pending()));
    let domain: opensecond_identity::RelayDomain = DOMAIN.parse().unwrap();
    let url = format!("ws://{listen}/v1/uplink");
    let mut welcomed = false;
    for _ in 0..50 {
        if let Ok(Handshake::Welcome(_)) =
            sim::dial(&url, &domain, &key(1), "Main computer", None).await
        {
            welcomed = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(welcomed);
    serving.abort();
}
