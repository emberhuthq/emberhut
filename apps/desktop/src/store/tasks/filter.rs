//! The Tasks list's filter, as the server reads it ([`TaskFilter`]: facets with the values
//! picked, and words), with its order and the view it came from. The server keeps the tasks
//! it picks and counts each value ([`crate::store::tasks::views`]); this device keeps the last
//! one (`filters.json` in the app's directory), so the list opens as it was left. A filter
//! kept by an older version (status, owner, decide by, project) reads as the same facets.
//!
//! The picks Needs you groups and filters by ([`When`], [`OwnerPick`], [`ProjectPick`]) live
//! here too.

use std::sync::Mutex;

use emberhut_api::ids::ProjectId;
use emberhut_api::state::State;
use emberhut_api::task_filter::{
    Facet, FacetCounts, FacetPick, TaskFilter, TaskQueryRequest, TaskSort, TaskState, TaskView,
};
use emberhut_api::time::Day;
use jiff::civil::Date;
use serde::{Deserialize, Serialize};

use crate::config::AppFiles;
use crate::json_file;
use crate::store::lookup;

/// Whose task it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OwnerPick {
    /// The user's own.
    Yours,
    /// The assistant's.
    Assistants,
}

impl OwnerPick {
    /// Both, in the bar's order.
    pub(crate) const ALL: [Self; 2] = [Self::Yours, Self::Assistants];

    /// Its chip's words.
    #[must_use]
    pub(crate) fn name(self) -> String {
        match self {
            Self::Yours => "Yours".to_owned(),
            Self::Assistants => format!("{}'s", crate::brand::APP_NAME),
        }
    }
}

/// When a task has to be decided (or is due), in the buckets Needs you groups by.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum When {
    /// Today, or late.
    Today,
    /// Within six days.
    ThisWeek,
    /// Within a month.
    ThisMonth,
    /// More than a month out.
    Later,
}

impl When {
    /// Every bucket, soonest first.
    pub(crate) const ALL: [Self; 4] = [Self::Today, Self::ThisWeek, Self::ThisMonth, Self::Later];

    /// Its words.
    #[must_use]
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Today => "Today",
            Self::ThisWeek => "This week",
            Self::ThisMonth => "This month",
            Self::Later => "Later",
        }
    }

    /// The bucket of `day` seen from `today`; a day that doesn't read is this week's.
    #[must_use]
    pub(crate) fn of(day: &Day, today: Date) -> Self {
        let days = lookup::civil_day(day.as_str()).and_then(|day| lookup::days_from(today, day));
        match days {
            Some(..=0) => Self::Today,
            None | Some(1..=6) => Self::ThisWeek,
            Some(7..=30) => Self::ThisMonth,
            Some(_) => Self::Later,
        }
    }
}

/// The project a filter keeps to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ProjectPick {
    /// Tasks in no project.
    NoProject,
    /// That project's tasks.
    Project(ProjectId),
}

/// The Tasks list's filter, its order, and the view it is (while it is one unchanged).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ListFilter {
    /// The facets picked and the words searched.
    #[serde(default)]
    pub(crate) filter: TaskFilter,
    /// The order; the board's when none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sort: Option<TaskSort>,
    /// The view picked: the list is titled with its name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) view: Option<String>,
}

/// The orders the Sort menu offers, the board's first.
pub(crate) const SORTS: [TaskSort; 5] = [
    TaskSort::Board,
    TaskSort::Deadline,
    TaskSort::Updated,
    TaskSort::Priority,
    TaskSort::Project,
];

/// An order's words on the Sort menu.
#[must_use]
pub(crate) fn sort_name(sort: &TaskSort) -> &str {
    match sort {
        TaskSort::Board => "Board",
        TaskSort::Deadline => "Deadline",
        TaskSort::Updated => "Last update",
        TaskSort::Priority => "Priority",
        TaskSort::Project => "Project",
        other => other.as_str(),
    }
}

