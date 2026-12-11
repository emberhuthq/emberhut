//! Shared attachment resolution for `send_file` and standalone `Files:` lines in room replies.
//!
//! Both paths enforce the same security checks (`..`, hidden components, and
//! [`opensecond_core::trace::is_sensitive_path`] plus [`crate::services::uploads::UploadService`]
//! private-path enforcement). On `Files:` lines, only entries that attach cleanly (or duplicate
//! files already queued via `send_file` in the same turn) are stripped from the reply text; failed
//! or refused paths stay visible in place without leaking server internals.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

use crate::services::transfer::TransferService;
use crate::services::uploads::{Attachment, UploadService};

/// Where a file referenced in a turn or reply lives.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FileSource<'a> {
    /// On the server machine itself.
    Local,
    /// On a remote runner hut.
    Hut {
        /// Runner machine name.
        machine: &'a str,
        /// Runner session id, when known.
        session: Option<&'a str>,
    },
}

/// An attachment together with canonicalized source keys for same-turn deduplication.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AttachedFile {
    /// Stored upload attachment.
    pub(crate) attachment: Attachment,
    /// Source keys (`local:<path>` or `hut:<machine>:<path>`) that produced this attachment.
    pub(crate) sources: Vec<String>,
}

/// Resolution outcome for one path candidate parsed from a `Files:` line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EntryResolution {
    /// Attached (or already attached in the same turn) and safe to strip from the line.
    Attached,
    /// Failed or refused; keep the original entry visible in the reply text.
    Keep,
}

/// Returns `true` if `path` contains any `..` parent-directory segment.
pub(crate) fn has_parent_dir(path: &str) -> bool {
    path.split(['/', '\\']).any(|seg| seg == "..")
        || Path::new(path)
            .components()
            .any(|c| matches!(c, Component::ParentDir))
}

/// Returns `true` if `path` contains parent traversal, any hidden (`.`-prefixed) segment, or a
/// well-known sensitive directory or filename.
pub(crate) fn is_unsafe_remote_path(path: &str) -> bool {
    has_parent_dir(path)
        || path
            .split(['/', '\\'])
            .any(|seg| seg.starts_with('.') && seg != ".")
        || Path::new(path).components().any(|c| {
            matches!(
                c,
                Component::Normal(seg) if seg.as_encoded_bytes().starts_with(b".")
            )
        })
        || opensecond_core::trace::is_sensitive_path(path)
}

/// Deduplication key for `path` on `source`.
pub(crate) fn source_key(source: FileSource<'_>, path: &str) -> String {
    let trimmed = path.trim();
    match source {
        FileSource::Local => format!("local:{trimmed}"),
        FileSource::Hut { machine, .. } => format!("hut:{machine}:{trimmed}"),
    }
}

/// Validates, optionally pulls from a remote hut, and stores `raw_path` in [`UploadService`].
///
/// # Errors
///
/// Returns a concise, user-safe reason string when the path is invalid, refused for security
/// reasons, missing, or fails to transfer/store.
pub(crate) async fn attach_path(
    uploads: &UploadService,
    transfer: Option<&TransferService>,
    source: FileSource<'_>,
    raw_path: &str,
    why: &str,
) -> Result<AttachedFile, String> {
    let trimmed = raw_path.trim();
    match source {
        FileSource::Hut { machine, session } => {
            if !(trimmed.starts_with('/') || trimmed.starts_with("~/")) {
                return Err("give the file's absolute path (or ~/ path) on the hut.".to_owned());
            }
            if is_unsafe_remote_path(trimmed) {
                return Err(
                    "hidden or private files and parent-directory segments cannot leave the hut."
                        .to_owned(),
                );
            }
            let Some(transfer) = transfer else {
                return Err("runner file transfer is not available.".to_owned());
            };
            let pulled = transfer
                .pull(machine, trimmed, "assistant", why, session)
                .await
                .map_err(|error| reason(&error))?;
            if opensecond_core::trace::is_sensitive_path(&pulled.from) {
                return Err(
                    "hidden or private files and parent-directory segments cannot leave the hut."
                        .to_owned(),
                );
            }
            let file = uploads
                .keep_pulled(&pulled.local, &pulled.name)
                .await
                .map_err(|error| reason(&error))?;
            let mut sources = vec![source_key(source, trimmed)];
            if !pulled.from.is_empty() && pulled.from != "undefined" && pulled.from != trimmed {
                sources.push(source_key(source, &pulled.from));
            }
            Ok(AttachedFile {
                attachment: Attachment {
                    path: uploads.path_of(&file),
                    file,
                },
                sources,
            })
        }
        FileSource::Local => {
            if has_parent_dir(trimmed) {
                return Err("parent-directory segments cannot be sent.".to_owned());
            }
            let local_path = resolve_local_path(trimmed, transfer)?;
            let canonical = tokio::fs::canonicalize(&local_path).await.ok();
            let file = uploads
                .keep(&local_path)
                .await
                .map_err(|error| reason(&error))?;
            let mut sources = Vec::with_capacity(3);
            push_unique_key(&mut sources, source_key(source, trimmed));
            push_unique_key(
                &mut sources,
                source_key(source, &local_path.to_string_lossy()),
            );
            if let Some(real) = canonical {
                push_unique_key(&mut sources, source_key(source, &real.to_string_lossy()));
            }
            Ok(AttachedFile {
                attachment: Attachment {
                    path: uploads.path_of(&file),
                    file,
                },
                sources,
            })
        }
    }
}

