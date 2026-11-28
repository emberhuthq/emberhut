//! The Tasks list's views and the server's side of its filter, without GPUI: the views in the
//! order the Views section lists them, the filtered list with each value's count (asked again
//! as the filter and the tasks change, the answer to the latest question kept), and the offer
//! typed words make (read at once by known words, then by the ember's model, which replaces it
//! when it comes; never applied without a click).

use emberhut_api::state::State;
use emberhut_api::task_filter::{
    Facet, FacetPick, ParseSource, ParsedChip, ParsedFilter, TaskFilter, TaskQueryRequest,
    TaskState, TaskView,
};
use emberhut_api::task_search::TaskQuery;

use super::filter::ListFilter;
use super::search::Ticket;

/// The built-in views, in the order the Views section lists them.
pub(crate) const BUILT_IN: [&str; 6] = [
    "needs-today",
    "stuck",
    "running",
    "due-week",
    "mine",
    "done-recent",
];

/// The sheet over the Tasks list for a view.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ViewSheet {
    /// Save the filter as a new view.
    Save,
    /// Rename saved view `id`.
    Rename(String),
}

/// How many tasks the filtered list asks for.
pub(crate) const LIST_LIMIT: u32 = 200;

/// The views the Views section lists, after All: the built-in ones in [`BUILT_IN`]'s order
/// (one it doesn't know after them), then the saved ones pinned, by their place.
#[must_use]
pub(crate) fn listed(state: &State) -> Vec<&TaskView> {
    let rank = |view: &TaskView| BUILT_IN.iter().position(|id| *id == view.id);
    let mut built_in: Vec<&TaskView> = state.task_views.iter().filter(|v| v.builtin).collect();
    built_in.sort_by_key(|view| rank(view).unwrap_or(BUILT_IN.len()));
    let mut pinned: Vec<&TaskView> = state
        .task_views
        .iter()
        .filter(|view| !view.builtin && view.pinned)
        .collect();
    pinned.sort_by_key(|view| view.position);
    built_in.into_iter().chain(pinned).collect()
}

/// The saved views that aren't pinned, by name: the title's menu offers them.
#[must_use]
pub(crate) fn unpinned(state: &State) -> Vec<&TaskView> {
    let mut views: Vec<&TaskView> = state
        .task_views
        .iter()
        .filter(|view| !view.builtin && !view.pinned)
        .collect();
    views.sort_by_key(|view| view.name.to_lowercase());
    views
}

/// View `id` in `state`.
#[must_use]
pub(crate) fn find<'a>(state: &'a State, id: &str) -> Option<&'a TaskView> {
    state.task_views.iter().find(|view| view.id == id)
}

/// A saved view's number, as the server's routes take it (a built-in view has none).
#[must_use]
pub(crate) fn saved_id(view: &TaskView) -> Option<i64> {
    if view.builtin {
        None
    } else {
        view.id.parse().ok()
    }
}

/// One question to the server whose newest answer is kept: asked again, what came stays until
/// the new answer does, and an answer to an older question is dropped.
#[derive(Debug)]
pub(crate) struct Asked<T> {
    ticket: Ticket,
    waiting: bool,
    answer: Option<Result<T, String>>,
}

impl<T> Default for Asked<T> {
    fn default() -> Self {
        Self {
            ticket: 0,
            waiting: false,
            answer: None,
        }
    }
}

impl<T> Asked<T> {
    /// Asks anew; the ticket to answer with.
    pub(crate) fn ask(&mut self) -> Ticket {
        self.ticket += 1;
        self.waiting = true;
        self.ticket
    }

    /// Whether `ticket` is the latest question.
    #[must_use]
    pub(crate) fn is_current(&self, ticket: Ticket) -> bool {
        self.waiting && ticket == self.ticket
    }

    /// The answer to `ticket` came: kept when it is the latest question's.
    pub(crate) fn finish(&mut self, ticket: Ticket, answer: Result<T, String>) -> bool {
        if !self.is_current(ticket) {
            return false;
        }
        self.waiting = false;
        self.answer = Some(answer);
        true
    }

