//! Detailed extraction for turn steps and persisted answer traces (ADR 0038).
//!
//! Converts tool inputs, tool results, structured patches, and ACP `tool_call`/`tool_call_update`
//! payloads into bounded, masked [`StepDetail`] records while dropping all detail on private
//! paths.

use std::path::Path;

use opensecond_api::live::{StepDetail, TouchedFile};
use opensecond_api::trace::{MAX_DIFF, OUTPUT_TAIL};
use opensecond_core::trace::{
    diff_new_file, diff_text, is_sensitive_path, mask_trace_text, truncate_head_bytes,
    truncate_tail_bytes,
};
use serde_json::Value;

use crate::services::private::{PrivatePaths, forms};

use super::{PATH_KEYS, bare_name, text};

/// Unified diff produced by a structured patch or ACP diff content block.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct PatchDiff {
    pub(crate) file_path: Option<String>,
    pub(crate) diff: String,
    pub(crate) added: u32,
    pub(crate) removed: u32,
}

/// Extracted output, exit code, and structured patch from a completed tool call.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct ToolOutcome {
    pub(crate) output: Option<String>,
    pub(crate) exit: Option<i32>,
    pub(crate) patch: Option<PatchDiff>,
}

/// Returns whether `path` refers to a sensitive file/folder or lies inside `private`.
#[must_use]
pub(crate) fn is_private_path(path: &str, private: &PrivatePaths) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }
    if is_sensitive_path(trimmed) {
        return true;
    }
    let candidate = Path::new(trimmed);
    forms(candidate).iter().any(|form| private.holds(form))
}

/// Masks secrets, enforces diff/output bounds, and strips detail if any touched path is private.
#[must_use]
pub(crate) fn sanitize_detail(
    mut detail: StepDetail,
    private: &PrivatePaths,
) -> Option<StepDetail> {
    if detail
        .files
        .iter()
        .any(|file| is_private_path(&file.path, private))
    {
        return None;
    }
    if let Some(cmd) = detail.command {
        detail.command = Some(mask_trace_text(&cmd));
    }
    if let Some(output) = detail.output {
        let masked = mask_trace_text(&output);
        let (tail, cut) = truncate_tail_bytes(&masked, OUTPUT_TAIL);
        detail.cut |= cut;
        detail.output = (!tail.is_empty()).then_some(tail);
    }
    if let Some(diff) = detail.diff {
        let masked = mask_trace_text(&diff);
        let (head, cut) = truncate_head_bytes(&masked, MAX_DIFF);
        detail.cut |= cut;
        detail.diff = (!head.is_empty()).then_some(head);
    }
    (!detail.is_empty()).then_some(detail)
}

/// Extracts [`StepDetail`] from a tool call's name and input arguments.
#[must_use]
pub(crate) fn extract_call_detail(
    name: &str,
    input: &Value,
    private: &PrivatePaths,
) -> Option<StepDetail> {
    let tool = bare_name(name);
    if matches!(tool, "Bash" | "run_command") {
        let cmd = text(input, &["command", "CommandLine"])?;
        let detail = StepDetail {
            command: Some(cmd.to_owned()),
            ..StepDetail::default()
        };
        return sanitize_detail(detail, private);
    }

    if let Some(path) = text(input, PATH_KEYS)
        && is_private_path(path, private)
    {
        return None;
    }
    if let Some(dir) = text(input, &["DirectoryPath"])
        && is_private_path(dir, private)
    {
        return None;
    }

    if matches!(
        tool,
        "Read" | "read_file" | "view_file" | "view_code_item" | "view_content_chunk"
    ) {
        let path = text(input, PATH_KEYS)?;
        let detail = StepDetail {
            files: vec![TouchedFile {
                path: path.to_owned(),
                edited: false,
                added: 0,
                removed: 0,
            }],
            ..StepDetail::default()
        };
        return sanitize_detail(detail, private);
    }

    if matches!(
        tool,
        "Edit"
            | "Write"
            | "MultiEdit"
            | "NotebookEdit"
            | "edit_file"
            | "write_file"
            | "replace_file_content"
            | "multi_replace_file_content"
    ) {
        let path = text(input, PATH_KEYS);
        let (diff, added, removed) = extract_edit_diff(tool, input);
        let files = path.map_or_else(Vec::new, |p| {
            vec![TouchedFile {
                path: p.to_owned(),
                edited: true,
                added,
                removed,
            }]
        });
        let detail = StepDetail {
            files,
            diff: (!diff.is_empty()).then_some(diff),
            ..StepDetail::default()
        };
        return sanitize_detail(detail, private);
    }

    None
}

