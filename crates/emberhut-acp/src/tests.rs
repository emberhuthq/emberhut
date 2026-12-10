//! The client against a stand-in agent over in-memory pipes, and against real processes.

use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader, DuplexStream, Lines};

use crate::{
    Client, Error, Event, Events, METHOD_NOT_FOUND, Options, ProtocolVersion, SessionParams,
    StopReason, permission, text_block,
};

/// The agent's side of the pipes: what the client sent, line by line, and a way to answer.
struct Agent {
    from_client: Lines<BufReader<DuplexStream>>,
    to_client: DuplexStream,
}

impl Agent {
    /// The next message the client sent.
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(5), self.from_client.next_line())
            .await
            .expect("the client sent nothing")
            .unwrap()
            .expect("the client's input ended");
        serde_json::from_str(&line).unwrap()
    }

    /// The next message, which must be a request for `method`: its id and params.
    async fn expect(&mut self, method: &str) -> (Value, Value) {
        let m = self.recv().await;
        assert_eq!(m["jsonrpc"], "2.0", "{m}");
        assert_eq!(m["method"], method, "{m}");
        (m["id"].clone(), m["params"].clone())
    }

    async fn send_raw(&mut self, bytes: &[u8]) {
        self.to_client.write_all(bytes).await.unwrap();
        self.to_client.flush().await.unwrap();
    }

    async fn send(&mut self, m: Value) {
        let mut b = m.to_string().into_bytes();
        b.push(b'\n');
        self.send_raw(&b).await;
    }

    async fn answer(&mut self, id: &Value, result: Value) {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
            .await;
    }

    async fn fail(&mut self, id: &Value, code: i64, message: &str) {
        self.send(
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
        )
        .await;
    }

    async fn update(&mut self, session: &str, update: Value) {
        self.send(json!({ "jsonrpc": "2.0", "method": "session/update",
            "params": { "sessionId": session, "update": update } }))
            .await;
    }
}

fn connect(options: Options) -> (Client, Events, Agent) {
    let (to_agent, agent_in) = tokio::io::duplex(1 << 16);
    let (agent_out, from_agent) = tokio::io::duplex(1 << 16);
    let (client, events) = Client::over(to_agent, from_agent, options);
    let agent = Agent {
        from_client: BufReader::new(agent_in).lines(),
        to_client: agent_out,
    };
    (client, events, agent)
}

fn pair() -> (Client, Events, Agent) {
    connect(Options::new("tests", "1.2.3"))
}

async fn next_event(events: &mut Events) -> Event {
    tokio::time::timeout(Duration::from_secs(5), events.recv())
        .await
        .expect("no event came")
        .expect("the events ended")
}

/// The client initialized against an agent answering `answer`.
async fn initialized(answer: Value) -> (Client, Events, Agent) {
    let (client, events, mut agent) = pair();
    let (got, ()) = tokio::join!(client.initialize(), async {
        let (id, _) = agent.expect("initialize").await;
        agent.answer(&id, answer).await;
    });
    got.unwrap();
    (client, events, agent)
}

#[tokio::test]
async fn it_offers_version_2_and_takes_an_agent_on_version_1() {
    let (client, _events, mut agent) = pair();
    let (got, ()) = tokio::join!(client.initialize(), async {
        let (id, params) = agent.expect("initialize").await;
        assert_eq!(params["protocolVersion"], 2);
        assert_eq!(params["clientCapabilities"]["terminal"], false);
        assert_eq!(params["clientCapabilities"]["fs"]["readTextFile"], false);
        assert_eq!(params["clientCapabilities"]["fs"]["writeTextFile"], false);
        assert_eq!(
            params["clientInfo"],
            json!({ "name": "tests", "version": "1.2.3" })
        );
        agent
            .answer(
                &id,
                json!({
                    "protocolVersion": 1,
                    "agentCapabilities": {
                        "loadSession": true,
                        "promptCapabilities": { "image": true, "embeddedContext": true },
                        "mcpCapabilities": { "http": true },
                    },
                    "authMethods": [{ "id": "oauth-personal", "name": "Log in with Google", "description": "In a browser" }],
                    "agentInfo": { "name": "stand-in", "version": "0.1" },
                }),
            )
            .await;
    });
    let init = got.unwrap();
    assert_eq!(init.version, ProtocolVersion::V1);
    assert!(!init.v2_reply);
    assert!(init.load_session);
    assert!(!init.resume);
    assert!(init.prompt.image && init.prompt.embedded_context && !init.prompt.audio);
    assert!(init.mcp.http && !init.mcp.sse);
    assert_eq!(init.auth_methods.len(), 1);
    assert_eq!(init.auth_methods[0].id, "oauth-personal");
    assert_eq!(init.auth_methods[0].name, "Log in with Google");
    assert_eq!(
        init.agent.as_ref().map(|a| a.name.as_str()),
        Some("stand-in")
    );
    assert_eq!(client.initialized(), Some(&init));
}

