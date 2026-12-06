//! The `OpenAPI` document: committed, served, and listing exactly the routes the server serves.
#![expect(
    clippy::unwrap_used,
    reason = "a test helper reads the document: a failure there fails the test"
)]

use std::collections::BTreeSet;
use std::path::PathBuf;

use axum::body::Body;
use axum::http::{Method, Request};
use emberhut_api::paths;

use crate::common::{Call, TestApp, document};
use crate::openapi_common::Covered;

/// Where the document is committed.
fn committed_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("openapi.json")
}

/// The committed document is the one the server makes. Run with `EMBERHUT_BLESS=1` to write it
/// after changing a route.
#[test]
fn openapi_document_is_up_to_date() {
    let made = emberhut_server::openapi_json().unwrap();
    let path = committed_path();
    if std::env::var_os("EMBERHUT_BLESS").is_some_and(|bless| bless == "1") {
        std::fs::write(&path, made).unwrap();
        return;
    }
    // A Windows checkout may turn the file's line ends into CRLF (git's core.autocrlf).
    let committed = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .replace("\r\n", "\n");
    assert!(
        committed == made,
        "crates/emberhut-server/openapi.json is out of date: run the tests with EMBERHUT_BLESS=1 and \
         commit the file"
    );
}

#[test]
fn the_document_is_the_same_each_time_it_is_made() {
    assert_eq!(
        emberhut_server::openapi().to_pretty_json().unwrap(),
        emberhut_server::openapi().to_pretty_json().unwrap()
    );
}

/// Every (method, path) the document lists.
fn documented() -> BTreeSet<(String, String)> {
    let document = document();
    let mut routes = BTreeSet::new();
    for (path, item) in document["paths"].as_object().unwrap() {
        for method in item.as_object().unwrap().keys() {
            routes.insert((method.to_uppercase(), path.clone()));
        }
    }
    routes
}