/// Applies a completed tool call's exit code, output tail, and structured patch to `detail`.
#[must_use]
pub(crate) fn apply_outcome(
    detail: Option<StepDetail>,
    failed: bool,
    outcome: Option<&ToolOutcome>,
    private: &PrivatePaths,
) -> Option<StepDetail> {
    let mut detail = detail.unwrap_or_default();
    if let Some(outcome) = outcome {
        if let Some(patch) = &outcome.patch {
            if let Some(path) = &patch.file_path {
                if is_private_path(path, private) {
                    return None;
                }
                if let Some(existing) = detail.files.iter_mut().find(|file| file.path == *path) {
                    existing.edited = true;
                    if existing.added == 0 && existing.removed == 0 {
                        existing.added = patch.added;
                        existing.removed = patch.removed;
                    }
                } else {
                    detail.files.push(TouchedFile {
                        path: path.clone(),
                        edited: true,
                        added: patch.added,
                        removed: patch.removed,
                    });
                }
            }
            if detail.diff.is_none() && !patch.diff.is_empty() {
                detail.diff = Some(patch.diff.clone());
                if let Some(first) = detail.files.first_mut() {
                    first.edited = true;
                    if first.added == 0 && first.removed == 0 {
                        first.added = patch.added;
                        first.removed = patch.removed;
                    }
                }
            }
        }
        if detail.command.is_some() {
            detail.exit = outcome
                .exit
                .or_else(|| outcome.output.as_deref().and_then(parse_exit_code))
                .or_else(|| (!failed).then_some(0));
            if let Some(out) = &outcome.output
                && !out.trim().is_empty()
            {
                detail.output = Some(out.clone());
            }
        }
    } else if detail.command.is_some() && !failed && detail.exit.is_none() {
        detail.exit = Some(0);
    }
    sanitize_detail(detail, private)
}

/// Extracts [`StepDetail`], [`ToolOutcome`], and whether any path referenced is private, from an
/// ACP merged `tool_call`/`tool_call_update` object map.
#[must_use]
pub(crate) fn extract_acp_call(
    known: &serde_json::Map<String, Value>,
    private: &PrivatePaths,
) -> (Option<StepDetail>, Option<ToolOutcome>, bool) {
    let name = known
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let input = known
        .get("rawInput")
        .or_else(|| known.get("args"))
        .cloned()
        .unwrap_or(Value::Null);
    if input_touches_private(&input, private) {
        return (None, None, true);
    }

    let mut detail = extract_call_detail(name, &input, private);

    if let Some(locations) = known.get("locations").and_then(Value::as_array) {
        for loc in locations {
            let Some(path) = loc.get("path").and_then(Value::as_str) else {
                continue;
            };
            if is_private_path(path, private) {
                return (None, None, true);
            }
            let tool_is_edit = is_edit_tool(bare_name(name))
                || known.get("kind").and_then(Value::as_str) == Some("edit");
            let tool_is_file = tool_is_edit
                || is_read_tool(bare_name(name))
                || matches!(
                    known.get("kind").and_then(Value::as_str),
                    Some("read" | "edit")
                );
            if tool_is_file {
                let d = detail.get_or_insert_with(StepDetail::default);
                if !d.files.iter().any(|f| f.path == path) {
                    d.files.push(TouchedFile {
                        path: path.to_owned(),
                        edited: tool_is_edit,
                        added: 0,
                        removed: 0,
                    });
                }
            }
        }
    }

    let patch = match known.get("content").and_then(Value::as_array) {
        Some(items) => match extract_acp_diffs(items, &mut detail, private) {
            AcpDiffs::Diff(diff_patch) => Some(diff_patch),
            AcpDiffs::None => None,
            AcpDiffs::Private => return (None, None, true),
        },
        None => None,
    };

    let (output, exit) = known
        .get("rawOutput")
        .map_or((None, None), extract_raw_output);

    let outcome = (output.is_some() || exit.is_some() || patch.is_some()).then_some(ToolOutcome {
        output,
        exit,
        patch,
    });

    let sanitized = detail.and_then(|d| sanitize_detail(d, private));
    (sanitized, outcome, false)
}

