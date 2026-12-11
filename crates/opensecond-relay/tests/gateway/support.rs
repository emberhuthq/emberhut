//! The harness: a gateway with an allow list and short timings, served over plain HTTP on
//! loopback, and simulated machines and devices to drive it.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "test helpers: a failure here fails the test that called them"
)]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use opensecond_api::relay::{DeviceControl, Ticket};
use opensecond_identity::TicketId;
use opensecond_identity::{MachineId, SecretKey, UnixMillis};
use opensecond_relay::gateway::{AllowList, Gateway, GatewayConfig, Metrics, Timings};
use opensecond_relay::server::{ClientHeader, Front, ProxySettings};
use opensecond_relay::sim::{self, Handshake, SimMachine, Socket};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

/// The relay domain the harness serves.
pub(crate) const DOMAIN: &str = "relay.example";

/// Timings short enough for tests.
pub(crate) fn timings() -> Timings {
    Timings {
        handshake: Duration::from_millis(400),
        mark: Duration::from_millis(600),
        pairing: Duration::from_millis(900),
        drain_within: Duration::from_secs(1),
        recheck: Duration::from_millis(300),
        ..Timings::default()
    }
}

/// A machine key, from a seed.
pub(crate) fn key(seed: u8) -> SecretKey {
    SecretKey::from_bytes(&[seed; 32])
}

/// A gateway served on loopback.
pub(crate) struct Harness {
    pub(crate) gateway: Arc<Gateway>,
    pub(crate) address: std::net::SocketAddr,
    pub(crate) allow_list: PathBuf,
    _dir: TempDir,
}

impl Harness {
    /// A gateway that allows the machines of `seeds`.
    pub(crate) async fn start(seeds: &[u8]) -> Self {
        Self::with(seeds, |_| {}).await
    }

    /// The same, with the config changed by `adjust`.
    pub(crate) async fn with(seeds: &[u8], adjust: impl FnOnce(&mut GatewayConfig)) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let allow_list = dir.path().join("machines");
        let ids: String = seeds.iter().fold(String::new(), |mut ids, seed| {
            ids.push_str(&key(*seed).machine_id().to_string());
            ids.push('\n');
            ids
        });
        std::fs::write(&allow_list, ids).unwrap();
        let authoriser = AllowList::open(allow_list.clone()).unwrap();
        let mut config = GatewayConfig::new(DOMAIN.parse().unwrap(), 64 * 1024 * 1024);
        config.timings = timings();
        adjust(&mut config);
        let metrics = Arc::new(Metrics::default());
        let gateway = Gateway::start(config, authoriser, Arc::clone(&metrics));
        let front = Arc::new(Front {
            gateway: Some(Arc::clone(&gateway)),
            directory: None,
            directory_only: false,
            proxy: ProxySettings {
                trusted: vec!["127.0.0.1".parse().unwrap()],
                header: ClientHeader::XForwardedFor,
            },
            metrics,
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(opensecond_relay::server::serve(
            listener,
            None,
            front,
            std::future::pending(),
        ));
        Self {
            gateway,
            address,
            allow_list,
            _dir: dir,
        }
    }

    /// `ws://<address><path>`.
    pub(crate) fn url(&self, path: &str) -> String {
        format!("ws://{}{path}", self.address)
    }

    /// Dials as the machine of `seed`.
    pub(crate) async fn dial(&self, seed: u8) -> Handshake {
        sim::dial(
            &self.url("/v1/uplink"),
            &DOMAIN.parse().unwrap(),
            &key(seed),
            "Main computer",
            None,
        )
        .await
        .unwrap()
    }

    /// Dials as the machine of `seed`, which must be welcomed.
    pub(crate) async fn machine(&self, seed: u8) -> SimMachine {
        match self.dial(seed).await {
            Handshake::Welcome(machine) => machine,
            Handshake::Closed(code, reason) => panic!("closed with {code} ({reason})"),
        }
    }

    /// Opens a device connection to `id`.
    pub(crate) async fn device(&self, id: &MachineId) -> Socket {
        sim::open(&self.url(&format!("/v1/sealed/{id}")), None)
            .await
            .unwrap()
    }

    /// Sends `request` as raw HTTP and returns the answer's head.
    pub(crate) async fn raw(&self, request: &str) -> String {
        let mut tcp = tokio::net::TcpStream::connect(self.address).await.unwrap();
        tcp.write_all(request.as_bytes()).await.unwrap();
        let mut answer = vec![0; 4096];
        let n = tokio::time::timeout(Duration::from_secs(2), tcp.read(&mut answer))
            .await
            .unwrap()
            .unwrap();
        String::from_utf8_lossy(&answer[..n]).into_owned()
    }
}

/// A ticket for the machine of `seed`, signed by it, expiring an hour from now.
pub(crate) fn ticket(seed: u8, id: [u8; 16]) -> Ticket {
    let now = UnixMillis::try_from(std::time::SystemTime::now()).unwrap();
    let expires = UnixMillis::new(now.get() + 3_600_000).unwrap();
    Ticket::sign(
        &key(seed),
        DOMAIN.parse().unwrap(),
        TicketId::from_bytes(id),
        expires,
    )
}

/// The ticket as a device's first message.
pub(crate) fn ticket_message(ticket: &Ticket) -> String {
    serde_json::to_string(&DeviceControl::Ticket(*ticket)).unwrap()
}

/// Waits for `check` to hold, up to `within`.
pub(crate) async fn eventually(within: Duration, mut check: impl FnMut() -> bool) -> bool {
    let deadline = tokio::time::Instant::now() + within;
    while tokio::time::Instant::now() < deadline {
        if check() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    check()
}
