//! Purposeful grouping over raw [`LiveStep`] sequences so UIs show calm summaries like
//! `"Read 3 files"` and `"Edited 2 files"` instead of per-call noise.

use opensecond_api::live::{
    LiveActivityGroup, LiveGroupKind, LiveStep, LiveStepKind, LiveStepStatus, TouchedFile,
};

/// Groups `steps` into calm [`LiveActivityGroup`] items while skipping legacy `Thinking` rows.
#[must_use]
pub(crate) fn group_steps(steps: &[LiveStep]) -> Vec<LiveActivityGroup> {
    let mut groups = Vec::new();
    let mut run: Vec<&LiveStep> = Vec::new();
    let mut run_kind: Option<LiveGroupKind> = None;

    let flush = |batch: &mut Vec<&LiveStep>,
                 kind_slot: &mut Option<LiveGroupKind>,
                 out: &mut Vec<LiveActivityGroup>| {
        if let Some(kind) = kind_slot.take()
            && !batch.is_empty()
        {
            out.push(build_group(kind, batch));
        }
        batch.clear();
    };

    for step in steps {
        if step.kind == LiveStepKind::Thinking {
            continue;
        }
        let kind = classify_step(step);
        let foldable = is_foldable(&kind);
        if foldable && run_kind.as_ref() == Some(&kind) {
            run.push(step);
            continue;
        }
        flush(&mut run, &mut run_kind, &mut groups);
        if foldable {
            run_kind = Some(kind);
            run.push(step);
        } else {
            groups.push(build_group(kind, &[step]));
        }
    }
    flush(&mut run, &mut run_kind, &mut groups);
    groups
}

fn is_foldable(kind: &LiveGroupKind) -> bool {
    matches!(
        *kind,
        LiveGroupKind::Read | LiveGroupKind::Search | LiveGroupKind::Edit | LiveGroupKind::Web
    )
}

fn classify_step(step: &LiveStep) -> LiveGroupKind {
    match step.kind {
        LiveStepKind::Subagent => LiveGroupKind::Subagent,
        LiveStepKind::System | LiveStepKind::Thinking => LiveGroupKind::System,
        _ => classify_tool_step(step),
    }
}

fn classify_tool_step(step: &LiveStep) -> LiveGroupKind {
    let label = step.label.as_str();
    if let Some(detail) = step.detail.as_ref() {
        if !detail.files.is_empty() && detail.files.iter().any(|f| f.edited) {
            return LiveGroupKind::Edit;
        }
        if detail.command.is_some() {
            return LiveGroupKind::Run;
        }
    }
    if label.starts_with("Editing ") || label == "Editing a file" {
        return LiveGroupKind::Edit;
    }
    if label.starts_with("Running: ")
        || matches!(
            label,
            "Checking a running command"
                | "Stopping a background command"
                | "Answering a running command"
        )
    {
        return LiveGroupKind::Run;
    }
    if label.starts_with("Searching the web")
        || label == "Reading a web page"
        || label == "Using the browser"
    {
        return LiveGroupKind::Web;
    }
    if label.starts_with("Searching for ")
        || label == "Searching the code"
        || label.starts_with("Finding ")
        || label == "Finding files"
        || label.starts_with("Looking in ")
        || label == "Looking at files"
    {
        return LiveGroupKind::Search;
    }
    let has_files = step
        .detail
        .as_ref()
        .is_some_and(|detail| !detail.files.is_empty());
    if has_files || (label.starts_with("Reading ") && !is_task_read(label)) {
        return LiveGroupKind::Read;
    }
    if is_mcp_task_label(label) {
        return LiveGroupKind::Mcp;
    }
    LiveGroupKind::Tool
}

fn is_task_read(label: &str) -> bool {
    label
        .strip_prefix("Reading T-")
        .is_some_and(|rest| rest.chars().next().is_some_and(|c| c.is_ascii_digit()))
}

fn is_mcp_task_label(label: &str) -> bool {
    is_task_read(label)
        || matches!(
            label,
            "Reading the tasks"
                | "Reading the project's tasks"
                | "Updating a task"
                | "Opening a task"
                | "Adding a task note"
                | "Reading the task plan"
                | "Writing the task plan"
                | "Updating the task plan"
                | "Searching memory"
                | "Remembering a fact"
                | "Listing resources"
                | "Reading a resource"
        )
}

fn build_group(kind: LiveGroupKind, steps: &[&LiveStep]) -> LiveActivityGroup {
    let status = if steps.iter().any(|s| s.status == LiveStepStatus::Running) {
        LiveStepStatus::Running
    } else if steps.iter().any(|s| s.status == LiveStepStatus::Failed) {
        LiveStepStatus::Failed
    } else {
        LiveStepStatus::Done
    };

    let mut files: Vec<TouchedFile> = Vec::new();
    for step in steps {
        if let Some(detail) = &step.detail {
            for touched in &detail.files {
                if let Some(existing) = files.iter_mut().find(|f| f.path == touched.path) {
                    existing.edited |= touched.edited;
                    existing.added = existing.added.saturating_add(touched.added);
                    existing.removed = existing.removed.saturating_add(touched.removed);
                } else {
                    files.push(touched.clone());
                }
            }
        }
    }

    let first_id = steps.first().map_or("0", |s| s.id.as_str());
    let id = format!("grp-{kind}-{first_id}");
    let summary = summarize(&kind, steps, &files, status == LiveStepStatus::Running);
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a single live group contains at most MAX_STEPS steps"
    )]
    let count = steps.len() as u32;
    let step_ids = steps.iter().map(|s| s.id.clone()).collect();

    LiveActivityGroup {
        id,
        kind,
        summary,
        status,
        count,
        step_ids,
        files,
    }
}

