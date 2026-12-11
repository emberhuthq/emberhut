//! Where a command's words go: text for a person or JSON for a script, on stdout; problems and
//! progress on stderr; colour only where it was asked for or a terminal shows it.

use std::io::{self, IsTerminal as _, Write};

use serde::Serialize;

use crate::args::ColorChoice;
use crate::exit::CliError;

/// A colour (or weight) for a few words.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Tone {
    /// Fine, done.
    Good,
    /// Look at it.
    Warn,
    /// Wrong.
    Bad,
    /// Less important.
    Dim,
    /// A heading or a name.
    Bold,
}

impl Tone {
    const fn code(self) -> &'static str {
        match self {
            Self::Good => "32",
            Self::Warn => "33",
            Self::Bad => "31",
            Self::Dim => "2",
            Self::Bold => "1",
        }
    }
}

/// The command's output: stdout and stderr, whether it prints JSON, and whether each stream
/// takes colour.
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent facts about the two streams, one flag each"
)]
pub(crate) struct Out {
    stdout: Box<dyn Write>,
    stderr: Box<dyn Write>,
    json: bool,
    color: bool,
    err_color: bool,
    err_terminal: bool,
}

impl std::fmt::Debug for Out {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Out")
            .field("json", &self.json)
            .field("color", &self.color)
            .finish_non_exhaustive()
    }
}

impl Out {
    /// The process's own stdout and stderr.
    pub(crate) fn system(json: bool, choice: ColorChoice) -> Self {
        let no_color = std::env::var_os("NO_COLOR").is_some_and(|value| !value.is_empty());
        let dumb = std::env::var("TERM").is_ok_and(|term| term == "dumb");
        let wants = |terminal: bool| match choice {
            ColorChoice::Always => true,
            ColorChoice::Never => false,
            ColorChoice::Auto => terminal && !no_color && !dumb,
        };
        let err_terminal = io::stderr().is_terminal();
        Self {
            color: wants(io::stdout().is_terminal()) && !json,
            err_color: wants(err_terminal),
            err_terminal,
            stdout: Box::new(io::stdout()),
            stderr: Box::new(io::stderr()),
            json,
        }
    }

    /// Output into `stdout` and `stderr`, with colour or without (for tests).
    #[cfg(test)]
    pub(crate) fn to(
        stdout: impl Write + 'static,
        stderr: impl Write + 'static,
        json: bool,
        color: bool,
    ) -> Self {
        Self {
            stdout: Box::new(stdout),
            stderr: Box::new(stderr),
            json,
            color,
            err_color: color,
            err_terminal: false,
        }
    }

    /// Whether the command prints JSON.
    pub(crate) fn json(&self) -> bool {
        self.json
    }

    /// `words` in `tone`, when stdout takes colour.
    pub(crate) fn paint(&self, tone: Tone, words: &str) -> String {
        paint(self.color, tone, words)
    }

    /// One line of text on stdout.
    pub(crate) fn line(&mut self, text: &str) -> Result<(), CliError> {
        writeln!(self.stdout, "{text}").map_err(broken)
    }

    /// Text on stdout as it comes, with no line end added; flushed at once.
    pub(crate) fn stream(&mut self, text: &str) -> Result<(), CliError> {
        self.stdout
            .write_all(text.as_bytes())
            .and_then(|()| self.stdout.flush())
            .map_err(broken)
    }

    /// `value` as one line of JSON on stdout (`--json`).
    pub(crate) fn value(&mut self, value: &impl Serialize) -> Result<(), CliError> {
        let text = serde_json::to_string(value)
            .map_err(|error| CliError::failed(format!("couldn't write JSON: {error}")))?;
        self.line(&text)
    }

    /// A note for the person on stderr (progress, a hint), dimmed where colour shows.
    pub(crate) fn note(&mut self, text: &str) {
        let text = paint(self.err_color, Tone::Dim, text);
        // A note that can't be written is lost; the command's answer is on stdout.
        writeln!(self.stderr, "{text}").unwrap_or_default();
    }

    /// A progress line on stderr that the next one replaces (on a terminal only).
    pub(crate) fn progress(&mut self, text: &str) {
        if !self.err_terminal {
            return;
        }
        let text = paint(self.err_color, Tone::Dim, text);
        write!(self.stderr, "\r\x1b[2K{text}")
            .and_then(|()| self.stderr.flush())
            .unwrap_or_default();
    }

