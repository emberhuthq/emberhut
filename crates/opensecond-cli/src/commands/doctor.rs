//! `opensecond doctor`: checks the server, the sign-in, the huts and runners, the accounts and
//! their limits, the browser extension, the clock and TLS, and says how to fix each problem.
//!
//! It exits 0 when nothing failed (warnings are fine) and 1 when something did.

use std::net::IpAddr;
use std::time::{Duration, Instant, SystemTime};

use opensecond_api::auth::AuthMode;
use opensecond_api::ids::RoomId;
use opensecond_api::machines::{MachineState, WarningLevel};
use opensecond_api::state::State;
use serde::Serialize;

use crate::args::Global;
use crate::connect::Connector;
use crate::exit::{CliError, Exit, looks_like_tls};
use crate::hut::Hut;
use crate::output::{Out, Tone};
use crate::when;

/// How long the server gets to answer.
const REACH: Duration = Duration::from_secs(5);

/// A clock this far from the server's is worth a warning.
const SKEW_WARN: Duration = Duration::from_secs(60);

/// A clock this far off breaks sign-in: tokens look expired, or not yet valid.
const SKEW_FAIL: Duration = Duration::from_secs(300);

/// How a check came out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Verdict {
    /// Fine.
    Ok,
    /// Works, but look at it.
    Warn,
    /// Broken.
    Fail,
    /// Not checked (something it needs failed first).
    Skip,
}

/// One check.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Check {
    /// What was checked: `server`, `tls`, `clock`, `sign-in`, `huts`, `accounts`, `extension`.
    pub(crate) area: &'static str,
    /// How it came out.
    pub(crate) verdict: Verdict,
    /// What was found.
    pub(crate) what: String,
    /// How to fix it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) fix: Option<String>,
}

impl Check {
    fn new(area: &'static str, verdict: Verdict, what: impl Into<String>) -> Self {
        Self {
            area,
            verdict,
            what: what.into(),
            fix: None,
        }
    }

    fn fix(mut self, fix: impl Into<String>) -> Self {
        self.fix = Some(fix.into());
        self
    }
}

/// `opensecond doctor`.
pub(crate) fn run(connector: &Connector, global: &Global, out: &mut Out) -> Result<Exit, CliError> {
    let config = connector.config()?;
    let checks = match Connector::server(global, &config) {
        Ok(server) => {
            let hut = connector.look(&server, connector.kept_for(&server, &config))?;
            examine(&*hut, SystemTime::now())
        }
        Err(_) => vec![
            Check::new(
                "sign-in",
                Verdict::Fail,
                "No server is set up on this computer.",
            )
            .fix("Run `opensecond login`."),
        ],
    };
    show(&checks, out)?;
    Ok(
        if checks.iter().any(|check| check.verdict == Verdict::Fail) {
            Exit::Failed
        } else {
            Exit::Ok
        },
    )
}

/// Every check, against `hut`, with `now` this computer's clock.
pub(crate) fn examine(hut: &dyn Hut, now: SystemTime) -> Vec<Check> {
    let server = hut.address();
    let mut checks = Vec::new();
    let started = Instant::now();
    let reached = hut.health(REACH);
    let took = started.elapsed().as_millis();
    match &reached {
        Ok(_) => checks.push(Check::new(
            "server",
            Verdict::Ok,
            format!("{server} answers ({took} ms)."),
        )),
        Err(error) => {
            let words = error.to_string();
            if looks_like_tls(&words) {
                checks.push(
                    Check::new(
                        "tls",
                        Verdict::Fail,
                        format!("TLS to {server} fails: {words}"),
                    )
                    .fix(
                        "The server's certificate isn't trusted here (self-signed, expired, or \
                             for another name). Give it a certificate from a public authority, or \
                             reach it over a private network by its own address.",
                    ),
                );
            } else {
                checks.push(
                    Check::new(
                        "server",
                        Verdict::Fail,
                        format!("{server} doesn't answer: {words}"),
                    )
                    .fix(
                        "Check the address (`opensecond status`), that the server runs \
                             (`opensecond-server serve` on its computer), and that this computer \
                             reaches it (VPN, firewall).",
                    ),
                );
            }
            for area in ["clock", "sign-in", "huts", "accounts", "extension"] {
                checks.push(Check::new(area, Verdict::Skip, "The server didn't answer."));
            }
            return checks;
        }
    }
    checks.push(tls(&server));
    checks.push(clock(hut, now));
    let signed_in = match hut.auth_status() {
        Ok(auth) if auth.signed_in => {
            let mode = if auth.info.mode == AuthMode::Report {
                Check::new(
                    "sign-in",
                    Verdict::Warn,
                    "Signed in, but the server lets requests in without a session (report mode).",
                )
                .fix("Run the server with `--auth-mode enforce` once every device is paired.")
            } else {
                Check::new("sign-in", Verdict::Ok, "This computer is signed in.")
            };
            checks.push(mode);
            true
        }
        Ok(_) => {
            checks.push(
                Check::new("sign-in", Verdict::Fail, "This computer isn't signed in.")
                    .fix("Run `opensecond login`."),
            );
            false
        }
        Err(error) => {
            checks.push(Check::new(
                "sign-in",
                Verdict::Fail,
                format!("The sign-in check failed: {error}"),
            ));
            false
        }
    };
    if !signed_in {
        for area in ["huts", "accounts", "extension"] {
            checks.push(Check::new(area, Verdict::Skip, "Not signed in."));
        }
        return checks;
    }
    checks.extend(huts(hut, now));
    match hut.state(RoomId::MAIN) {
        Ok(state) => {
            checks.extend(runners(&state));
            checks.extend(accounts(&state, now));
            checks.extend(extension(&state, now));
        }
        Err(error) => checks.push(Check::new(
            "accounts",
            Verdict::Fail,
            format!("The server's state didn't load: {error}"),
        )),
    }
    checks
}