impl ListFilter {
    /// The filter of `view`, titled by it.
    #[must_use]
    pub(crate) fn of_view(view: &TaskView) -> Self {
        Self {
            filter: view.filter.clone(),
            sort: view.sort.clone(),
            view: Some(view.id.clone()),
        }
    }

    /// Whether it narrows nothing and keeps the board's order: the list is the state's own.
    #[must_use]
    pub(crate) fn is_empty(&self) -> bool {
        self.filter.is_empty() && self.sorts_as_board()
    }

    /// Whether the list keeps the board's order (by section).
    #[must_use]
    pub(crate) fn sorts_as_board(&self) -> bool {
        self.sort
            .as_ref()
            .is_none_or(|sort| *sort == TaskSort::Board)
    }

    /// The facets with something picked, in the order they were picked.
    pub(crate) fn picks(&self) -> impl Iterator<Item = &FacetPick> {
        self.filter
            .facets
            .iter()
            .filter(|pick| !pick.values.is_empty())
    }

    /// How many facets narrow it (the pills row folds past two).
    #[must_use]
    pub(crate) fn count(&self) -> usize {
        self.picks().count()
    }

    /// Whether `value` of `facet` is picked.
    #[must_use]
    pub(crate) fn has(&self, facet: &Facet, value: &str) -> bool {
        self.filter
            .values(facet)
            .iter()
            .any(|picked| picked == value)
    }

    /// The filter with `value` of `facet` picked, or no longer picked; no longer a view.
    #[must_use]
    pub(crate) fn toggled(&self, facet: &Facet, value: &str) -> Self {
        let mut next = self.changed();
        match next
            .filter
            .facets
            .iter_mut()
            .find(|pick| &pick.facet == facet)
        {
            Some(pick) => {
                if pick.values.iter().any(|picked| picked == value) {
                    pick.values.retain(|picked| picked != value);
                } else {
                    pick.values.push(value.to_owned());
                }
            }
            None => next.filter.facets.push(FacetPick {
                facet: facet.clone(),
                values: vec![value.to_owned()],
            }),
        }
        next.filter.facets.retain(|pick| !pick.values.is_empty());
        next
    }

    /// The filter without `facet`; no longer a view.
    #[must_use]
    pub(crate) fn without(&self, facet: &Facet) -> Self {
        let mut next = self.changed();
        next.filter.facets.retain(|pick| &pick.facet != facet);
        next
    }

    /// No facet and no words, the order kept; no longer a view.
    #[must_use]
    pub(crate) fn cleared(&self) -> Self {
        Self {
            filter: TaskFilter::default(),
            ..self.changed()
        }
    }

    /// The filter sorted by `sort`; no longer a view unless it is the view's own order.
    #[must_use]
    pub(crate) fn sorted(&self, sort: TaskSort) -> Self {
        let sort = (sort != TaskSort::Board).then_some(sort);
        if sort == self.sort {
            return self.clone();
        }
        Self {
            sort,
            ..self.changed()
        }
    }

    /// `offer` applied: its facets in place of the same facets here, the others kept, and its
    /// words as the words searched.
    #[must_use]
    pub(crate) fn with_offer(&self, offer: &TaskFilter) -> Self {
        let mut next = self.changed();
        next.filter.facets.retain(|pick| {
            offer
                .facets
                .iter()
                .all(|offered| offered.facet != pick.facet)
        });
        next.filter.facets.extend(
            offer
                .facets
                .iter()
                .filter(|pick| !pick.values.is_empty())
                .cloned(),
        );
        offer.text.trim().clone_into(&mut next.filter.text);
        next
    }

    /// The same, no longer titled by a view.
    fn changed(&self) -> Self {
        Self {
            view: None,
            ..self.clone()
        }
    }

    /// The filter as it applies while projects are hidden or shown: hidden, a project picked
    /// before no longer narrows the list.
    #[must_use]
    pub(crate) fn shown(&self, hide_projects: bool) -> Self {
        let mut shown = self.clone();
        if hide_projects {
            shown
                .filter
                .facets
                .retain(|pick| pick.facet != Facet::Project);
        }
        shown
    }

