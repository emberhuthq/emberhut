//! `opensecond status`: is the server there, which device this is, which huts are online, and how
//! much room each account has left.

use std::time::{Duration, Instant, SystemTime};

use opensecond_api::ids::RoomId;
use opensecond_api::machines::MachineState;
use opensecond_api::usage::UsageRow;
use serde::Serialize;

use super::version::VERSION;
use crate::args::Global;
use crate::connect::Connector;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::{Out, Tone, columns};
use crate::when;

/// How long the server gets to answer its health check.
const REACH: Duration = Duration::from_secs(5);

/// What `status` found.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    /// The server's address.
    pub(crate) server: String,
    /// It answered its health check.
    pub(crate) reachable: bool,
    /// How long that took, in milliseconds.
    pub(crate) latency_ms: Option<u64>,
    /// Why it didn't answer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<String>,
    /// This CLI's version.
    pub(crate) cli: &'static str,
    /// The server's version, when it tells a signed-in device.
    pub(crate) version: Option<String>,
    /// The server takes this device's session.
    pub(crate) signed_in: bool,
    /// This device, while signed in.
    pub(crate) device: Option<DeviceLine>,
    /// The huts, online or not.
    pub(crate) huts: Vec<HutLine>,
    /// The accounts and their room.
    pub(crate) accounts: Vec<AccountLine>,
}

/// This device.
#[derive(Debug, Serialize)]
pub(crate) struct DeviceLine {
    /// Its id on the server.
    pub(crate) id: i64,
    /// Its name, as the server lists it.
    pub(crate) name: Option<String>,
}

/// A hut, short.
#[derive(Debug, Serialize)]
pub(crate) struct HutLine {
    /// Its name.
    pub(crate) name: String,
    /// `ok`, `warn`, `low`, `stale`, `offline` or `unknown`.
    pub(crate) state: String,
    /// It is online (it reported in the last minute or two).
    pub(crate) online: bool,
}

/// An account's room, short.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountLine {
    /// Its name.
    pub(crate) name: String,
    /// It is logged in.
    pub(crate) logged_in: bool,
    /// What is left of its 5-hour window, 0 to 100.
    pub(crate) left_5h: Option<f64>,
    /// What is left of its week, 0 to 100.
    pub(crate) left_7d: Option<f64>,
    /// It is out until then.
    pub(crate) limited_until: Option<String>,
}

/// Whether a hut in `state` is online.
pub(crate) fn online(state: &MachineState) -> bool {
    matches!(
        state,
        MachineState::Ok | MachineState::Warn | MachineState::Low
    )
}

impl AccountLine {
    /// An account's usage row, as room left.
    pub(crate) fn of(row: &UsageRow) -> Self {
        let left = |used: Option<f64>| used.map(|used| (100.0 - used).clamp(0.0, 100.0));
        Self {
            name: row.name.clone(),
            logged_in: row.logged_in,
            left_5h: left(row.used_5h),
            left_7d: left(row.used_7d),
            limited_until: row
                .limited_until
                .as_ref()
                .filter(|until| when::instant(until).is_some_and(|at| at > SystemTime::now()))
                .map(|until| until.as_str().to_owned()),
        }
    }
}

/// `opensecond status`.
pub(crate) fn run(connector: &Connector, global: &Global, out: &mut Out) -> Result<Exit, CliError> {
    let config = connector.config()?;
    let server = Connector::server(global, &config)?;
    let hut = connector.look(&server, connector.kept_for(&server, &config))?;
    let status = gather(&*hut);
    show(&status, out)?;
    Ok(if !status.reachable {
        Exit::Unreachable
    } else if !status.signed_in {
        Exit::SignIn
    } else {
        Exit::Ok
    })
}

/// Asks `hut` everything `status` shows; what it couldn't learn stays empty.
pub(crate) fn gather(hut: &dyn Hut) -> Status {
    let started = Instant::now();
    let health = hut.health(REACH);
    let latency = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let mut status = Status {
        server: hut.address(),
        reachable: health.is_ok(),
        latency_ms: health.is_ok().then_some(latency),
        error: health.err().map(|error| error.to_string()),
        cli: VERSION,
        version: None,
        signed_in: false,
        device: None,
        huts: Vec::new(),
        accounts: Vec::new(),
    };
    if !status.reachable || !hut.is_signed_in() {
        return status;
    }
    let Ok(auth) = hut.auth_status() else {
        return status;
    };
    status.signed_in = auth.signed_in;
    status.version.clone_from(&auth.version);
    if !status.signed_in {
        return status;
    }
    status.device = hut.device().map(|id| DeviceLine {
        id: id.get(),
        name: auth
            .info
            .devices
            .iter()
            .find(|device| device.id == id)
            .and_then(|device| device.name.clone()),
    });
    if let Ok(page) = hut.machines() {
        status.huts = page
            .machines
            .iter()
            .map(|machine| HutLine {
                name: machine.name.clone(),
                state: machine.state.as_str().to_owned(),
                online: online(&machine.state),
            })
            .collect();
    }
    if let Ok(state) = hut.state(RoomId::MAIN) {
        status.accounts = state.usage.iter().map(AccountLine::of).collect();
    }
    status
}