#[tokio::test]
async fn an_agent_on_version_2_is_read_in_either_shape() {
    let (first, _e, _a) = initialized(json!({ "protocolVersion": 2 })).await;
    let init = first.initialized().cloned().unwrap();
    assert_eq!(init.version, ProtocolVersion::V2);
    assert_eq!(init.version.number(), 2);
    assert!(!init.v2_reply, "version 2 in version 1's shape");
    assert!(!init.load_session);

    let (client, _events, _agent) = initialized(json!({
        "protocolVersion": 2,
        "info": { "name": "v2-agent", "title": "Agent Two", "version": "2.0" },
        "agentCapabilities": { "sessionCapabilities": { "resume": {} } },
    }))
    .await;
    let init = client.initialized().unwrap();
    assert!(init.v2_reply);
    assert!(init.resume);
    assert_eq!(
        init.agent.as_ref().and_then(|a| a.title.as_deref()),
        Some("Agent Two")
    );
}

#[tokio::test]
async fn another_version_is_refused() {
    for (answer, unsupported) in [
        (json!({ "protocolVersion": 3 }), true),
        (json!({ "protocolVersion": 0 }), true),
        (json!({}), false),
    ] {
        let (client, _events, mut agent) = pair();
        let (got, ()) = tokio::join!(client.initialize(), async {
            let (id, _) = agent.expect("initialize").await;
            agent.answer(&id, answer.clone()).await;
        });
        let e = got.unwrap_err();
        if unsupported {
            assert!(
                matches!(e, Error::UnsupportedVersion { answered } if answered == answer["protocolVersion"]),
                "{e}"
            );
            assert!(e.to_string().contains("versions 1 to 2"), "{e}");
        } else {
            assert!(matches!(e, Error::Protocol(_)), "{e}");
        }
        assert!(client.initialized().is_none());
    }
}

#[tokio::test]
async fn it_signs_in_when_a_session_needs_it() {
    let (client, _events, mut agent) = initialized(
        json!({ "protocolVersion": 1, "authMethods": [{ "id": "key", "name": "Key" }] }),
    )
    .await;
    let params = SessionParams::new("/w");
    let (got, ()) = tokio::join!(client.new_session(&params), async {
        let (id, _) = agent.expect("session/new").await;
        agent.fail(&id, -32000, "Authentication required").await;
    });
    let e = got.unwrap_err();
    assert!(e.is_auth_required(), "{e}");
    assert!(!e.is_method_not_found());
    assert_eq!(e.rpc_message(), Some("Authentication required"));

    let (got, ()) = tokio::join!(client.authenticate("key"), async {
        let (id, params) = agent.expect("authenticate").await;
        assert_eq!(params, json!({ "methodId": "key" }));
        agent.answer(&id, json!({})).await;
    });
    got.unwrap();
}

