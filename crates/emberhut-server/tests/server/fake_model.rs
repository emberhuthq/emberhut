//! Scripted `ChatModel` fake for parties and dark-model tests.
#![expect(clippy::unwrap_used, reason = "tests: a failure fails the test")]

use std::collections::VecDeque;
use std::sync::Mutex;

use emberhut_server::services::chat_model::{
    ChatModel, ChatModelError, ChatPiece, ChatReply, ChatRequest, Pieces,
};
use futures_util::future::BoxFuture;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

/// The model of the tests: each persona's turn answers with the next scripted reply (or a
/// stock line), the supervisor with its scripted pick; a held turn says half a word and waits
/// to be stopped.
#[derive(Debug, Default)]
pub(crate) struct FakeModel {
    state: Mutex<FakeState>,
    /// Told when a held turn has said its half word.
    pub(crate) speaking: Notify,
    released: Notify,
}

#[derive(Debug, Default)]
struct FakeState {
    requests: Vec<ChatRequest>,
    replies: VecDeque<Result<String, String>>,
    supervisor: Option<String>,
    held: bool,
    down: bool,
}

impl FakeModel {
    /// The next turns answer these, in order.
    pub(crate) fn replies(&self, replies: &[Result<&str, &str>]) {
        self.state.lock().unwrap().replies = replies
            .iter()
            .map(|r| r.map(str::to_owned).map_err(str::to_owned))
            .collect();
    }

    /// The supervisor answers this.
    pub(crate) fn supervisor(&self, answer: &str) {
        self.state.lock().unwrap().supervisor = Some(answer.to_owned());
    }

    /// The next turns say half a word and wait until stopped.
    pub(crate) fn hold(&self, held: bool) {
        self.state.lock().unwrap().held = held;
    }

    /// Lets a held turn end, with its half word as its answer.
    pub(crate) fn release(&self) {
        self.state.lock().unwrap().held = false;
        self.released.notify_one();
    }

    /// Whether its health check fails.
    pub(crate) fn down(&self, down: bool) {
        self.state.lock().unwrap().down = down;
    }

    /// What it was asked.
    pub(crate) fn requests(&self) -> Vec<ChatRequest> {
        self.state.lock().unwrap().requests.clone()
    }
}

impl ChatModel for FakeModel {
    fn chat<'a>(
        &'a self,
        request: ChatRequest,
        pieces: Pieces<'a>,
        stop: &'a CancellationToken,
    ) -> BoxFuture<'a, Result<ChatReply, ChatModelError>> {
        Box::pin(async move {
            let supervising = request.model == emberhut_core::party::SUPERVISOR_MODEL
                && request
                    .system
                    .starts_with("You run a lively group conversation");
            let (held, reply) = {
                let mut state = self.state.lock().unwrap();
                state.requests.push(request);
                let reply = if supervising {
                    Ok(state
                        .supervisor
                        .clone()
                        .unwrap_or_else(|| "{\"next\": \"p1\"}".to_owned()))
                } else {
                    state
                        .replies
                        .pop_front()
                        .unwrap_or_else(|| Ok("A fine point, and here is mine.".to_owned()))
                };
                (state.held && !supervising, reply)
            };
            if held {
                pieces(ChatPiece::Text("Half a tho".to_owned()));
                self.speaking.notify_one();
                tokio::select! {
                    () = stop.cancelled() => return Err(ChatModelError::Cancelled),
                    () = self.released.notified() => {
                        return Ok(ChatReply {
                            text: "Half a tho".to_owned(),
                            tokens_in: 10,
                            tokens_out: 1,
                        });
                    }
                }
            }
            match reply {
                Ok(text) => {
                    pieces(ChatPiece::Text(text.clone()));
                    Ok(ChatReply {
                        text,
                        tokens_in: 1000,
                        tokens_out: 100,
                    })
                }
                Err(error) => Err(ChatModelError::Stream(error)),
            }
        })
    }

    fn is_up(&self) -> BoxFuture<'_, bool> {
        Box::pin(async move { !self.state.lock().unwrap().down })
    }
}
