//! Tests of route racing: timelines of one race, the plain-HTTP rule, [`DirectDialer`]'s
//! probe, and [`Routes`] with scripted dialers and a clock that jumps.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::net::IpAddr;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use emberhut_api::connect::{MachineIdentity, ProbeAnswer, Route, RouteKind, RouteList};
use emberhut_api::relay::DeviceCloseCode;
use emberhut_identity::{Host, LocalAddr, Nonce, ProbeKind, Reached, Scheme, SecretKey};
use http::header::{AUTHORIZATION, CONTENT_LENGTH};
use http::uri::PathAndQuery;
use http::{HeaderMap, HeaderValue, Method, StatusCode};

use super::engine::jitter;
use super::race::{Candidate, Mode, Race, Step};
use super::*;
use crate::transport::{
    Answer, Body, Request, RouteFault, Timeouts, Transport, TransportError, TransportErrorKind,
};

// ---------------------------------------------------------------------------------------------
// One race, as timelines: each route answers or fails some milliseconds after its check
// starts, or never; the expected lines are what the race did, when. Kept as data so the
// shared race vectors can take them over.

#[derive(Debug, Clone, Copy)]
enum Outcome {
    Answers(u64),
    Fails(u64),
    Silent,
}

#[derive(Debug, Clone, Copy)]
struct Spec {
    kind: &'static str,
    order: Option<u32>,
    used_ago: Option<u64>,
    outcome: Outcome,
}

const fn r(kind: &'static str) -> Spec {
    Spec {
        kind,
        order: None,
        used_ago: None,
        outcome: Outcome::Silent,
    }
}

impl Spec {
    const fn answers(mut self, ms: u64) -> Self {
        self.outcome = Outcome::Answers(ms);
        self
    }

    const fn fails(mut self, ms: u64) -> Self {
        self.outcome = Outcome::Fails(ms);
        self
    }

    const fn order(mut self, order: u32) -> Self {
        self.order = Some(order);
        self
    }

    const fn used(mut self, ms_ago: u64) -> Self {
        self.used_ago = Some(ms_ago);
        self
    }
}

struct Timeline {
    name: &'static str,
    /// The kind of the route in use, for a race that moves back.
    in_use: Option<&'static str>,
    routes: &'static [Spec],
    /// `"<ms> choose|move <route>"`, `"<ms> start <route>"` for a deferred check, and `"<ms>
    /// unreachable"`.
    expect: &'static [&'static str],
}

const TIMELINES: &[Timeline] = &[
    Timeline {
        name: "the head start takes the best-ranked route that answered",
        in_use: None,
        routes: &[
            r("relay").answers(100),
            r("lan").answers(400),
            r("loopback"),
        ],
        expect: &["500 choose 1"],
    },
    Timeline {
        name: "with no answer by the head start, the first to answer is taken",
        in_use: None,
        routes: &[
            r("loopback"),
            r("lan").answers(700),
            r("relay").answers(600),
        ],
        expect: &["600 choose 2", "700 move 1"],
    },
    Timeline {
        name: "a better-ranked route answering after the head start is moved to at once",
        in_use: None,
        routes: &[r("relay").answers(100), r("lan").answers(1200)],
        expect: &["500 choose 0", "1200 move 1"],
    },
    Timeline {
        name: "an answer after 2.5 s comes too late",
        in_use: None,
        routes: &[r("relay").answers(100), r("lan").answers(2600)],
        expect: &["500 choose 0"],
    },
    Timeline {
        name: "a late answer of the same rank doesn't move",
        in_use: None,
        routes: &[
            r("relay").order(1).answers(100),
            r("relay").order(0).answers(800),
            r("lan"),
        ],
        expect: &["500 choose 0"],
    },
    Timeline {
        name: "nothing answering within 2.5 s is unreachable",
        in_use: None,
        routes: &[r("lan"), r("relay").fails(50)],
        expect: &["2500 unreachable"],
    },
    Timeline {
        name: "every route failing is unreachable at once",
        in_use: None,
        routes: &[r("lan").fails(10), r("relay").fails(20)],
        expect: &["20 unreachable"],
    },
    Timeline {
        name: "no route at all is unreachable",
        in_use: None,
        routes: &[],
        expect: &["0 unreachable"],
    },
    Timeline {
        name: "the best route answering before the rest is taken without waiting",
        in_use: None,
        routes: &[r("loopback").answers(30), r("relay")],
        expect: &["30 choose 0"],
    },
    Timeline {
        name: "among equals, the person's order comes first",
        in_use: None,
        routes: &[
            r("lan").order(2).answers(100),
            r("lan").order(1).answers(300),
            r("relay").answers(50),
        ],
        expect: &["300 choose 1"],
    },
    Timeline {
        name: "among equals at the head start, the person's order before the first to answer",
        in_use: None,
        routes: &[
            r("lan").order(2).answers(100),
            r("lan").order(1).answers(300),
            r("loopback"),
        ],
        expect: &["500 choose 1"],
    },
    Timeline {
        name: "among equals in no order, the first to answer",
        in_use: None,
        routes: &[r("lan").answers(300), r("lan").answers(100), r("loopback")],
        expect: &["500 choose 1"],
    },
    Timeline {
        name: "among equals answering together, the most recently used",
        in_use: None,
        routes: &[
            r("lan").used(50_000).answers(100),
            r("lan").used(1_000).answers(100),
            r("loopback"),
        ],
        expect: &["500 choose 1"],
    },
    Timeline {
        name: "ssh starts after the head start when nothing better answered",
        in_use: None,
        routes: &[r("lan"), r("ssh").answers(200), r("relay").answers(100)],
        expect: &["500 choose 2", "500 start 1", "700 move 1"],
    },
    Timeline {
        name: "ssh never starts when a better route answered within the head start",
        in_use: None,
        routes: &[r("lan").answers(100), r("loopback"), r("ssh").answers(10)],
        expect: &["500 choose 0"],
    },
    Timeline {
        name: "ssh starts at once when every better route has failed",
        in_use: None,
        routes: &[r("lan").fails(50), r("ssh").answers(100), r("relay")],
        expect: &["50 start 1", "150 choose 1"],
    },
    Timeline {
        name: "moving back takes the first better route to answer, then a better one",
        in_use: Some("relay"),
        routes: &[r("lan").answers(400), r("loopback").answers(900)],
        expect: &["400 move 0", "900 move 1"],
    },
    Timeline {
        name: "moving back keeps the route in use when no better one answers",
        in_use: Some("relay"),
        routes: &[r("lan").fails(100), r("vpn")],
        expect: &[],
    },
    Timeline {
        name: "moving back never moves to the same rank",
        in_use: Some("lan"),
        routes: &[r("lan").answers(100)],
        expect: &[],
    },
];