    /// The question to the server for at most `limit` tasks.
    #[must_use]
    pub(crate) fn request(&self, limit: u32) -> TaskQueryRequest {
        TaskQueryRequest {
            filter: self.filter.clone(),
            sort: self.sort.clone(),
            limit: Some(limit),
        }
    }
}

/// A value's words: the server's (from its counts) when it gave them, else the names this app
/// knows (a project's from the state), else the value as it is.
#[must_use]
pub(crate) fn value_label(
    facet: &Facet,
    value: &str,
    counts: &[FacetCounts],
    state: Option<&State>,
) -> String {
    if let Some(known) = counts
        .iter()
        .filter(|counts| &counts.facet == facet)
        .flat_map(|counts| &counts.values)
        .find(|known| known.value == value)
    {
        return known.label.clone();
    }
    let named = |id: &str| {
        let id: i64 = id.parse().ok()?;
        let state = state?;
        match facet {
            Facet::Project => {
                lookup::project_name(state, Some(ProjectId::new(id))).map(str::to_owned)
            }
            Facet::Goal => state
                .goals
                .iter()
                .find(|goal| goal.id.get() == id)
                .map(|goal| goal.title.clone()),
            _ => None,
        }
    };
    let word = match (facet, value) {
        (Facet::State, state) => return TaskState::from(state).label().to_owned(),
        (_, "none") => match facet {
            Facet::Project => "No project",
            Facet::Deadline => "No deadline",
            Facet::Plan => "No plan",
            Facet::Hut => "No hut",
            Facet::Priority => "No priority",
            Facet::Link => "Nothing",
            _ => "None",
        },
        (Facet::Owner, "mine") => "Mine",
        (Facet::Owner, "ember") => "Ember's",
        (Facet::Deadline | Facet::Decide | Facet::Fresh, "overdue") => "Overdue",
        (Facet::Deadline | Facet::Decide | Facet::Fresh, "today") => "Today",
        (Facet::Deadline | Facet::Decide | Facet::Fresh, "week") => "This week",
        (Facet::Deadline | Facet::Decide, "month") => "This month",
        (Facet::Deadline | Facet::Decide, "later") => "Later",
        (Facet::Hard, "hard") => "Hard",
        (Facet::Hard, "soft") => "Soft",
        (Facet::Fresh, "stale") => "Stale",
        (Facet::Fresh, "stuck") => "Stuck",
        (Facet::Plan, "has") => "Has a plan",
        (Facet::Priority, "1") => "Urgent",
        (Facet::Priority, "2") => "High",
        (Facet::Priority, "3") => "Medium",
        (Facet::Priority, "4") => "Low",
        (Facet::Priority, "0") => "No priority",
        (Facet::Link, "pr") => "Pull request",
        (Facet::Link, "ticket") => "Ticket",
        (Facet::Link, "chat") => "Chat",
        (Facet::Link, "thread") => "Thread",
        _ => return named(value).unwrap_or_else(|| value.to_owned()),
    };
    word.to_owned()
}

/// A facet's pill: `State: Blocked`, `State: Blocked or Running`, `State: 3 picked`.
#[must_use]
pub(crate) fn pill_text(pick: &FacetPick, counts: &[FacetCounts], state: Option<&State>) -> String {
    let labels: Vec<String> = pick
        .values
        .iter()
        .map(|value| value_label(&pick.facet, value, counts, state))
        .collect();
    let values = if labels.len() > 3 {
        format!("{} picked", labels.len())
    } else {
        or_list(&labels)
    };
    format!("{}: {values}", pick.facet.label())
}

/// `words` joined as a sentence lists them: `a`, `a or b`, `a, b or c`.
fn or_list(words: &[String]) -> String {
    match words {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} or {last}", head.join(", ")),
    }
}

