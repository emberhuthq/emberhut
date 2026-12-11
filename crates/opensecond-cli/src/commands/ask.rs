//! `opensecond ask`: one question to a room, and its answer printed as it comes. With stdin piped
//! (`tail log | opensecond ask "what broke?"`), the piped text goes with the question.
//!
//! The question is sent with `POST /api/talk`; while the assistant writes, the room's live
//! stream carries the answer so far, printed as it grows; the answer is done when it is in the
//! room's chat after the question and the stream says the turn ended.

use std::io::Read as _;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use opensecond_api::chat::HistoryQuery;
use opensecond_api::ids::{MessageId, RoomId};
use opensecond_api::live::LiveEvent;
use opensecond_api::talk::TalkRequest;
use serde_json::json;

use super::{rooms, said};
use crate::args::AskArgs;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::Out;

/// The most a message may be, in UTF-16 units (the contract's limit).
const MAX_TEXT: usize = 100_000;

/// How often the chat is read for the answer while the stream is quiet.
const POLL: Duration = Duration::from_secs(2);

/// How long after the live stream closes it is followed again.
const RESTREAM: Duration = Duration::from_millis(500);

/// `opensecond ask`.
pub(crate) fn run(
    hut: &Arc<dyn Hut>,
    args: &AskArgs,
    out: &mut Out,
    terminal: bool,
) -> Result<Exit, CliError> {
    let piped = if terminal {
        String::new()
    } else {
        let mut text = String::new();
        std::io::stdin()
            .read_to_string(&mut text)
            .map_err(|error| CliError::failed(format!("couldn't read stdin: {error}")))?;
        text
    };
    let text = message(&args.text.join(" "), &piped)?;
    let (room, _) = rooms::find(&**hut, args.room.as_deref())?;
    let wait = (!args.no_wait).then(|| Duration::from_secs(args.wait));
    let answer = converse(hut, room, &text, wait, out)?;
    if out.json() {
        out.value(&json!({
            "room": room.get(),
            "message": answer.message,
            "answer": answer.text,
        }))?;
    }
    Ok(Exit::Ok)
}

/// The message: the words, then what was piped in, each when there is one.
pub(crate) fn message(words: &str, piped: &str) -> Result<String, CliError> {
    let (words, piped) = (words.trim(), piped.trim_end());
    let text = match (words.is_empty(), piped.trim().is_empty()) {
        (true, true) => {
            return Err(CliError::usage("Nothing to ask.").with_fix(
                "Give the question, or pipe text in: `tail log | opensecond ask \"why?\"`.",
            ));
        }
        (false, true) => words.to_owned(),
        (true, false) => piped.to_owned(),
        (false, false) => format!("{words}\n\n{piped}"),
    };
    let units = text.encode_utf16().count();
    if units > MAX_TEXT {
        return Err(CliError::usage(format!(
            "That is {units} characters; a message takes at most {MAX_TEXT}."
        ))
        .with_fix("Send less: `tail -n 200 log | opensecond ask …`."));
    }
    Ok(text)
}

/// An answer.
#[derive(Debug, Default)]
pub(crate) struct Answer {
    /// The question's id in the chat.
    pub(crate) message: Option<i64>,
    /// The answer's words (empty when it wasn't waited for).
    pub(crate) text: String,
}

/// Sends `text` to `room` and, unless `wait` is none, streams the answer to stdout (as text,
/// not with `--json`) until it is in, or `wait` runs out.
pub(crate) fn converse(
    hut: &Arc<dyn Hut>,
    room: RoomId,
    text: &str,
    wait: Option<Duration>,
    out: &mut Out,
) -> Result<Answer, CliError> {
    let before = hut
        .history(&HistoryQuery::latest(room))
        .map_err(said(&**hut))?
        .chat
        .last()
        .map(|message| message.id);
    let reply = hut
        .talk(&TalkRequest::text(room, text))
        .map_err(said(&**hut))?;
    let asked = reply.id.or(before);
    let Some(wait) = wait else {
        if !out.json() {
            out.note("Sent.");
        }
        return Ok(Answer {
            message: reply.id.map(MessageId::get),
            text: String::new(),
        });
    };
    let answer = follow(hut, room, asked, wait, out)?;
    Ok(Answer {
        message: reply.id.map(MessageId::get),
        text: answer,
    })
}

/// Follows the room until the answer after `asked` is in its chat, printing it as it grows.
fn follow(
    hut: &Arc<dyn Hut>,
    room: RoomId,
    asked: Option<MessageId>,
    wait: Duration,
    out: &mut Out,
) -> Result<String, CliError> {
    let deadline = Instant::now() + wait;
    let stop = Arc::new(AtomicBool::new(false));
    let (events, heard) = mpsc::channel::<LiveEvent>();
    // The stream is followed on a thread of its own, left behind once the answer is in: it
    // stops at the stream's next event or ping, or with the process.
    {
        let (hut, stop) = (Arc::clone(hut), Arc::clone(&stop));
        std::thread::spawn(move || {
            let mut stopped = || stop.load(Ordering::Relaxed);
            let mut on_event = |event| {
                // The receiver has gone once the answer is in.
                events.send(event).unwrap_or_default();
            };
            while !stop.load(Ordering::Relaxed) {
                if hut.follow_live(room, &mut stopped, &mut on_event).is_err() {
                    std::thread::sleep(POLL);
                } else {
                    std::thread::sleep(RESTREAM);
                }
            }
        });
    }
    let outcome = wait_for(&**hut, room, asked, deadline, wait, &heard, out);
    stop.store(true, Ordering::Relaxed);
    let (answer, printed) = outcome?;
    out.progress_done();
    if !out.json() {
        let rest = match answer.strip_prefix(printed.as_str()) {
            Some(rest) => rest.to_owned(),
            None => format!("\n{answer}"),
        };
        out.stream(&rest)?;
        out.stream("\n")?;
    }
    Ok(answer)
}