    /// Whether a question is on its way.
    #[must_use]
    pub(crate) fn is_waiting(&self) -> bool {
        self.waiting
    }

    /// Whether it was ever asked (and not forgotten since).
    #[must_use]
    pub(crate) fn was_asked(&self) -> bool {
        self.waiting || self.answer.is_some()
    }

    /// The newest answer that came.
    #[must_use]
    pub(crate) fn answer(&self) -> Option<&T> {
        self.answer.as_ref().and_then(|answer| answer.as_ref().ok())
    }

    /// Why the newest question failed, worded for the user.
    #[must_use]
    pub(crate) fn failure(&self) -> Option<&str> {
        self.answer
            .as_ref()
            .and_then(|answer| answer.as_ref().err())
            .map(String::as_str)
    }
}

/// How a search or the archived list is asked: by words alone over every task, or (a facet
/// picked) through the filter, so it keeps to the facets.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Lookup {
    /// `GET /api/tasks`.
    Find(TaskQuery),
    /// `POST /api/tasks/query`.
    Query(TaskQueryRequest),
}

impl Lookup {
    /// A search for `text`, at most `limit` tasks, within `list`'s facets.
    #[must_use]
    pub(crate) fn search(list: &ListFilter, text: &str, limit: u32) -> Self {
        if list.count() == 0 {
            return Self::Find(TaskQuery {
                limit: Some(limit),
                ..TaskQuery::search(text)
            });
        }
        Self::Query(TaskQueryRequest {
            filter: TaskFilter {
                text: text.to_owned(),
                facets: list.picks().cloned().collect(),
            },
            sort: list.sort.clone(),
            limit: Some(limit),
        })
    }

    /// The archived tasks within `list`'s facets (but its states: they are all archived), at
    /// most `limit`.
    #[must_use]
    pub(crate) fn archived(list: &ListFilter, limit: u32) -> Self {
        let facets: Vec<FacetPick> = list
            .picks()
            .filter(|pick| pick.facet != Facet::State)
            .cloned()
            .collect();
        if facets.is_empty() {
            return Self::Find(TaskQuery {
                archived: true,
                limit: Some(limit),
                ..TaskQuery::default()
            });
        }
        let filter = TaskFilter {
            text: String::new(),
            facets,
        }
        .with(Facet::State, &[TaskState::Archived.as_str()]);
        Self::Query(TaskQueryRequest {
            filter,
            sort: None,
            limit: Some(limit),
        })
    }
}

/// What typed words offer as a filter, as the card above the results shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Offer {
    /// The chips, each with its words.
    pub(crate) chips: Vec<ParsedChip>,
    /// The words no chip took: searched as words.
    pub(crate) rest: String,
    /// How it was read.
    pub(crate) source: ParseSource,
    /// Whether the ember's model is still reading the words.
    pub(crate) reading: bool,
    /// Words that could mean more than one thing.
    pub(crate) unsure: Vec<String>,
    /// How many tasks applying it keeps, once the server said.
    pub(crate) count: Option<u32>,
}

impl Offer {
    /// The filter it makes: its chips' facets (two chips of one facet are one pick of both),
    /// and its words.
    #[must_use]
    pub(crate) fn filter(&self) -> TaskFilter {
        let mut filter = TaskFilter {
            text: self.rest.trim().to_owned(),
            facets: Vec::new(),
        };
        for chip in &self.chips {
            match filter
                .facets
                .iter_mut()
                .find(|pick| pick.facet == chip.facet)
            {
                Some(pick) => {
                    for value in &chip.values {
                        if !pick.values.contains(value) {
                            pick.values.push(value.clone());
                        }
                    }
                }
                None => filter.facets.push(FacetPick {
                    facet: chip.facet.clone(),
                    values: chip.values.clone(),
                }),
            }
        }
        filter
    }
}

/// The words typed in the search, read as a filter to offer.
#[derive(Debug, Default)]
pub(crate) struct Parse {
    text: String,
    ticket: Ticket,
    offer: Option<Offer>,
    /// The model's reading came: a later quick one doesn't replace it.
    read_by_model: bool,
    dismissed: bool,
    count_ticket: Ticket,
}

