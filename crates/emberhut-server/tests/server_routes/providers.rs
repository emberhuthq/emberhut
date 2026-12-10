//! `GET /api/providers` and `PATCH /api/providers/{device}/{id}`: the server's own accounts and
//! every runner's instances, a runner that doesn't answer, a change forwarded to the runner
//! that holds the instance, its refusals, and the engines `GET /api/runners` lists.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use emberhut_api::agent_provider::{ClaudeCliState, ClaudeCliStatus};
use emberhut_api::paths;
use emberhut_api::providers::{
    ProviderAuth, ProviderDriver, ProviderInstance, ProviderSource, ProvidersPage,
};
use emberhut_api::runner::pairing::RunnersPage;
use emberhut_server::app::{Dependencies, WorkerSetup};
use emberhut_server::config::AuthMode;
use emberhut_server::services::agent_provider::{ClaudeCliProbe, ClaudeProbeRequest};
use emberhut_server::services::claude::AgentAccount;
use emberhut_server::services::workers::WorkerRuntime;
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::common::{Call, TestApp};
use crate::fake_cli::FakeCli;
use crate::worker_common::worker_config;

/// A Claude probe that finds Claude Code signed in, and notes the folders it was asked about.
#[derive(Debug, Default)]
struct SignedInProbe {
    asked: Mutex<Vec<Option<PathBuf>>>,
}

impl ClaudeCliProbe for SignedInProbe {
    fn probe<'a>(
        &'a self,
        request: &'a ClaudeProbeRequest,
    ) -> BoxFuture<'a, Option<ClaudeCliStatus>> {
        self.asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(request.config_dir.clone());
        Box::pin(async {
            Some(ClaudeCliStatus {
                state: ClaudeCliState::Ready,
                binary_path: Some("/usr/local/bin/claude".to_owned()),
                version: Some("2.1.341".to_owned()),
                logged_in: true,
                auth_method: Some("claude.ai".to_owned()),
                subscription: Some("Claude Max".to_owned()),
                email: Some("owner@example.com".to_owned()),
                org_name: None,
                config_dir: None,
                detail: None,
            })
        })
    }
}

/// An app whose agent runs on the accounts `personal` and `team` (in its own folder), whose
/// Claude probe is `probe`, and whose configuration names the runners `laptop` and `build`
/// (in that order: the list goes by name).
async fn app(probe: Arc<SignedInProbe>) -> TestApp {
    let mut config = worker_config();
    config.accounts = vec![
        AgentAccount {
            id: "personal".to_owned(),
            config_dir: None,
        },
        AgentAccount {
            id: "team".to_owned(),
            config_dir: Some(PathBuf::from("/srv/claude-team")),
        },
    ];
    let cli = FakeCli::new(|_, _| Vec::new());
    let app = TestApp::with_dependencies(AuthMode::Enforce, move |deps, _| Dependencies {
        worker_setup: WorkerSetup {
            runtime: Some(WorkerRuntime {
                spawner: cli,
                config,
            }),
            ..WorkerSetup::default()
        },
        claude_probe: probe,
        ..deps
    })
    .await;
    app.runners.on(&[
        ("laptop", "Laptop", "token-of-laptop"),
        ("build", "Build box", "token-of-build"),
    ]);
    app
}

/// An instance as a runner lists it.
fn instance(id: &str, label: &str, enabled: bool) -> Value {
    json!({
        "id": id, "driver": "claude", "device": "build", "label": label,
        "initials": "TM", "enabled": enabled, "order": 1,
        "health": { "installed": true, "version": "2.1.341", "auth": "authenticated" },
        "source": "runner"
    })
}

/// The build runner's instances: a Claude login and the ACP agent.
fn build_providers() -> Value {
    json!({ "instances": [
        instance("dev4", "Team Max 4", true),
        {
            "id": "acp", "driver": "acp", "device": "a name of its own", "label": "Gemini",
            "initials": "GE", "enabled": true,
            "health": { "installed": true, "auth": "unknown" }, "source": "runner"
        }
    ] })
}