fn resolve_local_path(
    trimmed: &str,
    transfer: Option<&TransferService>,
) -> Result<PathBuf, String> {
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if is_unsafe_remote_path(trimmed) {
            return Err(
                "hidden or private files and parent-directory segments cannot be sent.".to_owned(),
            );
        }
        let Some(home) = transfer.and_then(TransferService::home) else {
            return Err("give the file's absolute path on this machine.".to_owned());
        };
        return Ok(home.join(rest));
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("give the file's absolute path on this machine.".to_owned());
    }
    Ok(path.to_path_buf())
}

fn push_unique_key(keys: &mut Vec<String>, key: String) {
    if !keys.contains(&key) {
        keys.push(key);
    }
}

/// Scans `text` for standalone `Files:` lines outside fenced code blocks, attaches any valid
/// paths from `source`, deduplicates against `existing` (e.g. from `send_file`), and strips only
/// attached or deduplicated entries from the reply text.
pub(crate) async fn attach_reply_files(
    uploads: &UploadService,
    transfer: Option<&TransferService>,
    source: FileSource<'_>,
    text: String,
    existing: Vec<AttachedFile>,
) -> (String, Vec<Attachment>) {
    let mut attachments = Vec::with_capacity(existing.len());
    let mut seen_ids = HashSet::new();
    let mut seen_sources = HashSet::new();
    for item in existing {
        seen_sources.extend(item.sources);
        if seen_ids.insert(item.attachment.file.id) {
            attachments.push(item.attachment);
        }
    }

    let parsed = parse_reply(&text);
    if parsed.candidates().is_empty() {
        return (text, attachments);
    }

    let mut resolutions = Vec::with_capacity(parsed.candidates().len());
    for candidate in parsed.candidates() {
        if is_already_attached(&seen_sources, transfer, source, candidate).await {
            resolutions.push(EntryResolution::Attached);
            continue;
        }
        match attach_path(uploads, transfer, source, candidate, "reply_files").await {
            Ok(attached) => {
                seen_sources.extend(attached.sources);
                if seen_ids.insert(attached.attachment.file.id) {
                    attachments.push(attached.attachment);
                }
                resolutions.push(EntryResolution::Attached);
            }
            Err(why) => {
                tracing::warn!(%why, "could not auto-attach file from reply");
                resolutions.push(EntryResolution::Keep);
            }
        }
    }

    let text = parsed.apply(text, &resolutions);
    (text, attachments)
}

async fn is_already_attached(
    seen_sources: &HashSet<String>,
    transfer: Option<&TransferService>,
    source: FileSource<'_>,
    candidate: &str,
) -> bool {
    if seen_sources.contains(&source_key(source, candidate)) {
        return true;
    }
    if matches!(source, FileSource::Local) && !has_parent_dir(candidate) {
        let Ok(local_path) = resolve_local_path(candidate, transfer) else {
            return false;
        };
        if seen_sources.contains(&source_key(source, &local_path.to_string_lossy())) {
            return true;
        }
        if let Ok(real) = tokio::fs::canonicalize(&local_path).await
            && seen_sources.contains(&source_key(source, &real.to_string_lossy()))
        {
            return true;
        }
    }
    false
}

