//! The Tasks list's filter against the backend: the list it keeps with each value's count,
//! typed words read as a filter to offer, and the views picked, saved, renamed, pinned and
//! dropped (the server keeps them; the next state brings them to every device).

use std::sync::Arc;
use std::time::Duration;

use emberhut_api::task_filter::{NewTaskView, TaskSort, TaskViewPatch};
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use super::filter::ListFilter;
use super::search::Ticket;
use super::views::{self, LIST_LIMIT, ViewSheet};
use super::{Store, reason, update_or_log};

impl Store {
    /// Asks the server for the list the filter keeps and its counts; the answer to the latest
    /// question is kept.
    pub(crate) fn ask_task_query(&mut self, cx: &mut Context<'_, Self>) {
        let ticket = self.tasks.query.ask();
        let request = self.task_filter().request(LIST_LIMIT);
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let answer = cx
                .background_spawn(async move { backend.query_tasks(&request) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                if let Err(error) = &answer {
                    log::debug!("the filtered tasks didn't come: {error}");
                }
                store
                    .tasks
                    .query
                    .finish(ticket, answer.map_err(|error| reason(&error)));
                cx.notify();
            });
        })
        .detach();
    }

    /// The filter's counts are wanted (its menu opened): asked if they never were.
    pub(crate) fn want_task_counts(&mut self, cx: &mut Context<'_, Self>) {
        if !self.tasks.query.was_asked() {
            self.ask_task_query(cx);
        }
    }

    /// The user picked view `id` (none: All): its filter and order apply, titled by it.
    pub(crate) fn pick_task_view(&mut self, id: Option<&str>, cx: &mut Context<'_, Self>) {
        let next = match id {
            None => ListFilter::default(),
            Some(id) => {
                let Some(view) = self.state.as_ref().and_then(|state| views::find(state, id))
                else {
                    return;
                };
                ListFilter::of_view(view)
            }
        };
        self.set_task_filter(next, cx);
    }

    /// The user toggled `value` of `facet` in the filter.
    pub(crate) fn toggle_task_facet(
        &mut self,
        facet: &emberhut_api::task_filter::Facet,
        value: &str,
        cx: &mut Context<'_, Self>,
    ) {
        let next = self.tasks.filter.toggled(facet, value);
        self.set_task_filter(next, cx);
    }

    /// The user picked the list's order.
    pub(crate) fn sort_tasks(&mut self, sort: TaskSort, cx: &mut Context<'_, Self>) {
        let next = self.tasks.filter.sorted(sort);
        self.set_task_filter(next, cx);
    }

    /// Reads the words with `ticket` after `pause` (the typing's), if they are still the
    /// latest: by known words at once, and by the ember's model, whose reading replaces it.
    pub(super) fn ask_parse(ticket: Ticket, pause: Duration, cx: &mut Context<'_, Self>) {
        cx.spawn(async move |this, cx| {
            if !pause.is_zero() {
                cx.background_executor().timer(pause).await;
            }
            update_or_log(&this, cx, |store, cx| {
                let words = store.tasks.parse.words(ticket).map(str::to_owned);
                if let Some(words) = words {
                    store.read_words(ticket, &words, cx);
                }
            });
        })
        .detach();
    }

    /// Reads `words` (asked with `ticket`) by known words and by the ember's model, side by
    /// side: the model's reading replaces the quick one when it comes.
    fn read_words(&mut self, ticket: Ticket, words: &str, cx: &mut Context<'_, Self>) {
        for quick in [true, false] {
            let (backend, words) = (Arc::clone(&self.backend), words.to_owned());
            cx.spawn(async move |this, cx| {
                let read = cx
                    .background_spawn(async move { backend.parse_filter(&words, quick) })
                    .await;
                update_or_log(&this, cx, |store, cx| {
                    let read = read.map_err(|error| reason(&error));
                    if store.tasks.parse.finish(ticket, quick, read) {
                        store.ask_offer_count(cx);
                    }
                    cx.notify();
                });
            })
            .detach();
        }
    }

    /// Asks how many tasks the offer keeps, applied to the filter as it is.
    fn ask_offer_count(&mut self, cx: &mut Context<'_, Self>) {
        let Some(offer) = self.tasks.parse.offer() else {
            return;
        };
        let request = self.task_filter().with_offer(&offer.filter()).request(1);
        let ticket = self.tasks.parse.ask_count();
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let answer = cx
                .background_spawn(async move { backend.query_tasks(&request) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                if let Ok(answer) = answer {
                    store.tasks.parse.finish_count(ticket, answer.total);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// Apply: the offer becomes the filter. Whether there was one (then the view empties the
    /// search field).
    pub(crate) fn apply_task_offer(&mut self, cx: &mut Context<'_, Self>) -> bool {
        let Some(offer) = self.tasks.parse.offer() else {
            return false;
        };
        let next = self.tasks.filter.with_offer(&offer.filter());
        self.tasks.parse.dismiss();
        self.set_task_filter(next, cx);
        true
    }

    /// Search the words: the offer is put aside, the words stay a search.
    pub(crate) fn dismiss_task_offer(&mut self, cx: &mut Context<'_, Self>) {
        self.tasks.parse.dismiss();
        cx.notify();
    }

    /// The user took chip `index` off the offer: counted again.
    pub(crate) fn remove_offer_chip(&mut self, index: usize, cx: &mut Context<'_, Self>) {
        if self.tasks.parse.remove_chip(index) {
            self.ask_offer_count(cx);
        }
        cx.notify();
    }

    /// Opens the Save view (or Rename) sheet, or closes it.
    pub(crate) fn open_view_sheet(&mut self, sheet: Option<ViewSheet>, cx: &mut Context<'_, Self>) {
        self.tasks.sheet = sheet;
        cx.notify();
    }

    /// Saves the filter as a view called `name` (pinned or not): once kept, the list is that
    /// view. A blank name saves nothing (`false`).
    pub(crate) fn save_task_view(
        &mut self,
        name: &str,
        pinned: bool,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let name = name.trim();
        if name.is_empty() {
            return false;
        }
        let list = self.task_filter();
        let view = NewTaskView {
            name: name.to_owned(),
            filter: list.filter.clone(),
            sort: list.sort.clone(),
            pinned,
        };
        self.tasks.sheet = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let saved = cx
                .background_spawn(async move { backend.save_task_view(&view) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| match saved {
                Ok(view) => {
                    let next = ListFilter {
                        view: Some(view.id),
                        ..store.tasks.filter.clone()
                    };
                    store.set_task_filter(next, cx);
                }
                Err(error) => {
                    log::warn!("a view wasn't saved: {error}");
                    store.show_notice(format!("View not saved: {}", reason(&error)), cx);
                }
            });
        })
        .detach();
        cx.notify();
        true
    }

    /// Renames saved view `id` to `name`; a blank name changes nothing (`false`).
    pub(crate) fn rename_task_view(
        &mut self,
        id: &str,
        name: &str,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let name = name.trim();
        if name.is_empty() {
            return false;
        }
        self.tasks.sheet = None;
        let patch = TaskViewPatch {
            name: Some(name.to_owned()),
            ..TaskViewPatch::default()
        };
        self.change_view(id, patch, "View not renamed", cx);
        true
    }

    /// Pins saved view `id` among the views, or unpins it.
    pub(crate) fn pin_task_view(&mut self, id: &str, pinned: bool, cx: &mut Context<'_, Self>) {
        let patch = TaskViewPatch {
            pinned: Some(pinned),
            ..TaskViewPatch::default()
        };
        let failure = if pinned {
            "View not pinned"
        } else {
            "View not unpinned"
        };
        self.change_view(id, patch, failure, cx);
    }

    /// Sends `patch` for saved view `id`; a refusal shows as a note starting `failure`.
    fn change_view(
        &mut self,
        id: &str,
        patch: TaskViewPatch,
        failure: &'static str,
        cx: &mut Context<'_, Self>,
    ) {
        let Ok(number) = id.parse::<i64>() else {
            return;
        };
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let changed = cx
                .background_spawn(async move { backend.change_task_view(number, &patch) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                if let Err(error) = changed {
                    log::warn!("view {number} wasn't changed: {error}");
                    store.show_notice(format!("{failure}: {}", reason(&error)), cx);
                }
            });
        })
        .detach();
        cx.notify();
    }

    /// Drops saved view `id`; the list keeps its filter, no longer titled by it.
    pub(crate) fn drop_task_view(&mut self, id: &str, cx: &mut Context<'_, Self>) {
        let Ok(number) = id.parse::<i64>() else {
            return;
        };
        if self.tasks.filter.view.as_deref() == Some(id) {
            let next = ListFilter {
                view: None,
                ..self.tasks.filter.clone()
            };
            self.set_task_filter(next, cx);
        }
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let dropped = cx
                .background_spawn(async move { backend.drop_task_view(number) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                if let Err(error) = dropped {
                    log::warn!("view {number} wasn't deleted: {error}");
                    store.show_notice(format!("View not deleted: {}", reason(&error)), cx);
                }
            });
        })
        .detach();
        cx.notify();
    }
}