fn kind_rank(kind: &str) -> u8 {
    rank(&RouteKind::from(kind)).unwrap()
}

fn index(id: u64) -> usize {
    usize::try_from(id).unwrap()
}

fn ms(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap()
}

/// Runs a timeline through a race, and gives what it did.
fn run_timeline(timeline: &Timeline) -> Vec<String> {
    let timings = Timings::default();
    let base = Instant::now() + Duration::from_secs(3600);
    let at = |ms: u64| base + Duration::from_millis(ms);
    let routes = timeline.routes;
    let candidates = routes
        .iter()
        .enumerate()
        .map(|(i, spec)| Candidate {
            id: u64::try_from(i).unwrap(),
            rank: kind_rank(spec.kind),
            order: spec.order.unwrap_or(u32::MAX),
            last_used: spec
                .used_ago
                .map(|ago| base.checked_sub(Duration::from_millis(ago)).unwrap()),
            deferred: spec.kind == "ssh",
        })
        .collect();
    let mode = timeline.in_use.map_or(Mode::Full, |kind| Mode::MoveBack {
        in_use: kind_rank(kind),
    });
    let mut race = Race::new(candidates, base, &timings, mode);
    let mut started = vec![None; routes.len()];
    let mut finished = vec![false; routes.len()];
    let mut log = Vec::new();
    let mut now = 0;
    let mut steps = race.begin(base);
    loop {
        for step in steps.drain(..) {
            match step {
                Step::Start(id) => {
                    started[index(id)] = Some(now);
                    if routes[index(id)].kind == "ssh" {
                        log.push(format!("{now} start {id}"));
                    }
                }
                Step::Choose(id) => log.push(format!("{now} choose {id}")),
                Step::Move(id) => log.push(format!("{now} move {id}")),
                Step::Unreachable => log.push(format!("{now} unreachable")),
                Step::Done => {}
            }
        }
        if race.is_done() {
            return log;
        }
        let outcome = (0..routes.len())
            .filter(|&i| !finished[i])
            .filter_map(|i| {
                let start = started[i]?;
                match routes[i].outcome {
                    Outcome::Answers(after) => Some((start + after, i, true)),
                    Outcome::Fails(after) => Some((start + after, i, false)),
                    Outcome::Silent => None,
                }
            })
            .min();
        let wake = ms(race.next_wake().unwrap() - base);
        steps = match outcome {
            Some((when, i, answered)) if when <= wake => {
                now = when;
                finished[i] = true;
                let id = u64::try_from(i).unwrap();
                if answered {
                    race.answered(id, at(when))
                } else {
                    race.failed(id, at(when))
                }
            }
            _ => {
                now = wake;
                race.tick(at(wake))
            }
        };
    }
}

#[test]
fn race_timelines() {
    for timeline in TIMELINES {
        assert_eq!(run_timeline(timeline), timeline.expect, "{}", timeline.name);
    }
}

#[test]
fn the_shared_race_vectors_run_when_there_are_some() {
    // The race vectors are shared with the TypeScript client; until they are written, the
    // timelines above stand in for them.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../emberhut-api/tests/fixtures/connect");
    assert!(dir.is_dir(), "{}", dir.display());
    assert!(
        !dir.join("races.json").exists(),
        "run the shared race vectors here"
    );
}

#[test]
fn the_backoff_window_doubles_up_to_a_minute() {
    let timings = Timings::default();
    let window = |n| timings.backoff_window(n).as_secs();
    assert_eq!(
        [0, 1, 2, 3, 4, 5, 6, 40].map(window),
        [2, 4, 8, 16, 32, 60, 60, 60]
    );
    for _ in 0..200 {
        let wait = jitter(Duration::from_secs(4));
        assert!(wait <= Duration::from_secs(4), "{wait:?}");
    }
    assert_eq!(jitter(Duration::ZERO), Duration::ZERO);
}

#[test]
fn hold_downs_double_up_to_an_hour() {
    let timings = Timings::default();
    let minutes = |n| timings.hold_down_for(n).as_secs() / 60;
    assert_eq!([0, 1, 2, 3, 10, 40].map(minutes), [10, 20, 40, 60, 60, 60]);
}

// ---------------------------------------------------------------------------------------------
// Tokens over plain HTTP.

#[derive(Debug, Default)]
struct FakeNetwork {
    fingerprint: Mutex<Option<NetworkFingerprint>>,
    vpn: Mutex<Vec<IpAddr>>,
}

impl FakeNetwork {
    fn on(network: &str) -> Arc<Self> {
        let view = Self::default();
        view.join(network);
        Arc::new(view)
    }

    fn join(&self, network: &str) {
        *self.fingerprint.lock().unwrap() = Some(NetworkFingerprint::new(network));
    }
}

impl NetworkView for FakeNetwork {
    fn fingerprint(&self) -> Option<NetworkFingerprint> {
        self.fingerprint.lock().unwrap().clone()
    }