/// Parsed reply text with candidate file entries extracted from standalone `Files:` lines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ParsedReply {
    lines: Vec<ParsedLine>,
    candidates: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum ParsedLine {
    Plain(String),
    Files {
        indent: String,
        prefix: String,
        raw: String,
        entries: Vec<ParsedEntry>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ParsedEntry {
    display: String,
    candidate_index: Option<usize>,
}

enum LineOutcome {
    Kept(String),
    Removed,
}

/// Parses standalone `Files:` lines in `text`, ignoring lines inside fenced code blocks.
#[must_use]
pub(crate) fn parse_reply(text: &str) -> ParsedReply {
    let mut lines = Vec::new();
    let mut candidates = Vec::new();
    let mut fence: Option<(char, usize)> = None;

    for line in text.lines() {
        if let Some((ch, count, rest)) = fence_marker(line) {
            if let Some((open_ch, open_len)) = fence {
                if ch == open_ch && count >= open_len && rest.trim().is_empty() {
                    fence = None;
                }
            } else if ch == '~' || !rest.contains('`') {
                fence = Some((ch, count));
            }
            lines.push(ParsedLine::Plain(line.to_owned()));
            continue;
        }
        if fence.is_some() {
            lines.push(ParsedLine::Plain(line.to_owned()));
            continue;
        }
        if let Some(files_line) = parse_files_line(line, &mut candidates) {
            lines.push(files_line);
        } else {
            lines.push(ParsedLine::Plain(line.to_owned()));
        }
    }

    ParsedReply { lines, candidates }
}

impl ParsedReply {
    /// Candidate file paths in order of appearance.
    #[must_use]
    pub(crate) fn candidates(&self) -> &[String] {
        &self.candidates
    }

    /// Reconstructs the reply text, removing entries whose candidate resolved to
    /// [`EntryResolution::Attached`] and collapsing redundant blank lines left behind.
    #[must_use]
    pub(crate) fn apply(&self, original: String, resolutions: &[EntryResolution]) -> String {
        let mut outcomes = Vec::with_capacity(self.lines.len());
        let mut changed = false;

        for line in &self.lines {
            match line {
                ParsedLine::Plain(raw) => outcomes.push(LineOutcome::Kept(raw.clone())),
                ParsedLine::Files {
                    indent,
                    prefix,
                    raw,
                    entries,
                } => {
                    let mut remaining = Vec::with_capacity(entries.len());
                    let mut removed_here = false;
                    for entry in entries {
                        let resolved = entry
                            .candidate_index
                            .and_then(|idx| resolutions.get(idx).copied());
                        if resolved == Some(EntryResolution::Attached) {
                            removed_here = true;
                        } else {
                            remaining.push(entry.display.as_str());
                        }
                    }
                    if !removed_here {
                        outcomes.push(LineOutcome::Kept(raw.clone()));
                    } else if remaining.is_empty() {
                        changed = true;
                        outcomes.push(LineOutcome::Removed);
                    } else {
                        changed = true;
                        outcomes.push(LineOutcome::Kept(format!(
                            "{indent}{prefix} {}",
                            remaining.join(", ")
                        )));
                    }
                }
            }
        }

        if !changed {
            return original;
        }

        let mut out: Vec<String> = Vec::with_capacity(outcomes.len());
        let mut removed_before = false;
        for outcome in outcomes {
            match outcome {
                LineOutcome::Removed => {
                    removed_before = true;
                }
                LineOutcome::Kept(line) => {
                    if removed_before
                        && line.trim().is_empty()
                        && (out.is_empty() || out.last().is_some_and(|prev| prev.trim().is_empty()))
                    {
                        continue;
                    }
                    removed_before = false;
                    out.push(line);
                }
            }
        }
        if removed_before {
            while out.last().is_some_and(|line| line.trim().is_empty()) {
                out.pop();
            }
        }
        out.join("\n")
    }
}

fn fence_marker(line: &str) -> Option<(char, usize, &str)> {
    let trimmed = line.trim_start();
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed
        .bytes()
        .take_while(|byte| usize::from(*byte) == first as usize)
        .count();
    if count < 3 {
        return None;
    }
    Some((first, count, &trimmed[count..]))
}

fn parse_files_line(line: &str, candidates: &mut Vec<String>) -> Option<ParsedLine> {
    let trimmed_start = line.trim_start();
    let indent_len = line.len() - trimmed_start.len();
    let indent = &line[..indent_len];

    if !trimmed_start
        .as_bytes()
        .get(..6)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"files:"))
    {
        return None;
    }
    let after_prefix = &trimmed_start[6..];
    if !after_prefix.starts_with([' ', '\t']) {
        return None;
    }
    let body = after_prefix.trim();
    if body.is_empty() {
        return None;
    }

    let start_candidates = candidates.len();
    let mut entries = Vec::new();
    for raw_entry in split_entries(body) {
        let display = raw_entry.trim();
        if display.is_empty() {
            continue;
        }
        let unwrapped = unwrap_entry(display);
        let candidate_index = if is_path_candidate(unwrapped) {
            let idx = candidates.len();
            candidates.push(unwrapped.to_owned());
            Some(idx)
        } else {
            None
        };
        entries.push(ParsedEntry {
            display: display.to_owned(),
            candidate_index,
        });
    }

    if candidates.len() == start_candidates {
        return None;
    }

    Some(ParsedLine::Files {
        indent: indent.to_owned(),
        prefix: trimmed_start[..6].to_owned(),
        raw: line.to_owned(),
        entries,
    })
}

