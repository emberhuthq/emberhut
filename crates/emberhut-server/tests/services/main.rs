//! The server's non-route service, worker, session, messaging, guard, and tool integration
//! tests: split from `tests/server` while sharing its test harness (`common`, fakes, and worker
//! helpers) so each test binary stays within the macOS linker's `__eh_frame` limit.

#[path = "../server/agent_desk.rs"]
mod agent_desk;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/approvals_common.rs"]
mod approvals_common;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/common.rs"]
mod common;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_browser.rs"]
mod fake_browser;
#[path = "../server/fake_cli.rs"]
mod fake_cli;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_coding_app.rs"]
mod fake_coding_app;
#[path = "../server/fake_family.rs"]
mod fake_family;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_mac.rs"]
mod fake_mac;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_model.rs"]
mod fake_model;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_personal.rs"]
mod fake_personal;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_push.rs"]
mod fake_push;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_runner.rs"]
mod fake_runner;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/fake_workers.rs"]
mod fake_workers;
#[expect(
    dead_code,
    reason = "shared harness across server and services test binaries"
)]
#[path = "../server/messaging_fakes.rs"]
mod messaging_fakes;
#[path = "../server/worker_common.rs"]
mod worker_common;

mod acp_workers;
mod agent_guard;
mod agent_session;
mod agent_tools;
mod agent_workers;
mod ask_guard;
mod awareness;
mod chat_ok;
mod claude_session;
mod coding_app;
mod contract;
mod end_to_end;
mod failover;
mod findings;
mod go_ahead;
mod grants;
mod guard_common;
mod hands;
mod http;
mod imported_rows;
mod key_mask;
mod link_command;
mod memory_runtime;
mod memory_settings;
mod messaging_guard;
mod morning_brief;
mod news_wakes;
mod outward;
mod pairing;
mod push_fcm;
mod push_looking;
mod refs;
mod restart_turns;
mod room_tools;
mod runner_tools;
mod same_task;
mod send_tap;
mod serve;
mod sessions;
mod settings_agent;
mod settings_stop_task;
mod settings_tasks;
mod settings_workers;
mod slack;
mod slack_live;
mod stale_runs;
mod task_plans;
mod task_tools;
mod transfer;
mod voice_notes;
mod waits_to_think;
mod wake_tools;
mod wire_paths;