    fn vpn_route_holds(&self, address: IpAddr) -> bool {
        self.vpn.lock().unwrap().contains(&address)
    }
}

const LOOPBACK: &str = "http://127.0.0.1:18990";
const LAN: &str = "http://192.168.1.10:18990";
const VPN: &str = "http://10.0.0.5:18990";
const RELAY: &str = "wss://relay.example/v1/sealed/machine";
const RELAY_B: &str = "wss://relay-b.example/v1/sealed/machine";

fn known(kind: RouteKind, url: &str) -> KnownRoute {
    KnownRoute::new(kind, url, RouteSource::Advertised)
}

#[test]
fn tokens_go_over_plain_http_only_where_the_rule_allows() {
    let home = FakeNetwork::on("home");
    let allows = |kind, url: &str| may_carry_tokens(&known(kind, url), &*home);
    assert!(allows(RouteKind::Loopback, LOOPBACK));
    assert!(allows(RouteKind::Loopback, "http://[::1]:18990"));
    assert!(
        !allows(RouteKind::Loopback, LAN),
        "loopback only on loopback"
    );

    assert!(!allows(RouteKind::Lan, LAN), "no grant");
    let granted = known(RouteKind::Lan, LAN).with_grant(NetworkFingerprint::new("home"));
    assert!(may_carry_tokens(&granted, &*home));
    assert!(!may_carry_tokens(&granted, &*FakeNetwork::on("cafe")));
    assert!(!may_carry_tokens(&granted, &NoNetworkView));
    assert!(allows(RouteKind::Lan, "https://192.168.1.10:18990"));

    assert!(!allows(RouteKind::Vpn, VPN), "not through the VPN");
    home.vpn.lock().unwrap().push("10.0.0.5".parse().unwrap());
    assert!(allows(RouteKind::Vpn, VPN));
    assert!(!allows(RouteKind::Vpn, "http://box.vpn.example"));
    assert!(allows(RouteKind::Vpn, "https://box.vpn.example"));

    assert!(!allows(RouteKind::Public, "http://box.example.com"));
    assert!(allows(RouteKind::Public, "https://box.example.com"));
    assert!(!allows(RouteKind::Public, "https://user@box.example.com"));

    assert!(allows(RouteKind::Relay, RELAY));
    assert!(allows(RouteKind::Ssh, "ssh://box"));
    assert!(!allows(
        RouteKind::from("carrier-pigeon"),
        "https://box.example.com"
    ));
}

#[test]
fn a_request_carries_a_token_with_authorization_or_a_refresh_body() {
    assert!(!carries_token(&get("/api/state")));
    assert!(carries_token(&with_token("/api/state")));
    let renewal = Request::new(Method::POST, PathAndQuery::from_static("/api/auth/refresh"));
    assert!(carries_token(&renewal));
}

// ---------------------------------------------------------------------------------------------
// Known routes.

#[test]
fn known_routes_rank_label_and_age() {
    let ranks = ["loopback", "lan", "vpn", "public", "ssh", "relay"].map(kind_rank);
    assert_eq!(ranks, [0, 1, 2, 3, 4, 5]);
    assert_eq!(rank(&RouteKind::from("carrier-pigeon")), None);
    assert_eq!(known(RouteKind::Lan, LAN).in_use_label(), "Local network");
    assert_eq!(
        known(RouteKind::Vpn, VPN)
            .with_label("Tailscale")
            .in_use_label(),
        "Tailscale"
    );
    assert_eq!(known(RouteKind::Vpn, VPN).in_use_label(), "VPN");
    assert_eq!(
        known(RouteKind::Relay, RELAY).in_use_label(),
        "Emberhut relay"
    );

    let now = SystemTime::now();
    let mut route = known(RouteKind::Lan, LAN);
    assert!(route.is_stale(now));
    route.last_answered = Some(now - Duration::from_hours(24));
    assert!(!route.is_stale(now));
    route.last_answered = Some(now - KEPT_UNANSWERED);
    assert!(route.is_stale(now));
    let added = KnownRoute::new(RouteKind::Lan, LAN, RouteSource::Added);
    assert!(!added.is_stale(now), "the person's routes stay");
}

// ---------------------------------------------------------------------------------------------
// The probe.

/// A machine answering probes on 127.0.0.1 with `key`, or with `status` alone.
fn probe_server(key: SecretKey, status: u16, requests: usize) -> (String, thread::JoinHandle<()>) {
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let local = server.server_addr().to_ip().unwrap();
    let url = format!("http://{local}");
    let serving = thread::spawn(move || {
        for request in server.incoming_requests().take(requests) {
            if status != 200 {
                request.respond(tiny_http::Response::empty(status)).unwrap();
                continue;
            }
            let query = request.url().split_once('?').unwrap().1.to_owned();
            let field = |name: &str| {
                query
                    .split('&')
                    .find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
                    .unwrap()
                    .to_owned()
            };
            let nonce: Nonce = field("nonce").parse().unwrap();
            let kind: ProbeKind = field("kind").parse().unwrap();
            let host = request
                .headers()
                .iter()
                .find(|h| h.field.equiv("Host"))
                .unwrap()
                .value
                .to_string();
            let answer = ProbeAnswer::sign(
                &key,
                nonce,
                &kind,
                Reached::Direct(LocalAddr::new(local)),
                Host::normalize(&host, Scheme::Http).unwrap(),
            );
            let body = serde_json::to_vec(&answer).unwrap();
            request
                .respond(tiny_http::Response::from_data(body))
                .unwrap();
        }
    });
    (url, serving)
}

fn machine_key() -> SecretKey {
    SecretKey::from_bytes(&[5; 32])
}

fn probe(
    dialer: &DirectDialer,
    kind: RouteKind,
    url: &str,
) -> Result<Arc<dyn Transport>, RouteFailure> {
    dialer.check(&known(kind, url), Instant::now() + Duration::from_secs(2))
}

