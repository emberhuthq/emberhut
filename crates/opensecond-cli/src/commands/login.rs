//! `login`, `pair` and `logout`: this computer signs in to a hut's server with a one-time
//! pairing code (or a pairing link), as the apps do, and signs out again.

use std::io::{BufRead as _, Write as _};
use std::time::Duration;

use opensecond_client::SessionStore as _;
use opensecond_identity::PairingLink;
use serde_json::json;

use super::said;
use crate::args::{CredentialsChoice, Global, LoginArgs, LogoutArgs, PairArgs};
use crate::config::{Config, Kept};
use crate::connect::Connector;
use crate::credentials;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::Out;

/// The server `login` offers when none is known: a hut on this computer.
pub(crate) const LOCAL_SERVER: &str = "http://127.0.0.1:18990";

/// How long a server gets to answer before a pairing code is sent to it.
const REACH: Duration = Duration::from_secs(5);

/// `opensecond login`: asks for a code or link (and the server, for a code), then pairs.
pub(crate) fn login(
    connector: &Connector,
    global: &Global,
    args: &LoginArgs,
    out: &mut Out,
    terminal: bool,
) -> Result<Exit, CliError> {
    if !terminal {
        return Err(CliError::usage(
            "`opensecond login` asks questions, and stdin isn't a terminal.",
        )
        .with_fix(
            "In a script, run `opensecond pair CODE --server URL` or `opensecond pair LINK`.",
        ));
    }
    out.note(
        "Make a pairing code on a device that is signed in (the app's Devices settings), or run \
         `opensecond-server pair` on the hut's computer. A pairing link works too.",
    );
    let code = ask("Pairing code or link: ")?;
    if code.is_empty() {
        return Err(CliError::usage("No code given."));
    }
    if code.starts_with(PairingLink::BASE) {
        return pair_link(connector, global, &code, args.credentials, out);
    }
    let config = connector.config()?;
    let offered = global
        .server
        .clone()
        .or(config.server)
        .unwrap_or_else(|| LOCAL_SERVER.to_owned());
    let server = ask(&format!("Server [{offered}]: "))?;
    let server = if server.is_empty() { offered } else { server };
    pair_code(connector, &server, &code, args.credentials, out)
}

/// `opensecond pair CODE|LINK`.
pub(crate) fn pair(
    connector: &Connector,
    global: &Global,
    args: &PairArgs,
    out: &mut Out,
) -> Result<Exit, CliError> {
    let code = args.code.trim();
    if code.starts_with(PairingLink::BASE) {
        return pair_link(connector, global, code, args.credentials, out);
    }
    let config = connector.config()?;
    let server = Connector::server(global, &config).map_err(|_| {
        CliError::usage("A code needs the server it was made on.").with_fix(
            "Add `--server URL` (or set OPENSECOND_SERVER), or pair with the link instead.",
        )
    })?;
    pair_code(connector, &server, code, args.credentials, out)
}

/// Pairs with `code` at `server`.
fn pair_code(
    connector: &Connector,
    server: &str,
    code: &str,
    choice: Option<CredentialsChoice>,
    out: &mut Out,
) -> Result<Exit, CliError> {
    let server = server.trim().trim_end_matches('/');
    let kept = kept(connector, server, choice)?;
    let hut = connector.open(server, kept)?;
    hut.health(REACH).map_err(said(&*hut))?;
    hut.pair(code).map_err(|error| refused(&*hut, &error))?;
    signed_in(connector, &*hut, server, None, kept, out)
}