/// What a filter shows, in a sentence for the Save view sheet: `Shows tasks in Garden that are
/// blocked, due this week, with "sign-in" in them. Sorted by deadline.`
#[must_use]
pub(crate) fn describe(list: &ListFilter, counts: &[FacetCounts], state: Option<&State>) -> String {
    let mut parts: Vec<String> = Vec::new();
    for pick in list.picks() {
        let labels: Vec<String> = pick
            .values
            .iter()
            .map(|value| value_label(&pick.facet, value, counts, state))
            .collect();
        let lower: Vec<String> = labels.iter().map(|label| label.to_lowercase()).collect();
        parts.push(match pick.facet {
            Facet::Project | Facet::Area | Facet::Goal => format!("in {}", or_list(&labels)),
            Facet::State | Facet::Owner => format!("that are {}", or_list(&lower)),
            Facet::Deadline => or_list(
                &lower
                    .iter()
                    .map(|label| match label.strip_prefix("due ") {
                        Some(when) => format!("due {when}"),
                        None if label == "overdue" => label.clone(),
                        None => format!("due {label}"),
                    })
                    .collect::<Vec<_>>(),
            ),
            Facet::Decide => format!("to decide {}", or_list(&lower)),
            Facet::Hut => format!("on {}", or_list(&labels)),
            _ => format!(
                "with {} {}",
                pick.facet.label().to_lowercase(),
                or_list(&lower)
            ),
        });
    }
    let text = list.filter.text.trim();
    if !text.is_empty() {
        parts.push(format!("with “{text}” in them"));
    }
    let shows = if parts.is_empty() {
        "Shows every open task".to_owned()
    } else {
        format!("Shows tasks {}", parts.join(", "))
    };
    match list.sort.as_ref().filter(|sort| **sort != TaskSort::Board) {
        Some(sort) => format!("{shows}. Sorted by {}.", sort_name(sort).to_lowercase()),
        None => format!("{shows}."),
    }
}

/// A filter as an older version kept it: one status, owner, decide-by bucket and project.
#[derive(Debug, Default, Deserialize)]
struct Older {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    owner: Option<OwnerPick>,
    #[serde(default)]
    when: Option<When>,
    #[serde(default)]
    project: Option<ProjectPick>,
}

impl Older {
    /// The same picks as facets.
    fn facets(&self) -> TaskFilter {
        let mut filter = TaskFilter::default();
        if let Some(status) = &self.status {
            let state = match status.as_str() {
                "needs_you" => "needs_you",
                "working" => "running",
                "not_started" => "not_started",
                _ => "done",
            };
            filter = filter.with(Facet::State, &[state]);
        }
        if let Some(owner) = self.owner {
            let word = match owner {
                OwnerPick::Yours => "mine",
                OwnerPick::Assistants => "ember",
            };
            filter = filter.with(Facet::Owner, &[word]);
        }
        if let Some(when) = self.when {
            let word = match when {
                When::Today => "today",
                When::ThisWeek => "week",
                When::ThisMonth => "month",
                When::Later => "later",
            };
            filter = filter.with(Facet::Decide, &[word]);
        }
        if let Some(project) = self.project {
            let id = match project {
                ProjectPick::NoProject => "none".to_owned(),
                ProjectPick::Project(id) => id.to_string(),
            };
            filter = filter.with(Facet::Project, &[id.as_str()]);
        }
        filter
    }
}

/// The Tasks filter as the file has it: this version's, or an older one's.
#[derive(Debug, Default, Deserialize)]
struct KeptTasks {
    #[serde(flatten)]
    list: ListFilter,
    #[serde(flatten)]
    older: Older,
}

/// The filters kept on this device, one per screen.
#[derive(Debug, Default, Deserialize)]
struct Kept {
    #[serde(default)]
    tasks: KeptTasks,
}

/// The filters as they are written.
#[derive(Serialize)]
struct Writing<'a> {
    tasks: &'a ListFilter,
}

