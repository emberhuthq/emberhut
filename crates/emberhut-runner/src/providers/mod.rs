//! The runner's provider instances: each agent runtime it has, by a stable id. The Claude Code
//! logins and pay-per-token accounts the failover picks among (`crate::accounts`) are
//! instances of the `claude` and `http` drivers; the ACP agent is the `acp` instance.
//!
//! They live in one file, `providers.json` ([`store`]), which the runner serves as
//! `GET /providers` with each instance's health ([`health`]) and changes with
//! `PUT /providers/{id}` (its label, accent and whether it may be picked).

use emberhut_api::providers::{
    ProviderAuth, ProviderDriver, ProviderHealth, ProviderInstance, ProviderSource,
};
use emberhut_api::time::Timestamp as WireTime;
use emberhut_core::providers::{
    AuthState, DriverKind, InstanceSource, ProviderInstanceView, ProviderRecord, RuntimeHealth,
};

use crate::accounts::{Account, Accounts};
use crate::engine::switch::Engines;

#[cfg(test)]
mod contract;
pub mod health;
pub mod store;

pub use health::Health;
pub use store::{ProviderStore, ProvidersError, UpdateError};

/// The instances in failover order: accounts first (opt-in ones last of them, the default
/// account first of the rest, then by their order, then as the file lists them), then the
/// other instances as listed.
#[must_use]
pub fn failover_order(
    mut records: Vec<ProviderRecord>,
    default: Option<&str>,
) -> Vec<ProviderRecord> {
    records.sort_by_key(|r| {
        let not_default = Some(r.id.as_str()) != default;
        (
            !r.driver.is_account(),
            r.opt_in && not_default,
            not_default,
            r.order.unwrap_or(i64::MAX),
        )
    });
    records
}

/// An instance's health now: its program's last answer, and for an account its login as its
/// usage look last found it (a turned-off one isn't looked at).
#[must_use]
pub fn health_of(record: &ProviderRecord, accounts: &Accounts, engines: &Engines) -> RuntimeHealth {
    let programs = engines.health();
    match record.driver {
        DriverKind::Claude | DriverKind::Http => {
            let account = Account::from(record);
            let auth = health::auth_of(
                &account,
                accounts.use_of(&account.id).as_ref(),
                record.enabled && accounts.logins.logged_in(&account),
            );
            health::runtime(programs.claude().as_ref(), auth)
        }
        DriverKind::Acp => health::runtime(programs.acp().as_ref(), AuthState::Unknown),
        DriverKind::Other(_) => RuntimeHealth::default(),
    }
}

/// An instance as the wire carries it.
#[must_use]
pub fn wire(view: ProviderInstanceView) -> ProviderInstance {
    let h = view.health;
    ProviderInstance {
        id: view.id.to_string(),
        driver: ProviderDriver::from(view.driver.as_str()),
        device: view.device,
        label: view.label,
        initials: view.initials,
        accent: view.accent.map(String::from),
        enabled: view.enabled,
        order: view.order,
        groups: view.groups,
        groups_only: view.groups_only,
        health: ProviderHealth {
            installed: h.installed,
            version: h.version,
            auth: ProviderAuth::from(h.auth.word()),
            auth_detail: h.auth.detail().map(str::to_owned),
            checked_at: h
                .checked_at
                .map(|t| WireTime::new(t.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())),
            error: h.error,
        },
        source: ProviderSource::from(match view.source {
            InstanceSource::Runner => "runner",
            InstanceSource::Server => "server",
        }),
        config: std::collections::BTreeMap::new(),
        secrets: std::collections::BTreeMap::new(),
        env: Vec::new(),
        modes: Vec::new(),
    }
}

/// One instance of this runner (`device`) with its health, as the wire carries it.
#[must_use]
pub fn instance(
    record: &ProviderRecord,
    accounts: &Accounts,
    engines: &Engines,
    device: &str,
) -> ProviderInstance {
    let health = health_of(record, accounts, engines);
    wire(ProviderInstanceView::of(record, device, health))
}

/// Every instance of this runner (`device`), in failover order, with its health.
///
/// # Errors
/// The providers file is wrong.
pub fn instances(
    accounts: &Accounts,
    engines: &Engines,
    device: &str,
) -> Result<Vec<ProviderInstance>, ProvidersError> {
    let records = accounts.providers().read()?;
    let default = accounts.default_account();
    Ok(failover_order(records, default.as_deref())
        .iter()
        .map(|r| instance(r, accounts, engines, device))
        .collect())
}

#[cfg(test)]
mod tests {
    use emberhut_core::providers::InstanceId;

    use super::*;

    fn record(id: &str, driver: DriverKind, order: Option<i64>) -> ProviderRecord {
        let mut r = ProviderRecord::new(InstanceId::new(id).unwrap(), driver, id);
        r.order = order;
        r
    }

    #[test]
    fn instances_list_in_failover_order() {
        let mut opt = record("opt", DriverKind::Claude, Some(0));
        opt.opt_in = true;
        let list = vec![
            record("acp", DriverKind::Acp, None),
            record("personal", DriverKind::Claude, Some(4)),
            opt,
            record("team", DriverKind::Claude, Some(2)),
            record("dev1", DriverKind::Claude, Some(1)),
            record("dev2", DriverKind::Claude, Some(1)),
            record("loose", DriverKind::Http, None),
        ];
        let ids = |default| {
            failover_order(list.clone(), default)
                .iter()
                .map(|r| r.id.to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            ids(None),
            ["dev1", "dev2", "team", "personal", "loose", "opt", "acp"]
        );
        assert_eq!(
            ids(Some("personal")),
            ["personal", "dev1", "dev2", "team", "loose", "opt", "acp"]
        );
    }

    #[test]
    fn health_reads_as_the_wire_says_it() {
        let r = record("dev1", DriverKind::Claude, Some(1));
        let health = RuntimeHealth {
            installed: true,
            version: Some("2.1.341".to_owned()),
            auth: AuthState::Authenticated(Some("max".to_owned())),
            checked_at: Some("2026-12-10T10:00:00Z".parse().unwrap()),
            error: None,
        };
        let w = wire(ProviderInstanceView::of(&r, "pc", health));
        let json = serde_json::to_value(&w).unwrap();
        assert_eq!(json["health"]["auth"], "authenticated");
        assert_eq!(json["health"]["authDetail"], "max");
        assert_eq!(json["health"]["checkedAt"], "2026-12-10T10:00:00.000Z");
        assert_eq!(json["source"], "runner");
        assert_eq!(json["initials"], "DE");
    }
}