#[tokio::test]
pub(crate) async fn the_list_has_the_server_s_accounts_then_each_runner_s_by_name() {
    let probe = Arc::new(SignedInProbe::default());
    let app = app(Arc::clone(&probe)).await;
    app.runners.answer("build", "/providers", build_providers());
    app.runners
        .refuse("laptop", "/providers", "the runner said 404");
    let session = app.sign_in().await;
    let answer = app.call(Call::get(paths::PROVIDERS).token(&session)).await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    let page: ProvidersPage = answer.read_as();

    let drivers: Vec<&str> = page.descriptors.iter().map(|d| d.driver.as_str()).collect();
    assert_eq!(drivers, ["claude", "acp", "http"]);
    let rows: Vec<(&str, &str, &ProviderSource)> = page
        .instances
        .iter()
        .map(|i| (i.device.as_str(), i.id.as_str(), &i.source))
        .collect();
    assert_eq!(
        rows,
        [
            ("server", "personal", &ProviderSource::Server),
            ("server", "team", &ProviderSource::Server),
            ("build", "dev4", &ProviderSource::Runner),
            ("build", "acp", &ProviderSource::Runner),
        ],
        "the server's first, then each runner's in its own order, named by the server's name for it"
    );
    assert_eq!(page.unreachable, ["laptop"]);

    let personal = &page.instances[0];
    assert_eq!(personal.driver, ProviderDriver::Claude);
    assert_eq!((personal.order, personal.enabled), (Some(0), true));
    assert_eq!(personal.health.auth, ProviderAuth::Authenticated);
    assert_eq!(personal.health.auth_detail.as_deref(), Some("Claude Max"));
    assert!(personal.health.checked_at.is_some());
    assert!(
        !answer.text.contains("example.com") && !answer.text.contains("claude-team"),
        "no login's email or folder is listed: {}",
        answer.text
    );
    let mut asked = probe
        .asked
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    asked.sort();
    assert_eq!(asked, [None, Some(PathBuf::from("/srv/claude-team"))]);

    // What the probe found stands for a while: the next list doesn't look again.
    app.call(Call::get(paths::PROVIDERS).token(&session)).await;
    assert_eq!(
        probe
            .asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .len(),
        2
    );
}

#[tokio::test]
pub(crate) async fn the_list_and_a_change_need_a_signed_in_device() {
    let app = app(Arc::default()).await;
    let listed = app.call(Call::get(paths::PROVIDERS)).await;
    assert_eq!(listed.status, 401, "{}", listed.text);
    let changed = app
        .call(Call::patch(&paths::provider("build", "dev4")).json(&json!({ "enabled": false })))
        .await;
    assert_eq!(changed.status, 401, "{}", changed.text);
    assert!(
        app.runners.requests_to("/providers").is_empty(),
        "no runner was asked"
    );
}

#[tokio::test]
pub(crate) async fn a_change_goes_to_the_runner_that_holds_the_instance() {
    let app = app(Arc::default()).await;
    app.runners.answer("build", "/providers", build_providers());
    app.runners.answer(
        "build",
        "/providers/dev4",
        instance("dev4", "Team Max 4", false),
    );
    let session = app.sign_in().await;
    let answer = app
        .call(
            Call::patch(&paths::provider("build", "dev4"))
                .token(&session)
                .json(&json!({ "enabled": false, "accent": "#C2410C" })),
        )
        .await;
    assert_eq!(answer.status, 200, "{}", answer.text);
    let changed: ProviderInstance = answer.read_as();
    assert_eq!((changed.id.as_str(), changed.enabled), ("dev4", false));
    assert_eq!(changed.device, "build");

    let put = app.runners.requests_to("/providers/dev4");
    assert_eq!(put.len(), 1);
    assert_eq!((put[0].machine.as_str(), put[0].verb), ("build", "PUT"));
    assert_eq!(
        put[0].body,
        Some(json!({ "enabled": false, "accent": "#C2410C" }))
    );
    assert_eq!(
        app.runners.requests_to("/accounts").len(),
        1,
        "the runner's accounts are read again at once"
    );
}

#[tokio::test]
pub(crate) async fn a_change_that_breaks_a_rule_is_refused() {
    let app = app(Arc::default()).await;
    app.runners.answer("build", "/providers", build_providers());
    let session = app.sign_in().await;
    for body in [
        json!({ "label": "" }),
        json!({ "label": "x".repeat(61) }),
        json!({ "label": "   " }),
        json!({ "accent": "orange" }),
        json!({ "enabled": "yes" }),
    ] {
        let answer = app
            .call(
                Call::patch(&paths::provider("build", "dev4"))
                    .token(&session)
                    .json(&body),
            )
            .await;
        assert_eq!(answer.status, 400, "{body}: {}", answer.text);
    }
    assert!(
        app.runners.requests_to("/providers/").is_empty(),
        "none reached the runner"
    );

    // The runner's own refusal of an instance it has is the change's.
    app.runners
        .refuse("build", "/providers/dev4", "the ACP agent has one instance");
    let refused = app
        .call(
            Call::patch(&paths::provider("build", "dev4"))
                .token(&session)
                .json(&json!({ "enabled": true })),
        )
        .await;
    assert_eq!(refused.status, 400, "{}", refused.text);
    assert!(refused.text.contains("the ACP agent has one instance"));
}

