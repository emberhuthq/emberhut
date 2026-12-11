//! The providers file's import, against an install shaped like a real one: no login lost, no
//! file the owner had changed, and every account picked exactly as before.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use opensecond_core::providers::{DriverKind, ProviderPatch, ProviderRecord};

use super::store::{ACP_ID, BACKUP_SUFFIX, ProviderStore};
use crate::accounts::list::parse_accounts;
use crate::accounts::{Account, Accounts, Logins, Ranked, Use, Work, rank};
use crate::config::{AcpSetup, Config};
use crate::engine::{Agent, AgentOutput, Engine, EngineError, Launch};

/// The accounts file a live runner reads (`accountsFile`).
const RUNNER_FILE: &str = r#"[
  {"id": "dev1", "name": "Team Max 1", "configDir": "~/.claude-dev1", "order": 1, "groups": ["client"], "groupsOnly": true},
  {"id": "dev2", "name": "Team Max 2", "configDir": "~/.claude-dev2", "order": 1, "groups": ["client"], "groupsOnly": true},
  {"id": "dev4", "name": "Team Max 4", "configDir": "~/.claude-dev4", "order": 1, "groups": ["client"], "groupsOnly": true,
   "enabled": false, "note": "paused"},
  {"id": "dev5", "name": "Team Max 5", "configDir": "~/.claude-dev5", "order": 1, "groups": ["client"], "groupsOnly": true,
   "enabled": false, "note": "paused"},
  {"id": "team", "name": "Team Max", "configDir": "~/.claude-team", "order": 2, "groups": ["client"], "groupsOnly": true},
  {"id": "personal", "name": "Personal Claude", "order": 4}
]
"#;

/// The older `accounts.json` beside it: the same accounts in the older keys, and one more.
const OLDER_FILE: &str = r#"[
  {"id": "dev1", "name": "Team Max 1", "dir": "~/.claude-dev1", "scope": "client", "order": 1},
  {"id": "dev2", "name": "Team Max 2", "dir": "~/.claude-dev2", "scope": "client", "order": 1},
  {"id": "dev4", "name": "Team Max 4", "dir": "~/.claude-dev4", "scope": "client", "order": 1, "enabled": false},
  {"id": "dev5", "name": "Team Max 5", "dir": "~/.claude-dev5", "scope": "client", "order": 1, "enabled": false},
  {"id": "team", "name": "Team Max", "dir": "~/.claude-team", "scope": "client", "order": 2},
  {"id": "personal", "name": "Personal Claude", "dir": null, "scope": "any", "order": 4},
  {"id": "alt", "name": "Alt Claude", "dir": "~/.claude-alt", "scope": "any", "order": 3, "enabled": false}
]
"#;

#[derive(Debug)]
struct NoEngine;
impl Engine for NoEngine {
    fn start(
        &self,
        _: &Launch,
    ) -> Result<(Agent, tokio::sync::mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        Err(EngineError::Ended)
    }
}

/// A user's home with a runner home in it, holding both files and the settings.
fn install() -> (tempfile::TempDir, Config) {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("runner");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::write(home.join("accounts-list.json"), RUNNER_FILE).unwrap();
    std::fs::write(home.join("accounts.json"), OLDER_FILE).unwrap();
    std::fs::write(
        home.join(crate::config::CONFIG_FILE),
        r#"{"accountsFile": "accounts-list.json", "groups": {"client": {"folders": "client"}}}"#,
    )
    .unwrap();
    let (user, runner) = (
        dir.path().to_str().unwrap().to_owned(),
        home.to_str().unwrap().to_owned(),
    );
    let env = move |k: &str| match k {
        "HOME" => Some(user.clone()),
        "OPENSECOND_RUNNER_HOME" => Some(runner.clone()),
        "PATH" => Some(String::new()),
        _ => None,
    };
    let mut config = Config::load(&env, "pc").unwrap();
    config.acp = Some(AcpSetup {
        command: dir.path().join("bin/agy"),
        args: Vec::new(),
        models: vec!["qwen-coder".to_owned()],
    });
    (dir, config)
}

fn accounts_of(records: &[ProviderRecord]) -> Vec<Account> {
    records
        .iter()
        .filter(|r| r.driver.is_account())
        .map(Account::from)
        .collect()
}

/// Folders in the user's home that look like an agent's: the import must make none.
fn agent_folders(user: &Path) -> Vec<String> {
    std::fs::read_dir(user)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.starts_with(".claude"))
        .collect()
}