impl Parse {
    /// The words typed: new words drop the offer (the ticket to read them with once the typing
    /// pauses); blank ones stop.
    pub(crate) fn set_text(&mut self, text: &str) -> Option<Ticket> {
        let text = text.trim();
        if text == self.text {
            return None;
        }
        text.clone_into(&mut self.text);
        self.ticket += 1;
        self.offer = None;
        self.read_by_model = false;
        self.dismissed = false;
        (!text.is_empty()).then_some(self.ticket)
    }

    /// The words read with `ticket`, if they are still the latest.
    #[must_use]
    pub(crate) fn words(&self, ticket: Ticket) -> Option<&str> {
        (ticket == self.ticket && !self.text.is_empty()).then_some(self.text.as_str())
    }

    /// A reading of the words with `ticket` came (`quick`: by known words). Whether the offer
    /// changed (then its count is asked); a quick reading after the model's is dropped, and a
    /// failed model reading leaves the quick one standing.
    pub(crate) fn finish(
        &mut self,
        ticket: Ticket,
        quick: bool,
        read: Result<ParsedFilter, String>,
    ) -> bool {
        if ticket != self.ticket || (quick && self.read_by_model) {
            return false;
        }
        let Ok(read) = read else {
            if let Some(offer) = &mut self.offer {
                offer.reading = false;
            }
            return false;
        };
        if !quick {
            self.read_by_model = true;
        }
        let count = self.offer.as_ref().and_then(|offer| offer.count);
        let offer = Offer {
            chips: read.chips,
            rest: read.rest,
            source: read.source,
            reading: quick,
            unsure: read.unsure,
            count: None,
        };
        let same = self
            .offer
            .as_ref()
            .is_some_and(|old| old.chips == offer.chips && old.rest == offer.rest);
        self.offer = Some(Offer {
            count: if same { count } else { None },
            ..offer
        });
        !same
    }

    /// Asks how many tasks the offer keeps: the ticket to answer with.
    pub(crate) fn ask_count(&mut self) -> Ticket {
        self.count_ticket += 1;
        self.count_ticket
    }

    /// How many tasks the offer keeps, answering `ticket`.
    pub(crate) fn finish_count(&mut self, ticket: Ticket, total: u32) {
        if ticket == self.count_ticket
            && let Some(offer) = &mut self.offer
        {
            offer.count = Some(total);
        }
    }

    /// The offer, while it has a chip (words alone are just a search) and isn't put aside.
    #[must_use]
    pub(crate) fn offer(&self) -> Option<&Offer> {
        self.offer
            .as_ref()
            .filter(|offer| !self.dismissed && !offer.chips.is_empty())
    }

    /// The user took chip `index` off: its words go back to the words searched.
    pub(crate) fn remove_chip(&mut self, index: usize) -> bool {
        let Some(offer) = &mut self.offer else {
            return false;
        };
        if index >= offer.chips.len() {
            return false;
        }
        let chip = offer.chips.remove(index);
        let rest = format!("{} {}", offer.rest.trim(), chip.from.trim());
        rest.trim().clone_into(&mut offer.rest);
        offer.count = None;
        true
    }

    /// Search the words: the offer is put aside until other words are typed.
    pub(crate) fn dismiss(&mut self) {
        self.dismissed = true;
    }
}

/// The count of what waits on the user: the server's when it sends one, else this app's.
#[must_use]
pub(crate) fn needs_total(state: Option<&State>, local: usize) -> usize {
    state
        .and_then(|state| state.needs)
        .map_or(local, |needs| needs.total as usize)
}