#[test]
#[expect(clippy::too_many_lines, reason = "every route, a line each")]
fn the_document_lists_the_slice_s_routes() {
    let expected: BTreeSet<(String, String)> = [
        ("POST", paths::PAIR_NEW),
        ("POST", paths::PAIR),
        ("POST", emberhut_api::sealed::PAIR_START),
        ("POST", emberhut_api::sealed::PAIR_FINISH),
        ("POST", paths::REFRESH),
        ("GET", paths::STATE),
        ("GET", paths::LIVE),
        ("POST", paths::TALK),
        ("POST", paths::SEEN),
        ("POST", paths::MESSAGE_BRANCH),
        ("POST", paths::ROOM_STEER),
        ("GET", emberhut_api::threads::ACTIVITY),
        ("GET", "/api/openapi.json"),
        ("POST", paths::SETTINGS),
        ("GET", paths::THEME),
        ("POST", paths::THEME),
        ("GET", paths::EMBER_NAME),
        ("POST", paths::EMBER_NAME),
        ("GET", paths::EMBER_MODEL),
        ("POST", paths::EMBER_MODEL),
        ("GET", paths::ROOM_TARGET),
        ("POST", paths::ROOM_TARGET),
        ("GET", paths::ROOM_ACCOUNT),
        ("POST", paths::ROOM_ACCOUNT),
        ("GET", paths::ROOM_NOTIFICATIONS),
        ("PATCH", paths::ROOM_NOTIFICATIONS),
        ("GET", paths::ROOM_CARD),
        ("PUT", paths::ROOM_CARD),
        ("GET", paths::ROOM_LINKS),
        ("POST", paths::ROOM_LINKS),
        ("DELETE", paths::ROOM_LINK),
        ("GET", paths::TASKS_MODEL),
        ("POST", paths::TASKS_MODEL),
        ("POST", paths::MCP_ROOM),
        ("POST", paths::MCP_HUT),
        ("POST", paths::MCP_RUNNER),
        ("GET", paths::HISTORY),
        ("GET", paths::MESSAGE_TRACE),
        ("POST", paths::MESSAGE_PIN),
        ("DELETE", paths::MESSAGE_PIN),
        ("POST", paths::UPLOADS),
        ("GET", "/uploads/{path}"),
        ("GET", paths::HEALTH),
        ("GET", paths::LOOP),
        ("GET", paths::AUTH_STATUS),
        ("GET", paths::SETUP),
        ("GET", paths::AGENT_PROVIDER),
        ("PUT", paths::AGENT_PROVIDER),
        ("DELETE", paths::AGENT_PROVIDER),
        ("POST", paths::AGENT_PROVIDER_TEST),
        ("GET", paths::AGENT_PROVIDER_CLAUDE),
        ("GET", paths::AGENT_CLI_ACCOUNTS),
        ("GET", paths::AGENT_PERMISSIONS),
        ("PUT", paths::AGENT_PERMISSIONS),
        ("GET", paths::WAITLISTS),
        ("PUT", paths::WAITLIST),
        ("POST", paths::DEVICES),
        ("GET", paths::SECRET_PAGE),
        ("POST", paths::SECRET_PAGE),
        ("GET", paths::MAC),
        ("POST", paths::MAC_LOCK),
        ("GET", paths::BACKUP),
        ("POST", paths::SETTINGS),
        ("GET", paths::TASKS),
        ("POST", paths::TASKS),
        ("GET", paths::TASK),
        ("PATCH", paths::TASK),
        ("POST", paths::TASK_MESSAGE),
        ("POST", paths::TASK_ASK),
        ("GET", paths::TASK_ANSWERS),
        ("POST", paths::TASK_ASK_WITHDRAW),
        ("POST", paths::TASKS_QUERY),
        ("POST", paths::TASKS_PARSE),
        ("GET", paths::TASK_VIEWS),
        ("POST", paths::TASK_VIEWS),
        ("PATCH", paths::TASK_VIEW),
        ("DELETE", paths::TASK_VIEW),
        ("GET", paths::ARTIFACT),
        ("GET", paths::ARTIFACT_THUMB),
        ("GET", paths::SCHEDULED),
        ("POST", paths::EVENTS),
        ("GET", paths::FACTS),
        ("GET", paths::FACT_FORGET),
        ("GET", paths::MEMORY_EXPORT),
        ("GET", paths::NOTES),
        ("POST", paths::NOTES),
        ("POST", "/api/runner/events"),
        ("POST", "/api/runner/machine"),
        ("GET", "/api/runner/mcp"),
        ("GET", paths::RUNNER_CONNECT),
        ("POST", paths::RUNNER_CODES),
        ("POST", paths::RUNNER_PAIR),
        ("GET", paths::RUNNERS),
        ("DELETE", "/api/runners/{name}"),
        ("GET", "/api/machines"),
        ("GET", "/api/runner/sessions"),
        ("POST", "/api/runner/sessions"),
        ("GET", "/api/runner/folders"),
        ("GET", "/api/runner/branches"),
        ("GET", "/api/runner/sessions/r-{id}/transcript"),
        ("GET", "/api/runner/sessions/r-{id}/live"),
        ("POST", "/api/runner/sessions/r-{id}/send"),
        ("POST", "/api/runner/sessions/r-{id}/stop"),
        ("POST", "/api/runner/sessions/r-{id}/interrupt"),
        ("POST", "/api/runner/sessions/r-{id}/settings"),
        ("POST", "/api/runner/sessions/r-{id}/task"),
        ("POST", "/api/runner/sessions/r-{id}/track"),
        ("GET", "/api/accounts"),
        ("POST", "/api/accounts/use"),
        ("POST", "/api/usage/check"),
        ("GET", "/api/runner/sessions/w-{id}/transcript"),
        ("GET", "/api/runner/sessions/w-{id}/live"),
        ("POST", "/api/runner/sessions/w-{id}/send"),
        ("POST", "/api/runner/sessions/w-{id}/stop"),
        ("POST", "/api/runner/sessions/w-{id}/interrupt"),
        ("GET", "/api/jobs"),
        ("POST", "/api/jobs/stop"),
        ("GET", "/api/switches"),
        ("POST", "/api/switches"),
        ("GET", "/api/environments"),
        ("POST", "/api/environments/check"),
        ("POST", paths::CALLS_RECORD),
        ("POST", paths::CALLS_IN),
        ("POST", paths::CALLS_LIVE),
        ("GET", paths::CALLS),
        ("GET", paths::CALL_TRANSCRIPT),
        ("GET", paths::CALL_LIVE),
        ("POST", paths::VOICE_SESSION),
        ("POST", paths::VOICE_ASK),
        ("POST", paths::VOICE_DONE),
        ("POST", paths::TRANSCRIBE),
        ("GET", paths::CALENDAR),
        ("POST", paths::HEALTH_DAYS),
        ("POST", paths::SCREENTIME),
        ("GET", "/api/whatsapp"),
        ("POST", "/api/whatsapp"),
        ("POST", "/api/whatsapp/in"),
        ("GET", "/wa/{token}"),
        ("GET", "/gmail/connect/{token}"),
        ("GET", "/gmail/callback"),
        ("POST", paths::MCP_WORKER),
        ("POST", paths::ULTRA_GATE),
        ("GET", paths::BROWSER_SESSION),
        ("GET", paths::BROWSER_FRAME),
        ("POST", paths::BROWSER_INPUT),
        ("POST", paths::BROWSER_UPLOAD),
        ("POST", paths::CHROME),
        ("GET", paths::CHROME_WS),
        ("GET", paths::CHROME_PAIR),
        ("GET", paths::CHROME_PAIR_STATUS),
        ("GET", paths::CHROME_EXTENSION_ZIP),
        ("GET", "/api/parties"),
        ("POST", "/api/parties"),
        ("GET", "/api/parties/{id}"),
        ("GET", "/api/parties/{id}/live"),
        ("POST", "/api/parties/{id}/say"),
        ("POST", "/api/parties/{id}/pause"),
        ("POST", "/api/parties/{id}/resume"),
        ("POST", "/api/parties/{id}/stop"),
        ("POST", "/api/parties/{id}/caps"),
        ("POST", "/api/parties/{id}/delete"),
        ("GET", "/api/dark"),
        ("POST", "/api/dark"),
        ("DELETE", "/api/dark"),
        ("GET", emberhut_api::connect::PROBE),
        ("POST", emberhut_api::connect::LINK_STATEMENT),
        ("GET", "/api/agents"),
        ("POST", "/api/agents"),
        ("GET", "/api/agents/{id}"),
        ("PATCH", "/api/agents/{id}"),
        ("DELETE", "/api/agents/{id}"),
        ("PUT", "/api/agents/{id}/channels"),
        ("PUT", "/api/agents/{id}/tools"),
        ("PUT", "/api/agents/{id}/accounts"),
        ("PUT", "/api/agents/{id}/policies"),
        ("GET", "/api/agents/{id}/exemptions"),
        ("PUT", "/api/agents/{id}/exemptions"),
        ("POST", paths::AGENT_INBOUND),
        ("POST", paths::AGENT_NOTES),
        ("POST", paths::AGENT_SLACK_ACTIONS),
        ("GET", "/api/approvers"),
        ("POST", "/api/approvers"),
        ("PATCH", "/api/approvers/{id}"),
        ("DELETE", "/api/approvers/{id}"),
        ("GET", "/api/trusted-requesters"),
        ("PUT", "/api/trusted-requesters"),
        ("GET", "/api/approvals"),
        ("GET", "/api/approvals/{id}"),
        ("POST", "/api/approvals/{id}/decision"),
        ("POST", "/api/approvals/{id}/withdraw"),
        ("POST", "/api/approvals/{id}/use"),
        ("POST", "/api/approvals/slack"),
        ("POST", "/api/approvals/{id}/webhook"),
        ("GET", "/approve/{token}"),
        ("POST", "/approve/{token}"),
        // Family rooms are off: one refusal answers every family route.
        ("GET", "/family/{route}"),
        ("POST", "/family/{route}"),
        ("GET", paths::PLUGINS),
        ("GET", "/api/plugins/briefings/summary"),
        ("GET", "/api/plugins/briefings/runs"),
        ("POST", "/api/plugins/briefings/config"),
        ("POST", "/api/plugins/briefings/digests"),
        ("POST", "/api/plugins/briefings/preps"),
        ("GET", "/api/plugins/focus/state"),
        ("GET", "/api/plugins/focus/summary"),
        ("POST", "/api/plugins/focus/frames"),
        ("POST", "/api/plugins/focus/steps"),
        ("POST", "/api/plugins/focus/edges"),
    ]
    .into_iter()
    .map(|(method, path)| (method.to_owned(), path.to_owned()))
    .collect();
    assert_eq!(documented(), expected);
}

/// The router serves every route the document lists (none answers 404 or 405), and nothing
/// else: a path the document doesn't list is 404.
#[tokio::test]
async fn the_router_serves_exactly_the_documented_routes() {
    let app = TestApp::new().await;
    for (method, path) in documented() {
        let request = Request::builder()
            .method(Method::from_bytes(method.as_bytes()).unwrap())
            .uri(&path)
            .body(Body::empty())
            .unwrap();
        // A stream answers with its head at once; its body is not read.
        let response = app.send(request).await;
        let status = response.status();
        // A route with a parameter may answer 404 for a value it doesn't know (a secret
        // link's token), but not with the JSON of the 404 for a path no route has.
        let json = response
            .headers()
            .get("content-type")
            .is_some_and(|kind| kind == "application/json");
        assert!(
            !(status == 404 && json) && status != 405,
            "{method} {path} is documented but answers {status}"
        );
    }
    for (method, path) in [("GET", "/api/nothing-here"), ("GET", "/")] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.send(request).await.status(),
            404,
            "{method} {path} is not documented, so not served"
        );
    }
}

#[tokio::test]
pub(crate) async fn the_document_is_served() {
    let app = TestApp::new().await;
    let served = app.call(Call::get("/api/openapi.json")).await;
    assert_eq!(served.status, 200);
    assert_eq!(served.header("content-type"), "application/json");
    assert_eq!(served.text, emberhut_server::openapi_json().unwrap());
}