/// Converts a Claude `structuredPatch` JSON array and optional `filePath` into [`PatchDiff`].
#[must_use]
pub(crate) fn patch_from_structured(
    file_path: Option<&str>,
    patch_value: &Value,
) -> Option<PatchDiff> {
    let hunks = patch_value.as_array()?;
    if hunks.is_empty() {
        return None;
    }
    let mut rendered = String::new();
    let mut added = 0_u32;
    let mut removed = 0_u32;
    for hunk in hunks {
        let old_start = hunk.get("oldStart").and_then(Value::as_u64).unwrap_or(1);
        let old_lines = hunk.get("oldLines").and_then(Value::as_u64).unwrap_or(0);
        let new_start = hunk.get("newStart").and_then(Value::as_u64).unwrap_or(1);
        let new_lines = hunk.get("newLines").and_then(Value::as_u64).unwrap_or(0);
        rendered.push_str("@@ -");
        rendered.push_str(&old_start.to_string());
        rendered.push(',');
        rendered.push_str(&old_lines.to_string());
        rendered.push_str(" +");
        rendered.push_str(&new_start.to_string());
        rendered.push(',');
        rendered.push_str(&new_lines.to_string());
        rendered.push_str(" @@\n");
        if let Some(lines) = hunk.get("lines").and_then(Value::as_array) {
            for line in lines.iter().filter_map(Value::as_str) {
                if line.starts_with('+') && !line.starts_with("+++") {
                    added = added.saturating_add(1);
                } else if line.starts_with('-') && !line.starts_with("---") {
                    removed = removed.saturating_add(1);
                }
                rendered.push_str(line);
                rendered.push('\n');
            }
        }
    }
    (!rendered.is_empty()).then(|| PatchDiff {
        file_path: file_path.map(str::to_owned),
        diff: rendered,
        added,
        removed,
    })
}

enum AcpDiffs {
    Private,
    None,
    Diff(PatchDiff),
}

fn extract_acp_diffs(
    items: &[Value],
    detail: &mut Option<StepDetail>,
    private: &PrivatePaths,
) -> AcpDiffs {
    let mut diffs = Vec::new();
    let mut total_added = 0_u32;
    let mut total_removed = 0_u32;
    let mut first_path = None;
    for item in items {
        if item.get("type").and_then(Value::as_str) != Some("diff") {
            continue;
        }
        let file_path = item.get("path").and_then(Value::as_str).map(str::to_owned);
        if file_path
            .as_deref()
            .is_some_and(|p| is_private_path(p, private))
        {
            return AcpDiffs::Private;
        }
        let old = item
            .get("oldText")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let new = item
            .get("newText")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let (rendered, added, removed) = diff_text(old, new);
        if first_path.is_none() {
            first_path.clone_from(&file_path);
        }
        if let Some(p) = &file_path {
            let d = detail.get_or_insert_with(StepDetail::default);
            if let Some(existing) = d.files.iter_mut().find(|f| f.path == *p) {
                existing.edited = true;
                existing.added = existing.added.saturating_add(added);
                existing.removed = existing.removed.saturating_add(removed);
            } else {
                d.files.push(TouchedFile {
                    path: p.clone(),
                    edited: true,
                    added,
                    removed,
                });
            }
        }
        total_added = total_added.saturating_add(added);
        total_removed = total_removed.saturating_add(removed);
        if !rendered.is_empty() {
            diffs.push(rendered);
        }
    }
    if !diffs.is_empty() || first_path.is_some() {
        AcpDiffs::Diff(PatchDiff {
            file_path: first_path,
            diff: diffs.join("\n"),
            added: total_added,
            removed: total_removed,
        })
    } else {
        AcpDiffs::None
    }
}

