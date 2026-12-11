//! Filters, smart views and saved views over the Tasks list.
//!
//! - `POST /api/tasks/query` ([`TaskQueryRequest`] → [`TaskQueryAnswer`]): the tasks a filter
//!   keeps, sorted, with each filter value's count (as the chips show it).
//! - `POST /api/tasks/parse` ([`ParseRequest`] → [`ParsedFilter`]): plain words ("website blocked
//!   this week") read as a filter the person can see and change before it applies.
//! - `/api/task-views` ([`TaskViews`], [`NewTaskView`], [`TaskViewPatch`]): the built-in smart
//!   views and the person's saved ones, kept by the server so every device has them.
//!
//! A filter is a list of facets, each with the values picked: a task is kept when, for every
//! facet, it has one of that facet's values (values of one facet are "or", facets are "and").
//! Values are words, so a client can draw a chip for a value it doesn't know.

use serde::{Deserialize, Serialize};

use crate::open_enum::open_enum;
use crate::tasks::Issue;
use crate::time::Timestamp;

open_enum! {
    /// Where a task stands, by what is actually happening on it. Every task is in exactly one:
    /// the first of these that is true, in this order.
    pub enum TaskState {
        /// Put away for good.
        Archived = "archived",
        /// Finished.
        Done = "done",
        /// Waits on the person: an ask or something only they can do.
        NeedsYou = "needs_you",
        /// Its plan is stuck on a blocked step.
        Blocked = "blocked",
        /// A run is going on it (or queued).
        Running = "running",
        /// It waits on something else: a watch, a check-in, another task, a later day.
        WaitingOthers = "waiting_others",
        /// Open, and nothing has run on it yet.
        NotStarted = "not_started",
        /// Open, it has run before, and nothing runs now.
        Idle = "idle",
    }
}

impl TaskState {
    /// Every state, in the Tasks list's order (the order its sections show in).
    pub const LIST_ORDER: [Self; 8] = [
        Self::NeedsYou,
        Self::Blocked,
        Self::Running,
        Self::WaitingOthers,
        Self::Idle,
        Self::NotStarted,
        Self::Done,
        Self::Archived,
    ];

    /// Whether a task in it is still open.
    #[must_use]
    pub fn is_open(&self) -> bool {
        !matches!(self, Self::Done | Self::Archived)
    }

    /// Its name, as a section or a chip shows it.
    #[must_use]
    pub fn label(&self) -> &str {
        match self {
            Self::Archived => "Archived",
            Self::Done => "Done",
            Self::NeedsYou => "Needs you",
            Self::Blocked => "Blocked",
            Self::Running => "Running",
            Self::WaitingOthers => "Waiting on others",
            Self::NotStarted => "Not started",
            Self::Idle => "Idle",
            Self::Other(word) => word,
        }
    }
}

open_enum! {
    /// One way to narrow the list; a chip each.
    pub enum Facet {
        /// [`TaskState`] words.
        State = "state",
        /// A project's id, or `none`.
        Project = "project",
        /// An area's id, or `none`.
        Area = "area",
        /// `mine` (the person's own) or `ember` (the assistant's).
        Owner = "owner",
        /// When it is due: `overdue`, `today`, `week` (the next 6 days), `month` (the 30 after
        /// today), `later`, `none`. Its own deadline, else its project's.
        Deadline = "deadline",
        /// Whose deadline it is: `hard` (someone else's) or `soft` (its own). Tasks with no
        /// deadline match neither.
        Hard = "hard",
        /// When an ask has to be decided: `today` (late too), `week`, `month`, `later`.
        Decide = "decide",
        /// A goal's id, or `none`.
        Goal = "goal",
        /// The hut (machine) its run goes on or last went on, or `none`.
        Hut = "hut",
        /// How fresh it is: `today` (moved today), `week` (in the last 7 days), `quiet:N` (open,
        /// nothing moved for N hours or more), `stale` (open with no live run), `stuck` (blocked,
        /// or a live run quiet for 6 hours or more).
        Fresh = "fresh",
        /// `has` (it has a plan) or `none`.
        Plan = "plan",
        /// `S`, `M`, `L`, `XL`, or `none`.
        Size = "size",
        /// `1` urgent, `2` high, `3` medium, `4` low, `0` none.
        Priority = "priority",
        /// What it is linked to: `pr`, `ticket`, `chat`, `thread`, or `none`.
        Link = "link",
    }
}

impl Facet {
    /// Every facet, in the filter bar's order.
    pub const ALL: [Self; 14] = [
        Self::State,
        Self::Project,
        Self::Area,
        Self::Owner,
        Self::Deadline,
        Self::Hard,
        Self::Decide,
        Self::Goal,
        Self::Hut,
        Self::Fresh,
        Self::Plan,
        Self::Size,
        Self::Priority,
        Self::Link,
    ];

