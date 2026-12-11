//! `POST /api/runners/{machine}/setup-engine`, `GET .../setup-engine/{job_id}` and
//! `PUT /api/account/lite-token`: starting and following guided setup on a device, one setup at
//! a time, the refusals, and the apps' sign-in held in memory.

use opensecond_api::engine_setup::{EngineSetupJob, EngineSetupState, SetupEngine};
use opensecond_api::paths;
use serde_json::json;

use crate::common::{Call, TestApp};

/// An app with the device `workstation`, whose setup keeps installing.
async fn app_with_a_device() -> TestApp {
    let app = TestApp::new().await;
    app.runners
        .on(&[("workstation", "Workstation", "workstation-token")]);
    app.runners.answer(
        "workstation",
        "/engines/doctor",
        json!({
            "os": "linux", "arch": "x86_64",
            "tools": { "curl": true, "bash": true },
            "engines": { "acp": { "enabled": false, "found": { "installed": false } } },
        }),
    );
    app.runners
        .answer("workstation", "/engines/setup", json!({ "id": "s-1" }));
    app.runners.answer(
        "workstation",
        "/engines/setup/",
        json!({ "phase": "installing" }),
    );
    app
}

#[tokio::test]
pub(crate) async fn setup_starts_one_job_per_device_and_is_followed() {
    let app = app_with_a_device().await;
    let session = app.sign_in().await;
    let path = paths::runner_setup_engine("workstation");
    let started = app
        .call(
            Call::post(&path)
                .token(&session)
                .json(&json!({ "engine": "acp" })),
        )
        .await;
    assert_eq!(started.status, 200);
    let job: EngineSetupJob = started.read_as();
    assert_eq!(job.engine, SetupEngine::Acp);
    assert_eq!(job.device_label, "Workstation");
    assert_eq!(job.state, EngineSetupState::Running);
    assert_eq!(job.steps[1].title, "Installing Gemini CLI");

    let again = app
        .call(
            Call::post(&path)
                .token(&session)
                .json(&json!({ "engine": "acp" })),
        )
        .await;
    assert_eq!(again.status, 409);

    let read = app
        .call(
            Call::get(&paths::runner_setup_engine_job("workstation", &job.job_id)).token(&session),
        )
        .await;
    assert_eq!(read.status, 200);
    assert_eq!(read.read_as::<EngineSetupJob>().job_id, job.job_id);

    let missing = app
        .call(Call::get(&paths::runner_setup_engine_job("workstation", "es-none")).token(&session))
        .await;
    assert_eq!(missing.status, 404);
}

#[tokio::test]
pub(crate) async fn setup_needs_a_session_a_device_and_an_engine() {
    let app = app_with_a_device().await;
    let path = paths::runner_setup_engine("workstation");
    let anonymous = app
        .call(Call::post(&path).json(&json!({ "engine": "acp" })))
        .await;
    assert_eq!(anonymous.status, 401);
    let anonymous_read = app
        .call(Call::get(&paths::runner_setup_engine_job(
            "workstation",
            "es-1",
        )))
        .await;
    assert_eq!(anonymous_read.status, 401);

    let session = app.sign_in().await;
    let unknown = app
        .call(
            Call::post(&paths::runner_setup_engine("nowhere"))
                .token(&session)
                .json(&json!({ "engine": "acp" })),
        )
        .await;
    assert_eq!(unknown.status, 404);
    let bad = app
        .call(
            Call::post(&path)
                .token(&session)
                .json(&json!({ "engine": "anything" })),
        )
        .await;
    assert_eq!(bad.status, 400);
}

#[tokio::test]
pub(crate) async fn the_lite_sign_in_is_held_in_memory_and_forgotten() {
    let app = TestApp::new().await;
    let anonymous = app
        .call(Call::put(paths::LITE_TOKEN).json(&json!({ "token": "tok-1" })))
        .await;
    assert_eq!(anonymous.status, 401);

    let session = app.sign_in().await;
    let held = app
        .call(
            Call::put(paths::LITE_TOKEN)
                .token(&session)
                .json(&json!({ "token": "tok-1" })),
        )
        .await;
    assert_eq!(held.status, 200);
    assert_eq!(held.json(), json!({ "signedIn": true }));
    assert!(app.state.ember_lite().signed_in());

    let bad = app
        .call(
            Call::put(paths::LITE_TOKEN)
                .token(&session)
                .json(&json!({ "token": 5 })),
        )
        .await;
    assert_eq!(bad.status, 400);

    let gone = app
        .call(
            Call::put(paths::LITE_TOKEN)
                .token(&session)
                .json(&json!({ "token": null })),
        )
        .await;
    assert_eq!(gone.json(), json!({ "signedIn": false }));
    assert!(!app.state.ember_lite().signed_in());
}
