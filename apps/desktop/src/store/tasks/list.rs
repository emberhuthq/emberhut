//! The Tasks list: each task in exactly one section by where it really stands (the server's
//! `section`; on an older server, this app's reading of it), the sections in the order
//! Needs you, Blocked, Running, Waiting on others, Idle, Not started (Done and Archived after,
//! when a filter picks them). Unfiltered, it is the state's open tasks, today's first in each
//! section, then by project order; tasks of paused or archived projects wait off it. Filtered
//! or sorted, it is the server's answer: by section in the board's order, else one list in the
//! order picked. A parent shows once, its subtasks under it on demand; a subtask at work shows
//! under Running too, with its parent named, so Running holds everything at work.

use std::collections::HashSet;

use emberhut_api::ids::{ProjectId, TaskId};
use emberhut_api::state::State;
use emberhut_api::task_filter::TaskState;
use emberhut_api::tasks::{Issue, ProjectStatus, TaskStatus};

use super::filter::{ListFilter, sort_name};
use super::words::{self, Doing};
use crate::store::lookup;

/// One section of the list.
#[derive(Debug, PartialEq)]
pub(crate) struct Section<'a> {
    /// Where its tasks stand; none for a list in another order than the board's.
    pub(crate) state: Option<TaskState>,
    /// Its heading.
    pub(crate) title: String,
    /// Its tasks, in order.
    pub(crate) tasks: Vec<&'a Issue>,
}

/// The list's sections.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct TaskList<'a> {
    /// The sections with a task, in order.
    pub(crate) sections: Vec<Section<'a>>,
    /// How many open tasks the filter hides.
    pub(crate) hidden: usize,
    /// Whether a filter is on.
    pub(crate) filtered: bool,
}

/// Where `task` stands: the server's word, else this app's reading (`plans`: the server keeps
/// plans, so a blocked step blocks it).
#[must_use]
pub(crate) fn section_of(task: &Issue, plans: bool) -> TaskState {
    if let Some(section) = &task.section {
        return section.clone();
    }
    match task.status {
        TaskStatus::Done => return TaskState::Done,
        TaskStatus::Canceled => return TaskState::Archived,
        TaskStatus::Waiting => return TaskState::NeedsYou,
        _ => {}
    }
    let blocked = plans
        && task
            .plan
            .as_ref()
            .is_some_and(|plan| plan.blocker.is_some());
    // A run going on now wins over a blocked plan, as on the server.
    if matches!(words::doing(task), Doing::Running | Doing::Queued) {
        TaskState::Running
    } else if blocked {
        TaskState::Blocked
    } else if task.status == TaskStatus::Todo {
        TaskState::NotStarted
    } else {
        TaskState::Idle
    }
}

/// `tasks` grouped by section, in the list's order, each keeping its tasks' order.
fn by_section<'a>(tasks: &[&'a Issue], plans: bool) -> Vec<Section<'a>> {
    let mut sections: Vec<Section<'a>> = TaskState::LIST_ORDER
        .iter()
        .map(|state| Section {
            state: Some(state.clone()),
            title: state.label().to_owned(),
            tasks: Vec::new(),
        })
        .collect();
    for &task in tasks {
        let state = section_of(task, plans);
        match sections
            .iter_mut()
            .find(|section| section.state.as_ref() == Some(&state))
        {
            Some(section) => section.tasks.push(task),
            None => sections.push(Section {
                title: state.label().to_owned(),
                state: Some(state),
                tasks: vec![task],
            }),
        }
    }
    sections.retain(|section| !section.tasks.is_empty());
    sections
}

/// The state's open tasks the list holds, without those acted on here and those of paused or
/// archived projects: the top-level ones, then the subtasks at work.
fn open_listed<'a>(state: &'a State, gone: &HashSet<TaskId>) -> Vec<&'a Issue> {
    let active: Vec<ProjectId> = state
        .projects
        .iter()
        .filter(|project| project.status == ProjectStatus::Active)
        .map(|project| project.id)
        .collect();
    let plans = lookup::keeps_plans(state);
    let open = state
        .issues
        .iter()
        .filter(|task| !gone.contains(&task.id))
        .filter(|task| !matches!(task.status, TaskStatus::Done | TaskStatus::Canceled))
        .filter(|task| task.pid.is_none_or(|pid| active.contains(&pid)));
    let (tops, subtasks): (Vec<&Issue>, Vec<&Issue>) = open.partition(|task| task.parent.is_none());
    tops.into_iter()
        .chain(
            subtasks
                .into_iter()
                .filter(|task| section_of(task, plans) == TaskState::Running),
        )
        .collect()
}

