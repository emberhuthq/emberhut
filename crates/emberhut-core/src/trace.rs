//! Answer trace rules (ADR 0038): unified diffs, byte-capped truncation, guard key masking,
//! and sensitive path patterns.

use std::sync::LazyLock;

use regex::Regex;

/// Context lines kept above and below each diff hunk.
const CONTEXT: usize = 3;

/// Line product ceiling above which the diff falls back to a full replacement hunk rather than
/// building an O(N * M) DP matrix.
const LCS_CELL_LIMIT: usize = 250_000;

/// Directories whose contents are sensitive and must never carry trace details.
static SENSITIVE_DIRS: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(^|[/\\])(\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.password-store|Keychains)([/\\]|$)",
    )
    .ok()
});

/// Filenames whose contents are sensitive and must never carry trace details.
static SENSITIVE_FILES: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(^|[/\\])(\.env(\.[A-Za-z0-9_.-]*)?|\.netrc|\.npmrc|\.pypirc|\.credentials\.json|id_(rsa|ed25519|ecdsa|dsa)(\.pub)?|[^/\\]+\.(pem|p12|pfx|key|mobileprovision))$",
    )
    .ok()
});

/// Whether `path` names a well-known private directory or credential file.
#[must_use]
pub fn is_sensitive_path(path: &str) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }
    SENSITIVE_DIRS
        .as_ref()
        .is_some_and(|re| re.is_match(trimmed))
        || SENSITIVE_FILES
            .as_ref()
            .is_some_and(|re| re.is_match(trimmed))
}

/// Masks secret keys and tokens in `text` using the guard's key masking rules.
#[must_use]
pub fn mask_trace_text(text: &str) -> String {
    crate::guard::key_mask::mask(text, &[], None)
}

/// Truncates `text` to at most `max_bytes` from the start on a UTF-8 char boundary, returning
/// `(kept, cut)`.
#[must_use]
pub fn truncate_head_bytes(text: &str, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text.to_owned(), false);
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].to_owned(), true)
}

/// Truncates `text` to at most `max_bytes` from the end on a UTF-8 char boundary, returning
/// `(kept, cut)`.
#[must_use]
pub fn truncate_tail_bytes(text: &str, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text.to_owned(), false);
    }
    let mut start = text.len().saturating_sub(max_bytes);
    while start < text.len() && !text.is_char_boundary(start) {
        start += 1;
    }
    (text[start..].to_owned(), true)
}

/// Computes a unified diff (`@@ ... @@`, `-old`, `+new`) and `(added, removed)` line counts for
/// a newly written file.
#[must_use]
pub fn diff_new_file(content: &str) -> (String, u32, u32) {
    if content.is_empty() {
        return (String::new(), 0, 0);
    }
    let lines = split_lines(content);
    let added = u32::try_from(lines.len()).unwrap_or(u32::MAX);
    let mut out = format!("@@ -0,0 +1,{added} @@\n");
    for line in lines {
        out.push('+');
        out.push_str(line);
        out.push('\n');
    }
    (out, added, 0)
}

/// Computes a unified diff (`@@ ... @@`, `-old`, `+new`) and `(added, removed)` line counts
/// between `old` and `new`.
#[must_use]
pub fn diff_text(old: &str, new: &str) -> (String, u32, u32) {
    if old == new {
        return (String::new(), 0, 0);
    }
    if old.is_empty() {
        return diff_new_file(new);
    }
    let a = split_lines(old);
    let b = split_lines(new);
    if new.is_empty() {
        let removed = u32::try_from(a.len()).unwrap_or(u32::MAX);
        let mut out = format!("@@ -1,{removed} +0,0 @@\n");
        for line in a {
            out.push('-');
            out.push_str(line);
            out.push('\n');
        }
        return (out, 0, removed);
    }

    let ops = diff_ops(&a, &b);
    let mut added = 0_u32;
    let mut removed = 0_u32;
    for op in &ops {
        match op {
            Op::Add(_) => added = added.saturating_add(1),
            Op::Del(_) => removed = removed.saturating_add(1),
            Op::Eq(_, _, _) => {}
        }
    }
    let out = render_hunks(&ops);
    (out, added, removed)
}

