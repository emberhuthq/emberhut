//! An answer's trace (ADR 0038): the steps of the turn that wrote it, kept with the answer.
//!
//! A chat line carries its trace's summary ([`TraceSummary`], the chat message's `trace`), so
//! the collapsed line (`▸ 9 steps · 3 files changed +42 −9 · 2 commands`) shows without a
//! fetch; `GET /api/messages/{id}/trace` gives the whole trace ([`MessageTrace`]) when it is
//! opened. A trace keeps at most [`MAX_STEPS`] steps, [`MAX_DIFF`] bytes of diff per step and
//! [`MAX_TURN`] bytes in all; past those it says so (`cut`) and names the session whose
//! transcript has the rest. A command keeps the last [`OUTPUT_TAIL`] bytes of its output.
//! Commands, outputs and diffs are masked before they are kept, and a step on a private path
//! keeps its label and nothing else.

use serde::{Deserialize, Serialize};

use crate::ids::MessageId;
use crate::live::LiveStep;

/// The most steps a trace keeps: the first ones of its turn.
pub const MAX_STEPS: usize = 200;

/// The most bytes of diff a step keeps.
pub const MAX_DIFF: usize = 16 * 1024;

/// The most bytes a turn's trace keeps, as JSON.
pub const MAX_TURN: usize = 256 * 1024;

/// The bytes of a command's output a step keeps: its last ones.
pub const OUTPUT_TAIL: usize = 4 * 1024;

/// What a trace holds, in numbers: the collapsed line under an answer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TraceSummary {
    /// Its steps.
    pub steps: u32,
    /// The files it changed.
    pub files: u32,
    /// The lines it added, across those files.
    pub added: u32,
    /// The lines it removed.
    pub removed: u32,
    /// The commands it ran.
    pub commands: u32,
}

impl TraceSummary {
    /// The summary of `steps`.
    #[must_use]
    pub fn of(steps: &[LiveStep]) -> Self {
        let mut changed: Vec<&str> = Vec::new();
        let mut summary = Self {
            steps: count(steps.len()),
            ..Self::default()
        };
        for detail in steps.iter().filter_map(|step| step.detail.as_ref()) {
            if detail.command.is_some() {
                summary.commands += 1;
            }
            for file in detail.files.iter().filter(|file| file.edited) {
                summary.added = summary.added.saturating_add(file.added);
                summary.removed = summary.removed.saturating_add(file.removed);
                if !changed.contains(&file.path.as_str()) {
                    changed.push(&file.path);
                }
            }
        }
        summary.files = count(changed.len());
        summary
    }

    /// Whether there is nothing to show: no step at all.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.steps == 0
    }

    /// The collapsed line, without its arrow: `9 steps · 3 files changed +42 −9 · 2 commands`;
    /// the parts with nothing in them are left out.
    #[must_use]
    pub fn line(&self) -> String {
        let plural =
            |n: u32, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
        let mut parts = vec![plural(self.steps, "step", "steps")];
        if self.files > 0 {
            parts.push(format!(
                "{} changed +{} \u{2212}{}",
                plural(self.files, "file", "files"),
                self.added,
                self.removed
            ));
        }
        if self.commands > 0 {
            parts.push(plural(self.commands, "command", "commands"));
        }
        parts.join(" \u{b7} ")
    }
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// `GET /api/messages/{id}/trace`: an answer's whole trace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct MessageTrace {
    /// The answer.
    pub message: MessageId,
    /// Its numbers.
    pub summary: TraceSummary,
    /// Its steps, in order, each with its detail.
    pub steps: Vec<LiveStep>,
    /// The turn had more than the trace keeps: steps, or diff, past the limits.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
    /// The runner session whose transcript has the whole turn, when it ran on a hut
    /// (`GET /api/runner/sessions/{id}/transcript`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::{LiveStepKind, LiveStepStatus, StepDetail, TouchedFile};

    fn step(id: &str, detail: Option<StepDetail>) -> LiveStep {
        LiveStep {
            id: id.to_owned(),
            kind: LiveStepKind::Tool,
            label: id.to_owned(),
            status: LiveStepStatus::Done,
            detail,
        }
    }

    fn edit(path: &str, added: u32, removed: u32) -> StepDetail {
        StepDetail {
            files: vec![TouchedFile {
                path: path.to_owned(),
                edited: true,
                added,
                removed,
            }],
            ..StepDetail::default()
        }
    }

    #[test]
    fn the_summary_counts_steps_changed_files_lines_and_commands() {
        let read = StepDetail {
            files: vec![TouchedFile {
                path: "src/lib.rs".to_owned(),
                edited: false,
                added: 0,
                removed: 0,
            }],
            ..StepDetail::default()
        };
        let command = StepDetail {
            command: Some("cargo test".to_owned()),
            exit: Some(0),
            ..StepDetail::default()
        };
        let steps = [
            step("thinking", None),
            step("read", Some(read)),
            step("a", Some(edit("src/lib.rs", 30, 4))),
            step("b", Some(edit("src/lib.rs", 2, 1))),
            step("c", Some(edit("README.md", 10, 4))),
            step("test", Some(command.clone())),
            step("again", Some(command)),
        ];
        let summary = TraceSummary::of(&steps);
        assert_eq!(
            summary,
            TraceSummary {
                steps: 7,
                files: 2,
                added: 42,
                removed: 9,
                commands: 2
            }
        );
        assert_eq!(
            summary.line(),
            "7 steps \u{b7} 2 files changed +42 \u{2212}9 \u{b7} 2 commands"
        );
    }

    #[test]
    fn a_line_leaves_out_what_is_empty() {
        let one = TraceSummary {
            steps: 1,
            ..TraceSummary::default()
        };
        assert_eq!(one.line(), "1 step");
        assert!(TraceSummary::default().is_empty());
        let file = TraceSummary {
            steps: 3,
            files: 1,
            added: 1,
            removed: 0,
            commands: 1,
        };
        assert_eq!(
            file.line(),
            "3 steps \u{b7} 1 file changed +1 \u{2212}0 \u{b7} 1 command"
        );
    }
}