#[test]
fn a_direct_route_answers_when_its_probe_proves_the_machine_on_it() {
    let (url, serving) = probe_server(machine_key(), 200, 3);
    let dialer = DirectDialer::new(machine_key().machine_id(), Arc::new(SystemClock));
    let transport = probe(&dialer, RouteKind::Loopback, &url).unwrap();
    assert_eq!(transport.base_url(), url);

    let other = DirectDialer::new(
        SecretKey::from_bytes(&[6; 32]).machine_id(),
        Arc::new(SystemClock),
    );
    let refused = probe(&other, RouteKind::Loopback, &url).unwrap_err();
    assert!(matches!(refused, RouteFailure::Probe(_)), "{refused}");

    // The same machine, reached by a name where the route is an address: not bound to it.
    let by_name = url.replace("127.0.0.1", "localhost");
    let unbound = probe(&dialer, RouteKind::Loopback, &by_name).unwrap_err();
    assert!(
        matches!(&unbound, RouteFailure::Binding { answered_as } if answered_as.starts_with("localhost:")),
        "{unbound}"
    );
    serving.join().unwrap();
}

#[test]
fn a_host_without_the_probe_doesnt_answer() {
    let (url, serving) = probe_server(machine_key(), 404, 1);
    let dialer = DirectDialer::new(machine_key().machine_id(), Arc::new(SystemClock));
    let failure = probe(&dialer, RouteKind::Loopback, &url).unwrap_err();
    assert!(matches!(failure, RouteFailure::Status(404)), "{failure}");
    serving.join().unwrap();
    let nothing = probe(&dialer, RouteKind::Loopback, &url).unwrap_err();
    assert!(matches!(nothing, RouteFailure::Transport(_)), "{nothing}");
}

// ---------------------------------------------------------------------------------------------
// Routes, with scripted dialers and transports.

/// Real time, plus the jumps a test makes; a sleep jumps at once.
#[derive(Debug, Default)]
struct TestClock {
    offset: Mutex<Duration>,
}

impl TestClock {
    fn advance(&self, by: Duration) {
        *self.offset.lock().unwrap() += by;
    }
}

impl Clock for TestClock {
    fn now(&self) -> Instant {
        Instant::now() + *self.offset.lock().unwrap()
    }

    fn system_time(&self) -> SystemTime {
        SystemTime::now() + *self.offset.lock().unwrap()
    }

    fn sleep_until(&self, deadline: Instant) {
        let now = self.now();
        if deadline > now {
            self.advance(deadline - now);
        }
    }
}

/// What a scripted transport does with its next request; with none left, it answers 204.
#[derive(Debug)]
enum Reply {
    Fail(TransportErrorKind),
    Fault(RouteFault, TransportErrorKind),
}

/// A route's transport, which records what it is sent.
#[derive(Debug, Default)]
struct Scripted {
    url: String,
    replies: Mutex<VecDeque<Reply>>,
    /// Each request's path, and whether it carried a token.
    sent: Mutex<Vec<(String, bool)>>,
}

impl Scripted {
    fn then(&self, reply: Reply) {
        self.replies.lock().unwrap().push_back(reply);
    }

    fn count(&self) -> usize {
        self.sent.lock().unwrap().len()
    }

    fn tokens(&self) -> usize {
        self.sent
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, token)| *token)
            .count()
    }
}

impl Transport for Scripted {
    fn send(&self, request: Request<'_>, _: Timeouts) -> Result<Answer, TransportError> {
        self.sent.lock().unwrap().push((
            request.path().to_string(),
            request.headers().contains_key(AUTHORIZATION),
        ));
        match self.replies.lock().unwrap().pop_front() {
            None => Ok(Answer::new(
                StatusCode::NO_CONTENT,
                HeaderMap::new(),
                io::empty(),
            )),
            Some(Reply::Fail(kind)) => Err(TransportError::new("scripted failure").with_kind(kind)),
            Some(Reply::Fault(fault, kind)) => Err(TransportError::new(fault).with_kind(kind)),
        }
    }

    fn base_url(&self) -> std::borrow::Cow<'_, str> {
        std::borrow::Cow::Borrowed(&self.url)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Dial {
    Answer,
    Fail,
    /// Waits until the test says otherwise.
    Hold,
}

/// A dialer for every kind, answering per URL as the test says, with one transport per URL.
#[derive(Debug, Default)]
struct FakeDialer {
    dials: Mutex<HashMap<String, Dial>>,
    changed: Condvar,
    transports: Mutex<HashMap<String, Arc<Scripted>>>,
    checked: Mutex<Vec<String>>,
}

impl FakeDialer {
    fn set(&self, url: &str, dial: Dial) {
        self.dials.lock().unwrap().insert(url.to_owned(), dial);
        self.changed.notify_all();
    }

    fn transport(&self, url: &str) -> Arc<Scripted> {
        let mut transports = self.transports.lock().unwrap();
        Arc::clone(transports.entry(url.to_owned()).or_insert_with(|| {
            Arc::new(Scripted {
                url: url.to_owned(),
                ..Scripted::default()
            })
        }))
    }