#[test]
fn an_install_imports_once_with_every_account_as_it_was() {
    let (dir, config) = install();
    let runner = config.home.clone();
    let before = (
        std::fs::read(runner.join("accounts-list.json")).unwrap(),
        std::fs::read(runner.join("accounts.json")).unwrap(),
        std::fs::read(runner.join(crate::config::CONFIG_FILE)).unwrap(),
    );
    let store = ProviderStore::new(&config);
    let made = store.ensure().unwrap().expect("the first start imports");
    assert_eq!(
        made.ids,
        [
            "dev1", "dev2", "dev4", "dev5", "team", "personal", "alt", ACP_ID
        ]
    );
    assert_eq!(made.from.len(), 2);

    let list = store.read().unwrap();
    let by_id: HashMap<&str, &ProviderRecord> = list.iter().map(|r| (r.id.as_str(), r)).collect();
    let client = vec!["client".to_owned()];
    for (id, order, enabled, dir, groups) in [
        ("dev1", Some(1), true, Some("~/.claude-dev1"), &client),
        ("dev2", Some(1), true, Some("~/.claude-dev2"), &client),
        ("dev4", Some(1), false, Some("~/.claude-dev4"), &client),
        ("dev5", Some(1), false, Some("~/.claude-dev5"), &client),
        ("team", Some(2), true, Some("~/.claude-team"), &client),
        ("personal", Some(4), true, None, &Vec::new()),
        ("alt", Some(3), false, Some("~/.claude-alt"), &Vec::new()),
    ] {
        let r = by_id[id];
        assert_eq!(r.driver, DriverKind::Claude, "{id}");
        assert_eq!(r.order, order, "{id}");
        assert_eq!(r.enabled, enabled, "{id}");
        assert_eq!(r.config_dir.as_deref(), dir, "{id}");
        assert_eq!(&r.groups, groups, "{id}");
        assert_eq!(r.groups_only, !groups.is_empty(), "{id}");
    }
    assert_eq!(by_id["dev4"].note.as_deref(), Some("paused"));
    assert_eq!(by_id["personal"].label, "Personal Claude");
    let acp = by_id[ACP_ID];
    assert_eq!(
        (
            acp.driver.clone(),
            acp.label.as_str(),
            acp.acp_models.clone()
        ),
        (DriverKind::Acp, "agy", vec!["qwen-coder".to_owned()])
    );

    // The files it read are as they were, with a copy of each beside them.
    let after = (
        std::fs::read(runner.join("accounts-list.json")).unwrap(),
        std::fs::read(runner.join("accounts.json")).unwrap(),
        std::fs::read(runner.join(crate::config::CONFIG_FILE)).unwrap(),
    );
    assert_eq!(before, after);
    for (file, bytes) in [
        ("accounts-list.json", &before.0),
        ("accounts.json", &before.1),
    ] {
        let copy = runner.join(format!("{file}{BACKUP_SUFFIX}"));
        assert_eq!(&std::fs::read(&copy).unwrap(), bytes, "{file}");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let bits = std::fs::metadata(store.file())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(bits & 0o777, 0o600);
    }
    assert!(
        agent_folders(dir.path()).is_empty(),
        "no agent folder is touched"
    );

    // The owner's change stays, and a second start never imports again.
    store
        .update(
            "dev1",
            &ProviderPatch {
                enabled: Some(false),
                ..ProviderPatch::default()
            },
        )
        .unwrap();
    std::fs::remove_file(runner.join(format!("accounts.json{BACKUP_SUFFIX}"))).unwrap();
    let again = ProviderStore::new(&config);
    assert!(again.ensure().unwrap().is_none());
    assert!(!again.get("dev1").unwrap().unwrap().enabled);
    assert!(
        !runner
            .join(format!("accounts.json{BACKUP_SUFFIX}"))
            .exists(),
        "nothing is read or copied again"
    );
    assert_eq!(again.read().unwrap().len(), list.len());
}

#[test]
fn a_backup_already_there_is_kept() {
    let (_dir, config) = install();
    let copy = config.home.join(format!("accounts.json{BACKUP_SUFFIX}"));
    std::fs::write(&copy, "an earlier copy").unwrap();
    ProviderStore::new(&config).ensure().unwrap();
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), "an earlier copy");
}

#[test]
fn an_older_file_alone_imports_too() {
    let (_dir, mut config) = install();
    std::fs::remove_file(config.home.join("accounts-list.json")).unwrap();
    config.acp = None;
    let store = ProviderStore::new(&config);
    let made = store.ensure().unwrap().unwrap();
    assert_eq!(
        made.ids,
        ["dev1", "dev2", "dev4", "dev5", "team", "personal", "alt"]
    );
    let dev1 = store.get("dev1").unwrap().unwrap();
    assert_eq!(dev1.groups, ["client"]);
    assert!(dev1.groups_only);
    assert!(store.get("personal").unwrap().unwrap().config_dir.is_none());
}

/// The ranking's ids and rooms, to compare two lists' picks.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "a room is 0-100, compared to a tenth"
)]
fn picks(r: &[Ranked]) -> Vec<(String, u64)> {
    r.iter()
        .map(|x| (x.account.id.clone(), (x.room * 10.0).round() as u64))
        .collect()
}

fn used(id: &str, five: Option<f64>, week: Option<f64>) -> Use {
    Use {
        id: id.to_owned(),
        used5h: five,
        used7d: week,
        ..Use::default()
    }
}