impl<'a> TaskList<'a> {
    /// The unfiltered list over `state`, without the tasks acted on here (`gone`): in each
    /// section today's first (in the server's ranking), then the rest by project order.
    #[must_use]
    pub(crate) fn board(state: &'a State, gone: &HashSet<TaskId>) -> Self {
        let order: Vec<ProjectId> = state
            .projects
            .iter()
            .filter(|project| project.status == ProjectStatus::Active)
            .map(|project| project.id)
            .collect();
        let mut tasks = open_listed(state, gone);
        let today = |task: &Issue| state.today.iter().position(|&id| id == task.id);
        let rank = |task: &Issue| {
            task.pid
                .and_then(|pid| order.iter().position(|&id| id == pid))
                .unwrap_or(order.len())
        };
        // Stable: within a project, the server's order stays.
        tasks.sort_by_key(|task| match today(task) {
            Some(place) => (0, place),
            None => (1, rank(task)),
        });
        Self {
            sections: by_section(&tasks, lookup::keeps_plans(state)),
            hidden: 0,
            filtered: false,
        }
    }

    /// The list the server answered `list` with (`found`, `total` in all), without the tasks
    /// acted on here: by section in the board's order, else as one list in the order picked.
    #[must_use]
    pub(crate) fn found(
        state: &State,
        found: &'a [Issue],
        total: u32,
        gone: &HashSet<TaskId>,
        list: &ListFilter,
    ) -> Self {
        let tasks: Vec<&Issue> = found
            .iter()
            .filter(|task| !gone.contains(&task.id) && task.status != TaskStatus::Canceled)
            .filter(|task| {
                task.parent.is_none()
                    || list.count() > 0
                    || section_of(task, lookup::keeps_plans(state)) == TaskState::Running
            })
            .collect();
        let sections = if list.sorts_as_board() {
            by_section(&tasks, lookup::keeps_plans(state))
        } else if tasks.is_empty() {
            Vec::new()
        } else {
            let sort = list.sort.as_ref().map_or("Board", sort_name);
            vec![Section {
                state: None,
                title: format!("By {}", sort.to_lowercase()),
                tasks,
            }]
        };
        let open = open_listed(state, gone).len();
        Self {
            sections,
            hidden: if list.filter.is_empty() {
                0
            } else {
                open.saturating_sub(total as usize)
            },
            filtered: !list.filter.is_empty(),
        }
    }

    /// The tasks of the section of `state`.
    #[must_use]
    pub(crate) fn of(&self, state: &TaskState) -> &[&'a Issue] {
        self.sections
            .iter()
            .find(|section| section.state.as_ref() == Some(state))
            .map_or(&[], |section| section.tasks.as_slice())
    }

    /// Whether no section has a row.
    #[must_use]
    pub(crate) fn is_empty(&self) -> bool {
        self.sections.is_empty()
    }

    /// What an empty list says.
    #[must_use]
    pub(crate) fn empty_text(&self) -> &'static str {
        if self.filtered {
            "Nothing here for this filter."
        } else {
            "Nothing open."
        }
    }

    /// How many tasks it lists, every section counted.
    #[must_use]
    pub(crate) fn len(&self) -> usize {
        self.sections
            .iter()
            .map(|section| section.tasks.len())
            .sum()
    }
}

/// What a subtask's row says of its parent when it shows out from under it: `Under T-12 Its
/// title` (its key alone, in the subtask's own key's words, when the state doesn't hold it).
#[must_use]
pub(crate) fn under(state: &State, task: &Issue) -> Option<String> {
    let parent = task.parent?;
    let named = state
        .issues
        .iter()
        .find(|issue| issue.id == parent)
        .map_or_else(
            || {
                let prefix = task.key.trim_end_matches(|c: char| c.is_ascii_digit());
                format!("{prefix}{}", parent.get())
            },
            |issue| format!("{} {}", issue.key, issue.title),
        );
    Some(format!("Under {named}"))
}

/// `parent`'s subtasks in the state, in their order, without those acted on here.
#[must_use]
pub(crate) fn subtasks<'a>(
    state: &'a State,
    parent: TaskId,
    gone: &HashSet<TaskId>,
) -> Vec<&'a Issue> {
    let mut subtasks: Vec<&Issue> = state
        .issues
        .iter()
        .filter(|task| task.parent == Some(parent) && !gone.contains(&task.id))
        .collect();
    subtasks.sort_by_key(|task| task.id);
    subtasks
}

