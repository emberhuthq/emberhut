//! The ACP driver against a real ACP agent (`agy acp`): a turn with a shell command, a resume of
//! the same conversation in a new process, then an interrupt.
//!
//! Runs only when `OPENSECOND_LIVE_ACP` names the agent's command (it spends a little of the
//! agent's plan); `OPENSECOND_LIVE_ACP_MODEL` picks the model (`gemini-4-neon` by default).
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "test helpers: a failure here fails the test that called them"
)]

use std::time::Duration;

use opensecond_runner::config::DEFAULT_ACP_ARGS;
use opensecond_runner::engine::acp::AcpAgent;
use opensecond_runner::engine::{Agent, AgentOutput, Engine as _, Launch, SessionStart};
use serde_json::Value;
use tokio::sync::mpsc;

/// Reads the agent's output until a turn's `result`: it, and every message's type before it.
async fn until_result(out: &mut mpsc::UnboundedReceiver<AgentOutput>) -> (Value, Vec<Value>) {
    let mut seen = Vec::new();
    loop {
        match tokio::time::timeout(Duration::from_secs(240), out.recv())
            .await
            .unwrap()
            .unwrap()
        {
            AgentOutput::Message(m) => {
                if m.get("type").and_then(Value::as_str) == Some("result") {
                    return (m, seen);
                }
                seen.push(m);
            }
            AgentOutput::Permission { tool, .. } => panic!("asked about {tool}"),
            AgentOutput::Exited { why } => panic!("ended: {why}; saw {seen:?}"),
        }
    }
}

fn start(command: &str, launch: &Launch) -> (Agent, mpsc::UnboundedReceiver<AgentOutput>) {
    let args = DEFAULT_ACP_ARGS.iter().map(|a| (*a).to_owned()).collect();
    AcpAgent::new(command.into(), args).start(launch).unwrap()
}

#[tokio::test]
async fn a_turn_a_resume_then_an_interrupt() {
    let Ok(command) = std::env::var("OPENSECOND_LIVE_ACP") else {
        return;
    };
    let model =
        std::env::var("OPENSECOND_LIVE_ACP_MODEL").unwrap_or_else(|_| "gemini-4-neon".to_owned());
    let dir = tempfile::tempdir().unwrap();
    let mut launch = Launch {
        cwd: dir.path().to_path_buf(),
        model: Some(model),
        effort: Some("low".to_owned()),
        append_system_prompt: Some("Answer as briefly as you can.".to_owned()),
        ..Launch::default()
    };
    let (agent, mut out) = start(&command, &launch);
    agent
        .say("Run the shell command `echo kiwi > fruit.txt`, then reply with the single word DONE.")
        .await
        .unwrap();
    let (result, seen) = until_result(&mut out).await;
    assert_eq!(
        result.get("subtype").and_then(Value::as_str),
        Some("success"),
        "{result}"
    );
    let init = seen
        .iter()
        .find(|m| m.get("subtype").and_then(Value::as_str) == Some("init"))
        .cloned()
        .unwrap();
    let id = init["session_id"].as_str().unwrap().to_owned();
    assert!(
        seen.iter().any(
            |m| m.pointer("/message/content/0/type").and_then(Value::as_str) == Some("tool_use")
        ),
        "{seen:?}"
    );
    assert!(dir.path().join("fruit.txt").is_file());
    agent.close().await;

    launch.session = SessionStart::Resume(id);
    let (agent, mut out) = start(&command, &launch);
    agent
        .say("What fruit did you write to the file? Reply with the single word, no tools.")
        .await
        .unwrap();
    let (result, _) = until_result(&mut out).await;
    let answer = result
        .get("result")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_lowercase();
    assert!(
        answer.contains("kiwi"),
        "the resumed conversation remembers: {result}"
    );

    agent
        .say("Count slowly from 1 to 400, one number per line, no tools.")
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_secs(4)).await;
    agent.interrupt().await.unwrap();
    let (ended, _) = until_result(&mut out).await;
    assert_eq!(
        ended.get("stop_reason").and_then(Value::as_str),
        Some("cancelled"),
        "{ended}"
    );
    agent.close().await;
}