/// Parses command output and exit code from a tool result JSON value.
#[must_use]
pub(crate) fn extract_raw_output(value: &Value) -> (Option<String>, Option<i32>) {
    match value {
        Value::String(s) => {
            let exit = parse_exit_code(s);
            let out = (!s.trim().is_empty()).then(|| s.clone());
            (out, exit)
        }
        Value::Array(items) => {
            let parts: Vec<&str> = items
                .iter()
                .filter_map(|item| {
                    item.get("text")
                        .and_then(Value::as_str)
                        .or_else(|| item.as_str())
                })
                .collect();
            let joined = parts.join("\n");
            let exit = parse_exit_code(&joined);
            let out = (!joined.trim().is_empty()).then_some(joined);
            (out, exit)
        }
        Value::Object(map) => {
            let exit = map
                .get("exitCode")
                .or_else(|| map.get("exit_code"))
                .or_else(|| map.get("exit"))
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok());
            let mut text_parts = Vec::new();
            for key in ["output", "stdout", "stderr", "text", "message"] {
                if let Some(s) = map.get(key).and_then(Value::as_str)
                    && !s.trim().is_empty()
                {
                    text_parts.push(s);
                }
            }
            let joined = text_parts.join("\n");
            let exit = exit.or_else(|| parse_exit_code(&joined));
            let out = (!joined.trim().is_empty()).then_some(joined);
            (out, exit)
        }
        _ => (None, None),
    }
}

pub(crate) fn input_touches_private(input: &Value, private: &PrivatePaths) -> bool {
    text(input, PATH_KEYS).is_some_and(|p| is_private_path(p, private))
        || text(input, &["DirectoryPath"]).is_some_and(|p| is_private_path(p, private))
}

fn is_read_tool(tool: &str) -> bool {
    matches!(
        tool,
        "Read" | "read_file" | "view_file" | "view_code_item" | "view_content_chunk"
    )
}

fn is_edit_tool(tool: &str) -> bool {
    matches!(
        tool,
        "Edit"
            | "Write"
            | "MultiEdit"
            | "NotebookEdit"
            | "edit_file"
            | "write_file"
            | "replace_file_content"
            | "multi_replace_file_content"
    )
}

fn extract_edit_diff(tool: &str, input: &Value) -> (String, u32, u32) {
    if let Some(edits) = input.get("edits").and_then(Value::as_array) {
        return combine_chunk_diffs(edits, "old_string", "new_string");
    }
    if let Some(chunks) = input.get("ReplacementChunks").and_then(Value::as_array) {
        return combine_chunk_diffs(chunks, "TargetContent", "ReplacementContent");
    }
    if let (Some(old), Some(new)) = (
        input.get("old_string").and_then(Value::as_str),
        input.get("new_string").and_then(Value::as_str),
    ) {
        return diff_text(old, new);
    }
    if let (Some(old), Some(new)) = (
        input.get("TargetContent").and_then(Value::as_str),
        input.get("ReplacementContent").and_then(Value::as_str),
    ) {
        return diff_text(old, new);
    }
    if let (Some(old), Some(new)) = (
        input
            .get("oldText")
            .or_else(|| input.get("old"))
            .and_then(Value::as_str),
        input
            .get("newText")
            .or_else(|| input.get("new"))
            .and_then(Value::as_str),
    ) {
        return diff_text(old, new);
    }
    if matches!(tool, "Write" | "write_file")
        && let Some(content) = input
            .get("content")
            .or_else(|| input.get("CodeContent"))
            .or_else(|| input.get("text"))
            .and_then(Value::as_str)
    {
        return diff_new_file(content);
    }
    (String::new(), 0, 0)
}

fn combine_chunk_diffs(items: &[Value], old_key: &str, new_key: &str) -> (String, u32, u32) {
    let mut diffs = Vec::new();
    let mut added = 0_u32;
    let mut removed = 0_u32;
    for item in items {
        let old = item
            .get(old_key)
            .and_then(Value::as_str)
            .unwrap_or_default();
        let new = item
            .get(new_key)
            .and_then(Value::as_str)
            .unwrap_or_default();
        let (diff, a, r) = diff_text(old, new);
        added = added.saturating_add(a);
        removed = removed.saturating_add(r);
        if !diff.is_empty() {
            diffs.push(diff);
        }
    }
    (diffs.join("\n"), added, removed)
}

