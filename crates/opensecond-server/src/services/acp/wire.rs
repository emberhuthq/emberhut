//! The server's side of an ACP agent's connection: the shared client ([`opensecond_acp`]) over
//! the lines of a started agent's pipes ([`CliPipes`]), and what the server opens its sessions
//! with.
//!
//! The agent is started by a [`crate::services::claude::CliSpawner`] (in a process group of its
//! own, its error output logged, its environment scrubbed), so the pipes stay the process's
//! owner: closing them stops it. The client only speaks over its input and output.

use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

use opensecond_acp::{Client, Events, IncomingRequest, METHOD_NOT_FOUND, Options, SessionParams};
use serde_json::json;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::sync::mpsc;

use super::AcpError;
use crate::services::claude::CliPipes;

/// The client's name and version, as the agent is told them.
fn options() -> Options {
    Options::new("opensecond", env!("CARGO_PKG_VERSION"))
}

/// The client over `pipes`' input and output, which it takes; `pipes` still stop the agent.
pub(super) fn connect(pipes: &mut CliPipes) -> (Client, Events) {
    let (closed_in, _) = mpsc::unbounded_channel();
    let (_, closed_out) = mpsc::unbounded_channel();
    let input = std::mem::replace(&mut pipes.input, closed_in);
    let output = std::mem::replace(&mut pipes.output, closed_out);
    Client::over(
        LinesOut {
            lines: input,
            partial: Vec::new(),
        },
        LinesIn {
            lines: output,
            line: Vec::new(),
            read: 0,
        },
        options(),
    )
}

/// A session in `cwd` with the server's MCP endpoint at `url` (called with `token` when there
/// is one) and `prompt` appended to the agent's own system prompt.
pub(super) fn session_params(
    cwd: &str,
    url: &str,
    token: Option<&str>,
    prompt: &str,
) -> SessionParams {
    // Flat tool schemas: the agent's function calling drops a tool whose schema has a
    // reference or a choice of types.
    let mut headers = vec![json!({ "name": crate::mcp::flat::FLAT_HEADER, "value": "flat" })];
    if let Some(token) = token {
        headers.push(json!({ "name": "Authorization", "value": format!("Bearer {token}") }));
    }
    SessionParams::new(cwd)
        .mcp_servers(vec![json!({
            "type": "http",
            "name": opensecond_api::mcp::SERVER_NAME,
            "url": url,
            "headers": headers,
        })])
        .meta(json!({ "antigravity": { "systemPrompt": { "append": prompt } } }))
}

/// What `method` failing with `error` is to the server: the agent ended (or stopped taking
/// input, or answering), or it refused, in its own words when it gave them.
pub(super) fn acp_error(method: &'static str, error: &opensecond_acp::Error) -> AcpError {
    match error {
        e if e.is_ended() => AcpError::Ended,
        opensecond_acp::Error::Io(_) | opensecond_acp::Error::Timeout { .. } => AcpError::Ended,
        e => AcpError::Refused {
            method,
            message: e.rpc_message().map_or_else(|| e.to_string(), str::to_owned),
        },
    }
}

/// Refuses the agent's `request`, a method the server doesn't offer.
pub(super) async fn not_offered(request: IncomingRequest) {
    let method = request.method().to_owned();
    let said = format!("{method} is not offered");
    if let Err(error) = request.respond_error(METHOD_NOT_FOUND, &said).await {
        tracing::debug!(method, %error, "the ACP agent was gone before its request was answered");
    }
}

/// Answers the agent's permission `request` with its first allowing option when `allow`, else
/// its first refusing one (cancelled, when it offered neither).
pub(super) async fn answer_permission(request: IncomingRequest, allow: bool) {
    let options = opensecond_acp::permission::options_of(request.params());
    let answer = opensecond_acp::permission::answer(&options, allow);
    if let Err(error) = request.respond(answer).await {
        tracing::debug!(%error, "the ACP agent was gone before its permission was answered");
    }
}

/// The agent's input as bytes: each whole line written goes to its pipe (without its newline).
struct LinesOut {
    lines: mpsc::UnboundedSender<String>,
    /// What was written since the last newline.
    partial: Vec<u8>,
}