#[tokio::test]
async fn a_new_session_takes_its_folder_servers_and_extras() {
    let (client, _events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let params = SessionParams::new("/work/repo")
        .mcp_servers(vec![
            json!({ "type": "http", "name": "e", "url": "http://s", "headers": [] }),
        ])
        .meta(json!({ "antigravity": { "systemPrompt": { "append": "Be brief." } } }));
    let (got, ()) = tokio::join!(client.new_session(&params), async {
        let (id, p) = agent.expect("session/new").await;
        assert_eq!(p["cwd"], "/work/repo");
        assert_eq!(p["mcpServers"][0]["name"], "e");
        assert_eq!(
            p["_meta"]["antigravity"]["systemPrompt"]["append"],
            "Be brief."
        );
        assert!(p.get("sessionId").is_none());
        agent
            .answer(
                &id,
                json!({ "sessionId": "s-1",
                    "models": { "currentModelId": "m-medium", "availableModels": [{ "modelId": "m-high" }, { "modelId": "m-medium" }] },
                    "modes": { "currentModeId": "ask", "availableModes": [{ "id": "ask" }, { "id": "code" }] } }),
            )
            .await;
    });
    let s = got.unwrap();
    assert_eq!(s.id, "s-1");
    assert_eq!(s.available_models(), ["m-high", "m-medium"]);
    assert_eq!(s.current_model(), Some("m-medium"));
    assert_eq!(s.available_modes(), ["ask", "code"]);
    assert_eq!(s.current_mode(), Some("ask"));

    let (got, ()) = tokio::join!(client.new_session(&params), async {
        let (id, _) = agent.expect("session/new").await;
        agent.answer(&id, json!({})).await;
    });
    assert!(matches!(got, Err(Error::Protocol(_))));

    let (model, mode) = tokio::join!(
        async {
            let m = client.set_model("s-1", "m-high").await;
            let n = client.set_mode("s-1", "code").await;
            (m, n)
        },
        async {
            let (id, p) = agent.expect("session/set_model").await;
            assert_eq!(p, json!({ "sessionId": "s-1", "modelId": "m-high" }));
            agent.answer(&id, json!({})).await;
            let (id, p) = agent.expect("session/set_mode").await;
            assert_eq!(p, json!({ "sessionId": "s-1", "modeId": "code" }));
            agent.answer(&id, json!(null)).await;
        }
    )
    .0;
    model.unwrap();
    mode.unwrap();
}

#[tokio::test]
async fn a_loaded_session_collects_its_replay() {
    let (client, mut events, mut agent) =
        initialized(json!({ "protocolVersion": 1, "agentCapabilities": { "loadSession": true } }))
            .await;
    let params = SessionParams::new("/w");
    let (got, ()) = tokio::join!(client.load_session("old", &params), async {
        let (id, p) = agent.expect("session/load").await;
        assert_eq!(p["sessionId"], "old");
        assert_eq!(p["cwd"], "/w");
        agent
            .update("old", json!({ "sessionUpdate": "user_message_chunk", "content": { "type": "text", "text": "hi" } }))
            .await;
        // Another session's update is not the replay.
        agent
            .update("other", json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "x" } }))
            .await;
        agent
            .update("old", json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "hello" } }))
            .await;
        agent
            .answer(&id, json!({ "models": { "currentModelId": "m" } }))
            .await;
    });
    let loaded = got.unwrap();
    assert_eq!(loaded.session.id, "old");
    assert_eq!(loaded.session.current_model(), Some("m"));
    assert_eq!(loaded.replay.len(), 2);
    assert_eq!(loaded.replay[1]["content"]["text"], "hello");
    match next_event(&mut events).await {
        Event::Update { session_id, .. } => assert_eq!(session_id, "other"),
        other => panic!("{other:?}"),
    }

    // After the load, the session's updates are events again.
    agent
        .update("old", json!({ "sessionUpdate": "agent_message_chunk" }))
        .await;
    assert!(
        matches!(next_event(&mut events).await, Event::Update { session_id, .. } if session_id == "old")
    );
}