#[test]
fn protected_routes_name_the_bearer_scheme() {
    let document = document();
    assert_eq!(
        document["components"]["securitySchemes"]["bearer"]["scheme"],
        "bearer"
    );
    for (method, path) in documented() {
        let operation = &document["paths"][&path][method.to_lowercase()];
        let public = [
            paths::PAIR,
            emberhut_api::sealed::PAIR_START,
            emberhut_api::sealed::PAIR_FINISH,
            paths::RUNNER_PAIR,
            paths::REFRESH,
            "/api/openapi.json",
            paths::HEALTH,
            paths::SECRET_PAGE,
            "/wa/{token}",
            "/gmail/connect/{token}",
            "/gmail/callback",
            paths::CHROME_WS,
            paths::CHROME_PAIR,
            paths::CHROME_PAIR_STATUS,
            paths::CHROME_EXTENSION_ZIP,
            paths::APPROVALS_SLACK,
            paths::APPROVAL_WEBHOOK,
            paths::APPROVE_PAGE,
            emberhut_api::connect::PROBE,
        ]
        .contains(&path.as_str());
        assert_eq!(operation["security"].is_array(), !public, "{method} {path}");
    }
}

/// The check every route test relies on does catch a body that breaks the document.
#[tokio::test]
#[should_panic(expected = "the body doesn't match the document")]
async fn the_document_check_catches_a_wrong_body() {
    let wrong = axum::http::Response::builder()
        .status(200)
        .body(Body::from(r#"{"ok":"yes","started":true}"#))
        .unwrap();
    let answer = crate::common::Answer::read(wrong).await;
    crate::common::check_against_document(&Method::POST, paths::TALK, &answer);
}

/// And a status the document doesn't list for the route.
#[tokio::test]
#[should_panic(expected = "which the document doesn't list")]
async fn the_document_check_catches_an_unlisted_status() {
    let teapot = axum::http::Response::builder()
        .status(418)
        .body(Body::empty())
        .unwrap();
    let answer = crate::common::Answer::read(teapot).await;
    crate::common::check_against_document(&Method::POST, paths::TALK, &answer);
}

/// Every documented response and the test that gets it.
const COVERED: &[Covered] = &[
    Covered {
        method: "POST",
        path: paths::TASKS_QUERY,
        status: 200,
        name: "a_filter_keeps_its_tasks_with_counts_and_reads_typed_words",
        test: crate::task_views::a_filter_keeps_its_tasks_with_counts_and_reads_typed_words,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_QUERY,
        status: 400,
        name: "a_filter_keeps_its_tasks_with_counts_and_reads_typed_words",
        test: crate::task_views::a_filter_keeps_its_tasks_with_counts_and_reads_typed_words,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_QUERY,
        status: 401,
        name: "a_filter_keeps_its_tasks_with_counts_and_reads_typed_words",
        test: crate::task_views::a_filter_keeps_its_tasks_with_counts_and_reads_typed_words,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_PARSE,
        status: 200,
        name: "typed_words_are_offered_as_a_filter",
        test: crate::task_views::typed_words_are_offered_as_a_filter,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_PARSE,
        status: 400,
        name: "typed_words_are_offered_as_a_filter",
        test: crate::task_views::typed_words_are_offered_as_a_filter,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_PARSE,
        status: 401,
        name: "typed_words_are_offered_as_a_filter",
        test: crate::task_views::typed_words_are_offered_as_a_filter,
    },
    Covered {
        method: "GET",
        path: paths::TASK_VIEWS,
        status: 200,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "GET",
        path: paths::TASK_VIEWS,
        status: 401,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "POST",
        path: paths::TASK_VIEWS,
        status: 200,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "POST",
        path: paths::TASK_VIEWS,
        status: 400,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "POST",
        path: paths::TASK_VIEWS,
        status: 401,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK_VIEW,
        status: 200,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK_VIEW,
        status: 400,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK_VIEW,
        status: 401,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK_VIEW,
        status: 404,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "DELETE",
        path: paths::TASK_VIEW,
        status: 200,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "DELETE",
        path: paths::TASK_VIEW,
        status: 401,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "DELETE",
        path: paths::TASK_VIEW,
        status: 404,
        name: "views_are_saved_changed_and_dropped_for_every_device",
        test: crate::task_views::views_are_saved_changed_and_dropped_for_every_device,
    },
    Covered {
        method: "GET",
        path: paths::SETUP,
        status: 200,
        name: "a_bare_server_says_what_it_lacks_and_only_to_a_signed_in_device",
        test: crate::setup_route::a_bare_server_says_what_it_lacks_and_only_to_a_signed_in_device,
    },
    Covered {
        method: "GET",
        path: paths::SETUP,
        status: 401,
        name: "a_bare_server_says_what_it_lacks_and_only_to_a_signed_in_device",
        test: crate::setup_route::a_bare_server_says_what_it_lacks_and_only_to_a_signed_in_device,
    },
    Covered {
        method: "GET",
        path: emberhut_api::connect::PROBE,
        status: 200,
        name: "the_machine_signs_each_direct_answer_as_the_vectors_have_it",
        test: crate::probe::the_machine_signs_each_direct_answer_as_the_vectors_have_it,
    },
    Covered {
        method: "GET",
        path: emberhut_api::connect::PROBE,
        status: 400,
        name: "a_probe_that_does_not_read_is_400",
        test: crate::probe::a_probe_that_does_not_read_is_400,
    },
    Covered {
        method: "GET",
        path: emberhut_api::connect::PROBE,
        status: 404,
        name: "a_legacy_host_and_a_stopping_server_sign_no_probe",
        test: crate::probe::a_legacy_host_and_a_stopping_server_sign_no_probe,
    },
    Covered {
        method: "GET",
        path: emberhut_api::connect::PROBE,
        status: 503,
        name: "a_legacy_host_and_a_stopping_server_sign_no_probe",
        test: crate::probe::a_legacy_host_and_a_stopping_server_sign_no_probe,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 200,
        name: "a_device_on_this_computer_gets_a_signed_link",
        test: crate::machine_link::a_device_on_this_computer_gets_a_signed_link,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 400,
        name: "a_link_statement_needs_a_session_a_good_body_and_an_identity",
        test: crate::machine_link::a_link_statement_needs_a_session_a_good_body_and_an_identity,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 401,
        name: "a_link_statement_needs_a_session_a_good_body_and_an_identity",
        test: crate::machine_link::a_link_statement_needs_a_session_a_good_body_and_an_identity,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 403,
        name: "any_other_peer_is_refused_a_link_statement",
        test: crate::machine_link::any_other_peer_is_refused_a_link_statement,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 404,
        name: "a_link_statement_needs_a_session_a_good_body_and_an_identity",
        test: crate::machine_link::a_link_statement_needs_a_session_a_good_body_and_an_identity,
    },
    Covered {
        method: "POST",
        path: emberhut_api::connect::LINK_STATEMENT,
        status: 413,
        name: "a_link_statement_needs_a_session_a_good_body_and_an_identity",
        test: crate::machine_link::a_link_statement_needs_a_session_a_good_body_and_an_identity,
    },
    Covered {
        method: "POST",
        path: paths::PAIR_NEW,
        status: 200,
        name: "a_signed_in_device_makes_a_code_that_pairs_a_new_one",
        test: crate::auth_routes::a_signed_in_device_makes_a_code_that_pairs_a_new_one,
    },
    Covered {
        method: "POST",
        path: paths::PAIR_NEW,
        status: 401,
        name: "only_a_signed_in_device_makes_a_code_even_in_report_mode",
        test: crate::auth_routes::only_a_signed_in_device_makes_a_code_even_in_report_mode,
    },
    Covered {
        method: "POST",
        path: paths::PAIR,
        status: 200,
        name: "a_signed_in_device_makes_a_code_that_pairs_a_new_one",
        test: crate::auth_routes::a_signed_in_device_makes_a_code_that_pairs_a_new_one,
    },
    Covered {
        method: "POST",
        path: paths::PAIR,
        status: 400,
        name: "pairing_refusals_answer_in_the_auth_reply_shape",
        test: crate::auth_routes::pairing_refusals_answer_in_the_auth_reply_shape,
    },
    Covered {
        method: "POST",
        path: paths::PAIR,
        status: 401,
        name: "pairing_refusals_answer_in_the_auth_reply_shape",
        test: crate::auth_routes::pairing_refusals_answer_in_the_auth_reply_shape,
    },
    Covered {
        method: "POST",
        path: paths::PAIR,
        status: 413,
        name: "a_sign_in_body_over_the_limit_is_413_in_the_auth_reply_shape",
        test: crate::auth_routes::a_sign_in_body_over_the_limit_is_413_in_the_auth_reply_shape,
    },
    Covered {
        method: "POST",
        path: paths::PAIR,
        status: 429,
        name: "too_many_wrong_codes_answer_429_with_retry_after",
        test: crate::auth_routes::too_many_wrong_codes_answer_429_with_retry_after,
    },
    Covered {
        method: "POST",
        path: paths::REFRESH,
        status: 200,
        name: "a_refresh_token_is_traded_once_for_new_tokens",
        test: crate::auth_routes::a_refresh_token_is_traded_once_for_new_tokens,
    },
    Covered {
        method: "POST",
        path: paths::REFRESH,
        status: 400,
        name: "a_refresh_token_is_traded_once_for_new_tokens",
        test: crate::auth_routes::a_refresh_token_is_traded_once_for_new_tokens,
    },
    Covered {
        method: "POST",
        path: paths::REFRESH,
        status: 401,
        name: "a_refresh_token_is_traded_once_for_new_tokens",
        test: crate::auth_routes::a_refresh_token_is_traded_once_for_new_tokens,
    },
    Covered {
        method: "POST",
        path: paths::REFRESH,
        status: 413,
        name: "a_sign_in_body_over_the_limit_is_413_in_the_auth_reply_shape",
        test: crate::auth_routes::a_sign_in_body_over_the_limit_is_413_in_the_auth_reply_shape,
    },
    Covered {
        method: "GET",
        path: paths::STATE,
        status: 200,
        name: "the_state_is_main_s_with_an_etag_and_unchanged_is_304",
        test: crate::state_route::the_state_is_main_s_with_an_etag_and_unchanged_is_304,
    },
    Covered {
        method: "GET",
        path: paths::STATE,
        status: 304,
        name: "the_state_is_main_s_with_an_etag_and_unchanged_is_304",
        test: crate::state_route::the_state_is_main_s_with_an_etag_and_unchanged_is_304,
    },
    Covered {
        method: "GET",
        path: paths::STATE,
        status: 401,
        name: "without_a_session_enforce_mode_says_sign_in",
        test: crate::state_route::without_a_session_enforce_mode_says_sign_in,
    },
    Covered {
        method: "GET",
        path: paths::LIVE,
        status: 200,
        name: "the_stream_starts_with_the_room_now_then_follows_a_turn_to_its_end",
        test: crate::live_route::the_stream_starts_with_the_room_now_then_follows_a_turn_to_its_end,
    },
    Covered {
        method: "GET",
        path: paths::LIVE,
        status: 401,
        name: "without_a_session_the_stream_is_refused",
        test: crate::live_route::without_a_session_the_stream_is_refused,
    },
    Covered {
        method: "POST",
        path: paths::TALK,
        status: 200,
        name: "what_is_said_is_in_the_chat_and_the_reply_comes_after",
        test: crate::talk_routes::what_is_said_is_in_the_chat_and_the_reply_comes_after,
    },
    Covered {
        method: "POST",
        path: paths::TALK,
        status: 400,
        name: "a_body_the_route_refuses_is_400_with_the_reason",
        test: crate::talk_routes::a_body_the_route_refuses_is_400_with_the_reason,
    },
    Covered {
        method: "POST",
        path: paths::TALK,
        status: 401,
        name: "talking_needs_a_session",
        test: crate::talk_routes::talking_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::TALK,
        status: 413,
        name: "a_body_over_the_limit_is_413",
        test: crate::talk_routes::a_body_over_the_limit_is_413,
    },
    Covered {
        method: "POST",
        path: paths::TALK,
        status: 429,
        name: "a_room_takes_eight_turns_at_once_and_refuses_the_ninth",
        test: crate::turns::a_room_takes_eight_turns_at_once_and_refuses_the_ninth,
    },
    Covered {
        method: "POST",
        path: paths::SEEN,
        status: 200,
        name: "seeing_a_room_clears_its_unread",
        test: crate::talk_routes::seeing_a_room_clears_its_unread,
    },
    Covered {
        method: "POST",
        path: paths::SEEN,
        status: 400,
        name: "seeing_a_room_that_is_not_a_positive_number_is_400",
        test: crate::talk_routes::seeing_a_room_that_is_not_a_positive_number_is_400,
    },
    Covered {
        method: "POST",
        path: paths::SEEN,
        status: 401,
        name: "talking_needs_a_session",
        test: crate::talk_routes::talking_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::SEEN,
        status: 413,
        name: "a_body_over_the_limit_is_413",
        test: crate::talk_routes::a_body_over_the_limit_is_413,
    },
    Covered {
        method: "GET",
        path: emberhut_api::threads::ACTIVITY,
        status: 200,
        name: "the_activity_is_a_thread_s_latest_steps",
        test: crate::threads::the_activity_is_a_thread_s_latest_steps,
    },
    Covered {
        method: "GET",
        path: emberhut_api::threads::ACTIVITY,
        status: 400,
        name: "the_activity_of_an_unknown_machine_is_400",
        test: crate::threads::the_activity_of_an_unknown_machine_is_400,
    },
    Covered {
        method: "GET",
        path: emberhut_api::threads::ACTIVITY,
        status: 401,
        name: "the_activity_needs_a_session",
        test: crate::threads::the_activity_needs_a_session,
    },
    Covered {
        method: "GET",
        path: emberhut_api::threads::ACTIVITY,
        status: 502,
        name: "the_activity_the_app_cannot_give_is_502_with_its_error",
        test: crate::threads::the_activity_the_app_cannot_give_is_502_with_its_error,
    },
    Covered {
        method: "GET",
        path: "/api/openapi.json",
        status: 200,
        name: "the_document_is_served",
        test: the_document_is_served,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 200,
        name: "ui_changes_what_the_app_hides_and_answers_with_the_state",
        test: crate::settings::ui_changes_what_the_app_hides_and_answers_with_the_state,
    },
    Covered {
        method: "GET",
        path: paths::BACKUP,
        status: 200,
        name: "a_signed_in_device_gets_the_database_and_the_files",
        test: crate::backup_route::a_signed_in_device_gets_the_database_and_the_files,
    },
    Covered {
        method: "GET",
        path: paths::BACKUP,
        status: 401,
        name: "only_a_signed_in_device_gets_the_backup_even_in_report_mode",
        test: crate::backup_route::only_a_signed_in_device_gets_the_backup_even_in_report_mode,
    },
    Covered {
        method: "GET",
        path: paths::BACKUP,
        status: 503,
        name: "one_backup_is_made_at_a_time",
        test: crate::backup_route::one_backup_is_made_at_a_time,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 200,
        name: "a_reported_build_is_in_the_state_and_only_moves_up",
        test: crate::settings_build::a_reported_build_is_in_the_state_and_only_moves_up,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 400,
        name: "a_settings_body_that_is_not_json_is_400_and_one_too_large_413",
        test: crate::settings::a_settings_body_that_is_not_json_is_400_and_one_too_large_413,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 413,
        name: "a_settings_body_that_is_not_json_is_400_and_one_too_large_413",
        test: crate::settings::a_settings_body_that_is_not_json_is_400_and_one_too_large_413,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 401,
        name: "settings_need_a_session",
        test: crate::settings::settings_need_a_session,
    },
    Covered {
        method: "GET",
        path: paths::THEME,
        status: 200,
        name: "the_theme_page_matches_its_fixture",
        test: crate::theme_route::the_theme_page_matches_its_fixture,
    },
    Covered {
        method: "GET",
        path: paths::THEME,
        status: 401,
        name: "the_theme_needs_a_session",
        test: crate::theme_route::the_theme_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::THEME,
        status: 200,
        name: "a_change_is_kept_and_the_state_carries_it",
        test: crate::theme_route::a_change_is_kept_and_the_state_carries_it,
    },
    Covered {
        method: "POST",
        path: paths::THEME,
        status: 400,
        name: "a_value_the_theme_does_not_take_is_400_and_changes_nothing",
        test: crate::theme_route::a_value_the_theme_does_not_take_is_400_and_changes_nothing,
    },
    Covered {
        method: "POST",
        path: paths::THEME,
        status: 413,
        name: "a_value_the_theme_does_not_take_is_400_and_changes_nothing",
        test: crate::theme_route::a_value_the_theme_does_not_take_is_400_and_changes_nothing,
    },
    Covered {
        method: "POST",
        path: paths::THEME,
        status: 401,
        name: "the_theme_needs_a_session",
        test: crate::theme_route::the_theme_needs_a_session,
    },
    Covered {
        method: "GET",
        path: paths::TASKS_MODEL,
        status: 200,
        name: "the_tasks_model_is_each_runners_own_until_one_is_chosen",
        test: crate::tasks_model::the_tasks_model_is_each_runners_own_until_one_is_chosen,
    },
    Covered {
        method: "GET",
        path: paths::TASKS_MODEL,
        status: 401,
        name: "the_tasks_model_needs_a_session_and_a_body_in_bounds",
        test: crate::tasks_model::the_tasks_model_needs_a_session_and_a_body_in_bounds,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_MODEL,
        status: 200,
        name: "the_tasks_model_is_each_runners_own_until_one_is_chosen",
        test: crate::tasks_model::the_tasks_model_is_each_runners_own_until_one_is_chosen,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_MODEL,
        status: 400,
        name: "the_tasks_model_is_each_runners_own_until_one_is_chosen",
        test: crate::tasks_model::the_tasks_model_is_each_runners_own_until_one_is_chosen,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_MODEL,
        status: 413,
        name: "the_tasks_model_needs_a_session_and_a_body_in_bounds",
        test: crate::tasks_model::the_tasks_model_needs_a_session_and_a_body_in_bounds,
    },
    Covered {
        method: "POST",
        path: paths::TASKS_MODEL,
        status: 401,
        name: "the_tasks_model_needs_a_session_and_a_body_in_bounds",
        test: crate::tasks_model::the_tasks_model_needs_a_session_and_a_body_in_bounds,
    },
    Covered {
        method: "GET",
        path: paths::EMBER_NAME,
        status: 200,
        name: "without_a_name_the_ember_is_your_ember",
        test: crate::ember_name_route::without_a_name_the_ember_is_your_ember,
    },
    Covered {
        method: "GET",
        path: paths::EMBER_NAME,
        status: 401,
        name: "renaming_needs_a_session",
        test: crate::ember_name_route::renaming_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::EMBER_NAME,
        status: 200,
        name: "a_name_is_kept_for_every_device_and_the_state_carries_it",
        test: crate::ember_name_route::a_name_is_kept_for_every_device_and_the_state_carries_it,
    },
    Covered {
        method: "POST",
        path: paths::EMBER_NAME,
        status: 400,
        name: "a_name_the_server_does_not_take_is_400_and_changes_nothing",
        test: crate::ember_name_route::a_name_the_server_does_not_take_is_400_and_changes_nothing,
    },
    Covered {
        method: "POST",
        path: paths::EMBER_NAME,
        status: 413,
        name: "a_name_the_server_does_not_take_is_400_and_changes_nothing",
        test: crate::ember_name_route::a_name_the_server_does_not_take_is_400_and_changes_nothing,
    },
    Covered {
        method: "POST",
        path: paths::EMBER_NAME,
        status: 401,
        name: "renaming_needs_a_session",
        test: crate::ember_name_route::renaming_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 200,
        name: "initialize_then_list_then_call_a_tool",
        test: crate::mcp::initialize_then_list_then_call_a_tool,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 202,
        name: "other_methods_notifications_and_bodies",
        test: crate::mcp::other_methods_notifications_and_bodies,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 400,
        name: "other_methods_notifications_and_bodies",
        test: crate::mcp::other_methods_notifications_and_bodies,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 413,
        name: "other_methods_notifications_and_bodies",
        test: crate::mcp::other_methods_notifications_and_bodies,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 401,
        name: "only_a_rooms_agent_token_is_let_in",
        test: crate::mcp::only_a_rooms_agent_token_is_let_in,
    },
    Covered {
        method: "POST",
        path: paths::MCP_ROOM,
        status: 501,
        name: "family_rooms_are_off_and_every_way_into_one_refuses",
        test: crate::family::family_rooms_are_off_and_every_way_into_one_refuses,
    },
    Covered {
        method: "GET",
        path: paths::HISTORY,
        status: 200,
        name: "pages_go_back_through_older_messages_and_catch_up_after_one",
        test: crate::history_route::pages_go_back_through_older_messages_and_catch_up_after_one,
    },
    Covered {
        method: "GET",
        path: paths::HISTORY,
        status: 401,
        name: "history_needs_a_session",
        test: crate::history_route::history_needs_a_session,
    },
    Covered {
        method: "GET",
        path: paths::LOOP,
        status: 200,
        name: "the_loop_report_names_the_work_that_held_the_runtime",
        test: crate::health_routes::the_loop_report_names_the_work_that_held_the_runtime,
    },
    Covered {
        method: "GET",
        path: paths::LOOP,
        status: 401,
        name: "the_loop_report_needs_a_session",
        test: crate::health_routes::the_loop_report_needs_a_session,
    },
    Covered {
        method: "GET",
        path: paths::HEALTH,
        status: 200,
        name: "health_needs_no_sign_in_and_says_the_lag",
        test: crate::health_routes::health_needs_no_sign_in_and_says_the_lag,
    },
    Covered {
        method: "POST",
        path: paths::UPLOADS,
        status: 200,
        name: "a_file_is_stored_beside_the_database_and_answered_whole",
        test: crate::upload_routes::a_file_is_stored_beside_the_database_and_answered_whole,
    },
    Covered {
        method: "POST",
        path: paths::UPLOADS,
        status: 400,
        name: "a_file_over_500_mb_is_refused_before_it_is_read",
        test: crate::upload_routes::a_file_over_500_mb_is_refused_before_it_is_read,
    },
    Covered {
        method: "POST",
        path: paths::UPLOADS,
        status: 401,
        name: "uploading_and_fetching_need_a_session",
        test: crate::upload_routes::uploading_and_fetching_need_a_session,
    },
    Covered {
        method: "GET",
        path: "/uploads/{path}",
        status: 200,
        name: "a_stored_file_is_served_whole_or_in_ranges",
        test: crate::upload_routes::a_stored_file_is_served_whole_or_in_ranges,
    },
    Covered {
        method: "GET",
        path: "/uploads/{path}",
        status: 206,
        name: "a_stored_file_is_served_whole_or_in_ranges",
        test: crate::upload_routes::a_stored_file_is_served_whole_or_in_ranges,
    },
    Covered {
        method: "GET",
        path: "/uploads/{path}",
        status: 416,
        name: "a_stored_file_is_served_whole_or_in_ranges",
        test: crate::upload_routes::a_stored_file_is_served_whole_or_in_ranges,
    },
    Covered {
        method: "GET",
        path: "/uploads/{path}",
        status: 401,
        name: "uploading_and_fetching_need_a_session",
        test: crate::upload_routes::uploading_and_fetching_need_a_session,
    },
    Covered {
        method: "GET",
        path: "/uploads/{path}",
        status: 404,
        name: "a_missing_file_or_one_outside_the_folder_is_404",
        test: crate::upload_routes::a_missing_file_or_one_outside_the_folder_is_404,
    },
    Covered {
        method: "GET",
        path: paths::AUTH_STATUS,
        status: 200,
        name: "the_status_says_whether_this_device_is_signed_in",
        test: crate::auth_routes::the_status_says_whether_this_device_is_signed_in,
    },
    Covered {
        method: "POST",
        path: paths::DEVICES,
        status: 200,
        name: "an_iphone_registers_its_token_and_is_sent_the_replies",
        test: crate::push_apns::an_iphone_registers_its_token_and_is_sent_the_replies,
    },
    Covered {
        method: "POST",
        path: paths::DEVICES,
        status: 400,
        name: "a_token_that_is_not_one_is_400_naming_the_token_kind",
        test: crate::push_apns::a_token_that_is_not_one_is_400_naming_the_token_kind,
    },
    Covered {
        method: "POST",
        path: paths::DEVICES,
        status: 401,
        name: "registering_needs_a_session",
        test: crate::push_apns::registering_needs_a_session,
    },
    Covered {
        method: "POST",
        path: paths::DEVICES,
        status: 413,
        name: "a_token_that_is_not_one_is_400_naming_the_token_kind",
        test: crate::push_apns::a_token_that_is_not_one_is_400_naming_the_token_kind,
    },
    Covered {
        method: "GET",
        path: paths::SECRET_PAGE,
        status: 200,
        name: "a_link_shows_its_form_once_and_saves_what_is_typed",
        test: crate::secret_links::a_link_shows_its_form_once_and_saves_what_is_typed,
    },
    Covered {
        method: "GET",
        path: paths::SECRET_PAGE,
        status: 404,
        name: "an_unknown_or_expired_link_is_404",
        test: crate::secret_links::an_unknown_or_expired_link_is_404,
    },
    Covered {
        method: "POST",
        path: paths::SECRET_PAGE,
        status: 200,
        name: "a_link_shows_its_form_once_and_saves_what_is_typed",
        test: crate::secret_links::a_link_shows_its_form_once_and_saves_what_is_typed,
    },
    Covered {
        method: "POST",
        path: paths::SECRET_PAGE,
        status: 404,
        name: "an_unknown_or_expired_link_is_404",
        test: crate::secret_links::an_unknown_or_expired_link_is_404,
    },
    Covered {
        method: "POST",
        path: paths::SETTINGS,
        status: 413,
        name: "reporting_a_build_needs_a_session_and_a_small_body",
        test: crate::settings_build::reporting_a_build_needs_a_session_and_a_small_body,
    },
    Covered {
        method: "GET",
        path: paths::TASKS,
        status: 200,
        name: "tasks_are_found_by_key_or_words_and_opened_with_their_history",
        test: crate::tasks::tasks_are_found_by_key_or_words_and_opened_with_their_history,
    },
    Covered {
        method: "GET",
        path: paths::TASKS,
        status: 401,
        name: "tasks_are_found_by_key_or_words_and_opened_with_their_history",
        test: crate::tasks::tasks_are_found_by_key_or_words_and_opened_with_their_history,
    },
    Covered {
        method: "POST",
        path: paths::TASKS,
        status: 200,
        name: "a_program_hands_the_assistant_a_job_with_the_key",
        test: crate::tasks::a_program_hands_the_assistant_a_job_with_the_key,
    },
    Covered {
        method: "POST",
        path: paths::TASKS,
        status: 400,
        name: "a_program_hands_the_assistant_a_job_with_the_key",
        test: crate::tasks::a_program_hands_the_assistant_a_job_with_the_key,
    },
    Covered {
        method: "POST",
        path: paths::TASKS,
        status: 401,
        name: "a_program_hands_the_assistant_a_job_with_the_key",
        test: crate::tasks::a_program_hands_the_assistant_a_job_with_the_key,
    },
    Covered {
        method: "GET",
        path: paths::TASK,
        status: 200,
        name: "tasks_are_found_by_key_or_words_and_opened_with_their_history",
        test: crate::tasks::tasks_are_found_by_key_or_words_and_opened_with_their_history,
    },
    Covered {
        method: "GET",
        path: paths::TASK,
        status: 401,
        name: "tasks_are_found_by_key_or_words_and_opened_with_their_history",
        test: crate::tasks::tasks_are_found_by_key_or_words_and_opened_with_their_history,
    },
    Covered {
        method: "GET",
        path: paths::TASK,
        status: 404,
        name: "tasks_are_found_by_key_or_words_and_opened_with_their_history",
        test: crate::tasks::tasks_are_found_by_key_or_words_and_opened_with_their_history,
    },
    Covered {
        method: "POST",
        path: paths::TASK_MESSAGE,
        status: 200,
        name: "a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant",
        test: crate::tasks::a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant,
    },
    Covered {
        method: "POST",
        path: paths::TASK_MESSAGE,
        status: 400,
        name: "a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant",
        test: crate::tasks::a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant,
    },
    Covered {
        method: "POST",
        path: paths::TASK_MESSAGE,
        status: 401,
        name: "a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant",
        test: crate::tasks::a_reply_on_a_task_page_goes_to_its_worker_or_the_assistant,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK,
        status: 200,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK,
        status: 400,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK,
        status: 401,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK,
        status: 404,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "GET",
        path: paths::TASK_ANSWERS,
        status: 200,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "GET",
        path: paths::TASK_ANSWERS,
        status: 401,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "GET",
        path: paths::TASK_ANSWERS,
        status: 404,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK_WITHDRAW,
        status: 200,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK_WITHDRAW,
        status: 400,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK_WITHDRAW,
        status: 401,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "POST",
        path: paths::TASK_ASK_WITHDRAW,
        status: 404,
        name: "a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it",
        test: crate::tasks::a_program_puts_its_ask_up_reads_the_answer_and_withdraws_it,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT,
        status: 200,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT,
        status: 206,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT,
        status: 401,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT,
        status: 404,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT,
        status: 416,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT_THUMB,
        status: 200,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT_THUMB,
        status: 401,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::ARTIFACT_THUMB,
        status: 404,
        name: "what_a_task_produced_is_served_by_its_id",
        test: crate::tasks::what_a_task_produced_is_served_by_its_id,
    },
    Covered {
        method: "GET",
        path: paths::SCHEDULED,
        status: 200,
        name: "the_scheduled_page_lists_every_source_soonest_first",
        test: crate::tasks::the_scheduled_page_lists_every_source_soonest_first,
    },
    Covered {
        method: "GET",
        path: paths::SCHEDULED,
        status: 401,
        name: "the_scheduled_page_lists_every_source_soonest_first",
        test: crate::tasks::the_scheduled_page_lists_every_source_soonest_first,
    },
    Covered {
        method: "POST",
        path: paths::EVENTS,
        status: 200,
        name: "an_event_needs_text_and_waits_in_its_room",
        test: crate::events_route::an_event_needs_text_and_waits_in_its_room,
    },
    Covered {
        method: "POST",
        path: paths::EVENTS,
        status: 400,
        name: "an_event_needs_text_and_waits_in_its_room",
        test: crate::events_route::an_event_needs_text_and_waits_in_its_room,
    },
    Covered {
        method: "POST",
        path: paths::EVENTS,
        status: 401,
        name: "an_event_needs_text_and_waits_in_its_room",
        test: crate::events_route::an_event_needs_text_and_waits_in_its_room,
    },
    Covered {
        method: "POST",
        path: paths::EVENTS,
        status: 413,
        name: "an_event_needs_text_and_waits_in_its_room",
        test: crate::events_route::an_event_needs_text_and_waits_in_its_room,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK,
        status: 200,
        name: "the_person_renames_a_task",
        test: crate::task_rename::the_person_renames_a_task,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK,
        status: 400,
        name: "a_rename_needs_a_title_a_task_and_a_device",
        test: crate::task_rename::a_rename_needs_a_title_a_task_and_a_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK,
        status: 401,
        name: "a_rename_needs_a_title_a_task_and_a_device",
        test: crate::task_rename::a_rename_needs_a_title_a_task_and_a_device,
    },
    Covered {
        method: "PATCH",
        path: paths::TASK,
        status: 404,
        name: "a_rename_needs_a_title_a_task_and_a_device",
        test: crate::task_rename::a_rename_needs_a_title_a_task_and_a_device,
    },
    Covered {
        method: "GET",
        path: "/api/switches",
        status: 200,
        name: "the_switches_list_what_the_session_has_and_turn_it_off",
        test: crate::settings_pages::the_switches_list_what_the_session_has_and_turn_it_off,
    },
    Covered {
        method: "GET",
        path: "/api/switches",
        status: 401,
        name: "the_switches_list_what_the_session_has_and_turn_it_off",
        test: crate::settings_pages::the_switches_list_what_the_session_has_and_turn_it_off,
    },
    Covered {
        method: "POST",
        path: "/api/switches",
        status: 200,
        name: "the_switches_list_what_the_session_has_and_turn_it_off",
        test: crate::settings_pages::the_switches_list_what_the_session_has_and_turn_it_off,
    },
    Covered {
        method: "POST",
        path: "/api/switches",
        status: 400,
        name: "the_switches_list_what_the_session_has_and_turn_it_off",
        test: crate::settings_pages::the_switches_list_what_the_session_has_and_turn_it_off,
    },
    Covered {
        method: "POST",
        path: "/api/switches",
        status: 401,
        name: "the_switches_list_what_the_session_has_and_turn_it_off",
        test: crate::settings_pages::the_switches_list_what_the_session_has_and_turn_it_off,
    },
    Covered {
        method: "GET",
        path: "/api/environments",
        status: 200,
        name: "environments_show_the_runners_the_coding_app_and_the_accounts",
        test: crate::settings_pages::environments_show_the_runners_the_coding_app_and_the_accounts,
    },
    Covered {
        method: "GET",
        path: "/api/environments",
        status: 401,
        name: "environments_show_the_runners_the_coding_app_and_the_accounts",
        test: crate::settings_pages::environments_show_the_runners_the_coding_app_and_the_accounts,
    },
    Covered {
        method: "POST",
        path: "/api/environments/check",
        status: 200,
        name: "environments_show_the_runners_the_coding_app_and_the_accounts",
        test: crate::settings_pages::environments_show_the_runners_the_coding_app_and_the_accounts,
    },
    Covered {
        method: "POST",
        path: "/api/environments/check",
        status: 400,
        name: "environments_show_the_runners_the_coding_app_and_the_accounts",
        test: crate::settings_pages::environments_show_the_runners_the_coding_app_and_the_accounts,
    },
    Covered {
        method: "POST",
        path: "/api/environments/check",
        status: 401,
        name: "environments_show_the_runners_the_coding_app_and_the_accounts",
        test: crate::settings_pages::environments_show_the_runners_the_coding_app_and_the_accounts,
    },
    Covered {
        method: "GET",
        path: "/family/{route}",
        status: 501,
        name: "family_rooms_are_off_and_every_way_into_one_refuses",
        test: crate::family::family_rooms_are_off_and_every_way_into_one_refuses,
    },
    Covered {
        method: "POST",
        path: "/family/{route}",
        status: 501,
        name: "family_rooms_are_off_and_every_way_into_one_refuses",
        test: crate::family::family_rooms_are_off_and_every_way_into_one_refuses,
    },
    Covered {
        method: "POST",
        path: paths::MESSAGE_BRANCH,
        status: 200,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::MESSAGE_BRANCH,
        status: 400,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::MESSAGE_BRANCH,
        status: 401,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::MESSAGE_BRANCH,
        status: 404,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::ROOM_STEER,
        status: 200,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::ROOM_STEER,
        status: 400,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::ROOM_STEER,
        status: 401,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: paths::ROOM_STEER,
        status: 404,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/runner/sessions/r-{id}/track",
        status: 200,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/runner/sessions/r-{id}/track",
        status: 400,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/runner/sessions/r-{id}/track",
        status: 401,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/runner/sessions/r-{id}/track",
        status: 404,
        name: "task_thread_routes_cover_branch_steer_and_track_statuses",
        test: crate::task_threads_openapi::task_thread_routes_cover_branch_steer_and_track_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/card",
        status: 200,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/card",
        status: 400,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/card",
        status: 401,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/card",
        status: 404,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "PUT",
        path: "/api/rooms/{id}/card",
        status: 200,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "PUT",
        path: "/api/rooms/{id}/card",
        status: 400,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "PUT",
        path: "/api/rooms/{id}/card",
        status: 401,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "PUT",
        path: "/api/rooms/{id}/card",
        status: 404,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/links",
        status: 200,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/links",
        status: 400,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/links",
        status: 401,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "GET",
        path: "/api/rooms/{id}/links",
        status: 404,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/rooms/{id}/links",
        status: 200,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/rooms/{id}/links",
        status: 400,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/rooms/{id}/links",
        status: 401,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/rooms/{id}/links",
        status: 404,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/rooms/{id}/links/{link_id}",
        status: 200,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/rooms/{id}/links/{link_id}",
        status: 400,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/rooms/{id}/links/{link_id}",
        status: 401,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/rooms/{id}/links/{link_id}",
        status: 404,
        name: "node_routes_cover_card_and_link_statuses",
        test: crate::nodes_openapi::node_routes_cover_card_and_link_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/messages/{id}/pin",
        status: 200,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/messages/{id}/pin",
        status: 400,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/messages/{id}/pin",
        status: 401,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "POST",
        path: "/api/messages/{id}/pin",
        status: 404,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/messages/{id}/pin",
        status: 200,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/messages/{id}/pin",
        status: 400,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/messages/{id}/pin",
        status: 401,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "DELETE",
        path: "/api/messages/{id}/pin",
        status: 404,
        name: "pin_routes_cover_statuses",
        test: crate::pins::pin_routes_cover_statuses,
    },
    Covered {
        method: "GET",
        path: paths::PLUGINS,
        status: 200,
        name: "plugins_route_lists_registered_plugins_and_requires_sign_in",
        test: crate::plugins::plugins_route_lists_registered_plugins_and_requires_sign_in,
    },
    Covered {
        method: "GET",
        path: paths::PLUGINS,
        status: 401,
        name: "plugins_route_lists_registered_plugins_and_requires_sign_in",
        test: crate::plugins::plugins_route_lists_registered_plugins_and_requires_sign_in,
    },
    Covered {
        method: "GET",
        path: "/api/parties",
        status: 200,
        name: "a_party_talks_turn_by_turn_until_its_turn_cap",
        test: crate::parties::a_party_talks_turn_by_turn_until_its_turn_cap,
    },
    Covered {
        method: "GET",
        path: "/api/parties",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties",
        status: 200,
        name: "a_party_talks_turn_by_turn_until_its_turn_cap",
        test: crate::parties::a_party_talks_turn_by_turn_until_its_turn_cap,
    },
    Covered {
        method: "POST",
        path: "/api/parties",
        status: 400,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties",
        status: 413,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}",
        status: 200,
        name: "a_party_talks_turn_by_turn_until_its_turn_cap",
        test: crate::parties::a_party_talks_turn_by_turn_until_its_turn_cap,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}/live",
        status: 200,
        name: "the_live_stream_starts_with_a_snapshot_then_follows_the_talk",
        test: crate::parties::the_live_stream_starts_with_a_snapshot_then_follows_the_talk,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}/live",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "GET",
        path: "/api/parties/{id}/live",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/say",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/say",
        status: 400,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/say",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/say",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/say",
        status: 413,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/pause",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/pause",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/pause",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/resume",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/resume",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/resume",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/stop",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/stop",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/stop",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/caps",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/caps",
        status: 400,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/caps",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/caps",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/caps",
        status: 413,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/delete",
        status: 200,
        name: "the_person_stops_steers_resumes_sets_caps_and_deletes",
        test: crate::parties::the_person_stops_steers_resumes_sets_caps_and_deletes,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/delete",
        status: 401,
        name: "a_party_without_a_session_or_with_a_bad_cast_is_refused",
        test: crate::parties::a_party_without_a_session_or_with_a_bad_cast_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/parties/{id}/delete",
        status: 404,
        name: "a_party_that_is_not_there_is_404",
        test: crate::parties::a_party_that_is_not_there_is_404,
    },
    Covered {
        method: "GET",
        path: "/api/dark",
        status: 200,
        name: "the_local_model_answers_and_the_chat_is_kept",
        test: crate::dark::the_local_model_answers_and_the_chat_is_kept,
    },
    Covered {
        method: "GET",
        path: "/api/dark",
        status: 401,
        name: "without_a_session_the_room_is_refused",
        test: crate::dark::without_a_session_the_room_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/dark",
        status: 200,
        name: "the_local_model_answers_and_the_chat_is_kept",
        test: crate::dark::the_local_model_answers_and_the_chat_is_kept,
    },
    Covered {
        method: "POST",
        path: "/api/dark",
        status: 400,
        name: "one_reply_at_a_time_and_a_clear_empties_the_room",
        test: crate::dark::one_reply_at_a_time_and_a_clear_empties_the_room,
    },
    Covered {
        method: "POST",
        path: "/api/dark",
        status: 401,
        name: "without_a_session_the_room_is_refused",
        test: crate::dark::without_a_session_the_room_is_refused,
    },
    Covered {
        method: "POST",
        path: "/api/dark",
        status: 409,
        name: "one_reply_at_a_time_and_a_clear_empties_the_room",
        test: crate::dark::one_reply_at_a_time_and_a_clear_empties_the_room,
    },
    Covered {
        method: "POST",
        path: "/api/dark",
        status: 413,
        name: "one_reply_at_a_time_and_a_clear_empties_the_room",
        test: crate::dark::one_reply_at_a_time_and_a_clear_empties_the_room,
    },
    Covered {
        method: "DELETE",
        path: "/api/dark",
        status: 200,
        name: "one_reply_at_a_time_and_a_clear_empties_the_room",
        test: crate::dark::one_reply_at_a_time_and_a_clear_empties_the_room,
    },
    Covered {
        method: "DELETE",
        path: "/api/dark",
        status: 401,
        name: "without_a_session_the_room_is_refused",
        test: crate::dark::without_a_session_the_room_is_refused,
    },
    Covered {
        method: "DELETE",
        path: "/api/dark",
        status: 409,
        name: "one_reply_at_a_time_and_a_clear_empties_the_room",
        test: crate::dark::one_reply_at_a_time_and_a_clear_empties_the_room,
    },
];

/// Every documented response has a test that gets it: the table matches the document, and each
/// test, run here (several at a time, each on a thread and runtime of its own), records every
/// (method, path, status) it got through `TestApp::send`, which must include the ones the table
/// gives it. A status added to the document without a test
/// fails here, and so does a test that stops getting its status.
#[test]
fn every_documented_status_is_exercised() {
    crate::openapi_common::assert_shard_covered(
        COVERED,
        crate::openapi_common::OpenApiShard::Server,
    );
}

/// The looking header the state route documents is the contract's (a literal in the route's
/// macro, which can't name the constant).
#[test]
fn the_state_route_documents_the_looking_header() {
    let document = document();
    let parameters = document["paths"][paths::STATE]["get"]["parameters"]
        .as_array()
        .unwrap();
    assert!(
        parameters.iter().any(
            |parameter| parameter["name"] == emberhut_api::headers::LOOKING
                && parameter["in"] == "header"
        ),
        "{parameters:?}"
    );
}
