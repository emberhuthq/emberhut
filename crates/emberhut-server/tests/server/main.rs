//! The server's route and `OpenAPI` integration tests: the app built in-process over a real
//! SQLite database, driven through its router or a real socket on `127.0.0.1:0`. Every answer a
//! route test gets is checked against the `OpenAPI` document (its status listed, its body the
//! listed schema).
//!
//! Non-route service, worker, session, guard, and tool integration tests live in
//! `tests/services` (sharing this harness) so neither test binary exceeds the macOS linker's
//! 16 MB `__eh_frame` compact-unwind table limit.

mod acp_engine;
mod agent_accounts;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod agent_desk;
mod agent_inbound;
mod agent_permissions;
mod agent_provider;
mod agents_routes;
mod approvals;
mod approvals_common;
mod auth_routes;
mod backup_route;
mod browser;
mod calendar_routes;
mod calls_routes;
mod chrome;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod common;
mod dark;
mod ember_name_route;
mod events_route;
mod fake_browser;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod fake_cli;
mod fake_coding_app;
mod fake_family;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod fake_mac;
mod fake_model;
mod fake_personal;
mod fake_push;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod fake_runner;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod fake_workers;
mod family;
mod gmail;
mod health_data_routes;
mod health_routes;
mod history_route;
mod jobs;
mod live_route;
mod mac_routes;
mod machine_link;
mod mcp;
mod memory;
mod memory_trust;
mod message_queue;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
mod messaging_fakes;
mod nodes_openapi;
mod openai_bridge;
mod openapi;
mod parties;
mod pins;
mod plugins;
mod probe;
mod push_apns;
mod room_accounts;
mod room_context;
mod room_notifications;
mod room_target_and_trace;
mod runner_links;
mod runner_pairing;
mod runner_plans;
mod runners;
mod sealed;
mod secret_links;
mod session_tasks;
mod settings;
mod settings_build;
mod settings_pages;
mod setup_route;
mod state_route;
mod talk_routes;
mod task_rename;
mod task_states;
mod task_threads_openapi;
mod task_views;
mod tasks;
mod tasks_model;
mod theme_route;
mod threads;
mod turns;
mod ultra;
mod upload_routes;
mod voice_routes;
mod whatsapp;
mod worker_common;
mod worker_sessions;
mod workers;