/// Pairs with a pairing link: its code, at the first of its routes that answers, kept only
/// when the answer comes from the machine the link names.
fn pair_link(
    connector: &Connector,
    global: &Global,
    link: &str,
    choice: Option<CredentialsChoice>,
    out: &mut Out,
) -> Result<Exit, CliError> {
    let link = PairingLink::parse(link.trim())
        .map_err(|error| CliError::usage(format!("That isn't a pairing link: {error}.")))?;
    let routes: Vec<String> = link
        .routes()
        .iter()
        .map(|route| route.trim_end_matches('/').to_owned())
        .collect();
    // The code goes only to an address the link names; a link that names none (a hut that
    // listens on its own computer only) goes to the server given, and its answer must still
    // come from the machine the link names.
    let tried: Vec<String> = match (&global.server, routes.is_empty()) {
        (Some(server), true) => vec![server.trim_end_matches('/').to_owned()],
        (None, true) => match connector.config()?.server {
            Some(server) => vec![server],
            None => {
                return Err(
                    CliError::usage("This link names no address for its machine.")
                        .with_fix("Add the server it is for: `opensecond pair LINK --server URL`."),
                );
            }
        },
        (Some(server), false) => {
            let server = server.trim_end_matches('/').to_owned();
            if !routes.contains(&server) {
                return Err(CliError::usage(format!(
                    "This link is for the machine at {}, not {server}.",
                    routes.join(", ")
                ))
                .with_fix("Leave out --server, or pair with the code and --server."));
            }
            vec![server]
        }
        (None, false) => routes,
    };
    let mut unreachable = Vec::new();
    for server in &tried {
        let kept = kept(connector, server, choice)?;
        let hut = connector.open(server, kept)?;
        if let Err(error) = hut.health(REACH) {
            unreachable.push(format!("{server} ({error})"));
            continue;
        }
        let machine = hut
            .pair_with_machine(link.code(), link.id())
            .map_err(|error| refused(&*hut, &error))?;
        return signed_in(
            connector,
            &*hut,
            server,
            Some(&machine.id().to_string()),
            kept,
            out,
        );
    }
    Err(CliError::new(
        Exit::Unreachable,
        format!(
            "None of the link's addresses answers: {}.",
            unreachable.join("; ")
        ),
    )
    .with_fix("Pair from a computer that reaches the hut, or type the code with --server."))
}

/// The pairing worked: save the server, and say so.
fn signed_in(
    connector: &Connector,
    hut: &dyn Hut,
    server: &str,
    machine: Option<&str>,
    kept: Kept,
    out: &mut Out,
) -> Result<Exit, CliError> {
    connector.dirs().save(&Config {
        server: Some(server.to_owned()),
        machine: machine.map(str::to_owned),
        credentials: kept,
    })?;
    let device = hut.device();
    if out.json() {
        out.value(&json!({
            "server": server,
            "device": device,
            "machine": machine,
            "credentials": match kept { Kept::Keychain => "keychain", Kept::File => "file" },
        }))?;
    } else {
        let device = device.map_or_else(String::new, |device| format!(" as device {device}"));
        out.line(&format!("Signed in to {server}{device}."))?;
        out.note(&format!("The session is kept in {}.", kept.word()));
    }
    Ok(Exit::Ok)
}

/// Where to keep a new session for `server`.
fn kept(
    connector: &Connector,
    server: &str,
    choice: Option<CredentialsChoice>,
) -> Result<Kept, CliError> {
    let answers = connector.keychain().answers(server);
    match choice {
        Some(CredentialsChoice::File) => Ok(Kept::File),
        Some(CredentialsChoice::Keychain) if !answers => Err(CliError::failed(
            "This computer's keychain doesn't answer (none here, or it is locked).",
        )
        .with_fix("Unlock it, or use `--credentials file`.")),
        _ if answers => Ok(Kept::Keychain),
        _ => Ok(Kept::File),
    }
}

/// A pairing the server refused, in its words.
fn refused(hut: &dyn Hut, error: &opensecond_client::Error) -> CliError {
    match error {
        opensecond_client::Error::WrongMachine => CliError::failed(format!(
            "{} didn't answer as the machine the link names, so the session wasn't kept.",
            hut.address()
        )),
        opensecond_client::Error::Refused(_) => {
            CliError::failed(format!("The code didn't work: {error}."))
                .with_fix("Codes work once, for ten minutes: make a new one.")
        }
        other => CliError::from_client(other, &hut.address()),
    }
}

/// `opensecond logout`: off the server (unless `--here`), and the session forgotten here.
pub(crate) fn logout(
    connector: &Connector,
    global: &Global,
    args: &LogoutArgs,
    out: &mut Out,
) -> Result<Exit, CliError> {
    let mut config = connector.config()?;
    let server = Connector::server(global, &config)?;
    let kept = connector.kept_for(&server, &config);
    let hut = connector.open(&server, kept)?;
    let mut revoked = false;
    let mut kept_on_server = None;
    if hut.is_signed_in() && !args.here {
        match hut.device().map(|device| hut.revoke_device(device)) {
            Some(Ok(())) => revoked = true,
            Some(Err(error)) => kept_on_server = Some(error.to_string()),
            None => {}
        }
    }
    hut.sign_out_here().map_err(said(&*hut))?;
    drop(hut);
    credentials::store(connector.dirs(), connector.keychain(), &server, kept)
        .clear()
        .map_err(|error| CliError::failed(format!("couldn't forget the session: {error}")))?;
    if config.server.as_deref() == Some(server.as_str()) {
        config.server = None;
        config.machine = None;
        connector.dirs().save(&config)?;
    }
    if out.json() {
        out.value(&json!({ "server": server, "revoked": revoked }))?;
    } else {
        out.line(&format!("Signed out of {server}."))?;
        if let Some(why) = kept_on_server {
            out.note(&format!(
                "The server still lists this device ({why}); sign it out from another device."
            ));
        }
    }
    Ok(Exit::Ok)
}