#[tokio::test]
pub(crate) async fn an_unknown_device_or_instance_is_not_found() {
    let app = app(Arc::default()).await;
    app.runners.answer("build", "/providers", build_providers());
    app.runners
        .refuse("build", "/providers/gone", "no such provider");
    let session = app.sign_in().await;
    let enable = json!({ "enabled": true });
    for (device, id) in [("nowhere", "dev4"), ("build", "gone")] {
        let answer = app
            .call(
                Call::patch(&paths::provider(device, id))
                    .token(&session)
                    .json(&enable),
            )
            .await;
        assert_eq!(answer.status, 404, "{device}/{id}: {}", answer.text);
    }
}

#[tokio::test]
pub(crate) async fn the_server_s_own_instances_are_not_changed_here() {
    let app = app(Arc::default()).await;
    let session = app.sign_in().await;
    let answer = app
        .call(
            Call::patch(&paths::provider("server", "personal"))
                .token(&session)
                .json(&json!({ "enabled": false })),
        )
        .await;
    assert_eq!(answer.status, 409, "{}", answer.text);
    assert!(answer.text.contains("configuration"), "{}", answer.text);
    assert!(app.runners.requests().is_empty(), "no runner was asked");
}

#[tokio::test]
pub(crate) async fn a_runner_that_cant_change_its_providers_is_the_gateway_s_fault() {
    let app = app(Arc::default()).await;
    // An older runner: neither route.
    app.runners
        .refuse("build", "/providers", "the runner said 404");
    let session = app.sign_in().await;
    let answer = app
        .call(
            Call::patch(&paths::provider("build", "dev4"))
                .token(&session)
                .json(&json!({ "enabled": false })),
        )
        .await;
    assert_eq!(answer.status, 502, "{}", answer.text);

    // A runner whose answer isn't an instance.
    app.runners
        .answer("build", "/providers/dev4", json!({ "ok": true }));
    let odd = app
        .call(
            Call::patch(&paths::provider("build", "dev4"))
                .token(&session)
                .json(&json!({ "enabled": false })),
        )
        .await;
    assert_eq!(odd.status, 502, "{}", odd.text);
}

#[tokio::test]
pub(crate) async fn the_runners_list_the_engines_each_last_said_it_has() {
    let app = app(Arc::default()).await;
    // Today's runner.
    app.runners.answer(
        "build",
        "/accounts",
        json!({ "accounts": [], "engines": [
            { "kind": "claude", "available": true, "installed": true, "version": "2.1.341" },
            { "kind": "acp", "available": true, "command": "agy", "version": "1.2.0",
              "models": ["gemini-pro-orchestrator-neon"] },
            { "kind": "codex", "available": false }
        ] }),
    );
    // An older one: Claude's row says only whether it is installed, and the ACP agent's
    // configured models are apart.
    app.runners.answer(
        "laptop",
        "/accounts",
        json!({ "accounts": [], "engines": [
            { "kind": "claude", "available": true, "installed": false },
            { "kind": "acp", "available": false, "command": null,
              "models": ["gemini-4-neon"], "extra": ["qwen-coder", "gemini-4-neon"] },
            { "available": true }
        ] }),
    );
    let session = app.sign_in().await;
    let before: RunnersPage = app
        .call(Call::get(paths::RUNNERS).token(&session))
        .await
        .read_as();
    assert!(
        before.runners.iter().all(|row| row.engines.is_empty()),
        "none before a runner has said"
    );

    app.state.runners().tick().await;
    let page: RunnersPage = app
        .call(Call::get(paths::RUNNERS).token(&session))
        .await
        .read_as();
    let build = page.runner("build").unwrap();
    let kinds: Vec<&str> = build.engines.iter().map(|e| e.kind.as_str()).collect();
    assert_eq!(kinds, ["claude", "acp", "codex"]);
    assert_eq!(build.engines[0].version.as_deref(), Some("2.1.341"));
    assert_eq!(build.engines[1].command.as_deref(), Some("agy"));
    assert!(!build.engines[2].kind.is_known() && !build.engines[2].available);

    let laptop = page.runner("laptop").unwrap();
    assert_eq!(laptop.engines.len(), 2, "a row with no kind is left out");
    assert_eq!(laptop.engines[0].installed, Some(false));
    assert!(!laptop.engines[1].available && laptop.engines[1].command.is_none());
    assert_eq!(laptop.engines[1].models, ["gemini-4-neon", "qwen-coder"]);
    assert_eq!(
        app.state.runners().engines("laptop").acp_models,
        ["gemini-4-neon", "qwen-coder"],
        "the runner's own ACP models still count as its"
    );
}
