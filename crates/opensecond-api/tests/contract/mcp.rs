//! The MCP endpoint's messages: requests, answers, tool calls and their results.

use opensecond_api::mcp::{
    CallToolParams, CallToolResult, Content, InitializeResult, RpcRequest, RpcResponse, ToolsList,
};
use opensecond_api::settings::{DisplayUiChange, SettingsRequest};
use serde_json::json;

use crate::support::{from_value, to_value};

#[test]
fn a_tool_call_and_its_answer_read_as_an_agent_sends_and_takes_them() {
    let request: RpcRequest = from_value(json!({
        "jsonrpc": "2.0", "id": "call-1", "method": "tools/call",
        "params": { "name": "theme", "arguments": { "preset": "teal" } }
    }));
    assert_eq!(request.id, Some(json!("call-1")));
    let params: CallToolParams = from_value(request.params.unwrap());
    assert_eq!(params.name, "theme");
    assert_eq!(params.arguments.unwrap()["preset"], "teal");

    let answer: RpcResponse = from_value(json!({
        "result": { "content": [{ "type": "text", "text": "done" }], "isError": true },
        "jsonrpc": "2.0", "id": "call-1"
    }));
    let result: CallToolResult = from_value(answer.result.unwrap());
    assert_eq!(result.content, [Content::text("done")]);
    assert_eq!(result.is_error, Some(true));
    let ok = CallToolResult {
        content: vec![Content::text("done")],
        is_error: None,
    };
    assert_eq!(
        to_value(&ok),
        json!({ "content": [{ "type": "text", "text": "done" }] }),
        "isError is left out when the call did not fail"
    );
}

#[test]
fn initialize_and_the_tool_list_read_from_the_wire() {
    let hello: InitializeResult = from_value(json!({
        "protocolVersion": "2025-06-18",
        "capabilities": { "tools": { "listChanged": true } },
        "serverInfo": { "name": "opensecond", "version": "1" }
    }));
    assert!(hello.capabilities.tools.list_changed);
    assert_eq!(hello.server_info.name, opensecond_api::mcp::SERVER_NAME);
    let list: ToolsList = from_value(json!({
        "tools": [{
            "name": "theme",
            "description": "The colours.",
            "inputSchema": { "type": "object", "properties": {} }
        }]
    }));
    assert_eq!(list.tools[0].input_schema["type"], "object");
}

#[test]
fn a_display_change_writes_only_the_switches_given() {
    let request = SettingsRequest {
        ui: Some(DisplayUiChange {
            hide_goals: Some(false),
            hide_projects: None,
        }),
        ..SettingsRequest::default()
    };
    assert_eq!(to_value(&request), json!({ "ui": { "hideGoals": false } }));
}

#[test]
fn the_runners_shared_list_carries_the_runner_sessions_entry_as_written() {
    use opensecond_api::runners::SharedMcp;
    use opensecond_api::wire::mcp::{
        RUNNER_PATH, SERVER_NAME, SESSION_HEADER, SESSION_HEADER_VALUE,
    };

    assert_eq!(opensecond_api::paths::MCP_RUNNER, RUNNER_PATH);
    let wire = json!({ "mcpServers": { SERVER_NAME: {
        "type": "http",
        "url": format!("http://127.0.0.1:18990{RUNNER_PATH}"),
        "headers": { "Authorization": "Bearer t", SESSION_HEADER: SESSION_HEADER_VALUE },
    } } });
    let list: SharedMcp = from_value(wire.clone());
    assert_eq!(
        list.mcp_servers[SERVER_NAME]["headers"][SESSION_HEADER], "${OPENSECOND_SESSION}",
        "the variable the runner sets, filled in by the agent CLI"
    );
    assert_eq!(
        SESSION_HEADER_VALUE,
        format!("${{{}}}", opensecond_api::wire::mcp::SESSION_VAR),
        "the header names the variable the runner sets"
    );
    assert_eq!(to_value(&list), wire);
}
