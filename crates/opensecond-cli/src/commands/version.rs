//! `opensecond version`: this program's version, and the platform it was built for.

use serde_json::json;

use crate::args::Global;
use crate::connect::Connector;
use crate::exit::{CliError, Exit};
use crate::output::Out;

/// This CLI's version: the release's, in a release build (`OPENSECOND_CLI_VERSION`), else the
/// crate's.
pub(crate) const VERSION: &str = match option_env!("OPENSECOND_CLI_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// The release's build number, in a build made as a release (`OPENSECOND_BUILD`).
pub(crate) const BUILD: Option<&str> = option_env!("OPENSECOND_BUILD");

/// `opensecond version`.
pub(crate) fn run(connector: &Connector, global: &Global, out: &mut Out) -> Result<Exit, CliError> {
    let config = connector.config()?;
    let server = Connector::server(global, &config).ok();
    // The server's version, when this computer is signed in to it and it says it.
    let server_version = connector
        .signed_in(global)
        .ok()
        .and_then(|hut| hut.auth_status().ok())
        .and_then(|auth| auth.version);
    if out.json() {
        out.value(&json!({
            "version": VERSION,
            "build": BUILD,
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "server": server,
            "serverVersion": server_version,
        }))?;
    } else {
        let build = BUILD.map_or_else(String::new, |build| format!(", build {build}"));
        out.line(&format!(
            "opensecond {VERSION} ({} {}{build})",
            std::env::consts::OS,
            std::env::consts::ARCH
        ))?;
        match (server, server_version) {
            (Some(server), Some(version)) => out.line(&format!("server: {server} (v{version})"))?,
            (Some(server), None) => out.line(&format!("server: {server}"))?,
            (None, _) => {}
        }
    }
    Ok(Exit::Ok)
}