impl AsyncWrite for LinesOut {
    fn poll_write(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
        written: &[u8],
    ) -> Poll<io::Result<usize>> {
        let this = self.get_mut();
        this.partial.extend_from_slice(written);
        while let Some(end) = this.partial.iter().position(|&b| b == b'\n') {
            let mut line: Vec<u8> = this.partial.drain(..=end).collect();
            line.pop();
            let line = String::from_utf8(line)
                .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
            if this.lines.send(line).is_err() {
                return Poll::Ready(Err(io::ErrorKind::BrokenPipe.into()));
            }
        }
        Poll::Ready(Ok(written.len()))
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

/// The agent's output as bytes: its lines, each with its newline; it ends when they do.
struct LinesIn {
    lines: mpsc::UnboundedReceiver<String>,
    /// The line being read, with its newline.
    line: Vec<u8>,
    /// How much of it has been read.
    read: usize,
}

impl AsyncRead for LinesIn {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        if this.read >= this.line.len() {
            match this.lines.poll_recv(cx) {
                Poll::Ready(Some(line)) => {
                    this.line = line.into_bytes();
                    this.line.push(b'\n');
                    this.read = 0;
                }
                // The end of its output.
                Poll::Ready(None) => return Poll::Ready(Ok(())),
                Poll::Pending => return Poll::Pending,
            }
        }
        let rest = this.line.get(this.read..).unwrap_or_default();
        let n = rest.len().min(buf.remaining());
        buf.put_slice(rest.get(..n).unwrap_or_default());
        this.read += n;
        Poll::Ready(Ok(()))
    }
}

#[cfg(test)]
mod tests {
    use opensecond_acp::Event;
    use serde_json::Value;
    use tokio_util::sync::CancellationToken;

    use super::*;

    fn pipes() -> (
        CliPipes,
        mpsc::UnboundedReceiver<String>,
        mpsc::UnboundedSender<String>,
    ) {
        let (input, heard) = mpsc::unbounded_channel();
        let (say, output) = mpsc::unbounded_channel();
        let pipes = CliPipes {
            input,
            output,
            stop: CancellationToken::new(),
            exited: CancellationToken::new(),
            killed: CancellationToken::new(),
        };
        (pipes, heard, say)
    }

    #[tokio::test]
    async fn the_client_speaks_over_the_pipes_lines() {
        let (mut pipes, mut heard, say) = pipes();
        let (client, mut events) = connect(&mut pipes);
        let asked = tokio::spawn(async move {
            let answer = client.request("ping", json!({ "n": 1 })).await;
            (client, answer)
        });
        let line: Value = serde_json::from_str(&heard.recv().await.unwrap()).unwrap();
        assert_eq!(line["method"], "ping");
        assert_eq!(line["params"], json!({ "n": 1 }));
        // Lines come one by one, each whole.
        say.send(
            json!({ "jsonrpc": "2.0", "method": "session/update",
                "params": { "sessionId": "s", "update": { "sessionUpdate": "plan" } } })
            .to_string(),
        )
        .unwrap();
        say.send(json!({ "jsonrpc": "2.0", "id": line["id"], "result": "pong" }).to_string())
            .unwrap();
        let (client, answer) = asked.await.unwrap();
        assert_eq!(answer.ok(), Some(json!("pong")));
        assert!(matches!(events.recv().await, Some(Event::Update { .. })));
        // Its output's end ends the connection.
        drop(say);
        let after = client.request("ping", json!({})).await;
        assert!(after.is_err_and(|e| e.is_ended()));
    }

    #[test]
    fn refusals_and_ends_read_as_the_servers_errors() {
        let refused = opensecond_acp::Error::Rpc {
            code: -32000,
            message: "not today".to_owned(),
            data: None,
        };
        assert!(matches!(
            acp_error("session/new", &refused),
            AcpError::Refused { method: "session/new", ref message } if message == "not today"
        ));
        assert!(matches!(
            acp_error("session/new", &opensecond_acp::Error::Closed),
            AcpError::Ended
        ));
    }
}