/// The Tasks list's last filter on this device: none when there is no file, or it doesn't read
/// (then it is logged, and the next pick writes a good one).
#[must_use]
pub(crate) fn load(files: Option<&AppFiles>) -> ListFilter {
    let Some(kept) = files.and_then(|files| {
        json_file::read::<Kept>(&files.filters(), "the kept filters", "showing every task")
    }) else {
        return ListFilter::default();
    };
    let KeptTasks { mut list, older } = kept.tasks;
    if list.filter.facets.is_empty() {
        list.filter.facets = older.facets().facets;
    }
    list
}

/// Keeps `filter` as the Tasks list's on this device, as write `number` of the file; a failure
/// is logged (the pick still holds for this launch). It touches the disk: call it off the UI
/// thread.
pub(crate) fn save(files: &AppFiles, filter: &ListFilter, number: u64, written: &Mutex<u64>) {
    json_file::write(
        &files.filters(),
        &Writing { tasks: filter },
        number,
        written,
        "the Tasks filter",
    );
}

#[cfg(test)]
mod tests {
    use emberhut_api::task_filter::FacetValue;
    use serde_json::json;

    use super::*;
    use crate::fixtures::state;

    #[test]
    fn a_value_toggles_in_and_out_and_an_empty_facet_goes() {
        let list = ListFilter {
            view: Some("stuck".into()),
            ..ListFilter::default()
        };
        let on = list.toggled(&Facet::State, "blocked");
        assert_eq!(on.view, None, "changed: no longer the view");
        assert!(on.has(&Facet::State, "blocked"));
        let two = on.toggled(&Facet::State, "running");
        assert_eq!(two.filter.values(&Facet::State), ["blocked", "running"]);
        let off = two
            .toggled(&Facet::State, "blocked")
            .toggled(&Facet::State, "running");
        assert!(off.filter.facets.is_empty() && off.is_empty());
        let both = on.toggled(&Facet::Owner, "mine");
        assert_eq!(both.count(), 2);
        assert_eq!(both.without(&Facet::State).count(), 1);
        assert_eq!(both.cleared().count(), 0);
    }

    #[test]
    fn a_sort_other_than_the_boards_is_a_filter_of_its_own() {
        let list = ListFilter::default().sorted(TaskSort::Deadline);
        assert!(!list.is_empty() && !list.sorts_as_board());
        assert_eq!(list.sorted(TaskSort::Board), ListFilter::default());
        let view = ListFilter {
            sort: Some(TaskSort::Deadline),
            view: Some("due-week".into()),
            ..ListFilter::default()
        };
        assert_eq!(
            view.sorted(TaskSort::Deadline),
            view,
            "its own order: still the view"
        );
        assert_eq!(
            view.request(50),
            TaskQueryRequest {
                filter: TaskFilter::default(),
                sort: Some(TaskSort::Deadline),
                limit: Some(50),
            }
        );
    }

    #[test]
    fn an_offer_takes_its_facets_place_and_its_words_are_searched() {
        let list = ListFilter::default()
            .toggled(&Facet::State, "running")
            .toggled(&Facet::Owner, "mine");
        let offer = TaskFilter {
            text: " sign-in ".into(),
            ..TaskFilter::default()
        }
        .with(Facet::State, &["blocked"]);
        let next = list.with_offer(&offer);
        assert_eq!(next.filter.values(&Facet::State), ["blocked"]);
        assert_eq!(next.filter.values(&Facet::Owner), ["mine"]);
        assert_eq!(next.filter.text, "sign-in");
    }

    #[test]
    fn a_project_pick_is_dropped_while_projects_are_hidden() {
        let list = ListFilter::default()
            .toggled(&Facet::Project, "3")
            .toggled(&Facet::Owner, "ember");
        assert_eq!(list.shown(true).count(), 1);
        assert_eq!(list.shown(false), list);
    }

