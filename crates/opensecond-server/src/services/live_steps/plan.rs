//! Checklist parsing across ACP `update_steps`, ACP `plan`, and CLI `TodoWrite` events.

use opensecond_api::live::{LivePlanItem, LivePlanStatus};
use opensecond_core::trace::mask_trace_text;
use serde_json::Value;

use super::bare_name;

/// Maximum UTF-8 scalar characters kept in a single checklist item title or active label.
const ITEM_TITLE_MAX_CHARS: usize = 180;

/// Parses a slice of ACP `plan.entries`, `update_steps.steps`, or `TodoWrite.todos` entries into
/// ordered [`LivePlanItem`] values.
#[must_use]
pub(crate) fn parse_plan_entries(entries: &[Value]) -> Vec<LivePlanItem> {
    let mut items = Vec::with_capacity(entries.len());
    for (idx, entry) in entries.iter().enumerate() {
        let Some(raw_title) = text_field(entry, &["title", "content", "subject"]) else {
            continue;
        };
        let title = clean_item_text(raw_title);
        if title.is_empty() {
            continue;
        }
        let id = entry
            .get("id")
            .and_then(|v| match v {
                Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_owned()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .unwrap_or_else(|| (idx + 1).to_string());
        let status = entry
            .get("status")
            .and_then(Value::as_str)
            .map_or(LivePlanStatus::Pending, parse_status);
        let active_label = text_field(entry, &["activeForm", "activeLabel", "active_label"])
            .map(clean_item_text)
            .filter(|label| !label.is_empty() && label != &title);
        items.push(LivePlanItem {
            id,
            title,
            status,
            active_label,
        });
    }
    items
}

/// Parses an ACP `sessionUpdate: "plan"` payload (`{ "entries": [...] }`).
#[must_use]
pub(crate) fn parse_acp_plan(update: &Value) -> Option<(String, Vec<LivePlanItem>)> {
    let entries = update.get("entries")?.as_array()?;
    Some(("acp_plan".to_owned(), parse_plan_entries(entries)))
}

/// Parses an `update_steps` or `TodoWrite` tool input payload into `(source, items)`.
#[must_use]
pub(crate) fn parse_tool_plan(
    tool_name: &str,
    input: &Value,
) -> Option<(String, Vec<LivePlanItem>)> {
    match bare_name(tool_name) {
        "update_steps" => {
            let entries = input.get("steps")?.as_array()?;
            Some(("acp_steps".to_owned(), parse_plan_entries(entries)))
        }
        "TodoWrite" => {
            let entries = input.get("todos")?.as_array()?;
            Some(("todo_write".to_owned(), parse_plan_entries(entries)))
        }
        _ => None,
    }
}

/// Active checklist line to show between tool calls when no thinking heading is active.
#[must_use]
pub(crate) fn active_plan_label(items: &[LivePlanItem]) -> Option<String> {
    items
        .iter()
        .find(|item| item.status == LivePlanStatus::InProgress)
        .map(|item| {
            item.active_label
                .as_deref()
                .unwrap_or(&item.title)
                .to_owned()
        })
}

fn parse_status(raw: &str) -> LivePlanStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "done" | "completed" => LivePlanStatus::Done,
        "in_progress" | "doing" | "running" => LivePlanStatus::InProgress,
        "skipped" => LivePlanStatus::Skipped,
        "failed" | "error" => LivePlanStatus::Failed,
        _ => LivePlanStatus::Pending,
    }
}

fn text_field<'a>(entry: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| entry.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn clean_item_text(raw: &str) -> String {
    let single_line = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let masked = mask_trace_text(&single_line);
    let mut chars = masked.chars();
    let truncated: String = chars.by_ref().take(ITEM_TITLE_MAX_CHARS).collect();
    if chars.next().is_some() {
        format!("{}…", truncated.trim_end())
    } else {
        truncated
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn parses_update_steps_and_todo_write_and_acp_plan() {
        let (src, items) = parse_tool_plan(
            "update_steps",
            &json!({
                "steps": [
                    { "status": "done", "title": "Inspect schema" },
                    { "status": "in_progress", "title": "Edit routes" },
                    { "status": "skipped", "title": "Skip extras" },
                    { "status": "pending", "title": "Run tests" },
                ]
            }),
        )
        .unwrap();
        assert_eq!(src, "acp_steps");
        assert_eq!(items.len(), 4);
        assert_eq!(items[0].status, LivePlanStatus::Done);
        assert_eq!(items[1].status, LivePlanStatus::InProgress);
        assert_eq!(items[2].status, LivePlanStatus::Skipped);
        assert_eq!(items[3].status, LivePlanStatus::Pending);
        assert_eq!(active_plan_label(&items).as_deref(), Some("Edit routes"));

        let (src2, items2) = parse_tool_plan(
            "TodoWrite",
            &json!({
                "todos": [
                    { "content": "Fix Spark tint", "status": "completed", "activeForm": "Fixing Spark tint" },
                    { "content": "Verify CI", "status": "in_progress", "activeForm": "Verifying CI" },
                ]
            }),
        )
        .unwrap();
        assert_eq!(src2, "todo_write");
        assert_eq!(items2[0].status, LivePlanStatus::Done);
        assert_eq!(items2[1].active_label.as_deref(), Some("Verifying CI"));
        assert_eq!(active_plan_label(&items2).as_deref(), Some("Verifying CI"));

        let (src3, items3) = parse_acp_plan(&json!({
            "sessionUpdate": "plan",
            "entries": [{ "content": "Read files", "status": "completed" }]
        }))
        .unwrap();
        assert_eq!(src3, "acp_plan");
        assert_eq!(items3[0].status, LivePlanStatus::Done);
    }

    #[test]
    fn masks_secrets_and_ignores_other_tools() {
        assert!(parse_tool_plan("read_file", &json!({ "Path": "a.rs" })).is_none());
        let items = parse_plan_entries(&[json!({
            "title": "Use key sk-1234567890abcdefghijklmnop safely",
            "status": "pending"
        })]);
        assert!(!items[0].title.contains("sk-12345"), "{}", items[0].title);
    }
}