#[cfg(test)]
mod tests {
    use emberhut_api::task_filter::{Facet, TaskSort};
    use serde_json::{Value, json};

    use super::*;
    use crate::fixtures::{issue, state};

    fn project(id: i64, status: &str) -> Value {
        json!({"id": id, "name": format!("P{id}"), "goal": null, "priority": 0, "kind": "ongoing",
            "deadline": null, "hard": false, "status": status, "pausedUntil": null, "open": 0,
            "doneWeek": 0, "health": null, "next": null, "hoursLeft": 0.0})
    }

    fn ids(tasks: &[&Issue]) -> Vec<i64> {
        tasks.iter().map(|task| task.id.get()).collect()
    }

    fn titles(list: &TaskList<'_>) -> Vec<String> {
        list.sections
            .iter()
            .map(|section| section.title.clone())
            .collect()
    }

    fn tasks() -> State {
        state(json!({
            "projects": [project(7, "active"), project(5, "active"), project(9, "paused")],
            "issues": [
                issue(1, "waiting", json!({})),
                issue(2, "todo", json!({"pid": 5})),
                issue(3, "working", json!({"pid": 7})),
                issue(4, "todo", json!({})),
                issue(5, "todo", json!({"pid": 9})),
                issue(6, "done", json!({})),
                issue(7, "canceled", json!({})),
                issue(8, "todo", json!({"pid": 7, "parent": 3})),
                issue(9, "todo", json!({"pid": 7})),
            ],
            "today": [9, 1, 9],
        }))
    }

    #[test]
    fn each_open_task_shows_once_in_its_section_todays_first() {
        let state = tasks();
        let list = TaskList::board(&state, &HashSet::new());
        assert_eq!(titles(&list), ["Needs you", "Idle", "Not started"]);
        assert_eq!(ids(list.of(&TaskState::NeedsYou)), [1]);
        assert_eq!(ids(list.of(&TaskState::Idle)), [3]);
        assert_eq!(
            ids(list.of(&TaskState::NotStarted)),
            [9, 2, 4],
            "today's first, then project order, then tasks of no project; paused projects' wait"
        );
        assert_eq!(list.len(), 5);
        assert_eq!(list.hidden, 0);
    }

    #[test]
    fn the_servers_section_wins_and_a_run_going_on_wins_over_a_blocked_plan() {
        let running = json!({"live": {"state": "running"}});
        let state = state(json!({"issues": [
            issue(1, "working", json!({"live": {"state": "running"}, "section": "blocked"})),
            issue(2, "working", running.clone()),
            issue(3, "todo", json!({"section": "waiting_others"})),
            issue(4, "working", json!({"live": {"state": "running"},
                "plan": {"done": 1, "total": 3, "blocker": "No token"}})),
            issue(5, "todo", json!({"section": "needs_you"})),
        ], "ui": {"taskPlans": true}}));
        let list = TaskList::board(&state, &HashSet::new());
        assert_eq!(
            titles(&list),
            ["Needs you", "Blocked", "Running", "Waiting on others"]
        );
        assert_eq!(ids(list.of(&TaskState::Blocked)), [1]);
        assert_eq!(
            ids(list.of(&TaskState::Running)),
            [2, 4],
            "an older server's task at work with a blocker runs"
        );
    }

    #[test]
    fn a_subtask_at_work_shows_under_running_with_its_parent_named() {
        let running = json!({"live": {"state": "running"}, "section": "running"});
        let state = state(json!({"issues": [
            issue(1, "working", json!({"title": "The relay", "section": "waiting_others"})),
            issue(2, "working", json!({"parent": 1, "live": {"state": "running"},
                "section": "running"})),
            issue(3, "todo", json!({"parent": 1, "section": "not_started"})),
            issue(4, "working", running),
            issue(5, "working", json!({"parent": 9, "live": {"state": "running"}})),
        ], "ui": {"taskPlans": true}}));
        let list = TaskList::board(&state, &HashSet::new());
        assert_eq!(ids(list.of(&TaskState::Running)), [4, 2, 5]);
        assert_eq!(ids(list.of(&TaskState::WaitingOthers)), [1]);
        assert!(
            list.sections.iter().all(|s| !ids(&s.tasks).contains(&3)),
            "a subtask not at work stays under its parent"
        );
        assert_eq!(list.len(), 4, "each shows once");
        assert_eq!(
            under(&state, &state.issues[1]).as_deref(),
            Some("Under T-1 The relay")
        );
        assert_eq!(
            under(&state, &state.issues[4]).as_deref(),
            Some("Under T-9"),
            "its key alone when the state doesn't hold its parent"
        );
        assert_eq!(under(&state, &state.issues[0]), None);
        let gone = HashSet::from([TaskId::new(2)]);
        assert_eq!(
            ids(TaskList::board(&state, &gone).of(&TaskState::Running)),
            [4, 5]
        );
    }

