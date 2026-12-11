//! The feed's notes, which the app shows as they are: a release's hand-written notes
//! (`docs/releases/<tag>.md`) as plain lines when it has them, else the merged pull requests
//! GitHub lists for it, as plain `- title (#N)` lines without author handles or links.

/// The most the feed's notes hold, in bytes; whole lines past it are left out.
pub(crate) const MAX_NOTES: usize = 4_000;

/// The plain notes of `body`, the Markdown GitHub's `releases/generate-notes` returns: one
/// `- title (#N)` line per pull request under "What's Changed", category headings, new
/// contributors and the comparison link left out, at most [`MAX_NOTES`] bytes.
#[must_use]
pub(crate) fn feed_notes(body: &str) -> String {
    let mut lines = Vec::new();
    for line in body.lines() {
        let line = line.trim();
        if line.starts_with("## ") && !line.eq_ignore_ascii_case("## What's Changed") {
            // "New Contributors" and anything after the change list.
            if !lines.is_empty() {
                break;
            }
            continue;
        }
        if let Some(entry) = pull_request(line) {
            lines.push(entry);
        }
    }
    cap(&lines, MAX_NOTES)
}

/// The plain notes of `markdown`, a release's hand-written notes: headings without their `#`s,
/// emphasis and code marks dropped, links as their text, comments and runs of blank lines left
/// out, at most [`MAX_NOTES`] bytes of whole lines.
#[must_use]
pub(crate) fn plain_notes(markdown: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut in_comment = false;
    for line in markdown.lines() {
        let line = line.trim_end();
        if in_comment || line.trim_start().starts_with("<!--") {
            in_comment = !line.contains("-->");
            continue;
        }
        let text = line.trim_start_matches('#');
        let text = if text.len() < line.len() {
            text.trim_start()
        } else {
            line
        };
        let text = plain_inline(text);
        if text.is_empty() && lines.last().is_none_or(String::is_empty) {
            continue;
        }
        lines.push(text);
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    cap(&lines, MAX_NOTES)
}

/// `text` without `**`, `__` and backticks, and with `[label](target)` as `label`.
fn plain_inline(text: &str) -> String {
    let text = text.replace("**", "").replace("__", "").replace('`', "");
    let mut plain = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(open) = rest.find('[') {
        let after = &rest[open + 1..];
        let link = after.find("](").and_then(|close| {
            after[close + 2..]
                .find(')')
                .map(|end| (close, close + 2 + end))
        });
        if let Some((close, end)) = link {
            plain.push_str(&rest[..open]);
            plain.push_str(&after[..close]);
            rest = &after[end + 1..];
        } else {
            plain.push_str(&rest[..=open]);
            rest = after;
        }
    }
    plain.push_str(rest);
    plain
}

/// `* title by @login in https://github.com/owner/repo/pull/N` as `- title (#N)`.
fn pull_request(line: &str) -> Option<String> {
    let item = line
        .strip_prefix("* ")
        .or_else(|| line.strip_prefix("- "))?;
    let (title, rest) = item.rsplit_once(" by @")?;
    let (_login, url) = rest.split_once(" in ")?;
    let (_, number) = url.trim().rsplit_once("/pull/")?;
    let plain = !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit());
    let title = title.trim();
    (plain && !title.is_empty()).then(|| format!("- {title} (#{number})"))
}

/// `lines`, each ending in a newline, as many whole ones as fit in `max` bytes.
fn cap(lines: &[String], max: usize) -> String {
    let mut notes = String::new();
    for line in lines {
        if notes.len() + line.len() + 1 > max {
            break;
        }
        notes.push_str(line);
        notes.push('\n');
    }
    notes
}

#[cfg(test)]
mod tests {
    use super::{MAX_NOTES, feed_notes, plain_notes};

    const BODY: &str = "<!-- Release notes generated using configuration in .github/release.yml at main -->\n\
        \n\
        ## What's Changed\n\
        ### Features\n\
        * desktop: rooms open faster by @someone in https://github.com/opensecond/opensecond/pull/12\n\
        * server: a title that names by @mention by @other in https://github.com/opensecond/opensecond/pull/15\n\
        ### Fixes\n\
        * ci: the cache key includes the lock file by @someone in https://github.com/opensecond/opensecond/pull/9\n\
        * not a pull request line\n\
        \n\
        ## New Contributors\n\
        * @other made their first contribution in https://github.com/opensecond/opensecond/pull/15\n\
        \n\
        **Full Changelog**: https://github.com/opensecond/opensecond/compare/v0.1.0-alpha.1...v0.1.0-alpha.2\n";

    #[test]
    fn each_pull_request_becomes_a_plain_line() {
        assert_eq!(
            feed_notes(BODY),
            "- desktop: rooms open faster (#12)\n\
             - server: a title that names by @mention (#15)\n\
             - ci: the cache key includes the lock file (#9)\n"
        );
    }

    #[test]
    fn hand_written_notes_become_plain_lines() {
        let markdown = "<!-- shown above the generated list -->\n\
            # OpenSecond 0.1.0 alpha 1\n\
            \n\
            \n\
            ## What's in it\n\
            - The **desktop app** for macOS and Windows, see [the guide](https://example.com/guide).\n\
            - `cargo` builds it; a [bracket] stays.\n\
            \n";
        assert_eq!(
            plain_notes(markdown),
            "OpenSecond 0.1.0 alpha 1\n\
             \n\
             What's in it\n\
             - The desktop app for macOS and Windows, see the guide.\n\
             - cargo builds it; a [bracket] stays.\n"
        );
        let long = "- a line of hand-written notes that goes on for a while\n".repeat(200);
        assert!(plain_notes(&long).len() <= MAX_NOTES);
    }

    #[test]
    fn no_changes_is_empty_notes() {
        assert_eq!(feed_notes(""), "");
        assert_eq!(
            feed_notes("**Full Changelog**: https://github.com/o/r/commits/v0.1.0\n"),
            ""
        );
    }

    #[test]
    fn long_notes_keep_whole_lines_within_the_cap() {
        let line =
            "* area: change number N with some words by @a in https://github.com/o/r/pull/N\n";
        let body: Vec<String> = (1..=400)
            .map(|n| line.replace('N', &n.to_string()))
            .collect();
        let body = body.concat();
        let notes = feed_notes(&body);
        assert!(notes.len() <= MAX_NOTES, "{}", notes.len());
        assert!(notes.len() > MAX_NOTES - 100);
        assert!(notes.starts_with("- area: change number 1 with some words (#1)\n"));
        assert!(notes.ends_with(")\n"));
    }
}