fn split_entries(body: &str) -> Vec<&str> {
    let mut entries = Vec::new();
    let mut start = 0;
    let mut in_quote: Option<char> = None;
    let mut before_token = true;
    for (idx, ch) in body.char_indices() {
        if let Some(quote) = in_quote {
            if ch == quote {
                in_quote = None;
            }
            continue;
        }
        if ch == ',' {
            entries.push(&body[start..idx]);
            start = idx + 1;
            before_token = true;
        } else if before_token && matches!(ch, '"' | '\'' | '`') {
            in_quote = Some(ch);
            before_token = false;
        } else if !ch.is_whitespace() {
            before_token = false;
        }
    }
    entries.push(&body[start..]);
    entries
}

fn unwrap_entry(display: &str) -> &str {
    for quote in ['`', '"', '\''] {
        if let Some(inner) = display
            .strip_prefix(quote)
            .and_then(|rest| rest.strip_suffix(quote))
        {
            return inner.trim();
        }
    }
    display
}

fn is_path_candidate(path: &str) -> bool {
    if path.is_empty() || path.len() > 4096 {
        return false;
    }
    (path.starts_with('/') && path.len() > 1)
        || (path.starts_with("~/") && path.len() > 2)
        || (cfg!(windows) && Path::new(path).is_absolute())
}