/// Waits for the answer, printing the live text as it grows: the answer, and what of it was
/// printed already.
fn wait_for(
    hut: &dyn Hut,
    room: RoomId,
    asked: Option<MessageId>,
    deadline: Instant,
    wait: Duration,
    heard: &mpsc::Receiver<LiveEvent>,
    out: &mut Out,
) -> Result<(String, String), CliError> {
    let mut printed = String::new();
    let mut ended = false;
    let mut working = false;
    loop {
        if Instant::now() >= deadline {
            return Err(CliError::failed(format!(
                "No answer within {} s; it may still come.",
                wait.as_secs()
            ))
            .with_fix("Read it later with `opensecond chat`, or wait longer with --wait."));
        }
        match heard.recv_timeout(POLL) {
            Ok(LiveEvent::Working(live)) => {
                working = true;
                ended = false;
                if let Some(doing) = live.doing.as_deref() {
                    out.progress(&format!("… {doing}"));
                }
                if !out.json() && live.text.len() > printed.len() && live.text.starts_with(&printed)
                {
                    out.progress_done();
                    out.stream(&live.text[printed.len()..])?;
                    printed.clone_from(&live.text);
                }
                continue;
            }
            Ok(LiveEvent::Idle) => ended = working,
            Err(mpsc::RecvTimeoutError::Timeout | mpsc::RecvTimeoutError::Disconnected) => {}
        }
        let page = match asked {
            Some(asked) => hut.history(&HistoryQuery::after(room, asked)),
            None => hut.history(&HistoryQuery::latest(room)),
        }
        .map_err(said(hut))?;
        let answer: Vec<&str> = page
            .chat
            .iter()
            .filter(|message| asked.is_none_or(|asked| message.id > asked))
            .filter(|message| !message.mine && !message.event)
            .map(|message| message.text.as_str())
            .collect();
        // In once it is in the chat and the turn has ended (or the stream showed no turn).
        if !answer.is_empty() && (ended || !working) {
            return Ok((answer.join("\n\n"), printed));
        }
    }
}

#[cfg(test)]
mod tests {
    use opensecond_api::live::Live;

    use super::*;
    use crate::commands::fake::{FakeHut, message as chat_message};
    use crate::output::tests::captured;

    #[test]
    fn the_message_is_the_words_then_what_was_piped() {
        assert_eq!(message("why?", "").unwrap(), "why?");
        assert_eq!(message("", "log\n").unwrap(), "log");
        assert_eq!(message("why?", "a\nb\n").unwrap(), "why?\n\na\nb");
        assert_eq!(message(" ", "\n").unwrap_err().exit(), Exit::Usage);
        assert_eq!(
            message(&"x".repeat(MAX_TEXT + 1), "").unwrap_err().exit(),
            Exit::Usage
        );
    }

    #[test]
    fn the_answer_streams_then_ends_with_the_chats_words() {
        let fake = FakeHut::signed_in();
        {
            let mut inner = fake.inner();
            inner.live = vec![
                LiveEvent::Working(Live {
                    text: String::new(),
                    doing: Some("Reading".to_owned()),
                    steps: Vec::new(),
                    ..Live::default()
                }),
                LiveEvent::Working(Live {
                    text: "Hello".to_owned(),
                    doing: None,
                    steps: Vec::new(),
                    ..Live::default()
                }),
                LiveEvent::Working(Live {
                    text: "Hello, wor".to_owned(),
                    doing: None,
                    steps: Vec::new(),
                    ..Live::default()
                }),
                LiveEvent::Idle,
            ];
            inner.answer = vec![chat_message(101, false, "Hello, world.")];
        }
        let (mut out, stdout, _) = captured(false);
        let hut: Arc<dyn Hut> = Arc::new(fake.clone());
        let answer = converse(
            &hut,
            RoomId::MAIN,
            "hi",
            Some(Duration::from_secs(20)),
            &mut out,
        )
        .unwrap();
        assert_eq!(answer.text, "Hello, world.");
        assert_eq!(answer.message, Some(100));
        assert_eq!(stdout.text(), "Hello, world.\n");
        assert_eq!(fake.inner().said[0].text, "hi");
    }

    #[test]
    fn an_answer_with_no_stream_comes_from_the_chat() {
        let fake = FakeHut::signed_in();
        fake.inner().answer = vec![chat_message(101, false, "Done.")];
        let (mut out, stdout, _) = captured(true);
        let args = AskArgs {
            text: vec!["status?".to_owned()],
            room: None,
            wait: 20,
            no_wait: false,
        };
        let hut: Arc<dyn Hut> = Arc::new(fake.clone());
        run(&hut, &args, &mut out, true).unwrap();
        let body: serde_json::Value = serde_json::from_str(&stdout.text()).unwrap();
        assert_eq!(body["answer"], "Done.");
    }

    #[test]
    fn no_answer_in_time_fails() {
        let fake = FakeHut::signed_in();
        let (mut out, _, _) = captured(false);
        let hut: Arc<dyn Hut> = Arc::new(fake);
        let error = converse(
            &hut,
            RoomId::MAIN,
            "hi",
            Some(Duration::from_millis(10)),
            &mut out,
        )
        .unwrap_err();
        assert_eq!(error.exit(), Exit::Failed);
    }
}