    #[test]
    fn values_read_as_the_servers_words_else_the_apps() {
        let counts = [FacetCounts {
            facet: Facet::Project,
            label: "Project".into(),
            values: vec![FacetValue {
                value: "7".into(),
                label: "Garden".into(),
                count: 4,
            }],
        }];
        assert_eq!(value_label(&Facet::Project, "7", &counts, None), "Garden");
        let with_projects = state(
            json!({"projects": [{"id": 5, "name": "Website", "goal": null,
            "priority": 0, "kind": "ongoing", "deadline": null, "hard": false, "status": "active",
            "pausedUntil": null, "open": 0, "doneWeek": 0, "health": null, "next": null,
            "hoursLeft": 0.0}]}),
        );
        assert_eq!(
            value_label(&Facet::Project, "5", &[], Some(&with_projects)),
            "Website"
        );
        assert_eq!(value_label(&Facet::State, "blocked", &[], None), "Blocked");
        assert_eq!(
            value_label(&Facet::Deadline, "week", &[], None),
            "This week"
        );
        assert_eq!(value_label(&Facet::Hut, "pc", &[], None), "pc");
        let pick = FacetPick {
            facet: Facet::State,
            values: vec!["blocked".into(), "running".into()],
        };
        assert_eq!(pill_text(&pick, &[], None), "State: Blocked or Running");
    }

    #[test]
    fn a_filter_reads_as_a_sentence() {
        let list = ListFilter {
            filter: TaskFilter {
                text: "sign-in".into(),
                ..TaskFilter::default()
            }
            .with(Facet::State, &["blocked"])
            .with(Facet::Deadline, &["week"]),
            sort: Some(TaskSort::Deadline),
            view: None,
        };
        assert_eq!(
            describe(&list, &[], None),
            "Shows tasks that are blocked, due this week, with “sign-in” in them. Sorted by deadline."
        );
        let overdue = ListFilter::default()
            .toggled(&Facet::Deadline, "overdue")
            .toggled(&Facet::Deadline, "today");
        assert_eq!(
            describe(&overdue, &[], None),
            "Shows tasks overdue or due today."
        );
        assert_eq!(
            describe(&ListFilter::default(), &[], None),
            "Shows every open task."
        );
    }

    #[test]
    fn the_filter_is_kept_on_the_device() {
        let dir = tempfile::tempdir().unwrap();
        let files = AppFiles::in_dir(&dir.path().join("app"));
        assert!(load(Some(&files)).is_empty(), "nothing kept yet");
        let list = ListFilter {
            sort: Some(TaskSort::Priority),
            view: Some("mine".into()),
            ..ListFilter::default()
        }
        .toggled(&Facet::Hut, "pc");
        save(&files, &list, 1, &Mutex::new(0));
        assert_eq!(load(Some(&files)), list);
        std::fs::write(files.filters(), "not json").unwrap();
        assert!(
            load(Some(&files)).is_empty(),
            "a file that doesn't read is no filter"
        );
        assert!(load(None).is_empty());
    }

    #[test]
    fn an_older_versions_filter_reads_as_facets() {
        let dir = tempfile::tempdir().unwrap();
        let files = AppFiles::in_dir(&dir.path().join("app"));
        std::fs::create_dir_all(files.filters().parent().unwrap()).unwrap();
        std::fs::write(
            files.filters(),
            r#"{"tasks": {"status": "working", "owner": "assistants", "when": "this_week",
                "project": {"project": 3}}}"#,
        )
        .unwrap();
        let list = load(Some(&files));
        assert_eq!(list.filter.values(&Facet::State), ["running"]);
        assert_eq!(list.filter.values(&Facet::Owner), ["ember"]);
        assert_eq!(list.filter.values(&Facet::Decide), ["week"]);
        assert_eq!(list.filter.values(&Facet::Project), ["3"]);
    }

    const TODAY: Date = jiff::civil::date(2026, 11, 25);

    #[test]
    fn a_day_falls_in_its_bucket() {
        assert_eq!(When::of(&Day::new("2027-01-30"), TODAY), When::Later);
        assert_eq!(When::of(&Day::new("2026-11-20"), TODAY), When::Today);
        assert_eq!(When::of(&Day::new("2026-12-10"), TODAY), When::ThisMonth);
        assert_eq!(When::of(&Day::new("2026-11-27"), TODAY), When::ThisWeek);
    }
}