    /// Its name on the filter bar.
    #[must_use]
    pub fn label(&self) -> &str {
        match self {
            Self::State => "State",
            Self::Project => "Project",
            Self::Area => "Area",
            Self::Owner => "Owner",
            Self::Deadline => "Deadline",
            Self::Hard => "Deadline kind",
            Self::Decide => "Decide by",
            Self::Goal => "Goal",
            Self::Hut => "Hut",
            Self::Fresh => "Freshness",
            Self::Plan => "Plan",
            Self::Size => "Size",
            Self::Priority => "Priority",
            Self::Link => "Linked to",
            Self::Other(word) => word,
        }
    }
}

/// One facet's picked values.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct FacetPick {
    /// The facet.
    pub facet: Facet,
    /// Its values; a task with any one of them matches.
    pub values: Vec<String>,
}

/// A filter over the Tasks list. Empty keeps every open task.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskFilter {
    /// A task's key, or words its title or description has (every one of them).
    #[serde(default)]
    pub text: String,
    /// The facets picked, in the order their chips show.
    #[serde(default)]
    pub facets: Vec<FacetPick>,
}

impl TaskFilter {
    /// The values picked for `facet`; empty when it isn't picked.
    #[must_use]
    pub fn values(&self, facet: &Facet) -> &[String] {
        self.facets
            .iter()
            .find(|p| &p.facet == facet)
            .map_or(&[], |p| p.values.as_slice())
    }

    /// The filter with `facet` set to `values` (left out when they are empty).
    #[must_use]
    pub fn with(mut self, facet: Facet, values: &[&str]) -> Self {
        self.facets.retain(|p| p.facet != facet);
        if !values.is_empty() {
            self.facets.push(FacetPick {
                facet,
                values: values.iter().map(|v| (*v).to_owned()).collect(),
            });
        }
        self
    }

    /// Whether it narrows nothing.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty() && self.facets.iter().all(|p| p.values.is_empty())
    }
}

open_enum! {
    /// How the list is sorted.
    pub enum TaskSort {
        /// The Tasks list's own order: by section, then as OpenSecond ranks the work.
        Board = "board",
        /// Soonest deadline first; no deadline last.
        Deadline = "deadline",
        /// Last moved first.
        Updated = "updated",
        /// Urgent first; no priority last.
        Priority = "priority",
        /// By project, in the projects' order; no project last.
        Project = "project",
    }
}

/// `POST /api/tasks/query`'s body.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct TaskQueryRequest {
    /// The filter.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub filter: TaskFilter,
    /// The order; the board's when none.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub sort: Option<TaskSort>,
    /// At most this many tasks (the default 200, at most 500). Counts are over every match.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub limit: Option<u32>,
}

/// One value of a facet, as its chip shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct FacetValue {
    /// The value, as a filter carries it.
    pub value: String,
    /// Its words: a project's name, "Overdue".
    pub label: String,
    /// How many tasks the filter would keep with this value picked in place of the facet's
    /// current picks (the other facets as they are).
    pub count: u32,
}

/// A facet's values with their counts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct FacetCounts {
    /// The facet.
    pub facet: Facet,
    /// Its name on the filter bar.
    pub label: String,
    /// Its values, in the order the menu lists them; a value no task has is left out, unless it
    /// is picked.
    pub values: Vec<FacetValue>,
}

/// `POST /api/tasks/query`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskQueryAnswer {
    /// The tasks kept, sorted, at most the limit; each carries its `section`.
    pub tasks: Vec<Issue>,
    /// How many the filter keeps in all.
    pub total: u32,
    /// Each facet's values and counts.
    pub facets: Vec<FacetCounts>,
}

/// What waits on the person, counted once by the server, so every count of it agrees.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NeedsCount {
    /// The number shown everywhere: the asks to decide within a month, and the approvals.
    pub total: u32,
    /// Of those, asks on tasks (subtasks included).
    pub tasks: u32,
    /// Of `tasks`, asks on subtasks: the Tasks list shows them inside their parent task, so
    /// its Needs you section counts `tasks - subtasks`.
    #[serde(default)]
    pub subtasks: u32,
    /// Of those, asks from sessions that have no task.
    pub sessions: u32,
    /// Of those, approval requests.
    pub approvals: u32,
    /// Asks left out of `total`: to decide later than a month from now, or in a paused project
    /// (the Needs you page folds them as Later).
    pub later: u32,
}

open_enum! {
    /// How a plain-words filter was read.
    pub enum ParseSource {
        /// By the assistant's model.
        Model = "model",
        /// By matching known words only (no model, or it didn't answer).
        Keywords = "keywords",
    }
}