fn split_lines(text: &str) -> Vec<&str> {
    let trimmed = text.strip_suffix('\n').unwrap_or(text);
    if trimmed.is_empty() {
        Vec::new()
    } else {
        trimmed.split('\n').collect()
    }
}

#[derive(Clone, Copy)]
enum Op<'a> {
    Eq(&'a str, usize, usize),
    Del(&'a str),
    Add(&'a str),
}

fn diff_ops<'a>(old_lines: &[&'a str], new_lines: &[&'a str]) -> Vec<Op<'a>> {
    // Strip common prefix and suffix before running LCS.
    let prefix = old_lines
        .iter()
        .zip(new_lines.iter())
        .take_while(|(x, y)| x == y)
        .count();
    let suffix = old_lines[prefix..]
        .iter()
        .rev()
        .zip(new_lines[prefix..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let a_mid = &old_lines[prefix..old_lines.len() - suffix];
    let b_mid = &new_lines[prefix..new_lines.len() - suffix];

    let mut ops = Vec::with_capacity(old_lines.len() + new_lines.len());
    for (idx, line) in old_lines[..prefix].iter().enumerate() {
        ops.push(Op::Eq(line, idx + 1, idx + 1));
    }

    if a_mid.len().saturating_mul(b_mid.len()) <= LCS_CELL_LIMIT {
        let old_len = a_mid.len();
        let new_len = b_mid.len();
        let width = new_len + 1;
        let mut dp = vec![0_u32; (old_len + 1) * width];
        for row in (0..old_len).rev() {
            for col in (0..new_len).rev() {
                dp[row * width + col] = if a_mid[row] == b_mid[col] {
                    dp[(row + 1) * width + (col + 1)] + 1
                } else {
                    dp[(row + 1) * width + col].max(dp[row * width + (col + 1)])
                };
            }
        }
        let (mut old_idx, mut new_idx) = (0, 0);
        while old_idx < old_len && new_idx < new_len {
            if a_mid[old_idx] == b_mid[new_idx] {
                ops.push(Op::Eq(
                    a_mid[old_idx],
                    prefix + old_idx + 1,
                    prefix + new_idx + 1,
                ));
                old_idx += 1;
                new_idx += 1;
            } else if dp[(old_idx + 1) * width + new_idx] >= dp[old_idx * width + (new_idx + 1)] {
                ops.push(Op::Del(a_mid[old_idx]));
                old_idx += 1;
            } else {
                ops.push(Op::Add(b_mid[new_idx]));
                new_idx += 1;
            }
        }
        while old_idx < old_len {
            ops.push(Op::Del(a_mid[old_idx]));
            old_idx += 1;
        }
        while new_idx < new_len {
            ops.push(Op::Add(b_mid[new_idx]));
            new_idx += 1;
        }
    } else {
        for line in a_mid {
            ops.push(Op::Del(line));
        }
        for line in b_mid {
            ops.push(Op::Add(line));
        }
    }

    let a_tail = old_lines.len() - suffix;
    let b_tail = new_lines.len() - suffix;
    for (offset, line) in old_lines[a_tail..].iter().enumerate() {
        ops.push(Op::Eq(line, a_tail + offset + 1, b_tail + offset + 1));
    }
    ops
}

fn render_hunks(ops: &[Op<'_>]) -> String {
    let change_indices: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter_map(|(idx, op)| (!matches!(op, Op::Eq(_, _, _))).then_some(idx))
        .collect();
    if change_indices.is_empty() {
        return String::new();
    }

    let mut groups: Vec<(usize, usize)> = Vec::new();
    for idx in change_indices {
        let start = idx.saturating_sub(CONTEXT);
        let end = (idx + CONTEXT + 1).min(ops.len());
        if let Some(last) = groups.last_mut()
            && start <= last.1
        {
            last.1 = end;
        } else {
            groups.push((start, end));
        }
    }

    let mut out = String::new();
    for (start, end) in groups {
        let (old_start, new_start) = hunk_starts(&ops[..start]);
        let mut old_len = 0_usize;
        let mut new_len = 0_usize;
        for op in &ops[start..end] {
            match op {
                Op::Eq(_, _, _) => {
                    old_len += 1;
                    new_len += 1;
                }
                Op::Del(_) => old_len += 1,
                Op::Add(_) => new_len += 1,
            }
        }
        out.push_str("@@ -");
        out.push_str(&old_start.to_string());
        out.push(',');
        out.push_str(&old_len.to_string());
        out.push_str(" +");
        out.push_str(&new_start.to_string());
        out.push(',');
        out.push_str(&new_len.to_string());
        out.push_str(" @@\n");
        for op in &ops[start..end] {
            match op {
                Op::Eq(line, _, _) => {
                    out.push(' ');
                    out.push_str(line);
                    out.push('\n');
                }
                Op::Del(line) => {
                    out.push('-');
                    out.push_str(line);
                    out.push('\n');
                }
                Op::Add(line) => {
                    out.push('+');
                    out.push_str(line);
                    out.push('\n');
                }
            }
        }
    }
    out
}

fn hunk_starts(before: &[Op<'_>]) -> (usize, usize) {
    let mut old = 1_usize;
    let mut new = 1_usize;
    for op in before {
        match op {
            Op::Eq(_, a_line, b_line) => {
                old = a_line + 1;
                new = b_line + 1;
            }
            Op::Del(_) => old += 1,
            Op::Add(_) => new += 1,
        }
    }
    (old, new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unified_diff_counts_and_formats_hunks() {
        let (diff, added, removed) = diff_text("a\nb\nc\nd\n", "a\nx\ny\nc\nd\n");
        assert_eq!((added, removed), (2, 1));
        assert!(diff.contains("@@ -1,4 +1,5 @@"));
        assert!(diff.contains("-b\n+x\n+y\n c"));
    }

    #[test]
    fn new_file_diff_marks_all_lines_added() {
        let (diff, added, removed) = diff_new_file("one\ntwo\n");
        assert_eq!((added, removed), (2, 0));
        assert_eq!(diff, "@@ -0,0 +1,2 @@\n+one\n+two\n");
    }

    #[test]
    fn byte_truncation_keeps_utf8_boundaries() {
        let text = "aéb";
        assert_eq!(truncate_head_bytes(text, 2), ("a".to_owned(), true));
        assert_eq!(truncate_head_bytes(text, 3), ("aé".to_owned(), true));
        assert_eq!(truncate_head_bytes(text, 10), (text.to_owned(), false));

        assert_eq!(truncate_tail_bytes(text, 2), ("b".to_owned(), true));
        assert_eq!(truncate_tail_bytes(text, 3), ("éb".to_owned(), true));
        assert_eq!(truncate_tail_bytes(text, 10), (text.to_owned(), false));
    }

    #[test]
    fn sensitive_paths_and_tokens_are_detected_and_masked() {
        assert!(is_sensitive_path("/home/example/.ssh/id_ed25519"));
        assert!(is_sensitive_path("C:\\Users\\example\\.aws\\credentials"));
        assert!(is_sensitive_path("/repo/.env.production"));
        assert!(is_sensitive_path("cert.pem"));
        assert!(!is_sensitive_path("src/main.rs"));
        assert!(!is_sensitive_path("src/env_config.rs"));

        let token = format!("TOKEN={}{}", "ghp_", "1234567890123456789012345678901234");
        let masked = mask_trace_text(&token);
        assert!(!masked.contains("1234567890"));
        assert!(masked.contains("[secret:"));
    }
}
