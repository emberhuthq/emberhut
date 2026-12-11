//! The Tasks list's filters and views: a filter's tasks with each value's count, typed words
//! read as a filter, and the saved views kept on the server for every device.

use opensecond_api::error::OkReply;
use opensecond_api::paths;
use opensecond_api::task_filter::{
    NewTaskView, ParseRequest, ParsedFilter, TaskQueryAnswer, TaskQueryRequest, TaskView,
    TaskViewPatch, TaskViews,
};

use crate::exchange;
use crate::{Client, Error};

impl Client {
    /// The tasks `request`'s filter keeps, sorted, with each value's count
    /// (`POST /api/tasks/query`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] with the server's reason; [`Error::SignInRequired`], the transport's
    /// and decoding errors.
    pub fn query_tasks(&self, request: &TaskQueryRequest) -> Result<TaskQueryAnswer, Error> {
        exchange::json(self.post(paths::TASKS_QUERY, request)?)
    }

    /// `text` read as a filter to offer (`POST /api/tasks/parse`): by known words alone when
    /// `quick`, else by the assistant's model when it answers in time.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for text over 500 characters; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn parse_filter(&self, text: &str, quick: bool) -> Result<ParsedFilter, Error> {
        let request = ParseRequest {
            text: text.to_owned(),
            quick,
        };
        exchange::json(self.post(paths::TASKS_PARSE, &request)?)
    }

    /// The built-in and saved views with their counts (`GET /api/task-views`).
    ///
    /// # Errors
    ///
    /// [`Error::SignInRequired`], [`Error::Status`], the transport's and decoding errors.
    pub fn task_views(&self) -> Result<TaskViews, Error> {
        exchange::json(self.get(paths::TASK_VIEWS, "")?)
    }

    /// Saves a view (`POST /api/task-views`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for a blank or long name; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn save_task_view(&self, view: &NewTaskView) -> Result<TaskView, Error> {
        exchange::json(self.post(paths::TASK_VIEWS, view)?)
    }

    /// Changes saved view `id` (`PATCH /api/task-views/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 404 for no such view, 400 for a blank name;
    /// [`Error::SignInRequired`], the transport's and decoding errors.
    pub fn change_task_view(&self, id: i64, patch: &TaskViewPatch) -> Result<TaskView, Error> {
        exchange::json(self.patch(&paths::task_view(id), patch)?)
    }

    /// Drops saved view `id` (`DELETE /api/task-views/{id}`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 404 for no such view; [`Error::SignInRequired`], the transport's and
    /// decoding errors.
    pub fn drop_task_view(&self, id: i64) -> Result<(), Error> {
        let _: OkReply = exchange::json(self.delete(&paths::task_view(id))?)?;
        Ok(())
    }
}