    fn checks(&self, url: &str) -> usize {
        self.checked
            .lock()
            .unwrap()
            .iter()
            .filter(|u| *u == url)
            .count()
    }
}

impl RouteDialer for FakeDialer {
    fn check(&self, route: &KnownRoute, _: Instant) -> Result<Arc<dyn Transport>, RouteFailure> {
        self.checked.lock().unwrap().push(route.url.clone());
        let dials = self.dials.lock().unwrap();
        let (dials, _) = self
            .changed
            .wait_timeout_while(dials, Duration::from_secs(5), |dials| {
                dials.get(&route.url) == Some(&Dial::Hold)
            })
            .unwrap();
        match dials.get(&route.url).copied().unwrap_or(Dial::Fail) {
            Dial::Answer => {
                drop(dials);
                Ok(self.transport(&route.url))
            }
            Dial::Fail | Dial::Hold => Err(RouteFailure::Status(503)),
        }
    }
}

struct Fixture {
    routes: Arc<Routes>,
    dialer: Arc<FakeDialer>,
    clock: Arc<TestClock>,
}

/// Routes over `known`, each dialled as `dials` says, with a 20 ms head start.
fn fixture(
    known: Vec<KnownRoute>,
    dials: &[(&str, Dial)],
    network: Arc<dyn NetworkView>,
) -> Fixture {
    let dialer = Arc::new(FakeDialer::default());
    for (url, dial) in dials {
        dialer.set(url, *dial);
    }
    let clock = Arc::new(TestClock::default());
    let dyn_dialer: Arc<dyn RouteDialer> = Arc::clone(&dialer) as Arc<dyn RouteDialer>;
    let dialers = Dialers::direct(&dyn_dialer)
        .with(RouteKind::Relay, Arc::clone(&dyn_dialer))
        .with(RouteKind::Ssh, Arc::clone(&dyn_dialer));
    let timings =
        Timings::default().with_race(Duration::from_millis(20), Duration::from_millis(2500));
    let routes = Routes::with_timings(
        known,
        dialers,
        Arc::clone(&clock) as Arc<dyn Clock>,
        network,
        timings,
    );
    Fixture {
        routes: Arc::new(routes),
        dialer,
        clock,
    }
}

impl Fixture {
    fn start(&self) {
        self.routes.start();
        self.settle();
    }

    fn settle(&self) {
        assert!(
            self.routes.wait_for_race(Duration::from_secs(5)),
            "the race ran on"
        );
    }

    fn in_use(&self) -> Option<String> {
        self.routes
            .snapshot()
            .into_iter()
            .find(|status| status.state == RouteState::InUse)
            .map(|status| status.url)
    }

    fn state(&self, url: &str) -> RouteState {
        self.routes
            .snapshot()
            .into_iter()
            .find(|status| status.url == url)
            .unwrap()
            .state
    }

