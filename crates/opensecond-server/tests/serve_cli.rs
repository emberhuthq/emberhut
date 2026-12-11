//! CLI/config integration tests for `opensecond_server::serve` that run without constructing
//! `TestApp` (isolated into their own binary so `tests/services` avoids linking the full
//! production `dependencies()` graph alongside the fake test harness).

use std::time::Duration;

#[tokio::test]
async fn serve_refuses_report_mode_with_a_public_url_before_opening_anything() {
    use clap::Parser as _;
    use opensecond_server::config::{Cli, Command, InvalidConfig};

    let dir = tempfile::tempdir().unwrap();
    let database = dir.path().join("opensecond.db");
    let url = opensecond_db::DatabaseUrl::from_path(&database)
        .unwrap()
        .to_string();
    let cli = Cli::try_parse_from([
        "opensecond-server",
        "--auth-mode",
        "report",
        "--public-url",
        "https://opensecond.example.com",
        "--listen",
        "127.0.0.1:0",
        "--database-url",
        &url,
    ])
    .unwrap();
    let Command::Serve(config) = cli.into_command() else {
        panic!("serving is the default");
    };
    // Were the refusal skipped, the server would serve until the timeout.
    let refused = tokio::time::timeout(
        Duration::from_secs(10),
        opensecond_server::serve(&config, std::future::pending()),
    )
    .await
    .expect("serve returns at once");
    assert!(
        matches!(
            refused,
            Err(opensecond_server::RunError::Config(
                InvalidConfig::ReportInPublic
            ))
        ),
        "{refused:?}"
    );
    assert!(!database.exists(), "no database was made");
}
