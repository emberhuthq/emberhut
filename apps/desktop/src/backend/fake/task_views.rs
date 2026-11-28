//! The fake's answers about the Tasks list's filters and views: the filtered list with its
//! counts and typed words read as a filter, queued per route, with a plain default once a
//! queue is empty; a view saved, changed or dropped goes through.

use std::collections::VecDeque;
use std::sync::{Mutex, PoisonError};

use emberhut_api::task_filter::{
    NewTaskView, ParseSource, ParsedFilter, TaskFilter, TaskQueryAnswer, TaskView, TaskViewPatch,
};

use crate::backend::Error;

/// The queued answers.
#[derive(Debug, Default)]
pub(crate) struct TaskViewReplies {
    queries: Mutex<VecDeque<Result<TaskQueryAnswer, Error>>>,
    parses: Mutex<VecDeque<Result<ParsedFilter, Error>>>,
}

fn push<T>(queue: &Mutex<VecDeque<T>>, reply: T) {
    queue
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push_back(reply);
}

fn pop<T>(queue: &Mutex<VecDeque<T>>) -> Option<T> {
    queue
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .pop_front()
}

/// A view as the server would keep `name`, `filter` and `pinned` under `id`.
pub(crate) fn view(id: &str, name: &str, filter: TaskFilter, pinned: bool) -> TaskView {
    TaskView {
        id: id.to_owned(),
        name: name.to_owned(),
        builtin: false,
        pinned,
        position: 0,
        filter,
        sort: None,
        count: 0,
        updated: None,
    }
}

impl TaskViewReplies {
    /// Queues the answer to the next filtered list asked for (by default: no task).
    pub(crate) fn push_query(&self, reply: Result<TaskQueryAnswer, Error>) {
        push(&self.queries, reply);
    }

    /// Queues the answer to the next words read (by default: no chip, every word kept).
    pub(crate) fn push_parse(&self, reply: Result<ParsedFilter, Error>) {
        push(&self.parses, reply);
    }

    pub(super) fn query(&self) -> Result<TaskQueryAnswer, Error> {
        pop(&self.queries).unwrap_or_else(|| {
            Ok(TaskQueryAnswer {
                tasks: Vec::new(),
                total: 0,
                facets: Vec::new(),
            })
        })
    }

    pub(super) fn parse(&self, text: &str) -> Result<ParsedFilter, Error> {
        pop(&self.parses).unwrap_or_else(|| {
            Ok(ParsedFilter {
                filter: TaskFilter {
                    text: text.to_owned(),
                    facets: Vec::new(),
                },
                chips: Vec::new(),
                rest: text.to_owned(),
                source: ParseSource::Keywords,
                unsure: Vec::new(),
            })
        })
    }
}

/// View `new` as the server keeps it: view 1.
pub(super) fn saved(new: &NewTaskView) -> TaskView {
    TaskView {
        sort: new.sort.clone(),
        ..view("1", &new.name, new.filter.clone(), new.pinned)
    }
}

/// Saved view `id` as `patch` leaves it.
pub(super) fn changed(id: i64, patch: &TaskViewPatch) -> TaskView {
    view(
        &id.to_string(),
        patch.name.as_deref().unwrap_or("View"),
        patch.filter.clone().unwrap_or_default(),
        patch.pinned.unwrap_or(true),
    )
}
