//! The hosted account's public settings an official build carries (ADR 0007, section 5): an
//! issuer, a public OAuth client's id and host names, never secrets. CI's release jobs take them
//! from the repository's variables; on the Mac, `release mac` takes each from the environment
//! when it's set there, else from the same repository variables (`gh variable list`), and stops
//! when one is missing, so a signed app never ships without sign-in. Mobile store builds read
//! theirs at build time too, from the environment or `apps/mobile/.env*`; the mobile legs warn
//! when neither has them.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::Command;

use anyhow::bail;

use crate::cmd;
use crate::release::feed::REPOSITORY;
use crate::say;

/// The desktop app's settings, as `apps/desktop/scripts/accountBuildEnv.ts` reads them.
pub(crate) const DESKTOP: [&str; 5] = [
    "OPENSECOND_ACCOUNT_ISSUER",
    "OPENSECOND_ACCOUNT_CLIENT_ID",
    "OPENSECOND_DIRECTORY_URL",
    "OPENSECOND_RELAY_DOMAIN",
    "OPENSECOND_ASSOCIATED_DOMAIN",
];

/// The mobile app's, as `apps/mobile/src/config/account.ts` reads them.
pub(crate) const MOBILE: [&str; 2] = [
    "EXPO_PUBLIC_OPENSECOND_CLERK_PUBLISHABLE_KEY",
    "EXPO_PUBLIC_OPENSECOND_DIRECTORY_URL",
];

/// The files Expo loads variables from for a release build, in `apps/mobile`.
const MOBILE_ENV_FILES: [&str; 4] = [
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local",
];

/// Settings found, by name, and the names nobody set.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Resolved {
    pub(crate) values: Vec<(&'static str, String)>,
    pub(crate) missing: Vec<&'static str>,
}

/// The `gh variable list` command for the repository.
#[must_use]
pub(crate) fn variables_command() -> Command {
    let mut command = Command::new("gh");
    command.args([
        "variable",
        "list",
        "--json",
        "name,value",
        "--repo",
        REPOSITORY,
    ]);
    command
}

/// The repository variables in `gh variable list --json name,value` output, by name.
#[must_use]
pub(crate) fn parse_variables(json: &str) -> BTreeMap<String, String> {
    let Ok(serde_json::Value::Array(rows)) = serde_json::from_str(json) else {
        return BTreeMap::new();
    };
    rows.iter()
        .filter_map(|row| {
            Some((
                row["name"].as_str()?.to_owned(),
                row["value"].as_str()?.to_owned(),
            ))
        })
        .collect()
}