/// Asks `question` on stderr and reads one line from stdin, trimmed.
fn ask(question: &str) -> Result<String, CliError> {
    let mut stderr = std::io::stderr();
    write!(stderr, "{question}")
        .and_then(|()| stderr.flush())
        .unwrap_or_default();
    let mut line = String::new();
    std::io::stdin()
        .lock()
        .read_line(&mut line)
        .map_err(|error| CliError::failed(format!("couldn't read the answer: {error}")))?;
    Ok(line.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fake::{FakeHut, connector_with};
    use crate::output::tests::captured;

    fn global(server: Option<&str>) -> Global {
        Global {
            json: false,
            color: crate::args::ColorChoice::Never,
            server: server.map(str::to_owned),
        }
    }

    #[test]
    fn a_code_pairs_and_the_server_is_saved() {
        let dir = tempfile::tempdir().unwrap();
        let fake = FakeHut::new();
        let connector = connector_with(dir.path(), &fake);
        let (mut out, stdout, _) = captured(false);
        let args = PairArgs {
            code: "ABCD-EFGH".to_owned(),
            credentials: Some(CredentialsChoice::File),
        };
        let exit = pair(
            &connector,
            &global(Some("https://hut.example.com/")),
            &args,
            &mut out,
        )
        .unwrap();
        assert_eq!(exit, Exit::Ok);
        assert_eq!(fake.paired_with(), ["ABCD-EFGH"]);
        assert!(
            stdout
                .text()
                .starts_with("Signed in to https://hut.example.com")
        );
        let config = connector.config().unwrap();
        assert_eq!(config.server.as_deref(), Some("https://hut.example.com"));
        assert_eq!(config.credentials, Kept::File);
    }

    #[test]
    fn a_code_without_a_server_is_a_usage_error() {
        let dir = tempfile::tempdir().unwrap();
        let connector = connector_with(dir.path(), &FakeHut::new());
        let (mut out, _, _) = captured(false);
        let args = PairArgs {
            code: "ABCD-EFGH".to_owned(),
            credentials: None,
        };
        let error = pair(&connector, &global(None), &args, &mut out).unwrap_err();
        assert_eq!(error.exit(), Exit::Usage);
    }

    #[test]
    fn a_link_is_paired_only_at_an_address_it_names() {
        let dir = tempfile::tempdir().unwrap();
        let fake = FakeHut::new();
        let connector = connector_with(dir.path(), &fake);
        let (mut out, _, _) = captured(false);
        let id = opensecond_identity::MachineId::of(
            &opensecond_identity::SecretKey::generate()
                .unwrap()
                .public_key(),
        );
        let link = PairingLink::new(id, "ABCD-EFGH", vec!["https://a.example.com".to_owned()])
            .unwrap()
            .to_url();
        let args = PairArgs {
            code: link,
            credentials: None,
        };
        let error = pair(
            &connector,
            &global(Some("https://b.example.com")),
            &args,
            &mut out,
        )
        .unwrap_err();
        assert_eq!(error.exit(), Exit::Usage);
        assert!(fake.paired_with().is_empty(), "the code never left");
    }

    #[test]
    fn login_wont_ask_without_a_terminal() {
        let dir = tempfile::tempdir().unwrap();
        let connector = connector_with(dir.path(), &FakeHut::new());
        let (mut out, _, _) = captured(false);
        let error = login(
            &connector,
            &global(None),
            &LoginArgs { credentials: None },
            &mut out,
            false,
        )
        .unwrap_err();
        assert_eq!(error.exit(), Exit::Usage);
        assert!(error.fix().unwrap().contains("opensecond pair"));
    }

    #[test]
    fn logout_signs_the_device_out_and_forgets_the_server() {
        let dir = tempfile::tempdir().unwrap();
        let fake = FakeHut::signed_in();
        let connector = connector_with(dir.path(), &fake);
        connector
            .dirs()
            .save(&Config {
                server: Some("https://hut.example.com".to_owned()),
                ..Config::default()
            })
            .unwrap();
        let (mut out, stdout, _) = captured(true);
        logout(
            &connector,
            &global(None),
            &LogoutArgs { here: false },
            &mut out,
        )
        .unwrap();
        let body: serde_json::Value = serde_json::from_str(&stdout.text()).unwrap();
        assert_eq!(body["revoked"], true);
        assert_eq!(fake.revoked(), 1);
        assert_eq!(connector.config().unwrap().server, None);
    }
}