    fn sent(&self, url: &str) -> usize {
        self.dialer.transport(url).count()
    }
}

fn get(path: &'static str) -> Request<'static> {
    Request::new(Method::GET, PathAndQuery::from_static(path))
}

fn with_token(path: &'static str) -> Request<'static> {
    let mut bearer = HeaderValue::from_static("Bearer token");
    bearer.set_sensitive(true);
    get(path).with_header(AUTHORIZATION, bearer)
}

fn send(routes: &Routes, request: Request<'_>) -> Result<StatusCode, TransportError> {
    routes
        .send(request, Timeouts::default())
        .map(|answer| answer.status())
}

/// Waits (a little) for `condition`, which another thread makes true.
fn eventually(condition: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(5);
    while !condition() {
        assert!(Instant::now() < until, "it never happened");
        thread::sleep(Duration::from_millis(2));
    }
}

fn reason(error: &TransportError) -> Option<RoutesError> {
    RoutesError::of(error).cloned()
}

#[test]
fn requests_go_to_the_best_route_that_answered() {
    let f = fixture(
        vec![
            known(RouteKind::Relay, RELAY),
            known(RouteKind::Loopback, LOOPBACK),
        ],
        &[(RELAY, Dial::Answer), (LOOPBACK, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    assert_eq!(
        f.routes.base_url(),
        RELAY,
        "the first route before any race"
    );
    f.start();
    assert_eq!(
        send(&f.routes, with_token("/api/state")).unwrap(),
        StatusCode::NO_CONTENT
    );
    assert_eq!((f.sent(LOOPBACK), f.sent(RELAY)), (1, 0));
    assert_eq!(f.routes.in_use_label().as_deref(), Some("This Mac"));
    assert_eq!(f.routes.base_url(), LOOPBACK);
    eventually(|| f.state(RELAY) == RouteState::Answers);
    let statuses = f.routes.snapshot();
    assert_eq!(statuses[1].state, RouteState::InUse);
    assert!(statuses.iter().all(|status| status.last_checked.is_some()));
}

#[test]
fn the_first_request_starts_the_race_and_waits_for_its_choice() {
    let f = fixture(
        vec![known(RouteKind::Relay, RELAY)],
        &[(RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    assert_eq!(
        send(&f.routes, with_token("/api/state")).unwrap(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(f.sent(RELAY), 1);
}

#[test]
fn a_better_route_answering_late_is_moved_to() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LOOPBACK, Dial::Hold), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.routes.start();
    assert_eq!(f.routes.wait_route_change(0, Duration::from_secs(5)), 1);
    assert_eq!(f.routes.in_use_kind(), Some(RouteKind::Relay));
    send(&f.routes, with_token("/api/state")).unwrap();
    f.dialer.set(LOOPBACK, Dial::Answer);
    assert_eq!(f.routes.wait_route_change(1, Duration::from_secs(5)), 2);
    assert_eq!(f.routes.in_use_kind(), Some(RouteKind::Loopback));
    send(&f.routes, with_token("/api/state")).unwrap();
    assert_eq!((f.sent(RELAY), f.sent(LOOPBACK)), (1, 1));
    f.settle();
}

#[test]
fn nothing_answering_races_again_after_a_random_wait() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[],
        Arc::new(NoNetworkView),
    );
    f.start();
    let error = send(&f.routes, with_token("/api/state")).unwrap_err();
    assert_eq!(error.kind(), TransportErrorKind::NotSent);
    assert_eq!(reason(&error), Some(RoutesError::Unreachable), "{error}");
    assert_eq!(f.state(LOOPBACK), RouteState::NoAnswer);

    // One failed race: the next is within 4 s; two: within 8 s.
    let due = f.routes.next_due().unwrap();
    assert!(due <= f.clock.now() + Duration::from_secs(4));
    f.clock.advance(Duration::from_secs(4));
    f.routes.tick();
    f.settle();
    let due = f.routes.next_due().unwrap();
    assert!(due <= f.clock.now() + Duration::from_secs(8));
    assert!(f.dialer.checks(LOOPBACK) >= 2);

    f.dialer.set(LOOPBACK, Dial::Answer);
    f.clock.advance(Duration::from_secs(8));
    f.routes.tick();
    f.settle();
    assert_eq!(
        send(&f.routes, with_token("/api/state")).unwrap(),
        StatusCode::NO_CONTENT
    );
    assert_eq!(f.routes.next_due(), None, "nothing ranks above loopback");
}

#[test]
fn a_relay_route_needs_a_sealed_version_both_speak() {
    let relay_c = "wss://relay-c.example/v1/sealed/machine";
    let f = fixture(
        vec![
            known(RouteKind::Relay, RELAY).with_sealed(vec![99]),
            KnownRoute::new(RouteKind::Relay, RELAY_B, RouteSource::Link),
            known(RouteKind::Relay, relay_c).with_sealed(vec![1, 99]),
        ],
        &[
            (RELAY, Dial::Answer),
            (RELAY_B, Dial::Answer),
            (relay_c, Dial::Answer),
        ],
        Arc::new(NoNetworkView),
    );
    f.start();
    eventually(|| f.dialer.checks(RELAY_B) == 1 && f.dialer.checks(relay_c) == 1);
    assert_eq!(f.dialer.checks(RELAY), 0);
    assert_eq!(f.state(RELAY), RouteState::Unsupported);
    assert!(f.in_use().is_some_and(|url| url != RELAY));
}

#[test]
fn a_plain_local_route_without_a_grant_carries_no_token() {
    let network = FakeNetwork::on("home");
    let f = fixture(
        vec![known(RouteKind::Lan, LAN), known(RouteKind::Relay, RELAY)],
        &[(LAN, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::clone(&network) as Arc<dyn NetworkView>,
    );
    f.start();
    send(&f.routes, with_token("/api/state")).unwrap();
    assert_eq!((f.sent(LAN), f.sent(RELAY)), (0, 1));
    eventually(|| f.dialer.checks(LAN) == 1);
    assert_eq!(f.state(LAN), RouteState::SkippedUnencrypted);

    // Alone, it carries what has no token (pairing over it), and nothing that has one.
    let alone = fixture(
        vec![known(RouteKind::Lan, LAN)],
        &[(LAN, Dial::Answer)],
        Arc::clone(&network) as Arc<dyn NetworkView>,
    );
    alone.start();
    eventually(|| {
        alone.dialer.checks(LAN) == 1 && alone.state(LAN) == RouteState::SkippedUnencrypted
    });
    eventually(|| send(&alone.routes, get("/api/auth/status")).is_ok());
    let error = send(&alone.routes, with_token("/api/state")).unwrap_err();
    assert_eq!(reason(&error), Some(RoutesError::Unencrypted), "{error}");
    assert_eq!(alone.dialer.transport(LAN).tokens(), 0);

    // Granted on this network, it is raced and carries tokens.
    assert!(alone.routes.grant_current_network(LAN));
    alone.routes.race_now();
    alone.settle();
    send(&alone.routes, with_token("/api/state")).unwrap();
    assert_eq!(alone.dialer.transport(LAN).tokens(), 1);
    assert_eq!(
        alone.routes.in_use_label().as_deref(),
        Some("Local network")
    );
}

#[test]
fn after_a_network_change_no_token_goes_out_until_the_race_is_over() {
    let network = FakeNetwork::on("home");
    let f = fixture(
        vec![
            known(RouteKind::Lan, LAN).with_grant(NetworkFingerprint::new("home")),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LAN, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::clone(&network) as Arc<dyn NetworkView>,
    );
    f.start();
    send(&f.routes, with_token("/api/state")).unwrap();
    assert_eq!(f.sent(LAN), 1);

    network.join("cafe");
    f.dialer.set(RELAY, Dial::Hold);
    f.routes.network_changed();
    let routes = Arc::clone(&f.routes);
    let waiting = thread::spawn(move || send(&routes, with_token("/api/state")));
    thread::sleep(Duration::from_millis(30));
    assert_eq!(
        (f.sent(LAN), f.sent(RELAY)),
        (1, 0),
        "a token went out mid-race"
    );
    f.dialer.set(RELAY, Dial::Answer);
    assert_eq!(waiting.join().unwrap().unwrap(), StatusCode::NO_CONTENT);
    assert_eq!((f.sent(LAN), f.sent(RELAY)), (1, 1));
    assert_eq!(f.routes.in_use_kind(), Some(RouteKind::Relay));
}

#[test]
fn moving_back_goes_to_a_better_rank_only() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LOOPBACK, Dial::Fail), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
    let changes = f.routes.route_changes();
    f.dialer.set(LOOPBACK, Dial::Answer);
    f.clock.advance(Duration::from_secs(59));
    f.routes.tick();
    f.settle();
    assert_eq!(f.in_use().as_deref(), Some(RELAY), "not before 60 s");
    f.clock.advance(Duration::from_secs(1));
    f.routes.tick();
    f.settle();
    assert_eq!(f.in_use().as_deref(), Some(LOOPBACK));
    assert_eq!(f.routes.route_changes(), changes + 1);
    assert_eq!(
        f.dialer.checks(RELAY),
        1,
        "moving back checks only better routes"
    );

    let same = fixture(
        vec![
            known(RouteKind::Relay, RELAY).with_order(0),
            known(RouteKind::Relay, RELAY_B).with_order(1),
        ],
        &[(RELAY, Dial::Answer), (RELAY_B, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    same.start();
    assert_eq!(same.in_use().as_deref(), Some(RELAY), "the person's order");
    eventually(|| same.dialer.checks(RELAY_B) == 1);
    let changes = same.routes.route_changes();
    same.clock.advance(Duration::from_secs(61));
    same.routes.tick();
    same.settle();
    assert_eq!(same.in_use().as_deref(), Some(RELAY));
    assert_eq!(same.routes.route_changes(), changes);
    assert_eq!(
        same.dialer.checks(RELAY_B),
        1,
        "nothing ranks above the relay in use"
    );
}

#[test]
fn a_route_failing_twice_in_five_minutes_is_held_down_longer_each_time() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LOOPBACK, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    let loopback = f.dialer.transport(LOOPBACK);
    let held_for = |f: &Fixture| match f.state(LOOPBACK) {
        RouteState::HeldDown { until } => {
            let left = until.duration_since(f.clock.system_time()).unwrap();
            (left.as_secs() + 30) / 60
        }
        other => panic!("not held down: {other:?}"),
    };
    let fail_twice = |f: &Fixture| {
        for _ in 0..2 {
            assert_eq!(f.in_use().as_deref(), Some(LOOPBACK));
            loopback.then(Reply::Fail(TransportErrorKind::Sent));
            let error = send(&f.routes, with_token("/api/state")).unwrap_err();
            assert_eq!(error.kind(), TransportErrorKind::Sent);
            f.settle();
        }
    };
    f.start();
    fail_twice(&f);
    assert_eq!(held_for(&f), 10);
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
    assert_eq!(
        f.routes.known()[0].hold_down.map(|hold| hold.times),
        Some(1)
    );

    // Back after it, by moving back; then held down for 20 minutes.
    f.clock.advance(Duration::from_secs(10 * 60 + 1));
    f.routes.tick();
    f.settle();
    fail_twice(&f);
    assert_eq!(held_for(&f), 20);

    // Ten minutes carrying requests forget the hold-downs.
    f.clock.advance(Duration::from_secs(20 * 60 + 1));
    f.routes.tick();
    f.settle();
    send(&f.routes, with_token("/api/state")).unwrap();
    f.clock.advance(Duration::from_mins(10));
    send(&f.routes, with_token("/api/state")).unwrap();
    assert_eq!(f.routes.known()[0].hold_down, None);

    // Failures six minutes apart don't hold it down; two close together do, for 10 minutes.
    loopback.then(Reply::Fail(TransportErrorKind::Sent));
    send(&f.routes, with_token("/api/state")).unwrap_err();
    f.settle();
    f.clock.advance(Duration::from_mins(6));
    loopback.then(Reply::Fail(TransportErrorKind::Sent));
    send(&f.routes, with_token("/api/state")).unwrap_err();
    f.settle();
    assert_eq!(f.in_use().as_deref(), Some(LOOPBACK));
    loopback.then(Reply::Fail(TransportErrorKind::Sent));
    send(&f.routes, with_token("/api/state")).unwrap_err();
    f.settle();
    assert_eq!(held_for(&f), 10);
}

#[test]
fn a_hold_down_kept_beside_the_session_holds_after_a_restart() {
    let clock = SystemTime::now();
    let mut held = known(RouteKind::Loopback, LOOPBACK);
    held.hold_down = Some(HoldDown {
        times: 2,
        until: clock + Duration::from_hours(1),
    });
    let f = fixture(
        vec![held, known(RouteKind::Relay, RELAY)],
        &[(LOOPBACK, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
    assert_eq!(f.dialer.checks(LOOPBACK), 0);
    assert!(matches!(f.state(LOOPBACK), RouteState::HeldDown { .. }));
}

#[test]
fn a_request_not_sent_is_sent_once_more_on_the_route_chosen_next() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LOOPBACK, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    f.dialer
        .transport(LOOPBACK)
        .then(Reply::Fail(TransportErrorKind::NotSent));
    f.dialer.set(LOOPBACK, Dial::Fail);
    let changes = f.routes.route_changes();
    assert_eq!(
        send(&f.routes, with_token("/api/state")).unwrap(),
        StatusCode::NO_CONTENT
    );
    assert_eq!((f.sent(LOOPBACK), f.sent(RELAY)), (1, 1));
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
    assert!(
        f.routes.route_changes() > changes,
        "the live stream reopens"
    );

    // Once only.
    let relay = f.dialer.transport(RELAY);
    relay.then(Reply::Fail(TransportErrorKind::NotSent));
    relay.then(Reply::Fail(TransportErrorKind::NotSent));
    send(&f.routes, with_token("/api/state")).unwrap_err();
    assert_eq!(f.sent(RELAY), 3);
}

#[test]
fn a_request_that_may_have_been_sent_is_never_sent_again() {
    let f = fixture(
        vec![
            known(RouteKind::Loopback, LOOPBACK),
            known(RouteKind::Relay, RELAY),
        ],
        &[(LOOPBACK, Dial::Answer), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    f.dialer
        .transport(LOOPBACK)
        .then(Reply::Fail(TransportErrorKind::Sent));
    let error = send(&f.routes, with_token("/api/talk")).unwrap_err();
    assert_eq!(error.kind(), TransportErrorKind::Sent);
    f.settle();

    // A streamed body can't be copied, so it isn't sent again either.
    let loopback = f.dialer.transport(LOOPBACK);
    loopback.then(Reply::Fail(TransportErrorKind::NotSent));
    let upload = Request::new(Method::POST, PathAndQuery::from_static("/api/uploads"))
        .with_header(CONTENT_LENGTH, HeaderValue::from_static("4"))
        .with_body(Body::Stream(Box::new(&b"file"[..])));
    let error = send(&f.routes, upload).unwrap_err();
    assert_eq!(error.kind(), TransportErrorKind::NotSent);
    assert_eq!((f.sent(LOOPBACK), f.sent(RELAY)), (2, 0));
}

#[test]
fn the_relays_close_codes_fail_wait_or_reconnect() {
    struct Case {
        fault: RouteFault,
        fails: bool,
        wait: Duration,
    }
    let closed = |code, retry| RouteFault::RelayClosed { code, retry };
    let cases = [
        Case {
            fault: closed(DeviceCloseCode::Offline, None),
            fails: true,
            wait: Duration::ZERO,
        },
        Case {
            fault: RouteFault::SessionCut,
            fails: true,
            wait: Duration::ZERO,
        },
        Case {
            fault: closed(DeviceCloseCode::Limit, Some(30)),
            fails: false,
            wait: Duration::from_secs(30),
        },
        Case {
            fault: closed(DeviceCloseCode::Full, None),
            fails: false,
            wait: Duration::from_secs(5),
        },
        Case {
            fault: closed(DeviceCloseCode::Idle, None),
            fails: false,
            wait: Duration::ZERO,
        },
        Case {
            fault: closed(DeviceCloseCode::Moving, None),
            fails: false,
            wait: Duration::ZERO,
        },
    ];
    for case in cases {
        let f = fixture(
            vec![
                known(RouteKind::Relay, RELAY).with_order(0),
                known(RouteKind::Relay, RELAY_B).with_order(1),
            ],
            &[(RELAY, Dial::Answer), (RELAY_B, Dial::Answer)],
            Arc::new(NoNetworkView),
        );
        f.start();
        let name = format!("{:?}", case.fault);
        let relay = f.dialer.transport(RELAY);
        relay.then(Reply::Fault(
            case.fault.clone(),
            TransportErrorKind::NotSent,
        ));
        if case.fails {
            f.dialer.set(RELAY, Dial::Fail);
        }
        let changes = f.routes.route_changes();
        let before = f.clock.now();
        assert_eq!(
            send(&f.routes, with_token("/api/state")).unwrap(),
            StatusCode::NO_CONTENT,
            "{name}"
        );
        let waited = f.clock.now() - before;
        if case.fails {
            assert_eq!((f.sent(RELAY), f.sent(RELAY_B)), (1, 1), "{name}");
            assert_eq!(f.in_use().as_deref(), Some(RELAY_B), "{name}");
        } else {
            assert_eq!((f.sent(RELAY), f.sent(RELAY_B)), (2, 0), "{name}");
            assert_eq!(f.routes.route_changes(), changes, "{name}");
            assert!(waited >= case.wait, "{name}: waited {waited:?}");
            assert!(
                waited < case.wait + Duration::from_secs(1),
                "{name}: waited {waited:?}"
            );
        }
    }
}

#[test]
fn after_the_relays_limit_on_a_sent_request_the_next_waits_its_turn() {
    let f = fixture(
        vec![known(RouteKind::Relay, RELAY)],
        &[(RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    let limit = RouteFault::RelayClosed {
        code: DeviceCloseCode::Limit,
        retry: Some(12),
    };
    f.dialer
        .transport(RELAY)
        .then(Reply::Fault(limit, TransportErrorKind::Sent));
    let before = f.clock.now();
    send(&f.routes, with_token("/api/talk")).unwrap_err();
    assert!(f.clock.now() - before < Duration::from_secs(1));
    send(&f.routes, with_token("/api/state")).unwrap();
    assert!(f.clock.now() - before >= Duration::from_secs(12));
    assert_eq!(f.sent(RELAY), 2);
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
}

#[test]
fn advertisements_add_routes_and_new_local_addresses_inherit_the_grant() {
    let network = FakeNetwork::on("home");
    let f = fixture(
        vec![known(RouteKind::Lan, LAN).with_grant(NetworkFingerprint::new("home"))],
        &[],
        Arc::clone(&network) as Arc<dyn NetworkView>,
    );
    let key = machine_key();
    let route = |kind: RouteKind, url: &str| Route {
        kind,
        url: url.to_owned(),
        label: None,
        up: true,
    };
    let list = RouteList {
        machine: MachineIdentity::of(key.public_key()),
        name: "Main computer".parse().unwrap(),
        sealed: vec![1],
        routes: vec![
            route(RouteKind::Lan, LAN),
            route(RouteKind::Lan, "http://192.168.1.11:18990"),
            route(RouteKind::Relay, RELAY),
            route(RouteKind::from("carrier-pigeon"), "coo://box"),
        ],
    };
    f.routes.learn(&list);
    f.routes.learn(&list);
    let known = f.routes.known();
    assert_eq!(known.len(), 3, "added once, unknown kinds skipped");
    assert_eq!(known[1].grants, vec![NetworkFingerprint::new("home")]);
    assert_eq!(known[1].source, RouteSource::Advertised);
    assert_eq!(known[2].sealed, Some(vec![1]));
    assert!(known.iter().all(|route| route.last_advertised.is_some()));
}

#[test]
fn while_the_relay_is_in_use_ssh_is_tried_at_most_every_five_minutes() {
    const SSH: &str = "ssh://box";
    let f = fixture(
        vec![
            KnownRoute::new(RouteKind::Ssh, SSH, RouteSource::Added),
            known(RouteKind::Relay, RELAY),
        ],
        &[(SSH, Dial::Fail), (RELAY, Dial::Answer)],
        Arc::new(NoNetworkView),
    );
    f.start();
    assert_eq!(f.in_use().as_deref(), Some(RELAY));
    eventually(|| f.dialer.checks(SSH) == 1);
    f.routes.foreground();
    f.settle();
    f.clock.advance(Duration::from_secs(61));
    f.routes.tick();
    f.settle();
    assert_eq!(f.dialer.checks(SSH), 1, "not on every race");
    assert_eq!(f.dialer.checks(RELAY), 2);
    f.clock.advance(Duration::from_mins(4));
    f.routes.foreground();
    f.settle();
    eventually(|| f.dialer.checks(SSH) == 2);
}