/// Whether the address is encrypted, or on a network of its own.
fn tls(server: &str) -> Check {
    if server.starts_with("https://") {
        return Check::new(
            "tls",
            Verdict::Ok,
            "HTTPS, with a certificate this computer trusts.",
        );
    }
    let host = server
        .trim_start_matches("http://")
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default();
    let host = match host.rsplit_once(':') {
        Some((host, port)) if port.bytes().all(|b| b.is_ascii_digit()) => host,
        _ => host,
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let private = host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().is_ok_and(|ip| match ip {
            IpAddr::V4(ip) => {
                let [a, b, ..] = ip.octets();
                ip.is_loopback()
                    || ip.is_private()
                    || ip.is_link_local()
                    || (a == 100 && (64..128).contains(&b))
            }
            IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
        });
    if private {
        Check::new(
            "tls",
            Verdict::Ok,
            "Plain HTTP, to this computer or a private network.",
        )
    } else {
        Check::new(
            "tls",
            Verdict::Warn,
            "Plain HTTP over a network that may not be yours: tokens and chats travel unencrypted.",
        )
        .fix("Put the server behind HTTPS, or reach it over a VPN by its private address.")
    }
}

/// This computer's clock against the server's.
fn clock(hut: &dyn Hut, now: SystemTime) -> Check {
    let theirs = match hut.server_time(REACH) {
        Ok(Some(theirs)) => theirs,
        Ok(None) => return Check::new("clock", Verdict::Skip, "The server sends no Date."),
        Err(error) => {
            return Check::new("clock", Verdict::Skip, format!("No server time: {error}"));
        }
    };
    let (skew, behind) = match theirs.duration_since(now) {
        Ok(ahead) => (ahead, true),
        Err(past) => (past.duration(), false),
    };
    let words = |skew: Duration| {
        format!(
            "This computer's clock is {} s {} the server's.",
            skew.as_secs(),
            if behind { "behind" } else { "ahead of" }
        )
    };
    let fix = "Turn on network time on whichever computer is wrong (`timedatectl set-ntp true` \
               on Linux; Date & Time settings on macOS and Windows).";
    if skew >= SKEW_FAIL {
        Check::new("clock", Verdict::Fail, words(skew) + " Sign-in breaks.").fix(fix)
    } else if skew >= SKEW_WARN {
        Check::new("clock", Verdict::Warn, words(skew)).fix(fix)
    } else {
        Check::new("clock", Verdict::Ok, "The clock agrees with the server's.")
    }
}

/// Each hut's state and warnings.
fn huts(hut: &dyn Hut, now: SystemTime) -> Vec<Check> {
    let page = match hut.machines() {
        Ok(page) => page,
        Err(error) => {
            return vec![Check::new(
                "huts",
                Verdict::Fail,
                format!("The huts didn't load: {error}"),
            )];
        }
    };
    if page.machines.is_empty() {
        return vec![
            Check::new(
                "huts",
                Verdict::Warn,
                "No huts: nothing for coding sessions to run on.",
            )
            .fix("Add one: install a runner on a computer and pair it from the desktop app."),
        ];
    }
    let mut checks = Vec::new();
    for machine in &page.machines {
        let seen = machine
            .seen
            .as_ref()
            .map_or_else(|| "never".to_owned(), |seen| when::since(seen, now));
        match machine.state {
            MachineState::Offline | MachineState::Stale => checks.push(
                Check::new(
                    "huts",
                    if machine.state == MachineState::Offline {
                        Verdict::Fail
                    } else {
                        Verdict::Warn
                    },
                    format!("{} is {} (last seen {seen}).", machine.name, machine.state),
                )
                .fix(format!(
                    "Check that {} is on and awake, and that its runner runs.",
                    machine.name
                )),
            ),
            _ => {}
        }
        for warning in &machine.warnings {
            let verdict = if warning.level == WarningLevel::Critical {
                Verdict::Fail
            } else {
                Verdict::Warn
            };
            checks.push(Check::new(
                "huts",
                verdict,
                format!("{}: {}", machine.name, warning.text),
            ));
        }
    }
    if checks.is_empty() {
        checks.push(Check::new(
            "huts",
            Verdict::Ok,
            format!("{} huts, all online.", page.machines.len()),
        ));
    }
    checks
}

/// The runners the server reaches for coding sessions.
fn runners(state: &State) -> Vec<Check> {
    state
        .machines
        .iter()
        .filter_map(|(name, error)| Some((name, error.as_ref()?)))
        .map(|(name, error)| {
            Check::new(
                "runners",
                Verdict::Fail,
                format!("The server can't reach {name}'s runner: {error}"),
            )
            .fix(format!(
                "Check that {name}'s runner runs and that the server's computer reaches it."
            ))
        })
        .collect()
}

/// The accounts' sign-in and limits.
fn accounts(state: &State, now: SystemTime) -> Vec<Check> {
    if state.usage.is_empty() {
        return vec![
            Check::new("accounts", Verdict::Warn, "No agent account is set up.")
                .fix("Log in to Claude on the hut (`claude`, then /login), or pick a model provider in the app."),
        ];
    }
    let mut checks = Vec::new();
    for row in &state.usage {
        let places = if row.places.is_empty() {
            "the hut".to_owned()
        } else {
            row.places.join(", ")
        };
        if !row.logged_in {
            checks.push(
                Check::new(
                    "accounts",
                    Verdict::Fail,
                    format!("{} isn't logged in.", row.name),
                )
                .fix(format!("On {places}, run `claude` and log in (/login).")),
            );
            continue;
        }
        if let Some(until) = row
            .limited_until
            .as_ref()
            .filter(|until| when::instant(until).is_some_and(|at| at > now))
        {
            checks.push(Check::new(
                "accounts",
                Verdict::Warn,
                format!(
                    "{} is out of usage until {}.",
                    row.name,
                    when::since(until, now)
                ),
            ));
            continue;
        }
        let used = row
            .used_5h
            .unwrap_or_default()
            .max(row.used_7d.unwrap_or_default());
        if used >= 90.0 {
            checks.push(Check::new(
                "accounts",
                Verdict::Warn,
                format!("{} has {:.0}% left.", row.name, 100.0 - used),
            ));
        }
    }
    if state.usage.iter().all(|row| !row.logged_in) {
        return checks;
    }
    if checks.is_empty() {
        checks.push(Check::new(
            "accounts",
            Verdict::Ok,
            format!("{} accounts logged in, with room left.", state.usage.len()),
        ));
    }
    checks
}

/// The browser extension's pairing.
fn extension(state: &State, now: SystemTime) -> Vec<Check> {
    if state.chrome.is_empty() {
        return vec![
            Check::new(
                "extension",
                Verdict::Warn,
                "No Chrome extension is paired: the assistant can't use your browser.",
            )
            .fix("Add the extension to Chrome from the desktop app and pair it there."),
        ];
    }
    let mut checks = Vec::new();
    for profile in &state.chrome {
        if profile.outdated {
            checks.push(
                Check::new(
                    "extension",
                    Verdict::Warn,
                    format!("The extension in {} is out of date.", profile.label),
                )
                .fix("Update it from chrome://extensions (Update), or reinstall it."),
            );
        }
        if !profile.connected {
            let seen = profile
                .seen
                .as_ref()
                .map_or_else(|| "never".to_owned(), |seen| when::since(seen, now));
            checks.push(
                Check::new(
                    "extension",
                    Verdict::Warn,
                    format!(
                        "The extension in {} isn't connected (last seen {seen}).",
                        profile.label
                    ),
                )
                .fix("Open Chrome on that computer; the extension connects by itself."),
            );
        }
    }
    if checks.is_empty() {
        checks.push(Check::new(
            "extension",
            Verdict::Ok,
            format!(
                "{} Chrome profiles paired and connected.",
                state.chrome.len()
            ),
        ));
    }
    checks
}

/// Prints the checks.
fn show(checks: &[Check], out: &mut Out) -> Result<(), CliError> {
    if out.json() {
        let fails = checks.iter().filter(|c| c.verdict == Verdict::Fail).count();
        let warns = checks.iter().filter(|c| c.verdict == Verdict::Warn).count();
        return out.value(&serde_json::json!({
            "ok": fails == 0,
            "failed": fails,
            "warnings": warns,
            "checks": checks,
        }));
    }
    for check in checks {
        let (mark, tone) = match check.verdict {
            Verdict::Ok => ("ok  ", Tone::Good),
            Verdict::Warn => ("warn", Tone::Warn),
            Verdict::Fail => ("FAIL", Tone::Bad),
            Verdict::Skip => ("skip", Tone::Dim),
        };
        out.line(&format!(
            "{} {:<9} {}",
            out.paint(tone, mark),
            check.area,
            check.what
        ))?;
        if let Some(fix) = &check.fix {
            out.line(&format!(
                "               {} {fix}",
                out.paint(Tone::Dim, "fix:")
            ))?;
        }
    }
    let fails = checks.iter().filter(|c| c.verdict == Verdict::Fail).count();
    let warns = checks.iter().filter(|c| c.verdict == Verdict::Warn).count();
    out.line("")?;
    out.line(&match (fails, warns) {
        (0, 0) => out.paint(Tone::Good, "All good."),
        (0, warns) => format!("No problems; {warns} to look at."),
        (fails, warns) => out.paint(Tone::Bad, &format!("{fails} problems, {warns} to look at.")),
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fake::FakeHut;

    fn verdict(checks: &[Check], area: &str) -> Vec<Verdict> {
        checks
            .iter()
            .filter(|c| c.area == area)
            .map(|c| c.verdict)
            .collect()
    }

    #[test]
    fn a_server_that_doesnt_answer_fails_and_skips_the_rest() {
        let fake = FakeHut::signed_in();
        fake.inner().reachable = false;
        let checks = examine(&fake, SystemTime::now());
        assert_eq!(verdict(&checks, "server"), [Verdict::Fail]);
        assert_eq!(verdict(&checks, "huts"), [Verdict::Skip]);
        assert!(checks[0].fix.is_some());
    }

    #[test]
    fn a_clock_far_from_the_servers_fails_and_says_how_to_fix_it() {
        let fake = FakeHut::signed_in();
        let now = SystemTime::now();
        fake.inner().server_time = Some(now + Duration::from_secs(600));
        let checks = examine(&fake, now);
        let clock = checks.iter().find(|c| c.area == "clock").unwrap();
        assert_eq!(clock.verdict, Verdict::Fail);
        assert!(clock.what.contains("behind"), "{}", clock.what);
        assert!(clock.fix.as_deref().unwrap().contains("network time"));
        fake.inner().server_time = Some(now + Duration::from_secs(5));
        assert_eq!(verdict(&examine(&fake, now), "clock"), [Verdict::Ok]);
    }

    #[test]
    fn not_signed_in_fails_with_the_fix() {
        let fake = FakeHut::new();
        let checks = examine(&fake, SystemTime::now());
        let sign_in = checks.iter().find(|c| c.area == "sign-in").unwrap();
        assert_eq!(sign_in.verdict, Verdict::Fail);
        assert_eq!(sign_in.fix.as_deref(), Some("Run `opensecond login`."));
    }

    #[test]
    fn an_account_logged_out_fails_and_names_where_to_log_in() {
        let fake = FakeHut::signed_in();
        {
            let mut inner = fake.inner();
            inner.state.usage[0].logged_in = false;
            inner.state.usage[0].places = vec!["the build box".to_owned()];
        }
        let checks = examine(&fake, SystemTime::now());
        let account = checks
            .iter()
            .find(|c| c.area == "accounts" && c.verdict == Verdict::Fail)
            .unwrap();
        assert!(account.fix.as_deref().unwrap().contains("the build box"));
    }

    #[test]
    fn no_extension_paired_is_a_warning() {
        let fake = FakeHut::signed_in();
        fake.inner().state.chrome.clear();
        assert_eq!(
            verdict(&examine(&fake, SystemTime::now()), "extension"),
            [Verdict::Warn]
        );
    }

    #[test]
    fn plain_http_is_fine_only_on_a_private_network() {
        assert_eq!(tls("https://hut.example.com").verdict, Verdict::Ok);
        assert_eq!(tls("http://127.0.0.1:18990").verdict, Verdict::Ok);
        assert_eq!(tls("http://192.168.1.10:18990").verdict, Verdict::Ok);
        // The shared address space (RFC 6598) that VPN meshes hand out.
        let shared = std::net::Ipv4Addr::new(100, 64, 0, 7);
        assert_eq!(tls(&format!("http://{shared}:18990")).verdict, Verdict::Ok);
        assert_eq!(tls("http://[::1]:18990").verdict, Verdict::Ok);
        assert_eq!(tls("http://hut.example.com").verdict, Verdict::Warn);
        assert_eq!(tls("http://203.0.113.9:80").verdict, Verdict::Warn);
    }
}