#[tokio::test]
async fn load_is_refused_when_the_agent_doesnt_offer_it() {
    let (client, _events, _agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let e = client
        .load_session("old", &SessionParams::new("/w"))
        .await
        .unwrap_err();
    assert!(matches!(e, Error::NotOffered("session/load")), "{e}");
}

#[tokio::test]
async fn a_refused_resume_leaves_a_new_session() {
    let (client, _events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let params = SessionParams::new("/w");
    let (got, ()) = tokio::join!(
        async {
            match client.resume_session("gone", &params).await {
                Ok(s) => Ok(s),
                Err(e) => {
                    assert!(e.is_method_not_found(), "{e}");
                    client.new_session(&params).await
                }
            }
        },
        async {
            let (id, p) = agent.expect("session/resume").await;
            assert_eq!(p["sessionId"], "gone");
            agent.fail(&id, METHOD_NOT_FOUND, "no resume").await;
            let (id, _) = agent.expect("session/new").await;
            agent.answer(&id, json!({ "sessionId": "fresh" })).await;
        }
    );
    assert_eq!(got.unwrap().id, "fresh");

    let (got, ()) = tokio::join!(client.resume_session("kept", &params), async {
        let (id, _) = agent.expect("session/resume").await;
        agent.answer(&id, json!({})).await;
    });
    assert_eq!(got.unwrap().id, "kept");
}

#[tokio::test]
async fn a_prompt_streams_its_updates_then_ends() {
    let (client, mut events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let (got, ()) = tokio::join!(client.prompt("s", vec![text_block("Hi")]), async {
        let (id, p) = agent.expect("session/prompt").await;
        assert_eq!(
            p,
            json!({ "sessionId": "s", "prompt": [{ "type": "text", "text": "Hi" }] })
        );
        for t in ["one", "two", "three"] {
            agent
                .update("s", json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": t } }))
                .await;
        }
        agent
            .send(json!({ "jsonrpc": "2.0", "method": "_vendor/note", "params": { "x": 1 } }))
            .await;
        agent
            .answer(
                &id,
                json!({ "stopReason": "end_turn", "usage": { "outputTokens": 3 } }),
            )
            .await;
    });
    let answer = got.unwrap();
    assert_eq!(answer.stop_reason, StopReason::EndTurn);
    assert_eq!(answer.raw["usage"]["outputTokens"], 3);
    // Every update is already waiting, in order, when the answer comes.
    let mut said = Vec::new();
    while let Ok(e) = events.try_recv() {
        match e {
            Event::Update { update, .. } => said.push(update["content"]["text"].clone()),
            Event::Notification { method, .. } => said.push(json!(method)),
            Event::Request(r) => panic!("{r:?}"),
        }
    }
    assert_eq!(
        said,
        [
            json!("one"),
            json!("two"),
            json!("three"),
            json!("_vendor/note")
        ]
    );

    let (got, ()) = tokio::join!(client.prompt("s", vec![text_block("x")]), async {
        let (id, _) = agent.expect("session/prompt").await;
        agent
            .answer(&id, json!({ "stopReason": "max_tokens" }))
            .await;
    });
    assert_eq!(got.unwrap().stop_reason, StopReason::MaxTokens);
    assert_eq!(StopReason::parse(Some("odd")).as_str(), "odd");
    assert_eq!(StopReason::parse(None), StopReason::EndTurn);
}

#[tokio::test]
async fn a_permission_request_is_answered_by_the_caller() {
    let (client, mut events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let pending = client
        .send_prompt("s", vec![text_block("go")])
        .await
        .unwrap();
    let (prompt_id, _) = agent.expect("session/prompt").await;
    agent
        .send(
            json!({ "jsonrpc": "2.0", "id": "perm-1", "method": "session/request_permission",
            "params": { "sessionId": "s", "toolCall": { "toolCallId": "c1" }, "options": [
                { "optionId": "always", "kind": "allow_always" },
                { "optionId": "once", "kind": "allow_once" },
                { "optionId": "no", "kind": "reject_once" } ] } }),
        )
        .await;
    let Event::Request(request) = next_event(&mut events).await else {
        panic!("not a request");
    };
    assert_eq!(request.method(), "session/request_permission");
    assert_eq!(request.id(), &json!("perm-1"));
    let options = permission::options_of(request.params());
    request
        .respond(permission::answer(&options, true))
        .await
        .unwrap();
    let m = agent.recv().await;
    assert_eq!(m["id"], "perm-1");
    assert_eq!(
        m["result"],
        json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
    );
    assert_eq!(
        permission::answer(&options, false),
        json!({ "outcome": { "outcome": "selected", "optionId": "no" } })
    );
    assert_eq!(permission::answer(&[], true), permission::cancelled());

    // Another request the caller refuses.
    agent
        .send(json!({ "jsonrpc": "2.0", "id": 7, "method": "_vendor/ask", "params": {} }))
        .await;
    let Event::Request(request) = next_event(&mut events).await else {
        panic!("not a request");
    };
    request
        .respond_error(METHOD_NOT_FOUND, "not here")
        .await
        .unwrap();
    let m = agent.recv().await;
    assert_eq!(m["id"], 7);
    assert_eq!(m["error"]["code"], METHOD_NOT_FOUND);

    agent
        .answer(&prompt_id, json!({ "stopReason": "end_turn" }))
        .await;
    assert_eq!(pending.await.unwrap().stop_reason, StopReason::EndTurn);
}

#[tokio::test]
async fn files_and_terminals_are_refused_without_the_caller() {
    let (_client, mut events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    for (id, method) in [
        (1, "fs/read_text_file"),
        (2, "fs/write_text_file"),
        (3, "terminal/create"),
    ] {
        agent
            .send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": { "path": "/etc/passwd" } }))
            .await;
        let m = agent.recv().await;
        assert_eq!(m["id"], id);
        assert_eq!(m["error"]["code"], METHOD_NOT_FOUND, "{m}");
        assert!(m["error"]["message"].as_str().unwrap().contains(method));
    }
    assert!(events.try_recv().is_err(), "nothing reached the caller");
}

#[tokio::test]
async fn requests_are_refused_when_no_one_reads_the_events() {
    let (_client, events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    drop(events);
    agent
        .send(json!({ "jsonrpc": "2.0", "id": 9, "method": "session/request_permission", "params": {} }))
        .await;
    let m = agent.recv().await;
    assert_eq!(m["id"], 9);
    assert_eq!(m["error"]["code"], METHOD_NOT_FOUND);
}

#[tokio::test]
async fn cancel_is_a_notification_and_the_turn_ends_cancelled() {
    let (client, _events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let pending = client
        .send_prompt("s", vec![text_block("slow")])
        .await
        .unwrap();
    let (id, _) = agent.expect("session/prompt").await;
    client.cancel("s").await.unwrap();
    let m = agent.recv().await;
    assert_eq!(m["method"], "session/cancel");
    assert_eq!(m["params"], json!({ "sessionId": "s" }));
    assert!(m.get("id").is_none(), "a notification has no id");
    agent
        .answer(&id, json!({ "stopReason": "cancelled" }))
        .await;
    assert_eq!(pending.await.unwrap().stop_reason, StopReason::Cancelled);
}

#[tokio::test]
async fn an_agent_that_ends_fails_what_waits() {
    let (client, mut events, mut agent) = initialized(json!({ "protocolVersion": 1 })).await;
    let pending = client
        .send_prompt("s", vec![text_block("x")])
        .await
        .unwrap();
    let (got, ()) = tokio::join!(client.set_model("s", "m"), async {
        agent.expect("session/prompt").await;
        agent.expect("session/set_model").await;
        drop(agent);
    });
    assert!(matches!(got, Err(Error::Closed)), "{got:?}");
    let e = pending.await.unwrap_err();
    assert!(e.is_ended(), "{e}");
    assert!(
        tokio::time::timeout(Duration::from_secs(5), events.recv())
            .await
            .unwrap()
            .is_none(),
        "the events end"
    );
    assert!(matches!(
        client.request("anything", json!({})).await,
        Err(Error::Closed)
    ));
}

#[tokio::test]
async fn bad_lines_are_skipped() {
    let (client, mut events, mut agent) = connect(Options::default().max_line(256));
    let (got, ()) = tokio::join!(client.initialize(), async {
        let (id, _) = agent.expect("initialize").await;
        agent.send_raw(b"not json at all\n").await;
        agent.send_raw(b"\n   \n").await;
        agent.send_raw(b"[1, 2]\n").await;
        agent.send_raw(b"{\"jsonrpc\":\"2.0\"}\n").await;
        // An answer to no request, and one with an id the client never uses.
        agent.answer(&json!(999), json!({})).await;
        agent.answer(&json!("x"), json!({})).await;
        // A line past the limit, in pieces, holding what looks like the answer.
        let long = format!(
            "{{\"jsonrpc\":\"2.0\",\"id\":{id},\"result\":{{\"protocolVersion\":3,\"pad\":\"{}\"}}}}\n",
            "x".repeat(1000)
        );
        let (a, b) = long.as_bytes().split_at(500);
        agent.send_raw(a).await;
        agent.send_raw(b).await;
        agent.answer(&id, json!({ "protocolVersion": 1 })).await;
    });
    assert_eq!(got.unwrap().version, ProtocolVersion::V1);
    assert!(events.try_recv().is_err());
}

#[tokio::test]
async fn a_request_past_its_deadline_times_out() {
    let (client, _events, mut agent) =
        connect(Options::default().request_timeout(Duration::from_millis(50)));
    let (got, (id, _)) = tokio::join!(client.initialize(), agent.expect("initialize"));
    assert!(
        matches!(&got, Err(Error::Timeout { method, .. }) if method == "initialize"),
        "{got:?}"
    );
    // A late answer is ignored; the connection goes on.
    agent.answer(&id, json!({ "protocolVersion": 1 })).await;
    let (got, ()) = tokio::join!(client.initialize(), async {
        let (id, _) = agent.expect("initialize").await;
        agent.answer(&id, json!({ "protocolVersion": 2 })).await;
    });
    assert_eq!(got.unwrap().version, ProtocolVersion::V2);
}

#[tokio::test]
async fn close_ends_the_input_and_what_waits() {
    let (client, mut events, mut agent) = pair();
    let pending = client
        .send_prompt("s", vec![text_block("x")])
        .await
        .unwrap();
    agent.expect("session/prompt").await;
    assert!(client.close().await.is_none(), "no process to wait for");
    assert!(
        agent.from_client.next_line().await.unwrap().is_none(),
        "the agent's input ended"
    );
    assert!(matches!(pending.await, Err(Error::Closed)));
    assert!(events.recv().await.is_none());
    assert!(matches!(client.cancel("s").await, Err(Error::Closed)));
}

#[cfg(unix)]
mod processes {
    use super::*;
    use crate::{Spawn, Stderr};

    fn sh(script: &str) -> Spawn {
        Spawn::new("sh").args(vec!["-c".to_owned(), script.to_owned()])
    }

    #[tokio::test]
    async fn a_missing_command_doesnt_start() {
        let e = Client::spawn(&Spawn::new("/nonexistent/agent"), Options::default()).unwrap_err();
        assert!(
            matches!(&e, Error::Spawn { command, .. } if command == "/nonexistent/agent"),
            "{e}"
        );
    }

    #[tokio::test]
    async fn a_process_speaks_and_its_exit_fails_what_waits() {
        // Answers initialize with version 1, then reads one more line and exits with 3.
        let script = r#"read l; id=$(echo "$l" | sed 's/.*"id":\([0-9]*\).*/\1/'); printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":1}}\n' "$id"; read l; echo "$WHO" >&2; exit 3"#;
        let spawn = sh(script)
            .cwd(std::env::temp_dir())
            .inherit_env(
                vec!["HOME".to_owned()],
                vec![("WHO".to_owned(), "agent".to_owned())],
            )
            .stderr(Stderr::Piped);
        let (client, _events) = Client::spawn(&spawn, Options::default()).unwrap();
        assert!(client.pid().is_some());
        let mut stderr = client.take_stderr().unwrap();
        assert!(client.take_stderr().is_none());
        client.initialize().await.unwrap();
        let e = client.set_model("s", "m").await.unwrap_err();
        assert!(matches!(&e, Error::Exited(s) if s.code() == Some(3)), "{e}");
        let mut said = String::new();
        tokio::io::AsyncReadExt::read_to_string(&mut stderr, &mut said)
            .await
            .unwrap();
        assert_eq!(said.trim(), "agent");
    }

    #[tokio::test]
    async fn only_the_given_environment_reaches_it() {
        let script = r#"read l; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"env":"%s|%s"}}\n' "$ONLY" "$HOME"; read l; exit 0"#;
        let spawn = sh(script).exact_env(vec![
            ("ONLY".to_owned(), "this".to_owned()),
            ("PATH".to_owned(), std::env::var("PATH").unwrap_or_default()),
        ]);
        let (client, _events) = Client::spawn(&spawn, Options::default()).unwrap();
        let init = client.initialize().await.unwrap();
        assert_eq!(init.raw["env"], "this|");
        // It ends on its own when its input closes.
        let status = client.close().await.unwrap().unwrap();
        assert!(status.success(), "{status}");
    }

    #[tokio::test]
    async fn close_kills_an_agent_that_doesnt_end() {
        let spawn = sh("sleep 30");
        let (client, mut events) = Client::spawn(
            &spawn,
            Options::default().close_grace(Duration::from_millis(100)),
        )
        .unwrap();
        let pending = client.send_request("initialize", json!({})).await.unwrap();
        let status = client.close().await.unwrap().unwrap();
        assert!(!status.success());
        assert!(pending.await.unwrap_err().is_ended());
        assert!(events.recv().await.is_none());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn dropping_the_client_kills_its_agent() {
        let (client, _events) = Client::spawn(&sh("sleep 30"), Options::default()).unwrap();
        let pid = client.pid().unwrap();
        drop(client);
        let gone = async {
            loop {
                let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
                // Gone, or dead and not yet reaped.
                if stat.is_empty() || stat.split_whitespace().nth(2) == Some("Z") {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(5), gone)
            .await
            .expect("the agent still runs");
    }

    #[tokio::test]
    async fn kill_stops_it_now() {
        let (client, _events) = Client::spawn(&sh("sleep 30"), Options::default()).unwrap();
        let status = client.kill().await.unwrap().unwrap();
        assert!(!status.success());
        assert!(
            client.kill().await.unwrap().is_ok(),
            "killing again only says how it ended"
        );
    }
}