    /// Clears the progress line.
    pub(crate) fn progress_done(&mut self) {
        if self.err_terminal {
            write!(self.stderr, "\r\x1b[2K").unwrap_or_default();
        }
    }

    /// An error: JSON on stdout with `--json`, else its words and fix on stderr.
    pub(crate) fn error(&mut self, error: &CliError) {
        if self.json {
            let body = serde_json::json!({
                "error": {
                    "kind": error.exit().word(),
                    "message": error.message(),
                    "fix": error.fix(),
                }
            });
            writeln!(self.stdout, "{body}").unwrap_or_default();
            return;
        }
        let head = paint(self.err_color, Tone::Bad, "error:");
        writeln!(self.stderr, "{head} {}", error.message()).unwrap_or_default();
        if let Some(fix) = error.fix() {
            let fix = paint(self.err_color, Tone::Dim, fix);
            writeln!(self.stderr, "  {fix}").unwrap_or_default();
        }
    }
}

/// `words` in `tone` when `color`, else as they are.
pub(crate) fn paint(color: bool, tone: Tone, words: &str) -> String {
    if color {
        format!("\x1b[{}m{words}\x1b[0m", tone.code())
    } else {
        words.to_owned()
    }
}

/// A write to stdout that failed: the reader went away (`| head`), or the disk is full.
#[expect(clippy::needless_pass_by_value, reason = "a map_err callback")]
fn broken(error: io::Error) -> CliError {
    CliError::failed(format!("couldn't write the output: {error}"))
}

/// Rows as aligned columns: each column as wide as its widest cell, two spaces apart, the last
/// one left ragged. Widths count characters, so colour codes go in after.
pub(crate) fn columns(rows: &[Vec<String>]) -> Vec<String> {
    let count = rows.iter().map(Vec::len).max().unwrap_or(0);
    let widths: Vec<usize> = (0..count)
        .map(|column| {
            rows.iter()
                .filter_map(|row| row.get(column))
                .map(|cell| cell.chars().count())
                .max()
                .unwrap_or(0)
        })
        .collect();
    rows.iter()
        .map(|row| {
            let mut line = String::new();
            for (column, cell) in row.iter().enumerate() {
                if column + 1 == row.len() {
                    line.push_str(cell);
                } else {
                    let pad = widths[column].saturating_sub(cell.chars().count());
                    line.push_str(cell);
                    line.extend(std::iter::repeat_n(' ', pad + 2));
                }
            }
            line.trim_end().to_owned()
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::{Arc, Mutex, PoisonError};

    use super::*;

    /// A stream the test reads back.
    #[derive(Clone, Default)]
    pub(crate) struct Captured(Arc<Mutex<Vec<u8>>>);

    impl Captured {
        pub(crate) fn text(&self) -> String {
            String::from_utf8(
                self.0
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .clone(),
            )
            .unwrap()
        }
    }

    impl Write for Captured {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// Output into two captured streams, and the streams.
    pub(crate) fn captured(json: bool) -> (Out, Captured, Captured) {
        let (stdout, stderr) = (Captured::default(), Captured::default());
        (
            Out::to(stdout.clone(), stderr.clone(), json, false),
            stdout,
            stderr,
        )
    }

    #[test]
    fn columns_line_up_and_the_last_is_ragged() {
        let rows = vec![
            vec!["T-1".to_owned(), "todo".to_owned(), "A".to_owned()],
            vec!["T-100".to_owned(), "working".to_owned(), "B c".to_owned()],
        ];
        assert_eq!(columns(&rows), ["T-1    todo     A", "T-100  working  B c"]);
    }

    #[test]
    fn no_colour_means_no_escape_codes() {
        assert_eq!(paint(false, Tone::Bad, "x"), "x");
        assert_eq!(paint(true, Tone::Bad, "x"), "\x1b[31mx\x1b[0m");
    }

    #[test]
    fn errors_are_json_on_stdout_with_json() {
        let (mut out, stdout, stderr) = captured(true);
        out.error(&CliError::sign_in());
        let body: serde_json::Value = serde_json::from_str(&stdout.text()).unwrap();
        assert_eq!(body["error"]["kind"], "signIn");
        assert_eq!(stderr.text(), "");
    }

    #[test]
    fn errors_are_words_and_a_fix_on_stderr_without() {
        let (mut out, stdout, stderr) = captured(false);
        out.error(&CliError::sign_in());
        assert_eq!(stdout.text(), "");
        assert!(
            stderr
                .text()
                .starts_with("error: This computer isn't signed in")
        );
        assert!(stderr.text().contains("opensecond login"));
    }
}