/// `POST /api/tasks/parse`'s body.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ParseRequest {
    /// What the person typed: "website blocked this week".
    #[cfg_attr(feature = "validate", garde(length(chars, max = 500)))]
    pub text: String,
    /// Known words only, at once: a client shows this while the model reads the words.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub quick: bool,
}

/// One chip a parse proposes, with the words it was read from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ParsedChip {
    /// The facet.
    pub facet: Facet,
    /// Its values ("this week": `overdue`, `today`, `week`).
    pub values: Vec<String>,
    /// The chip's words: "Website", "Blocked", "Due this week".
    pub label: String,
    /// The words it was read from, as typed.
    pub from: String,
}

/// `POST /api/tasks/parse`'s answer: a filter to offer, never applied on its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ParsedFilter {
    /// The filter the words make: the chips, and the words left over as `text`.
    pub filter: TaskFilter,
    /// The chips, in the order the words came.
    pub chips: Vec<ParsedChip>,
    /// The words no chip took: searched as words of a title.
    pub rest: String,
    /// How it was read.
    pub source: ParseSource,
    /// Words that could mean more than one thing, left as words rather than guessed:
    /// "garden (a project and a goal)".
    #[serde(default)]
    pub unsure: Vec<String>,
}

/// A view: a filter and an order with a name, built in or the person's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskView {
    /// `needs-today`, `running`, `stuck`, `due-week`, `mine`, `done-recent` for the built-in
    /// ones; the saved ones' own number, as text.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Built in (it can't be renamed or deleted).
    pub builtin: bool,
    /// Shown at the top of Tasks.
    pub pinned: bool,
    /// Its place among the pinned ones, lowest first.
    pub position: i32,
    /// Its filter.
    pub filter: TaskFilter,
    /// Its order; the board's when none.
    pub sort: Option<TaskSort>,
    /// How many tasks it keeps now.
    pub count: u32,
    /// When it was last changed (saved views).
    #[serde(default)]
    pub updated: Option<Timestamp>,
}

/// `GET /api/task-views`'s answer: the built-in views, then the saved ones by place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskViews {
    /// Every view.
    pub views: Vec<TaskView>,
}

/// `POST /api/task-views`'s body: a filter saved under a name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct NewTaskView {
    /// Its name.
    #[cfg_attr(feature = "validate", garde(length(chars, min = 1, max = 80)))]
    pub name: String,
    /// Its filter.
    #[cfg_attr(feature = "validate", garde(skip))]
    pub filter: TaskFilter,
    /// Its order.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub sort: Option<TaskSort>,
    /// Pinned to the top of Tasks.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub pinned: bool,
}

/// `PATCH /api/task-views/{id}`'s body: what changes; the rest stays.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct TaskViewPatch {
    /// A new name.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(inner(length(chars, min = 1, max = 80))))]
    pub name: Option<String>,
    /// A new filter.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub filter: Option<TaskFilter>,
    /// A new order.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub sort: Option<TaskSort>,
    /// Pinned or not.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub pinned: Option<bool>,
    /// A new place among the pinned ones.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub position: Option<i32>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_filter_reads_and_writes_as_facets_with_values() {
        let filter = TaskFilter::default()
            .with(Facet::State, &["blocked"])
            .with(Facet::Deadline, &["overdue", "today", "week"]);
        let json = serde_json::to_value(&filter).expect("a filter writes");
        assert_eq!(
            json,
            serde_json::json!({
                "text": "",
                "facets": [
                    {"facet": "state", "values": ["blocked"]},
                    {"facet": "deadline", "values": ["overdue", "today", "week"]},
                ],
            })
        );
        let back: TaskFilter = serde_json::from_value(json).expect("and reads back");
        assert_eq!(back, filter);
        assert_eq!(back.values(&Facet::State), ["blocked"]);
        assert_eq!(back.values(&Facet::Hut), [] as [String; 0]);
    }

    #[test]
    fn an_unknown_facet_or_state_survives_a_round_trip() {
        let filter: TaskFilter = serde_json::from_value(serde_json::json!({
            "facets": [{"facet": "mood", "values": ["calm"]}],
        }))
        .expect("a newer server's facet reads");
        assert_eq!(filter.facets[0].facet, Facet::Other("mood".to_owned()));
        assert_eq!(TaskState::from("sleeping").label(), "sleeping");
        assert!(filter.text.is_empty() && !filter.is_empty());
    }

    #[test]
    fn needs_count_is_camel_case() {
        let needs = NeedsCount {
            total: 51,
            tasks: 43,
            subtasks: 7,
            sessions: 2,
            approvals: 6,
            later: 8,
        };
        let json = serde_json::to_value(needs).expect("writes");
        assert_eq!(json["total"], 51);
        assert_eq!(json["later"], 8);
    }
}