fn parse_exit_code(text: &str) -> Option<i32> {
    let first = text.trim_start().lines().next()?.trim();
    first
        .strip_prefix("Exit code ")
        .or_else(|| first.strip_prefix("exit code "))
        .and_then(|rest| rest.split(|c: char| !c.is_ascii_digit() && c != '-').next())
        .and_then(|num| num.parse::<i32>().ok())
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn extracts_read_edit_write_and_bash_details_with_masking_and_private_drop() {
        let dir = tempdir().unwrap();
        let secret_dir = dir.path().join("private");
        std::fs::create_dir_all(&secret_dir).unwrap();
        let secret_file = secret_dir.join("notes.txt");
        let private = PrivatePaths::new([secret_dir]);

        let read =
            extract_call_detail("Read", &json!({ "file_path": "src/main.rs" }), &private).unwrap();
        assert_eq!(
            read.files,
            vec![TouchedFile {
                path: "src/main.rs".to_owned(),
                edited: false,
                added: 0,
                removed: 0,
            }]
        );

        assert!(
            extract_call_detail(
                "Read",
                &json!({ "file_path": secret_file.to_string_lossy() }),
                &private
            )
            .is_none()
        );
        assert!(
            extract_call_detail("Read", &json!({ "file_path": "/app/.env" }), &private).is_none()
        );

        let edit = extract_call_detail(
            "Edit",
            &json!({
                "file_path": "src/lib.rs",
                "old_string": "let token = \"a\";",
                "new_string": "let token = \"sk-1234567890abcdefghijklmnop\";",
            }),
            &private,
        )
        .unwrap();
        assert_eq!(edit.files[0].added, 1);
        assert_eq!(edit.files[0].removed, 1);
        let diff = edit.diff.as_deref().unwrap();
        assert!(!diff.contains("sk-1234567890"));
        assert!(diff.contains("+let token = "));

        let bash = extract_call_detail(
            "Bash",
            &json!({ "command": "API_KEY=ghp_1234567890abcdefghijklmnopqrstuvwxyz cargo test" }),
            &private,
        )
        .unwrap();
        assert!(!bash.command.as_deref().unwrap().contains("ghp_123456"));
        let done = apply_outcome(
            Some(bash),
            true,
            Some(&ToolOutcome {
                output: Some("Exit code 2\nfailed on sk-999999999999999999999999".to_owned()),
                exit: None,
                patch: None,
            }),
            &private,
        )
        .unwrap();
        assert_eq!(done.exit, Some(2));
        assert!(!done.output.as_deref().unwrap().contains("sk-999999"));
    }

    #[test]
    fn truncates_large_diffs_and_outputs() {
        let private = PrivatePaths::default();
        let big = "a\n".repeat(MAX_DIFF);
        let write = extract_call_detail(
            "Write",
            &json!({ "file_path": "big.txt", "content": big }),
            &private,
        )
        .unwrap();
        assert!(write.cut);
        assert!(write.diff.as_deref().unwrap().len() <= MAX_DIFF);

        let bash = extract_call_detail("Bash", &json!({ "command": "cat log" }), &private).unwrap();
        let noisy = format!("{}TAIL_END", "x".repeat(OUTPUT_TAIL + 500));
        let done = apply_outcome(
            Some(bash),
            false,
            Some(&ToolOutcome {
                output: Some(noisy),
                exit: Some(0),
                patch: None,
            }),
            &private,
        )
        .unwrap();
        assert!(done.cut);
        let out = done.output.as_deref().unwrap();
        assert!(out.len() <= OUTPUT_TAIL);
        assert!(out.ends_with("TAIL_END"));
    }

    #[test]
    fn extracts_acp_diff_and_command_output() {
        let private = PrivatePaths::default();
        let mut known = serde_json::Map::new();
        known.insert("name".to_owned(), json!("replace_file_content"));
        known.insert("status".to_owned(), json!("completed"));
        known.insert(
            "content".to_owned(),
            json!([{
                "type": "diff",
                "path": "README.md",
                "oldText": "one",
                "newText": "one\ntwo"
            }]),
        );
        let (detail, outcome, priv_hit) = extract_acp_call(&known, &private);
        assert!(!priv_hit);
        let finished = apply_outcome(detail, false, outcome.as_ref(), &private).unwrap();
        assert_eq!(finished.files[0].path, "README.md");
        assert!(finished.files[0].edited);
        assert_eq!(finished.files[0].added, 1);
        assert!(finished.diff.as_deref().unwrap().contains("+two"));
    }
}
