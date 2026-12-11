//! The gateways' interface, in-process: lookups, presence, and the unlinks pushed to them.

use opensecond_identity::{AccountId, MachineId};
use opensecond_relay::directory::{GatewayDirectory as _, MachineStatus, Presence};
use serde_json::json;

use crate::support::{ACCOUNT, Harness, VECTOR_MACHINE, VECTOR_TIME, machine_id, vector_link};

#[tokio::test]
async fn a_gateway_looks_machines_up_in_one_batch() {
    let harness = Harness::start().await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.link(&token, &vector_link()).await.status, 200);
    let linked: MachineId = VECTOR_MACHINE.parse().unwrap();
    let stranger: MachineId = machine_id(9).parse().unwrap();
    let statuses = harness.gateway.lookup(&[stranger, linked]).await.unwrap();
    assert_eq!(
        statuses,
        [
            MachineStatus::NotLinked,
            MachineStatus::Linked {
                account: AccountId::new(ACCOUNT).unwrap()
            }
        ]
    );
    assert_eq!(harness.gateway.lookup(&[]).await.unwrap(), []);
}

#[tokio::test]
async fn presence_shows_in_the_accounts_list() {
    let harness = Harness::start().await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.link(&token, &vector_link()).await.status, 200);
    let id: MachineId = VECTOR_MACHINE.parse().unwrap();
    harness
        .gateway
        .report(
            &id,
            Presence::Up {
                held_by: "box-1".to_owned(),
            },
        )
        .await
        .unwrap();
    harness.clock.set(VECTOR_TIME + 60_000);
    let token = harness.session(ACCOUNT, &json!({}));
    let up = harness.list(&token).await.body["machines"][0].clone();
    assert_eq!(
        (up["connected"].clone(), up["lastSeen"].clone()),
        (json!(true), json!(VECTOR_TIME + 60_000))
    );
    harness.gateway.report(&id, Presence::Down).await.unwrap();
    harness.clock.set(VECTOR_TIME + 120_000);
    let token = harness.session(ACCOUNT, &json!({}));
    let down = harness.list(&token).await.body["machines"][0].clone();
    assert_eq!(
        (down["connected"].clone(), down["lastSeen"].clone()),
        (json!(false), json!(VECTOR_TIME + 60_000))
    );
}

#[tokio::test]
async fn a_box_that_starts_again_drops_the_uplinks_it_held() {
    let harness = Harness::start().await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.link(&token, &vector_link()).await.status, 200);
    let id: MachineId = VECTOR_MACHINE.parse().unwrap();
    harness
        .gateway
        .report(
            &id,
            Presence::Up {
                held_by: "box-1".to_owned(),
            },
        )
        .await
        .unwrap();
    // Another box starting changes nothing here.
    harness.gateway.started("box-2").await.unwrap();
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(
        harness.list(&token).await.body["machines"][0]["connected"],
        json!(true)
    );
    // The box that held it crashed and starts again.
    harness.clock.set(VECTOR_TIME + 30_000);
    harness.gateway.started("box-1").await.unwrap();
    let token = harness.session(ACCOUNT, &json!({}));
    let machine = harness.list(&token).await.body["machines"][0].clone();
    assert_eq!(
        (machine["connected"].clone(), machine["lastSeen"].clone()),
        (json!(false), json!(VECTOR_TIME + 30_000))
    );
}

#[tokio::test]
async fn the_gateways_authoriser_allows_linked_machines_and_hears_their_unlinks() {
    use opensecond_relay::gateway::{Authoriser as _, DirectoryAuthoriser, Verdict};

    let harness = Harness::start().await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.link(&token, &vector_link()).await.status, 200);
    let linked: MachineId = VECTOR_MACHINE.parse().unwrap();
    let authoriser = DirectoryAuthoriser::start(harness.gateway.clone(), "box-1".to_owned()).await;
    let mut revoked = authoriser.revoked();
    assert_eq!(
        authoriser.check(linked).await,
        Verdict::Allowed {
            account: Some(AccountId::new(ACCOUNT).unwrap())
        }
    );
    let stranger: MachineId = machine_id(9).parse().unwrap();
    assert_eq!(authoriser.check(stranger).await, Verdict::Refused);
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.delete(&token, VECTOR_MACHINE).await.status, 204);
    let heard = tokio::time::timeout(std::time::Duration::from_secs(2), revoked.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(heard, linked);
    assert_eq!(authoriser.recheck(vec![linked]).await, [linked]);
}

#[tokio::test]
async fn a_gateway_in_another_process_reaches_the_directory_over_its_private_interface() {
    use opensecond_relay::internal::{RemoteDirectory, router};

    let harness = Harness::start().await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.link(&token, &vector_link()).await.status, 200);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let interface = router(harness.gateway.clone());
    tokio::spawn(async move { axum::serve(listener, interface).await });
    let remote = RemoteDirectory::connect(format!("http://{address}").parse().unwrap()).unwrap();
    let mut unlinked = remote.unlinked();
    let linked: MachineId = VECTOR_MACHINE.parse().unwrap();
    let stranger: MachineId = machine_id(9).parse().unwrap();
    assert_eq!(
        remote.lookup(&[stranger, linked]).await.unwrap(),
        [
            MachineStatus::NotLinked,
            MachineStatus::Linked {
                account: AccountId::new(ACCOUNT).unwrap()
            }
        ]
    );
    remote.started("box-1").await.unwrap();
    remote
        .report(
            &linked,
            Presence::Up {
                held_by: "box-1".to_owned(),
            },
        )
        .await
        .unwrap();
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(
        harness.list(&token).await.body["machines"][0]["connected"],
        json!(true)
    );
    // The unlink stream is dialled in the background: give it a moment to be up.
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let token = harness.session(ACCOUNT, &json!({}));
    assert_eq!(harness.delete(&token, VECTOR_MACHINE).await.status, 204);
    let heard = tokio::time::timeout(std::time::Duration::from_secs(3), unlinked.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(heard, linked);
}