/// The Tasks list's Needs you line: `51 need you · 8 later`, and its parts under it
/// (`43 tasks · 2 sessions · 6 approvals`, each left out at none).
#[must_use]
pub(crate) fn needs_line(state: &State, local: usize) -> Option<(String, Option<String>)> {
    let Some(needs) = state.needs else {
        return (local > 0).then(|| (format!("{local} need you"), None));
    };
    if needs.total == 0 && needs.later == 0 {
        return None;
    }
    let head = if needs.later > 0 {
        format!("{} need you · {} later", needs.total, needs.later)
    } else {
        format!("{} need you", needs.total)
    };
    let parts: Vec<String> = [
        (needs.tasks, "task", "tasks"),
        (needs.sessions, "session", "sessions"),
        (needs.approvals, "approval", "approvals"),
    ]
    .into_iter()
    .filter(|(count, ..)| *count > 0)
    .map(|(count, one, many)| format!("{count} {}", if count == 1 { one } else { many }))
    .collect();
    Some((head, (!parts.is_empty()).then(|| parts.join(" · "))))
}

#[cfg(test)]
mod tests {
    use emberhut_api::task_filter::{NeedsCount, TaskSort};
    use serde_json::json;

    use super::*;
    use crate::fixtures::state;

    fn chip(facet: Facet, value: &str, from: &str) -> ParsedChip {
        ParsedChip {
            facet,
            values: vec![value.to_owned()],
            label: value.to_owned(),
            from: from.to_owned(),
        }
    }

    fn read(chips: Vec<ParsedChip>, rest: &str, source: ParseSource) -> ParsedFilter {
        ParsedFilter {
            filter: TaskFilter::default(),
            chips,
            rest: rest.to_owned(),
            source,
            unsure: Vec::new(),
        }
    }

    fn view(id: &str, builtin: bool, pinned: bool, position: i32) -> serde_json::Value {
        json!({"id": id, "name": id, "builtin": builtin, "pinned": pinned, "position": position,
            "filter": {}, "sort": null, "count": 1})
    }

    #[test]
    fn built_in_views_come_in_their_order_then_the_pinned_ones() {
        let state = state(json!({"taskViews": [
            view("mine", true, true, 0), view("9", false, true, 2), view("needs-today", true, true, 0),
            view("4", false, false, 0), view("5", false, true, 1), view("stuck", true, true, 0),
        ]}));
        let ids: Vec<&str> = listed(&state).iter().map(|v| v.id.as_str()).collect();
        assert_eq!(ids, ["needs-today", "stuck", "mine", "5", "9"]);
        let ids: Vec<&str> = unpinned(&state).iter().map(|v| v.id.as_str()).collect();
        assert_eq!(ids, ["4"]);
        assert_eq!(saved_id(find(&state, "5").unwrap()), Some(5));
        assert_eq!(saved_id(find(&state, "mine").unwrap()), None);
    }

    #[test]
    fn the_newest_answer_is_kept_and_what_came_stays_meanwhile() {
        let mut asked: Asked<u32> = Asked::default();
        assert!(!asked.was_asked());
        let first = asked.ask();
        assert!(asked.finish(first, Ok(3)));
        let second = asked.ask();
        assert_eq!(asked.answer(), Some(&3), "what came stays");
        assert!(asked.is_waiting());
        assert!(!asked.finish(first, Ok(9)), "an older answer is dropped");
        asked.finish(second, Err("offline".into()));
        assert_eq!(asked.failure(), Some("offline"));
        assert!(asked.answer().is_none() && asked.was_asked());
    }

    #[test]
    fn a_search_keeps_to_the_facets_through_the_filter() {
        let plain = ListFilter::default();
        assert_eq!(
            Lookup::search(&plain, "report", 50),
            Lookup::Find(TaskQuery {
                limit: Some(50),
                ..TaskQuery::search("report")
            })
        );
        let list = ListFilter {
            sort: Some(TaskSort::Deadline),
            ..ListFilter::default()
        }
        .toggled(&Facet::State, "blocked")
        .toggled(&Facet::Hut, "pc");
        let Lookup::Query(request) = Lookup::search(&list, "report", 50) else {
            panic!("through the filter")
        };
        assert_eq!(request.filter.text, "report");
        assert_eq!(request.filter.facets.len(), 2);
        let Lookup::Query(request) = Lookup::archived(&list, 200) else {
            panic!("through the filter")
        };
        assert_eq!(request.filter.values(&Facet::State), ["archived"]);
        assert_eq!(request.filter.values(&Facet::Hut), ["pc"]);
        assert!(matches!(
            Lookup::archived(&ListFilter::default().toggled(&Facet::State, "done"), 200),
            Lookup::Find(query) if query.archived
        ));
    }