/// Prints `status`.
fn show(status: &Status, out: &mut Out) -> Result<(), CliError> {
    if out.json() {
        return out.value(status);
    }
    let server = if status.reachable {
        let ms = status.latency_ms.unwrap_or_default();
        format!(
            "{} {}",
            out.paint(Tone::Good, "reachable"),
            out.paint(Tone::Dim, &format!("({ms} ms)"))
        )
    } else {
        let why = status.error.as_deref().unwrap_or("no answer");
        format!("{} ({why})", out.paint(Tone::Bad, "unreachable"))
    };
    let version = status.version.as_ref().map_or_else(String::new, |version| {
        format!("  {}", out.paint(Tone::Dim, &format!("v{version}")))
    });
    out.line(&format!("Server    {}  {server}{version}", status.server))?;
    out.line(&format!("CLI       opensecond {}", status.cli))?;
    let device = match (&status.device, status.signed_in) {
        (Some(device), true) => format!(
            "signed in as {} {}",
            device.name.as_deref().unwrap_or("this device"),
            out.paint(Tone::Dim, &format!("(device {})", device.id))
        ),
        _ if status.reachable => format!(
            "{} {}",
            out.paint(Tone::Bad, "not signed in"),
            out.paint(Tone::Dim, "(run `opensecond login`)")
        ),
        _ => "unknown".to_owned(),
    };
    out.line(&format!("Device    {device}"))?;
    if !status.signed_in {
        return Ok(());
    }
    let up = status.huts.iter().filter(|hut| hut.online).count();
    let names: Vec<String> = status
        .huts
        .iter()
        .map(|hut| {
            let tone = if hut.online { Tone::Good } else { Tone::Dim };
            out.paint(tone, &hut.name)
        })
        .collect();
    out.line(&format!(
        "Huts      {up} of {} online  {}",
        status.huts.len(),
        names.join(" ")
    ))?;
    if status.accounts.is_empty() {
        out.line("Accounts  none")?;
        return Ok(());
    }
    out.line("Accounts")?;
    let rows: Vec<Vec<String>> = status
        .accounts
        .iter()
        .map(|account| {
            let left = |window: &str, left: Option<f64>| {
                left.map_or_else(
                    || format!("{window} –"),
                    |left| format!("{window} {left:.0}% left"),
                )
            };
            let note = if !account.logged_in {
                "not logged in".to_owned()
            } else if let Some(until) = &account.limited_until {
                format!(
                    "out until {}",
                    when::since(
                        &opensecond_api::time::Timestamp::new(until.clone()),
                        SystemTime::now()
                    )
                )
            } else {
                String::new()
            };
            vec![
                format!("  {}", account.name),
                left("5h", account.left_5h),
                left("week", account.left_7d),
                note,
            ]
        })
        .collect();
    for line in columns(&rows) {
        out.line(&line)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fake::FakeHut;
    use crate::output::tests::captured;

    #[test]
    fn a_signed_in_status_has_the_huts_and_the_accounts() {
        let fake = FakeHut::signed_in();
        let status = gather(&fake);
        assert!(status.reachable && status.signed_in);
        assert_eq!(status.device.as_ref().map(|d| d.id), Some(7));
        assert_eq!(
            status.version.as_deref(),
            Some("0.1.0"),
            "the server's, from the sign-in status"
        );
        assert_eq!(status.huts.len(), fake.inner().machines.machines.len());
        assert_eq!(status.accounts.len(), fake.inner().state.usage.len());
        let (mut out, stdout, _) = captured(false);
        show(&status, &mut out).unwrap();
        let text = stdout.text();
        assert!(text.contains("reachable"), "{text}");
        assert!(text.contains("online"), "{text}");
    }

    #[test]
    fn a_server_that_doesnt_answer_says_why() {
        let fake = FakeHut::signed_in();
        fake.inner().reachable = false;
        let status = gather(&fake);
        assert!(!status.reachable && !status.signed_in);
        let (mut out, stdout, _) = captured(true);
        show(&status, &mut out).unwrap();
        let body: serde_json::Value = serde_json::from_str(&stdout.text()).unwrap();
        assert_eq!(body["reachable"], false);
        assert!(body["error"].as_str().unwrap().contains("down"));
    }

    #[test]
    fn room_left_is_what_is_not_used() {
        let mut row: UsageRow =
            crate::commands::fake::fixture::<opensecond_api::state::State>("state.json")
                .usage
                .remove(0);
        row.used_5h = Some(30.0);
        row.used_7d = Some(120.0);
        let line = AccountLine::of(&row);
        assert_eq!((line.left_5h, line.left_7d), (Some(70.0), Some(0.0)));
    }
}
