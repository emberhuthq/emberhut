//! `GET`/`PUT /api/settings/builtin-ai` and `POST /api/settings/builtin-ai/test`: the default,
//! changing the choice, refusals, and trying a choice.

use opensecond_api::builtin_ai::{BuiltinAiMode, BuiltinAiTestResult, BuiltinAiView};
use opensecond_api::paths;
use serde_json::json;

use crate::common::{Call, TestApp};

#[tokio::test]
pub(crate) async fn ember_lite_is_the_default_and_can_be_turned_off() {
    let app = TestApp::new().await;
    let session = app.sign_in().await;
    let read = app.call(Call::get(paths::BUILTIN_AI).token(&session)).await;
    assert_eq!(read.status, 200);
    let view: BuiltinAiView = read.read_as();
    assert_eq!(view.mode, BuiltinAiMode::EmberLite);
    assert_eq!(view.in_effect, BuiltinAiMode::Off);
    assert!(!view.signed_in);

    let off = app
        .call(
            Call::put(paths::BUILTIN_AI)
                .token(&session)
                .json(&json!({ "mode": "off" })),
        )
        .await;
    assert_eq!(off.status, 200);
    assert_eq!(off.read_as::<BuiltinAiView>().mode, BuiltinAiMode::Off);

    let tested = app
        .call(Call::post(paths::BUILTIN_AI_TEST).token(&session))
        .await;
    assert_eq!(tested.status, 200);
    let result: BuiltinAiTestResult = tested.read_as();
    assert!(result.ok);
    assert_eq!(result.mode, BuiltinAiMode::Off);
}

#[tokio::test]
pub(crate) async fn builtin_ai_refuses_bad_choices_and_needs_a_session() {
    let app = TestApp::new().await;
    assert_eq!(app.call(Call::get(paths::BUILTIN_AI)).await.status, 401);
    assert_eq!(
        app.call(Call::put(paths::BUILTIN_AI).json(&json!({ "mode": "off" })))
            .await
            .status,
        401
    );
    assert_eq!(
        app.call(Call::post(paths::BUILTIN_AI_TEST)).await.status,
        401
    );

    let session = app.sign_in().await;
    let no_address = app
        .call(
            Call::put(paths::BUILTIN_AI)
                .token(&session)
                .json(&json!({ "mode": "custom" })),
        )
        .await;
    assert_eq!(no_address.status, 400);
    let not_a_choice = app
        .call(
            Call::post(paths::BUILTIN_AI_TEST)
                .token(&session)
                .json(&json!({ "mode": "sometimes" })),
        )
        .await;
    assert_eq!(not_a_choice.status, 400);
}