    #[test]
    fn the_models_reading_replaces_the_quick_one_and_nothing_older_shows() {
        let mut parse = Parse::default();
        assert_eq!(parse.set_text("  "), None);
        let first = parse.set_text("website blocked").unwrap();
        let ticket = parse.set_text("website blocked this week").unwrap();
        assert!(!parse.finish(first, true, Ok(read(vec![], "x", ParseSource::Keywords))));
        assert!(parse.offer().is_none());
        assert_eq!(parse.words(ticket), Some("website blocked this week"));
        let quick = read(
            vec![chip(Facet::State, "blocked", "blocked")],
            "website this week",
            ParseSource::Keywords,
        );
        assert!(parse.finish(ticket, true, Ok(quick.clone())));
        let offer = parse.offer().unwrap();
        assert!(offer.reading && offer.source == ParseSource::Keywords);
        let count = parse.ask_count();
        parse.finish_count(count, 4);
        assert_eq!(parse.offer().unwrap().count, Some(4));
        let model = read(
            vec![
                chip(Facet::Project, "3", "website"),
                chip(Facet::State, "blocked", "blocked"),
                chip(Facet::Deadline, "week", "this week"),
            ],
            "",
            ParseSource::Model,
        );
        assert!(parse.finish(ticket, false, Ok(model)));
        let offer = parse.offer().unwrap();
        assert!(!offer.reading && offer.source == ParseSource::Model);
        assert_eq!(offer.count, None, "other chips: counted again");
        assert_eq!(offer.filter().facets.len(), 3);
        assert!(
            !parse.finish(ticket, true, Ok(quick)),
            "a quick reading after the model's is dropped"
        );
        assert!(parse.remove_chip(0));
        let offer = parse.offer().unwrap();
        assert_eq!(offer.rest, "website", "its words are searched");
        assert_eq!(offer.filter().text, "website");
        parse.dismiss();
        assert!(parse.offer().is_none());
        assert!(
            parse.set_text("website").is_some(),
            "other words: offered anew"
        );
    }

    #[test]
    fn words_alone_offer_nothing_and_a_failed_model_leaves_the_quick_reading() {
        let mut parse = Parse::default();
        let ticket = parse.set_text("sign-in").unwrap();
        parse.finish(
            ticket,
            true,
            Ok(read(vec![], "sign-in", ParseSource::Keywords)),
        );
        assert!(parse.offer().is_none());
        let ticket = parse.set_text("blocked").unwrap();
        parse.finish(
            ticket,
            true,
            Ok(read(
                vec![chip(Facet::State, "blocked", "blocked")],
                "",
                ParseSource::Keywords,
            )),
        );
        parse.finish(ticket, false, Err("timed out".into()));
        let offer = parse.offer().unwrap();
        assert!(!offer.reading && offer.source == ParseSource::Keywords);
    }

    #[test]
    fn the_needs_number_is_the_servers_when_it_sends_one() {
        let older = state(json!({}));
        assert_eq!(needs_total(Some(&older), 3), 3);
        assert_eq!(needs_line(&older, 3), Some(("3 need you".to_owned(), None)));
        assert_eq!(needs_line(&older, 0), None);
        let mut newer = state(json!({}));
        newer.needs = Some(NeedsCount {
            total: 51,
            tasks: 43,
            subtasks: 7,
            sessions: 2,
            approvals: 6,
            later: 8,
        });
        assert_eq!(needs_total(Some(&newer), 3), 51);
        assert_eq!(
            needs_line(&newer, 3),
            Some((
                "51 need you · 8 later".to_owned(),
                Some("43 tasks · 2 sessions · 6 approvals".to_owned())
            ))
        );
        newer.needs = Some(NeedsCount {
            total: 1,
            tasks: 1,
            ..NeedsCount::default()
        });
        assert_eq!(
            needs_line(&newer, 3),
            Some(("1 need you".to_owned(), Some("1 task".to_owned())))
        );
    }
}
