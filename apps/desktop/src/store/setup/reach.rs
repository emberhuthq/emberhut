//! "Let it reach you": how a phone can reach the hut, read from the routes the pairing link
//! carries (the ones the phone tries, in order). A route on the home network is Wi-Fi; one in
//! Tailscale's range (100.64/10) or under its `ts.net` names is Tailscale. When no route is in
//! Tailscale's range, whether Tailscale is on this computer at all tells "not connected" from
//! "not installed".

use std::net::IpAddr;

use emberhut_core::private_network::PrivateRange;
use emberhut_identity::PairingLink;

use super::Store;
use crate::store::devices::NewCode;

/// Where Tailscale stands for the hut.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Tailnet {
    /// Not known yet: the pairing code is still being made, or it came without its link.
    Unknown,
    /// The hut is on a tailnet: its address there (or its name).
    Detected(String),
    /// Tailscale is on this computer, but the hut has no address on a tailnet.
    NotConnected,
    /// Tailscale isn't on this computer.
    NotInstalled,
}

/// The ways a phone reaches the hut.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Ways {
    /// Whether the hut has a route on the home network; `None` while not known.
    pub(crate) wifi: Option<bool>,
    /// Where Tailscale stands.
    pub(crate) tailnet: Tailnet,
}

/// A route's way in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Way {
    /// The home network (a private address, or a `.local` name).
    Wifi,
    /// A tailnet: an address in 100.64/10 or a `ts.net` name.
    Tailscale,
}

/// The host of `route` (a base URL), without its port or an IPv6 address's brackets.
fn host(route: &str) -> Option<&str> {
    let (_, rest) = route.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    if let Some(v6) = authority.strip_prefix('[') {
        return v6.split_once(']').map(|(host, _)| host);
    }
    let host = authority.split(':').next()?;
    (!host.is_empty()).then_some(host)
}

/// The way `route` (a base URL) comes in by, and its host as shown; `None` for any other (the
/// open internet).
fn way(route: &str) -> Option<(Way, String)> {
    let shown = host(route)?;
    if let Ok(ip) = shown.parse::<IpAddr>() {
        return match PrivateRange::of(ip)? {
            PrivateRange::Cgnat => Some((Way::Tailscale, shown.to_owned())),
            _ => Some((Way::Wifi, shown.to_owned())),
        };
    }
    let name = shown.trim_end_matches('.').to_ascii_lowercase();
    let labels: Vec<&str> = name.rsplit('.').take(2).collect();
    if labels == ["net", "ts"] {
        Some((Way::Tailscale, shown.to_owned()))
    } else if labels.first() == Some(&"local") {
        Some((Way::Wifi, shown.to_owned()))
    } else {
        None
    }
}

/// The ways in that `routes` give (`None`: not known yet), Tailscale being on this computer
/// or not (`installed`).
#[must_use]
pub(crate) fn ways(routes: Option<&[String]>, installed: bool) -> Ways {
    let Some(routes) = routes else {
        return Ways {
            wifi: None,
            tailnet: Tailnet::Unknown,
        };
    };
    let found: Vec<(Way, String)> = routes.iter().filter_map(|route| way(route)).collect();
    let tailnet = found.iter().find(|(way, _)| *way == Way::Tailscale).map_or(
        if installed {
            Tailnet::NotConnected
        } else {
            Tailnet::NotInstalled
        },
        |(_, host)| Tailnet::Detected(host.clone()),
    );
    Ways {
        wifi: Some(found.iter().any(|(way, _)| *way == Way::Wifi)),
        tailnet,
    }
}

/// Where Tailscale lives when it is installed outside the search path: the Mac's app and
/// Homebrew's (an app's search path leaves Homebrew out), and Windows' program folder.
const TAILSCALE_PATHS: &[&str] = if cfg!(target_os = "macos") {
    &[
        "/Applications/Tailscale.app",
        "/opt/homebrew/bin/tailscale",
        "/usr/local/bin/tailscale",
    ]
} else if cfg!(windows) {
    &[r"C:\Program Files\Tailscale\tailscale.exe"]
} else {
    &[]
};

/// Whether Tailscale is installed on this computer: its command on the search path (`path`,
/// as `PATH` gives it), or where it lives outside it.
#[must_use]
pub(crate) fn tailscale_installed(path: Option<&std::ffi::OsStr>) -> bool {
    let command = if cfg!(windows) {
        "tailscale.exe"
    } else {
        "tailscale"
    };
    let on_path =
        path.is_some_and(|path| std::env::split_paths(path).any(|dir| dir.join(command).is_file()));
    on_path
        || TAILSCALE_PATHS
            .iter()
            .any(|place| std::path::Path::new(place).exists())
}

/// [`tailscale_installed`] on this computer's search path.
#[must_use]
pub(crate) fn tailscale_installed_here() -> bool {
    tailscale_installed(std::env::var_os("PATH").as_deref())
}

impl Store {
    /// The ways a phone reaches the hut, by the pairing code's link.
    #[must_use]
    pub(crate) fn reach_ways(&self) -> Ways {
        let link = match self.new_code() {
            Some(NewCode::Made(code)) => code
                .link
                .as_deref()
                .and_then(|link| PairingLink::parse(link).ok()),
            _ => None,
        };
        ways(
            link.as_ref().map(PairingLink::routes),
            self.setup.home.tailscale_installed(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(routes: &[&str], installed: bool) -> Ways {
        let routes: Vec<String> = routes.iter().map(|route| (*route).to_owned()).collect();
        ways(Some(&routes), installed)
    }

    #[test]
    fn a_tailnet_address_is_tailscale_and_a_home_one_is_wifi() {
        assert_eq!(
            of(
                &["http://192.168.1.10:18990", "http://100.64.0.5:18990"],
                false
            ),
            Ways {
                wifi: Some(true),
                tailnet: Tailnet::Detected("100.64.0.5".to_owned()),
            }
        );
        assert_eq!(of(&["http://hut.local:18990"], false).wifi, Some(true));
        assert_eq!(of(&["http://[fd00::4]:18990"], false).wifi, Some(true));
    }

    #[test]
    fn without_a_tailnet_route_installed_says_which() {
        assert_eq!(
            of(&["http://10.0.0.5:18990"], true).tailnet,
            Tailnet::NotConnected
        );
        let none = of(&["https://emberhut.example.com/"], false);
        assert_eq!(none.tailnet, Tailnet::NotInstalled);
        assert_eq!(none.wifi, Some(false), "the open internet is neither");
    }

    #[test]
    fn tailscale_is_found_on_the_search_path() {
        let dir = std::env::temp_dir().join(format!("tailscale-here-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let command = dir.join(if cfg!(windows) {
            "tailscale.exe"
        } else {
            "tailscale"
        });
        std::fs::write(&command, b"").unwrap();
        let path = std::env::join_paths([dir.clone()]).unwrap();
        assert!(tailscale_installed(Some(&path)));
        std::fs::remove_file(&command).unwrap();
        if TAILSCALE_PATHS
            .iter()
            .all(|place| !std::path::Path::new(place).exists())
        {
            assert!(!tailscale_installed(Some(&path)), "gone from the path");
        }
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn before_the_link_nothing_is_known() {
        assert_eq!(
            ways(None, true),
            Ways {
                wifi: None,
                tailnet: Tailnet::Unknown,
            }
        );
    }
}
