//! `emberhut version`: this program's version, and the platform it was built for.

use serde_json::json;

use crate::args::Global;
use crate::connect::Connector;
use crate::exit::{CliError, Exit};
use crate::output::Out;

/// This CLI's version: the release's, in a release build (`EMBERHUT_CLI_VERSION`), else the
/// crate's.
pub(crate) const VERSION: &str = match option_env!("EMBERHUT_CLI_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// The release's build number, in a build made as a release (`EMBERHUT_BUILD`).
pub(crate) const BUILD: Option<&str> = option_env!("EMBERHUT_BUILD");

/// `emberhut version`.
pub(crate) fn run(connector: &Connector, global: &Global, out: &mut Out) -> Result<Exit, CliError> {
    let config = connector.config()?;
    let server = Connector::server(global, &config).ok();
    if out.json() {
        out.value(&json!({
            "version": VERSION,
            "build": BUILD,
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "server": server,
        }))?;
    } else {
        let build = BUILD.map_or_else(String::new, |build| format!(", build {build}"));
        out.line(&format!(
            "emberhut {VERSION} ({} {}{build})",
            std::env::consts::OS,
            std::env::consts::ARCH
        ))?;
        if let Some(server) = server {
            out.line(&format!("server: {server}"))?;
        }
    }
    Ok(Exit::Ok)
}