/// Each of `names` from `env` when it's set there (not blank), else from `repo`.
#[must_use]
pub(crate) fn resolve(
    names: &[&'static str],
    env: impl Fn(&str) -> Option<String>,
    repo: &BTreeMap<String, String>,
) -> Resolved {
    let mut resolved = Resolved::default();
    for &name in names {
        let value = env(name)
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .or_else(|| {
                repo.get(name)
                    .map(|value| value.trim().to_owned())
                    .filter(|value| !value.is_empty())
            });
        match value {
            Some(value) => resolved.values.push((name, value)),
            None => resolved.missing.push(name),
        }
    }
    resolved
}

fn from_env(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// The desktop settings for `release mac`, the repository's variables filling what the
/// environment lacks.
///
/// # Errors
///
/// Fails when a setting is in neither, as a signed app without them has no sign-in.
pub(crate) fn desktop() -> anyhow::Result<Vec<(&'static str, String)>> {
    let mut resolved = resolve(&DESKTOP, from_env, &BTreeMap::new());
    if !resolved.missing.is_empty() {
        say("Reading the account settings the environment lacks from the repository's variables");
        let repo = cmd::stdout(&mut variables_command()).map_or_else(
            |err| {
                say(&format!(
                    "couldn't list the repository's variables: {err:#}"
                ));
                BTreeMap::new()
            },
            |json| parse_variables(&json),
        );
        resolved = resolve(&DESKTOP, from_env, &repo);
    }
    if !resolved.missing.is_empty() {
        bail!(
            "the account settings {} are set neither here nor as repository variables; a release \
             without them has no sign-in",
            resolved.missing.join(", ")
        );
    }
    Ok(resolved.values)
}

/// The mobile settings neither the environment nor `mobile_dir`'s `.env*` files set.
#[must_use]
pub(crate) fn mobile_missing(
    mobile_dir: &Path,
    env: impl Fn(&str) -> Option<String>,
) -> Vec<&'static str> {
    let files: Vec<String> = MOBILE_ENV_FILES
        .iter()
        .filter_map(|name| fs::read_to_string(mobile_dir.join(name)).ok())
        .collect();
    let in_files = |name: &str| {
        files.iter().flat_map(|text| text.lines()).any(|line| {
            line.trim()
                .strip_prefix("export ")
                .unwrap_or(line.trim())
                .strip_prefix(name)
                .and_then(|rest| rest.trim_start().strip_prefix('='))
                .is_some_and(|value| !value.trim().trim_matches(['"', '\'']).is_empty())
        })
    };
    MOBILE
        .into_iter()
        .filter(|name| env(name).is_none_or(|value| value.trim().is_empty()) && !in_files(name))
        .collect()
}

/// Warns when a mobile store build would have no account (`release android`, `release ios`).
pub(crate) fn warn_mobile(mobile_dir: &Path) {
    let missing = mobile_missing(mobile_dir, from_env);
    if !missing.is_empty() {
        say(&format!(
            "warning: {} unset (environment and apps/mobile/.env*): this build will have no \
             account; the repository variables of the same names hold the official values",
            missing.join(", ")
        ));
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{
        DESKTOP, MOBILE, Resolved, mobile_missing, parse_variables, resolve, variables_command,
    };
    use crate::cmd::describe;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: BTreeMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name| map.get(name).cloned()
    }

    #[test]
    fn the_variables_come_from_gh_for_the_repository() {
        assert_eq!(
            describe(&variables_command()),
            "gh variable list --json name,value --repo opensecond/opensecond"
        );
        let repo = parse_variables(
            r#"[{"name":"OPENSECOND_ACCOUNT_ISSUER","value":"https://auth.example.com"},{"name":"X","updatedAt":"t"}]"#,
        );
        assert_eq!(
            repo,
            BTreeMap::from([(
                "OPENSECOND_ACCOUNT_ISSUER".to_owned(),
                "https://auth.example.com".to_owned()
            )])
        );
        assert!(parse_variables("not json").is_empty());
    }

    #[test]
    fn the_environment_wins_and_the_repository_fills_the_rest() {
        let repo = parse_variables(
            r#"[
              {"name":"OPENSECOND_ACCOUNT_ISSUER","value":"https://auth.example.com"},
              {"name":"OPENSECOND_ACCOUNT_CLIENT_ID","value":"example-client"},
              {"name":"OPENSECOND_DIRECTORY_URL","value":"https://relay.example.com"},
              {"name":"OPENSECOND_RELAY_DOMAIN","value":" "}
            ]"#,
        );
        let env = env_of(&[
            ("OPENSECOND_ACCOUNT_ISSUER", "https://self.example.org "),
            ("OPENSECOND_RELAY_DOMAIN", ""),
            ("OPENSECOND_ASSOCIATED_DOMAIN", "example.org"),
        ]);
        assert_eq!(
            resolve(&DESKTOP, env, &repo),
            Resolved {
                values: vec![
                    (
                        "OPENSECOND_ACCOUNT_ISSUER",
                        "https://self.example.org".to_owned()
                    ),
                    ("OPENSECOND_ACCOUNT_CLIENT_ID", "example-client".to_owned()),
                    (
                        "OPENSECOND_DIRECTORY_URL",
                        "https://relay.example.com".to_owned()
                    ),
                    ("OPENSECOND_ASSOCIATED_DOMAIN", "example.org".to_owned()),
                ],
                missing: vec!["OPENSECOND_RELAY_DOMAIN"],
            }
        );
    }

    #[test]
    fn mobile_settings_count_from_the_environment_or_the_env_files() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(mobile_missing(dir.path(), env_of(&[])), MOBILE.to_vec());

        std::fs::write(
            dir.path().join(".env.local"),
            "# set\nexport EXPO_PUBLIC_OPENSECOND_DIRECTORY_URL = \"https://relay.example.com\"\n\
             EXPO_PUBLIC_OPENSECOND_CLERK_PUBLISHABLE_KEY=\n",
        )
        .unwrap();
        assert_eq!(
            mobile_missing(dir.path(), env_of(&[])),
            vec!["EXPO_PUBLIC_OPENSECOND_CLERK_PUBLISHABLE_KEY"]
        );
        let with_key = env_of(&[(
            "EXPO_PUBLIC_OPENSECOND_CLERK_PUBLISHABLE_KEY",
            "example-key",
        )]);
        assert_eq!(mobile_missing(dir.path(), with_key), Vec::<&str>::new());
    }
}