/// An error and its first cause, for diagnostics.
fn reason(error: &dyn std::error::Error) -> String {
    match error.source() {
        Some(cause) => format!("{error}: {cause}"),
        None => error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use futures_util::future::BoxFuture;
    use jiff::Timestamp;
    use opensecond_core::{Clock, ManualClock, OsRandom, RandomSource};
    use opensecond_db::{Database, DatabaseUrl};
    use serde_json::Value;

    use super::*;
    use crate::services::activity::ActivityLog;
    use crate::services::private::PrivatePaths;
    use crate::services::runner_api::{ByteStream, RunnerApi, RunnerError, Verb};
    use crate::services::transfer::{Roots, TransferParts, TransferService};

    #[derive(Debug)]
    struct StubRunner;
    impl RunnerApi for StubRunner {
        fn machines(&self) -> Vec<String> {
            Vec::new()
        }
        fn place(&self, machine: &str) -> String {
            machine.to_owned()
        }
        fn address(&self, _machine: &str) -> Option<String> {
            None
        }
        fn tokens(&self) -> BoxFuture<'_, std::collections::BTreeMap<String, String>> {
            Box::pin(async { std::collections::BTreeMap::new() })
        }
        fn call<'a>(
            &'a self,
            _machine: &'a str,
            _verb: Verb,
            _path: &'a str,
            _body: Option<Value>,
        ) -> BoxFuture<'a, Result<Value, RunnerError>> {
            Box::pin(async { Err(RunnerError::Unknown("stub".to_owned())) })
        }
        fn stream<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
        ) -> BoxFuture<'a, Result<ByteStream, RunnerError>> {
            Box::pin(async { Err(RunnerError::Unknown("stub".to_owned())) })
        }
        fn upload<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
            _file: &'a Path,
        ) -> BoxFuture<'a, Result<Value, RunnerError>> {
            Box::pin(async { Err(RunnerError::Unknown("stub".to_owned())) })
        }
        fn download<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
            _file: &'a Path,
            _limit: u64,
        ) -> BoxFuture<'a, Result<u64, RunnerError>> {
            Box::pin(async { Err(RunnerError::Unknown("stub".to_owned())) })
        }
        fn health<'a>(&'a self, _machine: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async { Ok(()) })
        }
    }

    #[test]
    fn parses_and_strips_single_path_and_collapses_blank_lines() {
        let input = "Report is ready.\n\nFiles: /tmp/report.md".to_owned();
        let parsed = parse_reply(&input);
        assert_eq!(parsed.candidates(), ["/tmp/report.md"]);
        assert_eq!(
            parsed.apply(input, &[EntryResolution::Attached]),
            "Report is ready."
        );

        let no_blank = "Report is ready.\nFiles: /tmp/report.md".to_owned();
        let parsed = parse_reply(&no_blank);
        assert_eq!(
            parsed.apply(no_blank, &[EntryResolution::Attached]),
            "Report is ready."
        );

        let middle = "Part 1\n\nFiles: /tmp/mid.png\n\nPart 2".to_owned();
        let parsed = parse_reply(&middle);
        assert_eq!(
            parsed.apply(middle, &[EntryResolution::Attached]),
            "Part 1\n\nPart 2"
        );

        let only = "Files: /tmp/only.pdf".to_owned();
        let parsed = parse_reply(&only);
        assert_eq!(parsed.apply(only, &[EntryResolution::Attached]), "");
    }

    #[test]
    fn parses_comma_separated_quoted_and_tilde_paths() {
        let input = concat!(
            "Attached.\n\n",
            "Files: `/tmp/a.png`, \"/tmp/my, report.pdf\", '~/notes/summary.md', /tmp/user's_file.txt"
        )
        .to_owned();
        let parsed = parse_reply(&input);
        assert_eq!(
            parsed.candidates(),
            [
                "/tmp/a.png",
                "/tmp/my, report.pdf",
                "~/notes/summary.md",
                "/tmp/user's_file.txt",
            ]
        );
        assert_eq!(
            parsed.apply(
                input,
                &[
                    EntryResolution::Attached,
                    EntryResolution::Attached,
                    EntryResolution::Attached,
                    EntryResolution::Attached,
                ]
            ),
            "Attached."
        );
    }

    #[test]
    fn ignores_files_lines_inside_fenced_code_blocks_and_non_path_prose() {
        let input = concat!(
            "🎉🎉🎉 Example:\n",
            "🎉🎉🎉: /tmp/not_files.md\n",
            "```markdown\n",
            "Files: /tmp/inside_backticks.md\n",
            "```\n",
            "~~~text\n",
            "Files: /tmp/inside_tildes.md\n",
            "~~~\n",
            "Inline ```code``` before text.\n",
            "Files: none\n",
            "Files: updated src/main.rs\n",
            "Files: /tmp/real.md"
        )
        .to_owned();
        let parsed = parse_reply(&input);
        assert_eq!(parsed.candidates(), ["/tmp/real.md"]);
        let stripped = parsed.apply(input, &[EntryResolution::Attached]);
        assert!(stripped.contains("🎉🎉🎉: /tmp/not_files.md"));
        assert!(stripped.contains("Files: /tmp/inside_backticks.md"));
        assert!(stripped.contains("Files: /tmp/inside_tildes.md"));
        assert!(stripped.contains("Files: none"));
        assert!(stripped.contains("Files: updated src/main.rs"));
        assert!(!stripped.contains("/tmp/real.md"));
    }

    #[test]
    fn partial_and_total_failures_preserve_unattached_entries() {
        let input = "See below.\n\nFiles: /tmp/ok.png, `/tmp/missing.png`, /tmp/.env".to_owned();
        let parsed = parse_reply(&input);
        assert_eq!(
            parsed.candidates(),
            ["/tmp/ok.png", "/tmp/missing.png", "/tmp/.env"]
        );

        let partial = parsed.apply(
            input.clone(),
            &[
                EntryResolution::Attached,
                EntryResolution::Keep,
                EntryResolution::Keep,
            ],
        );
        assert_eq!(
            partial,
            "See below.\n\nFiles: `/tmp/missing.png`, /tmp/.env"
        );

        let total = parsed.apply(
            input.clone(),
            &[
                EntryResolution::Keep,
                EntryResolution::Keep,
                EntryResolution::Keep,
            ],
        );
        assert_eq!(total, input);
    }

    #[test]
    fn remote_security_check_rejects_traversal_hidden_and_sensitive_paths() {
        for bad in [
            "/work/../secrets.txt",
            "~/../.ssh/id_rsa",
            "/work/.env",
            "/work/.env.local",
            "/work/.hidden/report.md",
            "~/.ssh/id_ed25519",
            "/work/cert.pem",
            "/tmp/token.key",
        ] {
            assert!(is_unsafe_remote_path(bad), "expected unsafe: {bad}");
        }
        for good in [
            "/tmp/report.md",
            "~/reports/chart.png",
            "/work/src/main.rs",
            "/work/./out/data.csv",
        ] {
            assert!(!is_unsafe_remote_path(good), "expected safe: {good}");
        }
    }

    #[tokio::test]
    async fn attach_reply_files_dedupes_existing_and_resolves_tilde_locally() {
        let base = tempfile::Builder::new()
            .prefix("reply-files-")
            .tempdir()
            .unwrap();
        let db_path = base.path().join("opensecond.db");
        let url = DatabaseUrl::from_path(&db_path).unwrap();
        let db = Database::connect(&url).await.unwrap();
        let home = base.path().join("home");
        let uploads_dir = base.path().join("uploads");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&uploads_dir).unwrap();

        let report = base.path().join("report.md");
        let chart = home.join("chart.png");
        let secret = base.path().join(".env");
        std::fs::write(&report, b"report").unwrap();
        std::fs::write(&chart, b"png").unwrap();
        std::fs::write(&secret, b"SECRET=1").unwrap();

        let clock: Arc<dyn Clock> = Arc::new(ManualClock::new(Timestamp::now()));
        let random: Arc<dyn RandomSource> = Arc::new(OsRandom);
        let uploads = UploadService::new(
            db.files(),
            uploads_dir.clone(),
            PrivatePaths::default(),
            Arc::clone(&clock),
            Arc::clone(&random),
        );
        let transfer = TransferService::new(TransferParts {
            api: Arc::new(StubRunner),
            pulls: db.pulls(),
            activity: ActivityLog::new(db.clone(), Arc::clone(&clock)),
            roots: Roots {
                uploads: uploads_dir,
                home: Some(home),
                private: PrivatePaths::default(),
            },
            clock,
            random,
        });

        let already = attach_path(
            &uploads,
            Some(&transfer),
            FileSource::Local,
            &report.display().to_string(),
            "send_file",
        )
        .await
        .unwrap();

        let reply = format!(
            "Done.\n\nFiles: {}, ~/chart.png, {}",
            report.display(),
            secret.display()
        );
        let (cleaned, files) = attach_reply_files(
            &uploads,
            Some(&transfer),
            FileSource::Local,
            reply,
            vec![already],
        )
        .await;

        assert_eq!(files.len(), 2);
        assert_eq!(files[0].file.name, "report.md");
        assert_eq!(files[1].file.name, "chart.png");
        assert_eq!(cleaned, format!("Done.\n\nFiles: {}", secret.display()));
    }
}