/// The accounts' use in each case: none seen, some nearly full, some out or signed out.
fn uses() -> Vec<HashMap<String, Use>> {
    let out = Use {
        limited_until: Some("2999-01-01T00:00:00.000Z".to_owned()),
        ..used("dev1", Some(100.0), None)
    };
    let signed_out = Use {
        error: Some(crate::accounts::NOT_LOGGED_IN.to_owned()),
        ..used("dev2", None, None)
    };
    let cases = [
        vec![],
        vec![
            used("dev1", Some(95.0), Some(40.0)),
            used("dev2", Some(10.0), Some(20.0)),
            used("team", Some(50.0), None),
            used("personal", Some(20.0), Some(30.0)),
        ],
        vec![
            used("dev2", Some(3.0), Some(91.0)),
            used("team", Some(3.0), Some(2.0)),
            used("personal", None, Some(99.0)),
        ],
        vec![out, signed_out, used("personal", Some(70.0), Some(5.0))],
    ];
    cases
        .into_iter()
        .map(|c| c.into_iter().map(|u| (u.id.clone(), u)).collect())
        .collect()
}

#[test]
fn every_pick_is_the_same_over_the_imported_list() {
    let (_dir, config) = install();
    let original = parse_accounts(RUNNER_FILE, "accounts-list.json").unwrap();
    let store = ProviderStore::new(&config);
    let imported = accounts_of(&store.read().unwrap());
    assert_eq!(imported.len(), original.len() + 1, "alt joins, turned off");

    let ids: Vec<Option<String>> = std::iter::once(None)
        .chain(
            ["dev1", "dev2", "dev4", "team", "personal", "alt"]
                .iter()
                .map(|s| Some((*s).to_owned())),
        )
        .collect();
    let mut cases = 0;
    let mut seen_picks = std::collections::BTreeSet::new();
    for in_groups in [vec![], vec!["client".to_owned()]] {
        for prefer in &ids {
            for exclude in [vec![], vec!["dev1".to_owned()], vec!["personal".to_owned()]] {
                for opt_in in [false, true] {
                    for default in [None, Some("personal"), Some("team"), Some("dev4")] {
                        for model in [None, Some("opus"), Some("global.anthropic.claude-x")] {
                            for use_map in &uses() {
                                for signed_in in [None, Some("dev1"), Some("personal")] {
                                    let w = Work {
                                        opt_in,
                                        model: model.map(str::to_owned),
                                        exclude: exclude.clone(),
                                        prefer: prefer.clone(),
                                        ..Work::default()
                                    };
                                    let logged_in =
                                        |a: &Account| signed_in.is_none_or(|out| a.id != out);
                                    let use_of = |id: &str| use_map.get(id).cloned();
                                    let before = picks(&rank(
                                        original.clone(),
                                        &w,
                                        &in_groups,
                                        default,
                                        logged_in,
                                        use_of,
                                    ));
                                    let after = picks(&rank(
                                        imported.clone(),
                                        &w,
                                        &in_groups,
                                        default,
                                        logged_in,
                                        use_of,
                                    ));
                                    assert_eq!(
                                        before, after,
                                        "groups {in_groups:?} prefer {prefer:?} exclude {exclude:?} \
                                         opt-in {opt_in} default {default:?} model {model:?}"
                                    );
                                    seen_picks.insert(
                                        before.iter().map(|p| p.0.clone()).collect::<Vec<_>>(),
                                    );
                                    cases += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    assert!(cases > 10_000);
    // The matrix reaches real choices, not only empty lists.
    for expected in [
        vec!["dev1", "dev2", "team"],
        vec!["dev2", "team", "dev1"],
        vec!["personal"],
        vec![],
    ] {
        let expected: Vec<String> = expected.into_iter().map(str::to_owned).collect();
        assert!(seen_picks.contains(&expected), "{expected:?}");
    }
}

#[tokio::test]
async fn the_runners_accounts_read_the_imported_list() {
    let (dir, config) = install();
    for id in ["dev1", "dev2", "team"] {
        let folder = dir.path().join(format!(".claude-{id}"));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(".credentials.json"), "{}").unwrap();
    }
    std::fs::create_dir_all(dir.path().join(".claude")).unwrap();
    std::fs::write(dir.path().join(".claude/.credentials.json"), "{}").unwrap();
    let logins = Logins::new(dir.path().to_path_buf(), config.secrets_dir(), false);
    let a = Accounts::in_memory(&config, logins, Arc::new(NoEngine))
        .await
        .unwrap();
    let ids = |w: &Work| {
        a.ranked(w)
            .into_iter()
            .map(|r| r.account.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&Work::default()), ["personal"]);
    let client = Work {
        cwd: Some("/w/client/app".to_owned()),
        ..Work::default()
    };
    assert_eq!(ids(&client), ["dev1", "dev2", "team"]);
    assert_eq!(
        a.list().iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
        ["dev1", "dev2", "dev4", "dev5", "team", "personal", "alt"],
        "the ACP agent is no account"
    );
    // Taking an account off keeps the ACP agent's instance.
    a.remove("alt").await.unwrap().unwrap();
    let left = a.providers().read().unwrap();
    assert!(left.iter().any(|r| r.id.as_str() == ACP_ID));
    assert!(left.iter().all(|r| r.id.as_str() != "alt"));
    assert!(a.remove(ACP_ID).await.unwrap().is_none());
}