fn summarize(
    kind: &LiveGroupKind,
    steps: &[&LiveStep],
    files: &[TouchedFile],
    running: bool,
) -> String {
    if steps.len() == 1 {
        return steps[0].label.clone();
    }
    let unit_count = if files.is_empty() {
        steps.len()
    } else {
        files.len()
    };
    match *kind {
        LiveGroupKind::Read => {
            let verb = if running { "Reading" } else { "Read" };
            let noun = if unit_count == 1 { "file" } else { "files" };
            format!("{verb} {unit_count} {noun}")
        }
        LiveGroupKind::Edit => {
            let verb = if running { "Editing" } else { "Edited" };
            let noun = if unit_count == 1 { "file" } else { "files" };
            format!("{verb} {unit_count} {noun}")
        }
        LiveGroupKind::Search => {
            let verb = if running {
                "Searching code"
            } else {
                "Searched code"
            };
            format!("{verb} ({} queries)", steps.len())
        }
        LiveGroupKind::Web => {
            let verb = if running { "Browsing" } else { "Checked" };
            format!("{verb} {} web sources", steps.len())
        }
        _ => steps
            .last()
            .map_or_else(String::new, |step| step.label.clone()),
    }
}

#[cfg(test)]
mod tests {
    use opensecond_api::live::StepDetail;

    use super::*;

    fn tool(
        id: &str,
        label: &str,
        status: LiveStepStatus,
        path: Option<&str>,
        edited: bool,
    ) -> LiveStep {
        let detail = path.map(|p| StepDetail {
            files: vec![TouchedFile {
                path: p.to_owned(),
                edited,
                added: u32::from(edited),
                removed: 0,
            }],
            ..StepDetail::default()
        });
        LiveStep {
            id: id.to_owned(),
            kind: LiveStepKind::Tool,
            label: label.to_owned(),
            status,
            detail,
        }
    }

    #[test]
    fn folds_consecutive_reads_and_edits_and_skips_thinking() {
        let steps = vec![
            LiveStep {
                id: "t-1".to_owned(),
                kind: LiveStepKind::Thinking,
                label: "Thinking…".to_owned(),
                status: LiveStepStatus::Done,
                detail: None,
            },
            tool(
                "r-1",
                "Reading a.rs",
                LiveStepStatus::Done,
                Some("src/a.rs"),
                false,
            ),
            tool(
                "r-2",
                "Reading b.rs",
                LiveStepStatus::Done,
                Some("src/b.rs"),
                false,
            ),
            LiveStep {
                id: "cmd-1".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Running: cargo test".to_owned(),
                status: LiveStepStatus::Failed,
                detail: Some(StepDetail {
                    command: Some("cargo test".to_owned()),
                    exit: Some(1),
                    ..StepDetail::default()
                }),
            },
            tool(
                "e-1",
                "Editing b.rs",
                LiveStepStatus::Done,
                Some("src/b.rs"),
                true,
            ),
            tool(
                "e-2",
                "Editing c.rs",
                LiveStepStatus::Running,
                Some("src/c.rs"),
                true,
            ),
        ];

        let groups = group_steps(&steps);
        assert_eq!(groups.len(), 3);
        assert_eq!(groups[0].kind, LiveGroupKind::Read);
        assert_eq!(groups[0].summary, "Read 2 files");
        assert_eq!(groups[0].status, LiveStepStatus::Done);
        assert_eq!(groups[0].count, 2);
        assert_eq!(groups[0].files.len(), 2);

        assert_eq!(groups[1].kind, LiveGroupKind::Run);
        assert_eq!(groups[1].summary, "Running: cargo test");
        assert_eq!(groups[1].status, LiveStepStatus::Failed);

        assert_eq!(groups[2].kind, LiveGroupKind::Edit);
        assert_eq!(groups[2].summary, "Editing 2 files");
        assert_eq!(groups[2].status, LiveStepStatus::Running);
        assert_eq!(groups[2].files.len(), 2);
    }

    #[test]
    fn preserves_single_label_and_keeps_commands_unmerged() {
        let steps = vec![
            LiveStep {
                id: "c-1".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Running: cargo fmt".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    command: Some("cargo fmt".to_owned()),
                    exit: Some(0),
                    ..StepDetail::default()
                }),
            },
            LiveStep {
                id: "c-2".to_owned(),
                kind: LiveStepKind::Tool,
                label: "Running: cargo clippy".to_owned(),
                status: LiveStepStatus::Done,
                detail: Some(StepDetail {
                    command: Some("cargo clippy".to_owned()),
                    exit: Some(0),
                    ..StepDetail::default()
                }),
            },
        ];
        let groups = group_steps(&steps);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].summary, "Running: cargo fmt");
        assert_eq!(groups[1].summary, "Running: cargo clippy");
    }
}