    #[test]
    fn a_filtered_running_list_keeps_its_subtasks_and_hides_nothing_at_work() {
        let state = state(json!({"issues": [
            issue(1, "working", json!({"section": "waiting_others"})),
            issue(2, "working", json!({"parent": 1, "section": "running"})),
            issue(3, "working", json!({"section": "running"})),
            issue(4, "todo", json!({"section": "not_started"})),
        ], "ui": {"taskPlans": true}}));
        let found = vec![
            issue(3, "working", json!({"section": "running"})),
            issue(2, "working", json!({"parent": 1, "section": "running"})),
        ];
        let running = ListFilter::default().toggled(&Facet::State, "running");
        let shown = TaskList::found(&state, &found, 2, &HashSet::new(), &running);
        assert_eq!(titles(&shown), ["Running"]);
        assert_eq!(ids(shown.of(&TaskState::Running)), [3, 2]);
        assert_eq!(shown.hidden, 2, "four listed, the two at work kept");
        let sorted = ListFilter::default().sorted(TaskSort::Updated);
        let shown = TaskList::found(&state, &found, 2, &HashSet::new(), &sorted);
        assert_eq!(
            ids(&shown.sections[0].tasks),
            [3, 2],
            "sorted alone, a subtask at work stays"
        );
    }

    #[test]
    fn tasks_acted_on_leave_the_list_at_once() {
        let state = tasks();
        let gone = HashSet::from([TaskId::new(1), TaskId::new(9)]);
        let list = TaskList::board(&state, &gone);
        assert_eq!(list.of(&TaskState::NeedsYou), &[] as &[&Issue]);
        assert_eq!(list.len(), 3);
    }

    #[test]
    fn a_filtered_list_is_the_servers_and_counts_what_it_hides() {
        let state = tasks();
        let found = vec![
            issue(2, "todo", json!({"section": "not_started"})),
            issue(6, "done", json!({"section": "done"})),
            issue(1, "waiting", json!({"section": "needs_you"})),
        ];
        let list = ListFilter::default().toggled(&Facet::Owner, "mine");
        let shown = TaskList::found(&state, &found, 3, &HashSet::new(), &list);
        assert_eq!(titles(&shown), ["Needs you", "Not started", "Done"]);
        assert_eq!(shown.hidden, 2, "five open, three kept");
        assert!(shown.filtered);
        let sorted = list.sorted(TaskSort::Deadline);
        let shown = TaskList::found(&state, &found, 3, &HashSet::new(), &sorted);
        assert_eq!(titles(&shown), ["By deadline"]);
        assert_eq!(
            ids(&shown.sections[0].tasks),
            [2, 6, 1],
            "the server's order"
        );
        let none = TaskList::found(&state, &[], 0, &HashSet::new(), &list);
        assert!(none.is_empty());
        assert_eq!(none.empty_text(), "Nothing here for this filter.");
    }

    #[test]
    fn an_empty_list_says_nothing_is_open() {
        let empty = state(json!({}));
        let list = TaskList::board(&empty, &HashSet::new());
        assert!(list.is_empty());
        assert_eq!(list.empty_text(), "Nothing open.");
    }

    #[test]
    fn subtasks_come_in_their_order() {
        let state = state(json!({"issues": [
            issue(12, "todo", json!({"parent": 3})),
            issue(11, "done", json!({"parent": 3})),
            issue(13, "todo", json!({"parent": 4})),
        ]}));
        assert_eq!(
            ids(&subtasks(&state, TaskId::new(3), &HashSet::new())),
            [11, 12]
        );
        let gone = HashSet::from([TaskId::new(11)]);
        assert_eq!(ids(&subtasks(&state, TaskId::new(3), &gone)), [12]);
    }
}
